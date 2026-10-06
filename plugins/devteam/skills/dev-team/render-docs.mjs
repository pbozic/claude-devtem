#!/usr/bin/env node
// Renders the project's Markdown deliverables (docs/*.md, docs/handover/*.md) into branded,
// self-contained HTML (screen + artifact friendly) and PDF (headless Chrome/Edge).
//   node render-docs.mjs <project-root>              all docs → docs/out/*.html + *.pdf + index.html
//   node render-docs.mjs <project-root> --no-pdf     HTML only
//   node render-docs.mjs <project-root> --only 02-prd
// Branding: <root>/docs/brand.json, falling back to templates/brand.json next to this script.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { marked } from "./vendor/marked.esm.js";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const root = resolve(args.find((a) => !a.startsWith("--")) ?? process.cwd());
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const wantPdf = !args.includes("--no-pdf");
const outDir = join(root, "docs", "out");
mkdirSync(outDir, { recursive: true });

const brandFile = [join(root, "docs", "brand.json"), join(here, "templates", "brand.json")].find(existsSync);
const brand = JSON.parse(readFileSync(brandFile, "utf8"));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function logoHtml() {
  if (!brand.logo) return `<span class="wordmark">${esc(brand.company)}</span>`;
  const p = resolve(dirname(brandFile), brand.logo);
  if (!existsSync(p)) return `<span class="wordmark">${esc(brand.company)}</span>`;
  if (extname(p) === ".svg") return readFileSync(p, "utf8");
  const mime = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" }[extname(p)];
  return `<img alt="${esc(brand.company)}" src="data:${mime};base64,${readFileSync(p).toString("base64")}">`;
}

// Frontmatter: `key: value`, `key: [a, b]`, and `approvals:` followed by `- role | name | date | status` lines.
function parseDoc(file) {
  const text = readFileSync(file, "utf8");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const meta = { approvals: [] };
  let list = null;
  for (const line of (m?.[1] ?? "").split(/\r?\n/)) {
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item && list) {
      meta[list].push(item[1].split("|").map((s) => s.trim()));
      continue;
    }
    const kv = line.match(/^(\w+):\s*(.*?)\s*$/);
    if (!kv) continue;
    list = kv[2] === "" ? kv[1] : null;
    if (list) meta[list] = meta[list] ?? [];
    else meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return { meta, body: m ? text.slice(m[0].length) : text };
}

function slug(s) {
  return s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\w]+/g, "-").replace(/^-|-$/g, "");
}

