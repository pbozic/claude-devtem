#!/usr/bin/env node
// Decision records (ADRs) in docs/decisions/NNNN-slug.md: architecture, product, design, process, dependency.
//   node decisions.mjs new <root> "<title>" [--kind k] [--task ID] [--applies "glob,glob"] [--supersedes ADR-id] [--confirm "<cmd>"] [--status proposed|accepted]
//   node decisions.mjs list <root> [--status s]           one line each
//   node decisions.mjs for <root> <path…> | --task ID      only the decisions that govern these files/task: one line each
//   node decisions.mjs accept|reject <root> <ADR-id…> [--by "name"]
//   node decisions.mjs supersede <root> <old-id> <new-id>
//   node decisions.mjs check <root> [--run]               missing fields, dangling supersedes, stale proposals, dead globs,
//        missing confirm commands, records due for their 30-day review; --run executes the confirm commands
//   node decisions.mjs reviewed <root> <ADR-id…>           the 30-day look-back: the decision still holds
//   node decisions.mjs index <root>                       writes docs/decisions/README.md (one line per decision)
// Context economy: nobody reads the folder. Agents and reviewers get only the "## Decision" line (1–3 sentences) of
// records whose `applies` globs match the files they touch (or that name their task). Full records are for humans and
// for "explain". A proposed record is accepted by the user (merge.mjs accepts the ones a merged branch added).
// Records are not edited after acceptance: a change of mind is a new record with supersedes: <old id>, and accepting
// it marks the old one "superseded by".
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { decisions, git, help, lines, resolveConfirm, supersedeOld } from "./lib.mjs";

help(import.meta.url);
const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
const vals = new Set(["--kind", "--task", "--applies", "--status", "--by", "--supersedes", "--confirm"].map(opt).filter(Boolean));
const [cmd, rootArg, ...rest] = argv.filter((a) => !a.startsWith("--") && !vals.has(a));
const fail = (m) => (console.error(m), process.exit(1));
if (!cmd || !rootArg) fail("usage: decisions.mjs new|list|for|accept|reject|supersede|check|index <root> …   (--help)");
const root = resolve(rootArg);
const dir = join(root, "docs", "decisions");
const all = decisions(root);
const line = (d) => `${d.id} ${d.status}${d.kind ? ` [${d.kind}]` : ""}: ${d.decision || d.title} (${d.rel})`;
const today = new Date().toISOString().slice(0, 10);
const setField = (d, k, v) => {
  let s = readFileSync(d.file, "utf8");
  const re = new RegExp(`^${k}:.*$`, "m");
  s = re.test(s) ? s.replace(re, `${k}: ${v}`) : s.replace(/^---\r?\n/, `---\n${k}: ${v}\n`);
  writeFileSync(d.file, s);
};
const find = (id) => all.find((d) => d.id.toLowerCase() === String(id).toLowerCase() || d.id.replace(/^ADR-0*/i, "") === String(id).replace(/^ADR-0*/i, "")) ?? fail(`unknown decision ${id}`);

