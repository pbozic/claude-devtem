#!/usr/bin/env node
// Ownership: keep the human able to program and to explain the system, and drive debt down.
//   node own.mjs coverage <root>                   per module: changed since you last wrote/toured/quizzed/read it?
//   node own.mjs mark <root> <wrote|toured|quizzed|read> <TASK-x|path…>   record a human touch (the playbook calls it)
//   node own.mjs weekly <root>                     the week's most important change to read raw (opt-in: "- Weekly read: on")
//   node own.mjs debt <root> [--write]             the debt ledger: deliberate shortcuts (ponytail:), FIXME/HACK/TODO,
//        review nits and unknowns left on merged work, overdue decisions, stale knowledge, modules nobody human knows.
//        Ranked; numbered for `task`. --write also writes docs/code/DEBT.md
//   node own.mjs task <root> <n…> [--human]        turn ledger items into Backlog tasks (label debt; --human: you write it)
//   node own.mjs audit <root>                      the monthly simplification pass: one tech-lead dispatch line
// Understanding is tracked in .devteam/understanding.jsonl (local: it's about you). Modules = the first two path
// segments of tracked code files (src/api, app/checkout, …).
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { agentType, decisions, devteam, git, help, lines, loadBacklog, loadProfile, reviewDir, reviewState, sh, skillDir, staleKnowledge } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const [cmd, rootArg, ...rest] = args.filter((a) => !a.startsWith("--"));
const fail = (m) => (console.error(m), process.exit(1));
if (!cmd || !rootArg) fail("usage: own.mjs coverage|mark|weekly|debt|task|audit <root> …   (--help)");
const root = resolve(rootArg);
const dev = join(root, ".devteam");
const evFile = join(dev, "understanding.jsonl");
const stateFile = join(dev, "own.json");
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
const save = () => (mkdirSync(dev, { recursive: true }), writeFileSync(stateFile, JSON.stringify(state, null, 1)));
const NOT_CODE = /^(docs|backlog|\.github|\.claude|\.devteam|design|renders|public|assets|static)\/|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|.*\.md|.*\.(png|jpe?g|svg|webp|gif|ico|lock))$/i;
const days = (iso) => (Date.now() - new Date(iso)) / 864e5;

