#!/usr/bin/env node
// Ready tasks with their exact dispatch: agent type, model, isolation and the short prompt.
//   node next.mjs <project-root> [--limit N] [--mode lean|full] [--control auto|review|pair]
// Ready = backlog.mjs --ready, minus tasks already in flight (an open run in .devteam/runs.json, or an
// existing agent/<id>-* branch: resume those, never dispatch twice).
// Order: priority, then the longest chain of open work the task unblocks (every ready task is in wave 1).
// Mode: CLAUDE.md "Mode:", overridden by an active registry schedule (projects.mjs lean_after/full_until).
// --limit defaults to the free parallel slots: lean 2, full 5, minus open runs.
// Models: label trivial → haiku; image → haiku; est:XS code without risk words → sonnet; other code →
// agent default (opus); qa/design/content/planning → agent default (sonnet) in lean, opus in full.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { OPEN, analyze, devteam, frontmatter, git, help, lines, loadBacklog, loadRuns, modeNow, projectAt } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const root = resolve(args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? process.cwd());
const skill = dirname(fileURLToPath(import.meta.url));
const backlog = loadBacklog(root);
if (!backlog) {
  console.error(`no Backlog.md tracker in ${root}`);
  process.exit(1);
}
const { byId } = backlog;
const { errors, work, ready, prio } = analyze(backlog);
const dt = devteam(root);
const proj = projectAt(root);
const sched = proj && (proj.full_until || proj.lean_after) ? modeNow(proj) : null;
const mode = opt("--mode") ?? sched?.mode ?? dt.mode;
const control = opt("--control") ?? dt.control;

// In flight: open runs and agent/<id>-* branches.
const runs = loadRuns(root).filter((r) => OPEN.includes(r.status));
const branches = lines(git(root, "branch", "--list", "agent/*", "--format=%(refname:short)").out);
const inFlight = (id) => {
  const k = id.toLowerCase();
  const run = runs.find((r) => r.task.toLowerCase() === k);
  return run ? `run ${run.status}` : branches.find((b) => b.toLowerCase().startsWith(`agent/${k}-`));
};

// Longest chain of open work waiting on each task.
const dependents = new Map();
for (const t of work) for (const d of t.blocked_by) dependents.set(d, [...(dependents.get(d) ?? []), t.id]);
const memo = new Map();
const chain = (id) => {
  if (memo.has(id)) return memo.get(id);
  memo.set(id, 0);
  const n = Math.max(0, ...(dependents.get(id) ?? []).map((x) => 1 + chain(x)));
  memo.set(id, n);
  return n;
};

const CODERS = ["frontend-dev", "backend-dev", "tech-lead"];
const IMPL = [...CODERS, "ui-designer"];
const PLANNERS = ["product-manager", "design-lead", "content-strategist", "discovery-analyst"];
const RISK = /auth|login|session|password|payment|stripe|checkout|billing|schema|migration|prisma|\.env|secret|security|rls|polic|privacy|gdpr|upload/i;
const agentDefault = (owner) => {
  const f = join(skill, "..", "..", "agents", `${owner}.md`);
  return existsSync(f) ? frontmatter(readFileSync(f, "utf8")).o.model : "?";
};
function model(t) {
  if (t.labels.includes("trivial")) return ["haiku", "trivial"];
  if (t.owner === "image-generator") return ["haiku", "image"];
  if (CODERS.includes(t.owner)) {
    const risky = RISK.test([t.title, ...t.labels, ...t.read].join(" "));
    return t.estimate === "XS" && !risky ? ["sonnet", "est:XS"] : [null, risky ? "risk words" : `est:${t.estimate ?? "?"}`];
  }
  return mode === "full" ? ["opus", "full mode"] : [null, "lean"];
}
function dispatch(t, m) {
  const impl = IMPL.includes(t.owner) && t.kind !== "qa";
  let p = `Task ${t.id}. Project root ${root}.`;
  if (impl) p += ` Control: ${control}.`;
  p += ` Mode: ${mode}.`;
  if (PLANNERS.includes(t.owner)) p += ` Validator: ${join(skill, "backlog.mjs")}.`;
  const o = [`subagent_type: "devteam:${t.owner}"`];
  if (m) o.push(`model: "${m}"`);
  if (impl && control !== "pair") o.push(`isolation: "worktree"`);
  if (impl && control === "pair") o.push("run_in_background: false");
  return `Agent(${o.join(", ")}, prompt: "${p}")`;
}

const slots = (mode === "full" ? 5 : 2) - runs.length;
const limit = Number(opt("--limit") ?? Math.max(slots, 0));
const flying = ready.filter(inFlight);
const todo = ready
  .filter((id) => !inFlight(id))
  .map((id) => byId.get(id))
  .sort((a, b) => prio[a.priority] - prio[b.priority] || chain(b.id) - chain(a.id) || a.id.localeCompare(b.id, "en", { numeric: true }));

const modeSrc = opt("--mode") ? "--mode" : sched ? `schedule: ${sched.note}` : "CLAUDE.md";
console.log(
  `mode ${mode} (${modeSrc}) | control ${control} | slots ${Math.max(slots, 0)} free (${runs.length} running) | ready ${todo.length}${flying.length ? ` + ${flying.length} in flight` : ""} | showing ${Math.min(limit, todo.length)}`,
);
if (sched?.due) console.log(`schedule switch due: run projects.mjs mode ${proj.slug} (persists lean), then set "Mode: lean" in CLAUDE.md`);
if (errors.length) console.log(`WARNING backlog has ${errors.length} error(s): run backlog.mjs ${root}`);
todo.slice(0, limit).forEach((t, i) => {
  const [m, why] = model(t);
  const shown = m ?? `default (${agentDefault(t.owner)})`;
  console.log(`${i + 1}. ${t.id} [${t.priority || "-"}] ${t.kind} est:${t.estimate ?? "?"} @${t.owner} | model ${shown}, ${why} | chain ${chain(t.id)}`);
  console.log(`   ${t.title}`);
  console.log(`   ${dispatch(t, m)}`);
});
if (todo.length > limit) console.log(`… ${todo.length - limit} more (--limit ${todo.length})`);
if (flying.length) console.log(`in flight (resume via runs.mjs list, don't redispatch): ${flying.map((id) => `${id} (${inFlight(id)})`).join(", ")}`);
if (!todo.length && !flying.length) console.log("nothing ready: check backlog.mjs for blocked work");
