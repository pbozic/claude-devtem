#!/usr/bin/env node
// Pipeline dashboard for the HUMAN (the Project Lead never reads it: zero context). Read-only.
//   node dashboard.mjs <root>                 write .devteam/dashboard/index.html (static; media linked relatively)
//   node dashboard.mjs <root> --serve [port]  local server (default 4747): live data, refreshes every 5 s
// Per task: pipeline stage (ready → building → gate → review → brief → awaiting you → merged), agent, model, tokens,
// risk, review round, each lens's verdict and findings, gate log, brief TL;DR, code tour, decision records, and
// media whose file name contains the task id (Playwright screenshots/videos/traces, mockup shots, Blender renders).
// Project: red base, proposed decisions, stale knowledge, token spend.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { extname, join, relative, resolve, sep } from "node:path";
import { decisions, devteam, help, loadBacklog, loadRuns, reviewState, riskOf, staleKnowledge } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const root = resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--serve") ?? process.cwd());
const MEDIA_DIRS = ["test-results", "playwright-report", "renders", "screenshots", "design", "docs/qa", ".devteam/media"];
const MEDIA = /\.(png|jpe?g|webp|gif|svg|mp4|webm|mov|zip)$/i;
const rel = (f) => relative(root, f).split(sep).join("/");
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

function mediaFiles() {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 5 || !existsSync(d)) return;
    for (const n of readdirSync(d)) {
      if (n === "node_modules" || n === ".git") continue;
      const f = join(d, n);
      const st = statSync(f);
      if (st.isDirectory()) walk(f, depth + 1);
      else if (MEDIA.test(n)) out.push({ path: rel(f), mtime: st.mtimeMs });
    }
  };
  for (const d of MEDIA_DIRS) walk(join(root, d), 0);
  return out;
}

function stageOf(t, ready, review, brief) {
  if (t.status === "done") return "merged";
  if (t.status === "review") {
    if (!review) return "gate";
    if (review.gate && !review.gate.ok) return "gate";
    if (!review.approved) return "review";
    if (riskOf(t) !== "low" && !brief) return "brief";
    return "awaiting you";
  }
  if (t.status === "in-progress") return "building";
  return ready ? "ready" : "blocked";
}