// Files a task changed: its own commits ("TASK-x: …") and its merge.
const taskFiles = (id) => lines(git(root, "log", "--format=", "--name-only", "-i", "-E", `--grep=(^|Merge |/)${id.replace(/\./g, "\\.")}([^0-9.]|$)`, "--all").out);
const bucket = (f) => {
  const p = f.split("/");
  return p.length > 2 ? `${p[0]}/${p[1]}` : p.length === 2 ? p[0] : "(root)";
};
function modules() {
  const files = lines(git(root, "ls-files").out).filter((f) => !NOT_CODE.test(f));
  const m = new Map();
  for (const f of files) m.set(bucket(f), (m.get(bucket(f)) ?? 0) + 1);
  return [...m].map(([b]) => b);
}
const events = () => (existsSync(evFile) ? readFileSync(evFile, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : []);
function coverage() {
  const ev = events();
  return modules()
    .map((b) => {
      const last = git(root, "log", "-1", "--format=%cI", "--", b).out;
      const touches = ev.filter((e) => e.paths.some((p) => p === b || p.startsWith(`${b}/`) || bucket(p) === b));
      const touch = touches.map((e) => e.at).sort().pop();
      // Commits to the module strictly after the last touch (exact timestamps; git --since is second-granular).
      const dates = lines(git(root, "log", "--format=%cI", "--", b).out).map((d) => new Date(d).getTime());
      const since = touch ? dates.filter((d) => d > new Date(touch).getTime() + 999).length : dates.length;
      return { module: b, lastChange: last, lastTouch: touch ?? "", status: !touch ? "never" : since > 0 ? "stale" : "ok", commitsSince: since };
    })
    .sort((a, b) => ({ never: 0, stale: 1, ok: 2 })[a.status] - ({ never: 0, stale: 1, ok: 2 })[b.status] || b.commitsSince - a.commitsSince);
}

if (cmd === "coverage") {
  const c = coverage();
  const bad = c.filter((x) => x.status !== "ok");
  console.log(`understanding: ${c.length - bad.length}/${c.length} modules known since their last change`);
  for (const x of bad.slice(0, 12)) console.log(`  ${x.status === "never" ? "never looked" : `${x.commitsSince} change(s) since you looked`}  ${x.module}`);
  if (bad.length) console.log("pay it down: tour the module, quiz on it, or take its next task yourself (label human)");
} else if (cmd === "mark") {
  const kind = rest[0];
  if (!["wrote", "toured", "quizzed", "read"].includes(kind)) fail("kind: wrote | toured | quizzed | read");
  const what = rest.slice(1);
  const paths = what.flatMap((w) => (/^task-[\d.]+$/i.test(w) ? taskFiles(w) : [w])).filter((p) => !NOT_CODE.test(p));
  mkdirSync(dev, { recursive: true });
  appendFileSync(evFile, `${JSON.stringify({ at: new Date().toISOString(), kind, what, paths: [...new Set(paths)] })}\n`);
  if (kind === "read" && what.some((w) => /^task-/i.test(w))) (state.lastWeekly = new Date().toISOString()), save();
  console.log(`marked ${kind}: ${what.join(" ")} (${new Set(paths.map(bucket)).size} module(s))`);
} else if (cmd === "weekly") {
  if (state.lastWeekly && days(state.lastWeekly) < 7 && !args.includes("--force")) {
    console.log(`weekly read done ${Math.floor(days(state.lastWeekly))} day(s) ago; next in ${Math.ceil(7 - days(state.lastWeekly))}`);
    process.exit(0);
  }
  const bk = loadBacklog(root);
  const merges = lines(git(root, "log", "--merges", "--since=8.days", "--format=%H%x09%s").out).map((l) => {
    const [sha, subj] = l.split("\t");
    const id = subj.match(/task-[\d.]+/i)?.[0];
    const t = id && bk?.find(id);
    const stat = lines(git(root, "diff", "--numstat", `${sha}^1`, sha).out).filter((x) => !NOT_CODE.test(x.split("\t")[2] ?? ""));
    const size = stat.reduce((n, x) => n + (Number(x.split("\t")[0]) || 0) + (Number(x.split("\t")[1]) || 0), 0);
    return { sha, subj, t, size, score: ({ high: 3, med: 2, low: 1 })[t?.risk] ?? 1 };
  });
  const pick = merges.filter((m) => m.size > 0 && m.size < 600).sort((a, b) => b.score - a.score || b.size - a.size)[0];
  if (!pick) {
    console.log("no merged change this week to read");
    process.exit(0);
  }
  const id = pick.t?.id ?? pick.subj;
  console.log(`weekly read: ${id} ${pick.t?.title ?? ""} (risk ${pick.t?.risk || "?"}, ${pick.size} changed lines)`);
  console.log(`1. read it cold, ~20 min, no summary: git -C "${root}" show ${pick.sha.slice(0, 10)} -m --first-parent`);
  console.log(`2. write down in 3 lines: what it does, why, what would break it`);
  console.log(`3. "quiz ${id}" (knowledge agent), then: own.mjs mark ${rootArg} read ${pick.t?.id ?? "<paths>"}`);
} else if (cmd === "debt") {
  const items = [];
  // 1. Code markers. ponytail: = a deliberate shortcut with a known ceiling (highest value to settle).
  const grep = lines(git(root, "grep", "-n", "-I", "-w", "-E", "ponytail:|FIXME|HACK|XXX|TODO", "--", ".", ":!docs", ":!backlog", ":!*.md", ":!.github", ":!*lock.json", ":!*lock.yaml", ":!*.lock", ":!*.min.*", ":!*.map").out);
  for (const l of grep) {
    const [f, n, ...txt] = l.split(":");
    const text = txt.join(":").trim().slice(0, 140);
    const kind = /ponytail:/.test(text) ? "shortcut" : /\b(FIXME|HACK|XXX)\b/.test(text) ? "fixme" : "todo";
    items.push({ kind, where: `${f}:${n}`, text, rank: { shortcut: 1, fixme: 2, todo: 6 }[kind] });
  }
  // 2. Review leftovers on merged tasks: unknowns (unverified) and nits.
  const bk = loadBacklog(root);
  for (const t of bk?.tickets.filter((x) => x.status === "done") ?? []) {
    const st = existsSync(reviewDir(root, t.id)) && reviewState(root, t.id);
    for (const f of st ? st.lenses.flatMap((l) => l.findings) : [])
      if (f.sev === "unknown" || f.sev === "minor") items.push({ kind: f.sev === "unknown" ? "unverified" : "nit", where: f.text.match(/^\S+:\d+/)?.[0] ?? t.id, text: `${f.text.replace(/^\S+:\d+\s*[—-]?\s*/, "")} (${t.id}, ${f.lens})`.slice(0, 160), rank: f.sev === "unknown" ? 3 : 5 });
  }
  // 3. Decisions overdue; 4. stale knowledge; 5. modules nobody human knows.
  for (const d of decisions(root)) {
    if (d.reviewDue) items.push({ kind: "decision", where: d.rel, text: `${d.id} accepted ${d.date}: still right?`, rank: 4 });
    if (d.status === "proposed" && days(d.date) > 14) items.push({ kind: "decision", where: d.rel, text: `${d.id} proposed since ${d.date}: decide`, rank: 4 });
  }
  for (const s of staleKnowledge(root)) items.push({ kind: "knowledge", where: `docs/code/${s.doc}`, text: `§${s.section} stale (${s.paths.join(", ") || s.why})`, rank: 4 });
  for (const c of coverage().filter((x) => x.status !== "ok")) items.push({ kind: "understanding", where: c.module, text: c.status === "never" ? "no human has looked at this module" : `${c.commitsSince} change(s) since you last looked`, rank: 3 });
  items.sort((a, b) => a.rank - b.rank);
  state.debt = { at: new Date().toISOString(), items };
  save();
  const by = items.reduce((o, i) => ((o[i.kind] = (o[i.kind] ?? 0) + 1), o), {});
  console.log(`debt: ${items.length} item(s): ${Object.entries(by).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}`);
  items.slice(0, args.includes("--all") ? 999 : 15).forEach((i, n) => console.log(`${n + 1}. [${i.kind}] ${i.where} — ${i.text}`));
  if (items.length > 15 && !args.includes("--all")) console.log(`… ${items.length - 15} more (--all)`);
  if (items.length) console.log("pay down: own.mjs task <root> <n…> [--human] turns items into debt tasks; next.mjs reserves a share of slots for them");
  if (args.includes("--write")) {
    mkdirSync(join(root, "docs", "code"), { recursive: true });
    writeFileSync(join(root, "docs", "code", "DEBT.md"), `# Debt ledger\n\nGenerated by own.mjs debt (${new Date().toISOString().slice(0, 10)}). ${items.length} item(s): ${Object.entries(by).map(([k, v]) => `${v} ${k}`).join(", ")}.\n\n| # | Kind | Where | What |\n|---|---|---|---|\n${items.map((i, n) => `| ${n + 1} | ${i.kind} | \`${i.where}\` | ${i.text.replace(/\|/g, "/")} |`).join("\n")}\n`);
    console.log("wrote docs/code/DEBT.md");
  }
} else if (cmd === "task") {
  const items = state.debt?.items ?? fail("run own.mjs debt first");
  for (const n of rest.map(Number).filter(Boolean)) {
    const i = items[n - 1] ?? fail(`no item ${n}`);
    const title = `Debt: ${i.kind} ${i.where}`.slice(0, 90);
    const labels = ["tech", "debt", "est:S", i.kind === "shortcut" || i.kind === "fixme" ? "risk:med" : "risk:low", ...(args.includes("--human") ? ["human"] : [])];
    const ac = i.kind === "understanding" ? `You can explain ${i.where}: entry points, data flow, invariants (tour + quiz)` : `${i.where}: resolved (${i.text.slice(0, 80)}), behavior unchanged, tests green`;
    const owner = args.includes("--human") ? "you" : loadProfile(devteam(root).profile).kinds?.tech ?? "tech-lead";
    const r = sh("backlog", ["task", "create", title, "-a", `@${owner}`, "-l", labels.join(","), "--ac", ac, "-d", `${i.text} (where: ${i.where})`], { cwd: root });
    console.log(r.ok ? `created: ${r.out.split(/\r?\n/)[0]}` : `failed: ${r.err}`);
  }
} else if (cmd === "audit") {
  state.lastAudit = new Date().toISOString();
  save();
  console.log(
    `Agent(subagent_type: "${agentType(root, "tech-lead")}", prompt: "Simplification audit. Project root ${root}. Kit: ${skillDir}. Skills: ponytail-audit. Read docs/code/CODEMAP.md first. Find what to delete or simplify across the repo (dead code, duplicate helpers, speculative layers, unused deps, over-wide abstractions). Write docs/code/SIMPLIFY.md: a ranked table (what, where, lines removed, risk, how to verify). No code changes. Then run own.mjs debt ${root} --write.")`,
  );
  console.log("then: the user picks items → backlog tasks (label debt; some as human tasks)");
} else fail(`unknown command ${cmd}`);
