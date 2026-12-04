#!/usr/bin/env node
// CHANGE inbox: <project-root>/backlog/changes.md, one table row per change requested to a document someone else owns.
//   node changes.mjs <root> [list]                     open changes grouped by owner, with ONE batched dispatch per owner
//   node changes.mjs <root> add <file§section> "<change>" [--from TASK-x] [--owner <agent>]
//   node changes.mjs <root> done <id> [<id> ...]       close changes (CH-n)
// Agents may append a row by hand instead (in the main checkout, never a worktree copy):
//   | - | - | <file>§<section> | <change> | <task-id> | open |
// A "-" id is numbered and a "-" owner inferred from the path on the next add/done. list never writes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentType, help } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const flag = (k) => (args.includes(k) ? args.splice(args.indexOf(k), 2)[1] : undefined);
const from = flag("--from");
const ownerArg = flag("--owner");
const [rootArg, cmd = "list", ...rest] = args;
if (!rootArg) (console.error("usage: changes.mjs <root> [list | add <file§section> <change> | done <id>...]  (--help)"), process.exit(1));
const root = resolve(rootArg);
const file = join(root, "backlog", "changes.md");
const HEAD = [
  "# CHANGE inbox",
  "",
  "Agents append requested changes to documents they don't own. The lead sends each owner's open rows in ONE batched cheap run (`changes.mjs list`).",
  "",
  "| id | owner | target | change | from | status |",
  "|---|---|---|---|---|---|",
];
const OWNERS = [
  [/docs\/0?[26]-|requirements|delivery-plan/i, "product-manager"],
  [/docs\/0?3-|docs\/design\//i, "design-lead"],
  [/docs\/0?[45]-|docs\/tech\//i, "tech-lead"],
  [/docs\/content\//i, "content-strategist"],
  [/docs\/discovery\//i, "discovery-analyst"],
  [/docs\/0?1-|brief/i, "lead"],
];
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, "|"));

const rows = (existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/) : [])
  .filter((l) => l.trim().startsWith("|") && !/^\|\s*:?-{3}/.test(l.trim()) && !/^\|\s*id\s*\|/i.test(l.trim()))
  .map(cells)
  .map(([id, owner, target, change, src, status]) => ({ id, owner, target, change, from: src, status: status || "open" }));
const normalize = () => {
  let n = Math.max(0, ...rows.map((r) => Number(/^CH-(\d+)$/.exec(r.id)?.[1] ?? 0)));
  const seen = new Set();
  for (const r of rows) {
    // An agent that typed its own id can collide with one numbered meanwhile: the later row gets a new id.
    if (!/^CH-\d+$/.test(r.id) || seen.has(r.id)) r.id = `CH-${++n}`;
    seen.add(r.id);
    if (!r.owner || r.owner === "-") r.owner = OWNERS.find(([re]) => re.test(r.target ?? ""))?.[1] ?? "lead";
    r.owner = r.owner.replace(/^@/, "");
  }
};
const save = () => {
  mkdirSync(dirname(file), { recursive: true });
  const body = rows.map((r) => `| ${[r.id, r.owner, r.target, r.change, r.from || "-", r.status].map(esc).join(" | ")} |`);
  writeFileSync(file, [...HEAD, ...body, ""].join("\n"));
};

if (cmd === "add") {
  const [target, ...words] = rest;
  if (!target || !words.length) (console.error('usage: add <file§section> "<change>" [--from TASK-x] [--owner agent]'), process.exit(1));
  rows.push({ id: "-", owner: ownerArg ?? "-", target, change: words.join(" "), from, status: "open" });
  normalize();
  save();
  const r = rows.at(-1);
  console.log(`${r.id} @${r.owner} ${r.target}: ${r.change}`);
} else if (cmd === "done") {
  normalize();
  const ids = rest.map((s) => s.toUpperCase());
  const hit = rows.filter((r) => ids.includes(r.id.toUpperCase()));
  hit.forEach((r) => (r.status = "done"));
  save();
  const missing = ids.filter((i) => !hit.some((r) => r.id.toUpperCase() === i));
  console.log(`closed ${hit.map((r) => r.id).join(" ") || "none"}${missing.length ? ` | unknown: ${missing.join(" ")}` : ""}`);
  process.exit(missing.length ? 1 : 0);
} else if (cmd === "list") {
  if (!existsSync(file)) (console.log(`no inbox yet (${file})`), process.exit(0));
  normalize(); // in memory only: numbering follows file order, so the next add/done assigns the same ids
  const open = rows.filter((r) => r.status !== "done");
  const by = Map.groupBy(open, (r) => r.owner);
  console.log(`open changes ${open.length} (${by.size} owner${by.size === 1 ? "" : "s"}), done ${rows.length - open.length}`);
  const script = join(dirname(fileURLToPath(import.meta.url)), "changes.mjs");
  for (const [owner, rs] of by) {
    console.log(`@${owner} (${rs.length}):`);
    rs.forEach((r) => console.log(`  ${r.id} ${r.target}: ${r.change}${r.from && r.from !== "-" ? ` (from ${r.from})` : ""}`));
    const ids = rs.map((r) => r.id).join(" ");
    if (owner === "lead") console.log("  → yours (the brief)");
    else
      console.log(
        `  → Agent(subagent_type: "${agentType(root, owner)}", model: "sonnet", prompt: "Apply CHANGEs ${ids} from backlog/changes.md. Project root ${root}. Edit only the named sections and their slices; bump version and change log; commit; then run node ${script} ${root} done ${ids}.")`,
      );
  }
} else {
  console.error(`unknown command ${cmd} (list | add | done)`);
  process.exit(1);
}