function renderBody(md) {
  const toc = [];
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    const text = this.parser.parseInline(tokens);
    const id = slug(text);
    if (depth <= 3) toc.push({ depth, text, id });
    return `<h${depth} id="${id}">${text}</h${depth}>\n`;
  };
  renderer.code = ({ text, lang }) =>
    lang === "mermaid" ? `<pre class="mermaid">${esc(text)}</pre>` : `<pre><code>${esc(text)}</code></pre>`;
  const html = marked.parse(md, { renderer, gfm: true });
  return { html, toc, mermaid: /```mermaid/.test(md) };
}

const css = (b, title = "") => `
:root{--brand:${b.colors.primary};--accent:${b.colors.accent};--bg:#ffffff;--surface:#f6f7f9;--text:#1b1f24;--muted:#5b6470;--line:#e2e5ea;--code:#f0f2f5;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#111418;--surface:#1a1f25;--text:#e8ebef;--muted:#9aa4b1;--line:#2a313a;--code:#1f252c}}
:root[data-theme="dark"]{--bg:#111418;--surface:#1a1f25;--text:#e8ebef;--muted:#9aa4b1;--line:#2a313a;--code:#1f252c}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 ${b.font.body};}
main{max-width:860px;margin:0 auto;padding:32px 16px 64px}
h1,h2,h3,h4{font-family:${b.font.heading};line-height:1.25;color:var(--text)}
h1{font-size:1.9rem;margin:2.2em 0 .6em;padding-bottom:.3em;border-bottom:3px solid var(--brand)}
h2{font-size:1.4rem;margin:1.8em 0 .5em}
h3{font-size:1.1rem;margin:1.4em 0 .4em}
a{color:var(--accent)}
p,li{overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;margin:1em 0;font-size:.92rem;display:block;overflow-x:auto}
th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}
th{background:var(--surface)}
code{background:var(--code);padding:.1em .35em;border-radius:4px;font-size:.88em}
pre{background:var(--code);padding:12px 14px;border-radius:8px;overflow-x:auto}
pre code{background:none;padding:0}
blockquote{margin:1em 0;padding:.4em 1em;border-left:4px solid var(--accent);background:var(--surface)}
.cover{display:flex;flex-direction:column;gap:28px;padding:8px 0 24px;border-bottom:1px solid var(--line)}
.logo{height:44px;color:var(--brand)} .logo svg,.logo img{height:100%;width:auto;display:block}
.wordmark{font:700 1.4rem/1 ${b.font.heading};color:var(--brand);letter-spacing:.02em}
.cover .kicker{color:var(--muted);text-transform:uppercase;letter-spacing:.12em;font-size:.8rem;margin:0}
.cover h1.title{font-size:clamp(1.8rem,7vw,2.6rem);border:0;margin:.2em 0 .2em}
.cover .bar{height:6px;width:96px;background:var(--brand);border-radius:3px}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:24px 0}
.meta div{background:var(--surface);border-radius:8px;padding:10px 12px}
.meta b{display:block;font-size:.72rem;color:var(--muted);text-transform:uppercase;letter-spacing:.08em}
.status{display:inline-block;padding:2px 10px;border-radius:999px;background:var(--brand);color:#fff;font-size:.8rem}
.toc{background:var(--surface);border-radius:10px;padding:16px 20px;margin:24px 0}
.toc ol{margin:0;padding-left:1.2em} .toc .d3{margin-left:1.2em;font-size:.92em}
.docnav{display:flex;gap:12px;flex-wrap:wrap;font-size:.9rem;margin-bottom:8px}
footer{color:var(--muted);font-size:.8rem;border-top:1px solid var(--line);margin-top:48px;padding-top:12px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.card{display:block;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px;text-decoration:none;color:var(--text)}
.card small{color:var(--muted)}
@page{size:A4;margin:18mm 16mm 20mm;@bottom-left{content:"${esc(b.company)} · ${esc(title).replace(/"/g,"")}";font:9px ${b.font.body};color:#777}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9px ${b.font.body};color:#777}}
@page :first{@bottom-left{content:none}@bottom-right{content:none}}
@media print{:root{--bg:#fff;--surface:#f6f7f9;--text:#1b1f24;--muted:#5b6470;--line:#e2e5ea;--code:#f0f2f5}
 body{font-size:11pt} main{max-width:none;padding:0} .docnav{display:none}
 .cover{min-height:255mm;justify-content:space-between;border:0;padding:0} .cover,.toc{break-after:page}
 h1{margin-top:1.6em} h1,h2,h3{break-after:avoid} tr,pre,blockquote,.meta div{break-inside:avoid}
 table{display:table}}
`;

const page = ({ title, bodyHtml, mermaid }) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${brand.fontsUrl ? `<link rel="stylesheet" href="${esc(brand.fontsUrl)}">` : ""}
<style>${css(brand, title)}</style></head>
<body><main>${bodyHtml}</main>
${mermaid ? `<script src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"></script><script>mermaid.initialize({startOnLoad:true,theme:matchMedia('(prefers-color-scheme: dark)').matches&&!matchMedia('print').matches?'dark':'default'})</script>` : ""}
</body></html>`;

// Collect docs: docs/NN-*.md and docs/handover/NN-*.md (numbered = deliverable).
const sources = [
  ...readdirSync(join(root, "docs")).filter((f) => /^\d\d-.*\.md$/.test(f)).map((f) => join(root, "docs", f)),
  ...(existsSync(join(root, "docs", "handover"))
    ? readdirSync(join(root, "docs", "handover")).filter((f) => /^\d\d-.*\.md$/.test(f)).map((f) => join(root, "docs", "handover", f))
    : []),
].filter((f) => !only || basename(f).startsWith(only));

const project = brand.project ?? basename(root);
const rendered = [];
for (const file of sources) {
  const { meta, body } = parseDoc(file);
  const name = (file.includes(`${join("docs", "handover")}`) ? "handover-" : "") + basename(file, ".md");
  const title = meta.title ?? name;
  const { html, toc, mermaid } = renderBody(body);
  const approvals = meta.approvals.length
    ? `<h3>Approvals</h3><table><tr><th>Role</th><th>Name</th><th>Date</th><th>Status</th></tr>${meta.approvals
        .map((r) => `<tr>${[0, 1, 2, 3].map((i) => `<td>${esc(r[i] ?? "")}</td>`).join("")}</tr>`)
        .join("")}</table>`
    : "";
  const cover = `<section class="cover">
<div class="logo">${logoHtml()}</div>
<div><p class="kicker">${esc(project)} · ${esc(meta.doc_id ?? "")}</p><h1 class="title"><span class="doctitle">${esc(title)}</span></h1><div class="bar"></div>
<div class="meta"><div><b>Version</b>${esc(meta.version ?? "0.1")}</div><div><b>Status</b><span class="status">${esc(meta.status ?? "Draft")}</span></div><div><b>Date</b>${esc(meta.date ?? "")}</div><div><b>Owner</b>${esc(meta.owner ?? "")}</div><div><b>Audience</b>${esc(meta.audience ?? "")}</div></div>
${approvals}</div>
<p class="kicker">${esc(brand.company)}${brand.website ? ` · ${esc(brand.website)}` : ""} · Confidential</p></section>`;
  const tocHtml = toc.length
    ? `<nav class="toc" aria-label="Contents"><b>Contents</b><ol>${toc
        .filter((t) => t.depth <= 2 || toc.filter((x) => x.depth === 1).length < 3)
        .map((t) => `<li class="d${t.depth}"><a href="#${t.id}">${t.text}</a></li>`)
        .join("")}</ol></nav>`
    : "";
  const bodyHtml = `<div class="docnav"><a href="index.html">← All documents</a></div>${cover}${tocHtml}${html}<footer>${esc(brand.company)} · ${esc(project)} · ${esc(title)} v${esc(meta.version ?? "0.1")}</footer>`;
  writeFileSync(join(outDir, `${name}.html`), page({ title, bodyHtml, mermaid }));
  rendered.push({ name, title, meta, mermaid });
}

// Index (hub page; publish as the artifact's main page with the docs as supporting files).
const cards = rendered
  .map((d) => `<a class="card" href="${d.name}.html"><small>${esc(d.meta.doc_id ?? "")} · v${esc(d.meta.version ?? "0.1")} · ${esc(d.meta.status ?? "Draft")}</small><h3 style="margin:.3em 0">${esc(d.title)}</h3><small>${esc(d.meta.audience ?? "")}</small></a>`)
  .join("");
writeFileSync(
  join(outDir, "index.html"),
  page({ title: `${project} Documents`, bodyHtml: `<div class="logo" style="height:40px">${logoHtml()}</div><h1 class="title" style="border:0">${esc(project)}: project documents</h1><div class="cards">${cards}</div><footer>${esc(brand.company)}</footer>`, mermaid: false }),
);

function findBrowser() {
  const c = [
    process.env.DEVTEAM_BROWSER,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge",
  ];
  return c.find((p) => p && existsSync(p));
}

if (wantPdf && rendered.length) {
  const browser = findBrowser();
  if (!browser) console.warn("no Chrome/Edge found (set DEVTEAM_BROWSER) — skipped PDFs");
  else {
    const profile = mkdtempSync(join(tmpdir(), "devteam-pdf-"));
    for (const d of rendered) {
      execFileSync(browser, [
        "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`,
        "--no-pdf-header-footer", `--virtual-time-budget=${d.mermaid ? 15000 : 3000}`,
        `--print-to-pdf=${join(outDir, `${d.name}.pdf`)}`, pathToFileURL(join(outDir, `${d.name}.html`)).href,
      ], { stdio: "ignore", timeout: 120000 });
    }
    rmSync(profile, { recursive: true, force: true });
  }
}

console.log(`rendered ${rendered.length} doc(s) → ${outDir}${wantPdf ? " (html + pdf)" : " (html)"}`);
for (const d of rendered) console.log(`  ${d.name}  v${d.meta.version ?? "0.1"}  ${d.meta.status ?? "Draft"}`);
