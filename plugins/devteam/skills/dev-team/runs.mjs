#!/usr/bin/env node
// Run log: <project-root>/.devteam/runs.json (self-gitignored), so "continue X" can resume agents after a crash.
//   node runs.mjs <root> start <task> <agent-type> [agent=<id>] [model=..] [worktree=..] [branch=..]
//        On a task with an open run it updates that run instead, e.g. agent=<id> once known, or
//        status=limit resume=<HH:MM> after a usage-limit (429) failure.
//   node runs.mjs <root> end <task> [status=done|failed|blocked] [k=v ...]
//   node runs.mjs <root> list [--all]      open runs (running|limit) with the resume step; --all: every run
// list fills in a missing branch/worktree from an agent/<task>-* branch.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { OPEN, devteam, git, help, lines, loadRuns, nextTime, runsFile, worktrees } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const [rootArg, cmd = "list", ...rest] = args.filter((a) => a !== "--all");
if (!rootArg) (console.error("usage: runs.mjs <root> start|end|list ...  (--help)"), process.exit(1));
const root = resolve(rootArg);
const file = runsFile(root);
const runs = loadRuns(root);
const now = new Date();
const kv = (pairs) => Object.fromEntries(pairs.filter((p) => p.includes("=")).map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));
const save = () => {
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(join(dirname(file), ".gitignore"))) writeFileSync(join(dirname(file), ".gitignore"), "*\n");
  writeFileSync(file, JSON.stringify({ runs }, null, 2) + "\n");
};
const openRun = (task) => runs.findLast((r) => r.task.toLowerCase() === String(task).toLowerCase() && OPEN.includes(r.status));
const time = (iso) => (iso ? new Date(iso).toTimeString().slice(0, 5) : "-");
const age = (iso) => {
  const m = Math.round((now - new Date(iso)) / 60000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
};

if (cmd === "start") {
  const [task, type, ...pairs] = rest;
  if (!task) (console.error("usage: start <task> <agent-type> [k=v ...]"), process.exit(1));
  const set = kv(type?.includes("=") ? [type, ...pairs] : pairs);
  if (set.resume) set.resume = nextTime(set.resume, now);
  let r = openRun(task);
  if (r) Object.assign(r, set);
  else runs.push((r = { task, agent: "", type: type?.includes("=") ? "" : (type ?? "").replace(/^devteam:/, ""), model: "default", worktree: "", branch: "", started: now.toISOString(), status: "running", ...set }));
  save();
  console.log(`${r.task} ${r.type} ${r.status}${r.agent ? ` agent ${r.agent}` : ""}${r.resume ? ` resume ${time(r.resume)}` : ""}`);
} else if (cmd === "end") {
  const [task, ...pairs] = rest;
  const r = openRun(task);
  if (!r) (console.error(`no open run for ${task}`), process.exit(1));
  Object.assign(r, { status: "done", ...kv(pairs), ended: now.toISOString() });
  delete r.resume;
  save();
  console.log(`${r.task} ${r.status} after ${age(r.started)}`);
} else if (cmd === "list") {
  const all = args.includes("--all");
  const shown = all ? runs : runs.filter((r) => OPEN.includes(r.status));
  if (!shown.length) (console.log(existsSync(file) ? "no open runs" : `no runs logged (${file})`), process.exit(0));
  const { control, mode } = devteam(root);
  const branches = lines(git(root, "branch", "--list", "agent/*", "--format=%(refname:short)").out);
  const wts = worktrees(root);
  for (const r of shown) {
    r.branch ||= branches.find((b) => b.toLowerCase().startsWith(`agent/${r.task.toLowerCase()}-`)) ?? "";
    r.worktree ||= wts.find((w) => w.branch === r.branch)?.path ?? "";
    const wip = r.branch ? Number(git(root, "rev-list", "--count", `${devteam(root).base}..${r.branch}`).out || 0) : 0;
    const state = r.status === "limit" ? `limit, resume ${time(r.resume)}` : OPEN.includes(r.status) ? `running ${age(r.started)}` : `${r.status} ${time(r.ended)}`;
    console.log(`${r.task}  ${r.type} (${r.model})  ${state}  agent ${r.agent || "?"}  ${r.branch || "no branch"}${r.branch ? ` (${wip} commit${wip === 1 ? "" : "s"})` : ""}${r.worktree ? ` @ ${r.worktree}` : ""}`);
    if (!OPEN.includes(r.status)) continue;
    const when = r.status === "limit" ? `at ${time(r.resume)}, once: ` : "";
    const where = r.worktree ? ` Resume in ${r.worktree} on ${r.branch}.` : r.branch ? ` Resume on ${r.branch}.` : "";
    const iso = r.worktree ? "" : `isolation: "worktree", `;
    console.log(`  resume ${when}SendMessage(${r.agent || "<agent id>"}, "continue from where you stopped"); agent gone → Agent(subagent_type: "devteam:${r.type}", ${iso}prompt: "Task ${r.task}. Project root ${root}. Control: ${control}. Mode: ${mode}.${where}")`);
  }
} else {
  console.error(`unknown command ${cmd} (start | end | list)`);
  process.exit(1);
}
