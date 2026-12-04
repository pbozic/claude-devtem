#!/usr/bin/env node
// One compact digest for "continue X" / after /clear or a crash: replaces running five scripts (≤ ~40 lines).
//   node resume.mjs <project-root> [--limit N]
// Sections: project (profile, mode incl. a due schedule switch, control, tracker), red base, open runs with
// their resume step, awaiting review (the unreviewed backlog), next dispatches (next.mjs, top N, default 3),
// backlog health (counts, errors; warnings only counted), review panel per In Review task, CHANGE inbox per owner,
// stale knowledge, token use.
// Drill down only when a line asks for it: next.mjs, backlog.mjs, runs.mjs list, changes.mjs list, knowledge.mjs.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { decisions, devteam, help, loadBacklog, projectAt, reviewState, skillDir, staleKnowledge } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const root = resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--limit") ?? process.cwd());
const limit = args.includes("--limit") ? args[args.indexOf("--limit") + 1] : "3";
const run = (script, ...a) => {
  const r = spawnSync(process.execPath, [join(skillDir, script), ...a], { encoding: "utf8", maxBuffer: 32 << 20 });
  return `${r.stdout ?? ""}${r.stderr ?? ""}`.split(/\r?\n/).filter(Boolean);
};
const dt = devteam(root);
const proj = projectAt(root);
const out = [];
const mode = proj ? run("projects.mjs", "mode", proj.slug)[0] : `${dt.mode} (not registered: projects.mjs add)`;
out.push(`project  ${proj?.slug ?? root} | profile ${dt.profile} | mode ${mode} | control ${dt.control} | tracker ${dt.tracker ?? "local"} | review ${dt.review ?? "local"}${dt.team ? " | TEAM" : ""}`);
// Team mode: pick up PRs merged on GitHub (UI or gh) first, so everything below reads the current base.
if (dt.team) {
  for (const l of run("pr.mjs", "sync", root)) out.push(`github   ${l}`);
  const mates = run("pr.mjs", "team", root);
  if (mates[0] && !/^no open/.test(mates[0])) out.push(`teammates ${mates.length} open PR(s) → pr.mjs team <root> (overlaps are flagged at pr.mjs open)`);
}
const red = join(root, ".devteam", "red.json");
if (existsSync(red)) {
  const r = JSON.parse(readFileSync(red, "utf8"));
  out.push(`RED BASE since ${r.task} (${r.at}): fix first, then merge.mjs <root> --recheck`);
}
const runs = run("runs.mjs", root, "list");
if (!/^no (open )?runs/.test(runs[0] ?? "")) out.push("open runs (resume these first):", ...runs.map((l) => `  ${l}`));
const next = run("next.mjs", root, "--limit", limit);
out.push(`next     ${next[0] ?? "-"}`, ...next.slice(1).map((l) => `  ${l}`));
const bl = run("backlog.mjs", root);
const errs = bl.filter((l) => l.startsWith("ERROR"));
const warns = bl.filter((l) => l.startsWith("warn"));
out.push(`backlog  ${bl[0] ?? "-"} | ${errs.length} error(s), ${warns.length} warning(s)${errs.length || warns.length ? " → backlog.mjs <root>" : ""}`);
errs.slice(0, 3).forEach((e) => out.push(`  ${e}`));
const inReview = loadBacklog(root)?.tickets.filter((t) => t.status === "review") ?? [];
for (const t of inReview) {
  const st = reviewState(root, t.id);
  const v = st ? st.lenses.map((l) => `${l.lens} ${l.verdict}${l.findings.length ? `(${l.findings.length})` : ""}`).join(", ") : "not reviewed → review-brief.mjs <root> " + t.id;
  out.push(`review   ${t.id} ${st?.approved ? "APPROVED → brief/merge" : `round ${st?.round ?? 0}: ${v}`}`);
}
const ch = run("changes.mjs", root, "list");
if (ch[0] && !/^no inbox|open changes 0/.test(ch[0])) out.push(`changes  ${ch[0]} → changes.mjs <root> list`);
const proposed = decisions(root).filter((d) => d.status === "proposed");
if (proposed.length) out.push(`decide   ${proposed.length} proposed decision(s) for the user: ${proposed.map((d) => `${d.id} ${d.title}`).join("; ")} → decisions.mjs accept|reject <root> <id>`);
const due = decisions(root).filter((d) => d.reviewDue);
if (due.length) out.push(`revisit  ${due.length} decision(s) accepted 30+ days ago: ${due.map((d) => d.id).join(", ")}: ask the user "still right?" → decisions.mjs reviewed <root> <ids>, or a superseding record`);
// Ownership: understanding coverage, debt, and the opt-in rituals (reference/ownership.md).
const cov = run("own.mjs", "coverage", root);
if (cov[0] && !/ (\d+)\/\1 modules/.test(cov[0])) out.push(`own      ${cov[0]} → own.mjs coverage <root> (tour, quiz, or take a task yourself)`);
const debt = run("own.mjs", "debt", root);
if (debt[0] && !/: 0 item/.test(debt[0])) out.push(`debt     ${debt[0].replace(/^debt: /, "")} → own.mjs debt <root>`);
if (/^on/i.test(dt["weekly read"] ?? "")) {
  const w = run("own.mjs", "weekly", root);
  if (w[0]?.startsWith("weekly read:")) out.push(`weekly   ${w[0].replace(/^weekly read: /, "read due: ")} → own.mjs weekly <root>`);
}
const ownState = join(root, ".devteam", "own.json");
const lastAudit = existsSync(ownState) ? JSON.parse(readFileSync(ownState, "utf8")).lastAudit : null;
if (!lastAudit || (Date.now() - new Date(lastAudit)) / 864e5 > 30) out.push(`audit    monthly simplification pass due → own.mjs audit <root> (one tech-lead dispatch)`);
const stale = staleKnowledge(root);
if (stale.length) out.push(`knowledge ${stale.length} stale section(s) → knowledge.mjs <root>`);
const cost = run("runs.mjs", root, "cost");
if (cost[0]?.startsWith("total")) out.push(`tokens   ${cost[0].slice(9)} | ${cost[1]?.slice(9) ?? ""}`);
console.log(out.join("\n"));
