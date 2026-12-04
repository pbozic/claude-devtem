#!/usr/bin/env node
// Semantic review brief: the human-facing interface for one change (decision-first, 2–3 minute read).
//   node brief.mjs <project-root> <task-id> [branch] [--range <base>..<head>] [--print]
// Writes docs/briefs/<task-id>.md with every mechanical part filled from git and the task:
//   base/head shas, risk, scope (behavioral files and lines, lockfiles/generated excluded), acceptance criteria,
//   the implementer's Tour line (## Packet "Tour:"), and per-file changed line ranges at the head sha
//   ("minimum source" candidates, biggest first).
// The meaning (TL;DR, decisions, before/after contracts, flow, failure modes, evidence, rollback) is filled by
// the read-only knowledge agent: the script prints its Agent(...) line. risk:low → no agent: the mechanical
// brief is enough (batch them in the status report). risk:med → sonnet. risk:high → default model (opus).
// Works before the merge (task branch, its worktree's uncommitted changes are NOT included: commit first) and
// after it (finds "Merge <task-id>:" on the base and uses its two parents). --range overrides both.
// --print writes nothing and prints the brief instead.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { agentType, decisions, decisionsFor, branchName, devteam, git, help, lines, loadBacklog, riskOf } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const pos = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--range"));
const [rootArg, id, branchArg] = pos;
const fail = (m) => (console.error(m), process.exit(1));
if (!rootArg || !id) fail("usage: brief.mjs <project-root> <task-id> [branch] [--range a..b] [--print]   (--help)");
const root = resolve(rootArg);
const t = loadBacklog(root)?.find(id) ?? fail(`unknown task ${id} in ${root}`);
const { base } = devteam(root);
const short = (r) => git(root, "rev-parse", "--short=10", r).out;

// Resolve base..head.
let from, to, where;
if (opt("--range")) {
  [from, to] = opt("--range").split("..");
  where = `range ${opt("--range")}`;
} else {
  const b = branchArg ?? t.branch;
  const br = b && branchName(root, b);
  if (br) {
    from = git(root, "merge-base", base, br).out;
    to = br;
    where = `branch ${br}`;
  } else {
    const idRe = t.id.replace(/\./g, "\\.");
    const m = lines(git(root, "log", "-1", "--format=%H", "-E", `--grep=^Merge ${idRe}:`, base).out)[0];
    if (!m) fail(`${t.id}: no branch and no "Merge ${t.id}:" commit on ${base}; pass --range`);
    from = git(root, "merge-base", `${m}^1`, `${m}^2`).out; // where the branch started, not the base's later state
    to = `${m}^2`;
    where = `merged in ${m.slice(0, 10)}`;
  }
}
const A = short(from);
const B = short(to);
if (!A || !B) fail(`cannot resolve ${from}..${to}`);

// Scope and per-file hunks at the head.
// Not behavioral: tracker bookkeeping, briefs, lockfiles, generated/vendored output, snapshots and maps.
const GEN = /^(backlog|docs\/briefs)\/|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|Podfile\.lock|composer\.lock)$|(^|\/)(dist|build|generated|__generated__|vendor)\/|\.(min\.js|map|snap)$/i;
const stat = lines(git(root, "diff", "--numstat", `${A}..${B}`).out).map((l) => {
  const [a, d, ...p] = l.split("\t");
  return { path: p.join("\t"), add: a === "-" ? 0 : +a, del: d === "-" ? 0 : +d, bin: a === "-" };
});
const behav = stat.filter((f) => !GEN.test(f.path) && !f.bin);
const total = behav.reduce((n, f) => n + f.add + f.del, 0);
const ranges = (path) => {
  const out = [];
  for (const l of lines(git(root, "diff", "-U0", `${A}..${B}`, "--", path).out)) {
    const m = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (!m) continue;
    const s = +m[1];
    const n = m[2] === undefined ? 1 : +m[2];
    if (n) out.push(n === 1 ? `${s}` : `${s}-${s + n - 1}`);
  }
  return out;
};
const ranked = behav.sort((x, y) => y.add + y.del - (x.add + x.del));
const src = ranked.slice(0, 8).map((f) => {
  const r = ranges(f.path);
  const at = r.length ? `:${r.slice(0, 4).join(",")}${r.length > 4 ? ",…" : ""}` : "";
  return `- \`${f.path}${at}\`${r.length ? "" : " (deletions only)"} @ ${B} (+${f.add} -${f.del}) — <!-- why it matters -->`;
});
const risk = riskOf(t);
const tour = t.tour ?? "";
const ac = t.acs.map((a) => `- [ ] ${a}`).join("\n") || "- (none in the task)";
const lite = risk === "low";
// Decision records: added/changed by this change (decided at acceptance), and those in force for its files.
const allAdr = decisions(root);
const adrs = allAdr.filter((d) => stat.some((f) => f.path === d.rel));
const inForce = decisionsFor(root, behav.map((f) => f.path), t.id).filter((d) => !adrs.includes(d) && !adrs.some((x) => x.id === d.id));