function data() {
  const bk = loadBacklog(root);
  const dt = devteam(root);
  const runs = loadRuns(root);
  const media = mediaFiles();
  const decs = decisions(root);
  const figmaIdx = (() => { const f = join(root, ".devteam", "figma", "index.json"); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}; })();
  const work = (bk?.tickets ?? []).filter((t) => t.kind && t.kind !== "story");
  const done = (id) => bk.byId.get(id)?.status === "done";
  const tasks = work.map((t) => {
    const ready = t.status === "todo" && t.blocked_by.every(done);
    const review = reviewState(root, t.id);
    const briefFile = join(root, "docs", "briefs", `${t.id}.md`);
    const brief = read(briefFile);
    const tldr = (brief.split(/^## TL;DR\s*$/m)[1] ?? "").split(/^## /m)[0].split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("<!--")) ?? "";
    const tr = runs.filter((r) => r.task.toLowerCase() === t.id.toLowerCase());
    const key = t.id.toLowerCase().replace(/[^a-z0-9]/g, "[-_ ]?");
    const re = new RegExp(`(^|[^a-z0-9])${key}([^0-9]|$)`, "i");
    return {
      id: t.id,
      title: t.title,
      kind: t.kind,
      owner: t.owner,
      risk: riskOf(t),
      est: t.estimate ?? "",
      parent: t.parent,
      status: t.status,
      stage: stageOf(t, ready, review, brief),
      blockedBy: t.blocked_by.filter((b) => !done(b)),
      branch: t.branch ?? "",
      tour: t.tour ?? "",
      accepted: (read(t.file).match(/^Accepted: .*$/m) ?? [""])[0],
      runs: tr.map((r) => ({ agent: r.type || r.agent, model: r.model, status: r.status, tokens: Number(r.tokens ?? 0), started: r.started })),
      tokens: tr.reduce((n, r) => n + Number(r.tokens ?? 0), 0),
      review: review && {
        round: review.round ?? 1,
        gate: review.gate,
        checks: read(join(review.dir, "checks.md")).slice(0, 4000),
        tools: read(join(review.dir, "security-tools.md")).slice(0, 4000),
        folded: review.folded ?? [],
        lenses: review.lenses.map((l) => ({ lens: l.lens, model: l.model, verdict: l.verdict, findings: l.findings })),
      },
      brief: brief ? { path: rel(briefFile), tldr } : null,
      decisions: decs.filter((d) => d.tasks.some((x) => x.toLowerCase() === t.id.toLowerCase())).map((d) => ({ id: d.id, title: d.title, status: d.status })),
      figma: t.figma.map((u) => {
        const m = u.match(/figma\.com\/(?:design|file|proto)\/([A-Za-z0-9]+)[^?]*\?.*?node-id=([0-9]+[-:][0-9]+)/);
        const e = m && figmaIdx[`${m[1]}:${m[2].replace("-", ":")}`];
        return { url: u, png: e ? `.devteam/figma/${e.slug}.png` : null };
      }),
      media: media.filter((m) => re.test(m.path)).sort((a, b) => b.mtime - a.mtime).slice(0, 12).map((m) => m.path),
    };
  });
  const red = read(join(root, ".devteam", "red.json"));
  return {
    project: { root, profile: dt.profile, mode: dt.mode, control: dt.control, generated: new Date().toISOString() },
    red: red ? JSON.parse(red) : null,
    tasks,
    decisions: decs.map((d) => ({ id: d.id, title: d.title, status: d.status, kind: d.kind, decision: d.decision, path: d.rel })),
    stale: staleKnowledge(root).map((s) => `${s.doc} §${s.section}`),
    tokens: runs.reduce((n, r) => n + Number(r.tokens ?? 0), 0),
    recentMedia: media.sort((a, b) => b.mtime - a.mtime).slice(0, 12).map((m) => m.path),
    // Ownership: understanding coverage and the debt ledger (own.mjs), as printed lines.
    own: (() => {
      const r = (c) => spawnSync(process.execPath, [join(import.meta.dirname, "own.mjs"), c, root], { encoding: "utf8" }).stdout.split(/\r?\n/).filter(Boolean);
      return { coverage: r("coverage"), debt: r("debt") };
    })(),
    // Team mode: teammates' open PRs from pr.mjs's cache (no network call from the dashboard).
    teammates: (() => {
      const c = read(join(root, ".devteam", "prs.json"));
      return c ? JSON.parse(c).prs.filter((p) => !p.headRefName.startsWith("agent/")).map((p) => ({ n: p.number, title: p.title, who: p.author?.login ?? "", url: p.url, files: (p.files ?? []).map((f) => f.path) })) : null;
    })(),
  };
}

const PAGE = (initial, live, prefix) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dev team dashboard</title>
<style>
:root{--bg:#0f1115;--panel:#171a21;--line:#262b36;--text:#e6e8ee;--dim:#8a92a6;--ok:#3fb950;--warn:#d29922;--bad:#f85149;--info:#58a6ff;--you:#bc8cff}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,Segoe UI,sans-serif;background:var(--bg);color:var(--text)}
header{padding:14px 20px;border-bottom:1px solid var(--line);display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
h1{font-size:16px;margin:0}.dim{color:var(--dim)}.pill{border:1px solid var(--line);border-radius:999px;padding:1px 8px;font-size:12px}
.board{display:grid;grid-template-columns:repeat(8,minmax(150px,1fr));gap:10px;padding:16px 20px;overflow-x:auto}
.col h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--dim);margin:0 0 8px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:9px 10px;margin-bottom:8px;cursor:pointer}
.card:hover{border-color:var(--info)}.card .t{font-weight:600}.row{display:flex;gap:6px;flex-wrap:wrap;margin-top:5px}
.high{color:var(--bad)}.med{color:var(--warn)}.low{color:var(--ok)}.approve{color:var(--ok)}.changes{color:var(--bad)}.pending{color:var(--warn)}
#detail{position:fixed;top:0;right:0;width:min(720px,100%);height:100%;background:var(--panel);border-left:1px solid var(--line);overflow:auto;padding:18px 22px;display:none}
#detail h3{margin:18px 0 6px;font-size:13px;color:var(--dim);text-transform:uppercase}pre{white-space:pre-wrap;background:#0b0d11;padding:8px;border-radius:6px;font-size:12px;max-height:260px;overflow:auto}
.media{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}.media img,.media video{width:100%;border-radius:6px;border:1px solid var(--line)}
.side{padding:0 20px 20px;display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}.box{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
a{color:var(--info)}.close{float:right;cursor:pointer;color:var(--dim)}
</style></head><body>
<header><h1>Dev team</h1><span id="meta" class="dim"></span><span id="red"></span></header>
<div class="board" id="board"></div><div class="side" id="side"></div><div id="detail"></div>
<script>
const STAGES=["blocked","ready","building","gate","review","brief","awaiting you","merged"];
const PREFIX=${JSON.stringify(prefix)};let D=${initial};let open=null;
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const href=p=>PREFIX+p.split("/").map(encodeURIComponent).join("/");
function card(t){const r=t.review;const lens=r?r.lenses.map(l=>'<span class="pill '+l.verdict+'">'+esc(l.lens)+'</span>').join(""):"";
return '<div class="card" onclick="show(\\''+t.id+'\\')"><div class="t">'+esc(t.id)+' '+esc(t.title)+'</div><div class="row"><span class="pill">'+esc(t.kind)+'</span><span class="pill '+t.risk+'">risk '+t.risk+'</span>'+(t.owner?'<span class="pill">@'+esc(t.owner)+'</span>':'')+(r?'<span class="pill">round '+r.round+'</span>':'')+(t.tokens?'<span class="pill">'+Math.round(t.tokens/1000)+'k tok</span>':'')+(t.media.length?'<span class="pill">media '+t.media.length+'</span>':'')+'</div>'+(lens?'<div class="row">'+lens+'</div>':'')+'</div>'}
function mediaHtml(list){return '<div class="media">'+list.map(p=>/\\.(mp4|webm|mov)$/i.test(p)?'<video controls src="'+href(p)+'"></video>':/\\.zip$/i.test(p)?'<a href="'+href(p)+'">'+esc(p)+' (trace)</a>':'<a href="'+href(p)+'" target="_blank"><img loading="lazy" src="'+href(p)+'" title="'+esc(p)+'"></a>').join("")+'</div>'}
function show(id){open=id;const t=D.tasks.find(x=>x.id===id);const el=document.getElementById("detail");if(!t){el.style.display="none";return}
let h='<span class="close" onclick="open=null;this.parentNode.style.display=\\'none\\'">✕ close</span><h2>'+esc(t.id)+' '+esc(t.title)+'</h2><div class="row"><span class="pill">'+t.stage+'</span><span class="pill">'+t.kind+' est:'+esc(t.est)+'</span><span class="pill '+t.risk+'">risk '+t.risk+'</span><span class="pill">@'+esc(t.owner)+'</span>'+(t.branch?'<span class="pill">'+esc(t.branch)+'</span>':'')+'</div>';
if(t.blockedBy.length)h+='<h3>Waiting on</h3>'+esc(t.blockedBy.join(", "));
if(t.runs.length)h+='<h3>Agent runs</h3>'+t.runs.map(r=>esc(r.agent)+' · '+esc(r.model)+' · '+esc(r.status)+(r.tokens?' · '+r.tokens.toLocaleString()+' tokens':'')).join("<br>");
const r=t.review;if(r){h+='<h3>Gate</h3>'+(r.gate?(r.gate.ok?'<span class="approve">PASS</span>':'<span class="changes">FAIL</span>')+' <code>'+esc(r.gate.cmd)+'</code>':'none')+(r.checks?'<details><summary>log</summary><pre>'+esc(r.checks)+'</pre></details>':'')+(r.tools?'<details><summary>security tools</summary><pre>'+esc(r.tools)+'</pre></details>':'');
h+='<h3>Review panel · round '+r.round+'</h3>'+r.lenses.map(l=>'<div><b class="'+l.verdict+'">'+esc(l.lens)+' '+l.verdict.toUpperCase()+'</b> <span class="dim">'+esc(l.model||"")+'</span>'+(l.findings.length?'<ul>'+l.findings.map(f=>'<li><b>['+f.sev+']</b> '+esc(f.text)+'</li>').join("")+'</ul>':'')+'</div>').join("")+(r.folded.length?'<div class="dim">folded into the main lens: '+esc(r.folded.join(", "))+'</div>':'')}
if(t.brief)h+='<h3>Brief</h3>'+esc(t.brief.tldr||"(not filled yet)")+' · <a href="'+href(t.brief.path)+'">'+esc(t.brief.path)+'</a>';
if(t.tour)h+='<h3>Code tour</h3>'+esc(t.tour).split(";").map(s=>s.trim()).filter(Boolean).join("<br>");
if(t.decisions.length)h+='<h3>Decisions</h3>'+t.decisions.map(d=>esc(d.id+' '+d.title+' ('+d.status+')')).join("<br>");
if(t.accepted)h+='<h3>Accepted</h3><code>'+esc(t.accepted)+'</code>';
if(t.figma.length)h+='<h3>Design (Figma)</h3>'+t.figma.map(f=>f.png?'<a href="'+esc(f.url)+'" target="_blank">frame</a>'+mediaHtml([f.png]):'<a href="'+esc(f.url)+'" target="_blank">'+esc(f.url)+'</a> <span class="dim">(not cached: figma.mjs pull)</span>').join("");
if(t.media.length)h+='<h3>'+(t.figma.length?'Build':'Media')+'</h3>'+mediaHtml(t.media);
el.innerHTML=h;el.style.display="block"}
function render(){const m=D.project;document.getElementById("meta").textContent=m.profile+' · '+m.mode+' · control '+m.control+' · '+D.tasks.length+' tasks · '+Math.round(D.tokens/1000)+'k tokens · updated '+new Date(m.generated).toLocaleTimeString();
document.getElementById("red").innerHTML=D.red?'<span class="pill changes">RED BASE since '+esc(D.red.task)+'</span>':'';
document.getElementById("board").innerHTML=STAGES.map(s=>{const ts=D.tasks.filter(t=>t.stage===s);return '<div class="col"><h2>'+s+' ('+ts.length+')</h2>'+ts.map(card).join("")+'</div>'}).join("");
const prop=D.decisions.filter(d=>d.status==="proposed");
document.getElementById("side").innerHTML='<div class="box"><b>Decisions waiting for you ('+prop.length+')</b><br>'+(prop.map(d=>'<a href="'+href(d.path)+'">'+esc(d.id)+'</a> '+esc(d.title)+'<div class="dim">'+esc(d.decision)+'</div>').join("")||'<span class="dim">none</span>')+'<br><b>All decisions</b><br>'+D.decisions.map(d=>esc(d.id)+' <span class="dim">'+esc(d.status)+'</span> '+esc(d.title)).join("<br>")+'</div>'
+'<div class="box"><b>Stale knowledge</b><br>'+(D.stale.map(esc).join("<br>")||'<span class="dim">none</span>')+'</div>'
+'<div class="box"><b>Your understanding</b><br>'+D.own.coverage.map(esc).join("<br>")+'</div>'
+'<div class="box"><b>Debt</b><br>'+(D.own.debt.slice(0,12).map(esc).join("<br>")||'<span class="dim">none</span>')+'</div>'
+(D.teammates?'<div class="box"><b>Teammates\' open PRs ('+D.teammates.length+')</b><br>'+(D.teammates.map(p=>'<a href="'+esc(p.url)+'" target="_blank">#'+p.n+'</a> @'+esc(p.who)+' '+esc(p.title)+'<div class="dim">'+esc(p.files.slice(0,6).join(", "))+(p.files.length>6?' …':'')+'</div>').join("")||'<span class="dim">none</span>')+'</div>':'')
+'<div class="box"><b>Recent media</b>'+mediaHtml(D.recentMedia.slice(0,6))+'</div>';
if(open)show(open)}
render();
${live ? 'setInterval(()=>fetch("/data.json").then(r=>r.json()).then(j=>{D=j;render()}).catch(()=>{}),5000);' : ""}
</script></body></html>`;

if (args.includes("--serve")) {
  const port = Number(args[args.indexOf("--serve") + 1]) || 4747;
  const TYPES = { ".html": "text/html", ".md": "text/plain; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".zip": "application/zip" };
  createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    try {
      if (url === "/" || url === "/index.html") return res.writeHead(200, { "content-type": TYPES[".html"] }).end(PAGE(JSON.stringify(data()).replace(/</g, "\\u003c"), true, "/f/"));
      if (url === "/data.json") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data()));
      if (url.startsWith("/f/")) {
        const f = resolve(root, url.slice(3));
        // Only files inside the project, only media and markdown.
        if (!f.startsWith(root + sep) || !(MEDIA.test(f) || /\.md$/i.test(f)) || !existsSync(f)) return res.writeHead(404).end("not found");
        return res.writeHead(200, { "content-type": TYPES[extname(f).toLowerCase()] ?? "application/octet-stream" }).end(readFileSync(f));
      }
      res.writeHead(404).end("not found");
    } catch (e) {
      res.writeHead(500).end(String(e.message));
    }
  }).listen(port, "127.0.0.1", () => console.log(`dashboard http://127.0.0.1:${port} (Ctrl+C to stop; read-only, local only)`));
} else {
  const dir = join(root, ".devteam", "dashboard");
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "index.html");
  writeFileSync(f, PAGE(JSON.stringify(data()).replace(/</g, "\\u003c"), false, "../../"));
  console.log(`wrote ${f} (open in a browser; --serve for live updates)`);
}
