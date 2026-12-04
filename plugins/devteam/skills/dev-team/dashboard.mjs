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
import { basename, extname, join, relative, resolve, sep } from "node:path";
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
      milestone: t.milestone,
      status: t.status,
      updated: statSync(t.file).mtimeMs,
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
    project: { root, name: basename(root), profile: dt.profile, mode: dt.mode, control: dt.control, generated: new Date().toISOString() },
    red: red ? JSON.parse(red) : null,
    tasks,
    stories: (bk?.tickets ?? []).filter((t) => t.kind === "story").map((s) => ({ id: s.id, title: s.title, status: s.status, milestone: s.milestone })),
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

// The page lives in dashboard.html (plain HTML/JS, no template escaping); only the data, mode and media prefix are injected.
const PAGE = (initial, live, prefix) =>
  readFileSync(join(import.meta.dirname, "dashboard.html"), "utf8")
    .split("/*DATA*/null").join(initial)
    .split("/*LIVE*/false").join(String(live))
    .split("/*PREFIX*/\"\"").join(JSON.stringify(prefix));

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