const doc = `---
doc_id: brief-${t.id}
title: "Change: ${t.title.replace(/"/g, "'")}"
task: ${t.id}
base: ${A}
head: ${B}
risk: ${risk}
status: ${lite ? "Generated" : "Draft — knowledge agent to fill"}
---

# Change: ${t.title}
Base/head: \`${A}..${B}\` (${where}) · Risk: **${risk}**${t.risk ? "" : " (suggested, no label)"} · Kind: ${t.kind} est:${t.estimate ?? "?"}
Scope: ${behav.length} behavioral file(s), ${total} changed lines${stat.length > behav.length ? ` (+${stat.length - behav.length} lockfile/generated/binary)` : ""}${total > 400 || behav.length > 8 ? " — **over the ~400 lines / 8 files threshold**" : ""}

## TL;DR
<!-- What changed, why, user-visible impact. Max three sentences. -->

## Decisions requiring attention
${adrs.length ? `${adrs.map((d) => `- **${d.id} ${d.title}** (${d.status}, ${d.rel}): ${d.decision || "<!-- draft -->"}`).join("\n")}\n<!-- Accepting this change accepts these records (merge.mjs). Add unrecorded decisions below. -->` : "<!-- Decision, rationale, alternative, consequence, approval status. \"None\" is a valid answer. An unrecorded architectural choice → note it: it needs a decision record. -->"}
${inForce.length ? `\nIn force for the touched files (the change must agree): ${inForce.map((d) => d.id).join(", ")}\n` : ""}
## Behavior and contracts
- Before: <!-- -->
- After: <!-- -->
- Invariants / API / schema changes: <!-- or none -->
${lite ? "" : `
## Execution flow
<!-- Small Mermaid diagram (entry → … → persistence/response) when it helps; else a short sequence. -->

## Failure modes
<!-- Failure, handling, remaining risk. -->
`}
## Acceptance criteria
${ac}

## Evidence
<!-- Check, command → exit code, actual result. Independent review verdict and resolution. Skipped checks and why. -->

## Minimum source to inspect
${tour ? `Implementer tour: ${tour}\n\n` : ""}${src.join("\n") || "- (no behavioral source changes)"}

## Open issues
<!-- Unknowns, skipped checks, blockers, rollback considerations. -->
`;

if (args.includes("--print")) {
  console.log(doc);
  process.exit(0);
}
const out = join(root, "docs", "briefs", `${t.id}.md`);
mkdirSync(join(root, "docs", "briefs"), { recursive: true });
if (existsSync(out) && !args.includes("--force")) fail(`${relative(root, out)} exists (--force to regenerate the skeleton; the knowledge agent's text would be lost)`);
writeFileSync(out, doc);
console.log(`brief    ${relative(root, out).replace(/\\/g, "/")} (${A}..${B}, risk ${risk}, ${behav.length} files, ${total} lines)`);
if (lite) console.log("agent    none: risk:low, the mechanical brief is enough. Fill TL;DR yourself in one line, or batch low-risk briefs in the status report.");
else {
  const model = risk === "high" ? "" : `model: "sonnet", `;
  console.log(
    `agent    Agent(subagent_type: "${agentType(root, "knowledge-agent")}", ${model}prompt: "Brief ${t.id}. Project root ${root}. File docs/briefs/${t.id}.md. Diff: git diff ${A}..${B}. Fill every <!-- --> from the source and diff; verify, don't trust reports.")`,
  );
}
