#!/usr/bin/env node
// Living knowledge layer: docs/code/*.md (CODEMAP, BUSINESS_RULES, DATA_FLOW, …), owned by the knowledge agent.
//   node knowledge.mjs <root>                    stale sections + ONE batched knowledge-agent refresh dispatch
//   node knowledge.mjs <root> init               copy the templates into docs/code/ (skips existing files)
//   node knowledge.mjs <root> baseline <doc|all> set "baseline: <HEAD sha>" in a doc's frontmatter (after a refresh)
// Stale = a path cited in a section (`path` or `path:12-30`) changed between the doc's baseline and HEAD.
// Stateless: derived from git each time. Docs without a baseline are reported as unverified.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { agentType, git, help, skillDir, staleKnowledge } from "./lib.mjs";

help(import.meta.url);
const [rootArg, cmd = "stale", arg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const fail = (m) => (console.error(m), process.exit(1));
if (!rootArg) fail("usage: knowledge.mjs <root> [stale | init | baseline <doc|all>]   (--help)");
const root = resolve(rootArg);
const dir = join(root, "docs", "code");

if (cmd === "init") {
  const src = join(skillDir, "templates", "docs", "code");
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(src)) {
    if (existsSync(join(dir, f))) console.log(`kept     docs/code/${f}`);
    else copyFileSync(join(src, f), join(dir, f)), console.log(`created  docs/code/${f}`);
  }
} else if (cmd === "baseline") {
  const head = git(root, "rev-parse", "--short=10", "HEAD").out;
  const docs = arg === "all" ? readdirSync(dir).filter((f) => f.endsWith(".md")) : [arg ?? fail("baseline <doc|all>")];
  for (const d of docs) {
    const f = join(dir, d.endsWith(".md") ? d : `${d}.md`);
    if (!existsSync(f)) fail(`no ${f}`);
    const s = readFileSync(f, "utf8");
    writeFileSync(f, /^baseline:.*$/m.test(s) ? s.replace(/^baseline:.*$/m, `baseline: ${head}`) : s.replace(/^---\r?\n/, `---\nbaseline: ${head}\n`));
    console.log(`baseline docs/code/${d} → ${head}`);
  }
} else if (cmd === "stale") {
  if (!existsSync(dir)) (console.log(`no docs/code/ (run: knowledge.mjs ${rootArg} init, then the baseline map)`), process.exit(0));
  const stale = staleKnowledge(root);
  if (!stale.length) (console.log("knowledge: all docs/code sections current"), process.exit(0));
  for (const s of stale) console.log(`${s.doc}§${s.section}  ${s.why}${s.paths.length ? `: ${s.paths.join(", ")}` : ""}`);
  const list = stale.map((s) => `${s.doc}§${s.section}`).join("; ");
  console.log(
    `refresh  Agent(subagent_type: "${agentType(root, "knowledge-agent")}", model: "sonnet", prompt: "Refresh knowledge. Project root ${root}. Stale: ${list}. Update only these sections from source, then run knowledge.mjs <root> baseline <doc> per doc. Knowledge script: ${join(skillDir, "knowledge.mjs")}.")`,
  );
} else fail(`unknown command ${cmd}`);