if (cmd === "new") {
  const title = rest.join(" ") || fail('usage: new <root> "<title>"');
  const n = Math.max(0, ...all.map((d) => d.num)) + 1;
  const id = `ADR-${String(n).padStart(4, "0")}`;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${String(n).padStart(4, "0")}-${slug}.md`);
  const applies = (opt("--applies") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  writeFileSync(
    f,
    `---
id: ${id}
title: ${title}
status: ${opt("--status") ?? "proposed"}
date: ${today}
kind: ${opt("--kind") ?? "architecture"}
deciders: ${opt("--status") === "accepted" ? opt("--by") ?? git(root, "config", "user.name").out : "-"}
tasks: [${opt("--task") ?? ""}]
applies: [${applies.map((g) => `"${g}"`).join(", ")}]
supersedes: ${opt("--supersedes") ? find(opt("--supersedes")).id : "-"}
confirm: ${opt("--confirm") ?? "-"}
---

## Decision
<!-- 1–3 sentences, imperative: what we do. This line is all agents see. -->

## Context
<!-- The forces: requirement, constraint, problem. Link docs (file.md§Heading) and tasks. -->

## Alternatives
<!-- Each option considered and why not. -->

## Consequences
<!-- What gets easier, what gets harder, follow-ups, how to revisit. -->

## Confirmation
<!-- How compliance is checked. Best: a command in "confirm:" above (a test, lint rule or grep that fails on a
violation, e.g. "! git grep -nE \"from 'yup'\" -- src/api"). The review gate runs it for every change touching
the "applies" paths, so the decision is enforced by a script, not remembered. Otherwise: what reviewers look for. -->
`,
  );
  console.log(`${id} ${f}`);
} else if (cmd === "list") {
  const st = opt("--status");
  const ds = all.filter((d) => !st || d.status.startsWith(st));
  console.log(ds.map(line).join("\n") || "no decisions");
} else if (cmd === "for") {
  const task = opt("--task");
  const hits = all.filter((d) => /^(accepted|proposed)/.test(d.status) && ((task && d.tasks.map((x) => x.toLowerCase()).includes(task.toLowerCase())) || rest.some((p) => d.match(p))));
  console.log(hits.map(line).join("\n") || "no decisions govern these");
} else if (cmd === "accept" || cmd === "reject") {
  const by = opt("--by") ?? (git(root, "config", "user.name").out || "user");
  for (const id of rest) {
    const d = find(id);
    setField(d, "status", cmd === "accept" ? "accepted" : "rejected");
    setField(d, "deciders", by);
    setField(d, "date", today);
    console.log(`${d.id} ${cmd}ed by ${by}`);
    if (cmd === "accept") for (const old of supersedeOld(d, all)) console.log(`${old} superseded by ${d.id}`);
  }
} else if (cmd === "supersede") {
  const [o, n] = rest.map(find);
  if (!o || !n) fail("usage: supersede <root> <old-id> <new-id>");
  setField(o, "status", `superseded by ${n.id}`);
  console.log(`${o.id} superseded by ${n.id}`);
} else if (cmd === "pr-summary") {
  // CI (team mode): markdown for the job summary: the records this PR adds or changes, so the reviewer sees what
  // approving the PR decides. Usage: decisions.mjs pr-summary . origin/<base>
  const ref = rest[0] ?? "origin/main";
  const touched = lines(git(root, "diff", "--name-only", `${ref}...HEAD`, "--", "docs/decisions").out);
  const ds = all.filter((d) => touched.includes(d.rel));
  console.log(ds.length ? `### Decisions in this PR\n\n${ds.map((d) => `- **${d.id} ${d.title}** (${d.status}${d.supersedes ? `, supersedes ${d.supersedes}` : ""}): ${d.decision} — binding once this PR merges`).join("\n")}` : "No decision records changed in this PR.");
} else if (cmd === "reviewed") {
  // The monthly look-back: the record still holds. (Only this metadata field changes; the decision itself never does.)
  for (const id of rest) setField(find(id), "reviewed", today), console.log(`${find(id).id} reviewed ${today}`);
} else if (cmd === "check") {
  const files = lines(git(root, "ls-files").out);
  const out = [];
  for (const d of all) {
    if (!d.decision) out.push(`ERROR ${d.id}: empty "## Decision"`);
    if (!/^(proposed|accepted|rejected|deprecated|superseded by ADR-\d+)$/.test(d.status)) out.push(`ERROR ${d.id}: status "${d.status}"`);
    const sup = d.status.match(/superseded by (ADR-\d+)/)?.[1];
    if (sup && !all.some((x) => x.id === sup)) out.push(`ERROR ${d.id}: superseded by unknown ${sup}`);
    if (d.status === "proposed" && (Date.now() - new Date(d.date)) / 864e5 > 14) out.push(`warn  ${d.id}: proposed since ${d.date}: accept or reject`);
    for (const g of d.applies) if (!files.some((f) => d.matchOne(g, f))) out.push(`warn  ${d.id}: applies "${g}" matches no tracked file`);
    if (d.status === "accepted" && d.applies.length && !d.confirm) out.push(`info  ${d.id}: no confirm command (only reviewers enforce it)`);
    if (d.status === "accepted" && d.reviewDue) out.push(`info  ${d.id}: accepted ${d.date}, not reviewed since: still right? decisions.mjs reviewed <root> ${d.id} (or supersede it)`);
    // --run: execute the confirm commands of accepted records (a FAIL means the code contradicts the decision).
    if (argv.includes("--run") && d.status === "accepted" && d.confirm) {
      const r = spawnSync(process.execPath, [join(import.meta.dirname, "quiet.mjs"), "--tail", "10", "--cwd", root, "--", resolveConfirm(d.confirm)], { encoding: "utf8" });
      if (r.status !== 0) out.push(`ERROR ${d.id}: violated: ${`${r.stdout}${r.stderr}`.trim().split(/\r?\n/).slice(0, 6).join(" | ")}`);
    }
  }
  console.log(out.join("\n") || `${all.length} decision(s) ok`);
  process.exit(out.some((l) => l.startsWith("ERROR")) ? 1 : 0);
} else if (cmd === "index") {
  mkdirSync(dir, { recursive: true });
  const rows = all.map((d) => `| [${d.id}](${d.rel.replace(/^docs\/decisions\//, "")}) | ${d.title} | ${d.status} | ${d.kind} | ${d.date} |`);
  writeFileSync(join(dir, "README.md"), `# Decisions\n\nGenerated by decisions.mjs index. One file per decision; agents see only the Decision line of the records that govern their files.\n\n| ID | Title | Status | Kind | Date |\n|---|---|---|---|---|\n${rows.join("\n")}\n`);
  console.log(`wrote docs/decisions/README.md (${all.length})`);
} else fail(`unknown command ${cmd}`);
