#!/usr/bin/env node
// Ready tasks with their exact dispatch: agent type, model, isolation and the short prompt.
//   node next.mjs <project-root> [--limit N] [--mode lean|full] [--control auto|review|pair]
// Ready = backlog.mjs --ready, minus tasks already in flight (an open run in .devteam/runs.json, or an
// existing agent/<id>-* branch: resume those, never dispatch twice).
// Order: priority, then the longest chain of open work the task unblocks (every ready task is in wave 1).
// Mode: CLAUDE.md "Mode:", overridden by an active registry schedule (projects.mjs lean_after/full_until).
// --limit defaults to the free parallel slots: lean 2, full 5, minus open runs.
// Models: risk:high → agent default (opus for code), never smaller; label trivial → haiku; image → haiku;
// est:XS code at risk:low → sonnet; other code → agent default (opus); qa/design/content/planning → agent
// default (sonnet) in lean, opus in full.
// Risk (label risk:low|med|high, else suggested from the text): high forces Control review (never auto) and
// "Plan first" (the agent replies STATUS: plan and waits) unless the task has the label plan:ok.
// Profile (CLAUDE.md "Profile:", default site): adds "Skills: …" per agent and kind; warns on agents outside it.
// Bundles (CLAUDE.md "- Bundle: off" disables): small related ready tasks of one agent (each XS/S, not risk:high, same
// story or overlapping files, ≤3 tasks and ≤4 points: XS 1, S 2) go to ONE agent on ONE branch: it reads the
// project once, and the panel reviews the bundle once. A bundle takes one slot.
// Overlap: a task whose files (packet "Touches:", else the code paths among its references) overlap work in flight
// (open agent branches' actual changes) or another dispatched task waits ("after TASK-x"): no merge-conflict rework.
// Batch: the listing is one batch. Drive it to awaiting-you/merged, then a fresh coordinator session ("continue").
// Review cap: when tasks In Review (waiting for the human) reach the cap (lean 3, full 6), feature work
// (design/image/fe/be/app/3d) is held; only qa, bug, tech and knowledge work is listed. Understand before building more.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { POINTS, worktrees, agentType, decisionsFor, rulesFor, OPEN, REVIEW_CAP, analyze, devteam, frontmatter, git, help, lines, loadBacklog, loadProfile, loadRuns, modeNow, projectAt, riskOf, skillsFor } from "./lib.mjs";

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
const profile = loadProfile(dt.profile);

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

const CODERS = ["frontend-dev", "backend-dev", "tech-lead", "engineer", "3d-artist"];
const IMPL = [...CODERS, "ui-designer"];
const PLANNERS = ["product-manager", "design-lead", "content-strategist", "discovery-analyst"];
const agentDefault = (owner) => {
  const f = join(skill, "..", "..", "agents", `${owner}.md`);
  return existsSync(f) ? frontmatter(readFileSync(f, "utf8")).o.model : "?";
};
function model(t) {
  const risk = riskOf(t);
  if (risk === "high") return [mode === "full" && !CODERS.includes(t.owner) ? "opus" : null, "risk:high"];
  if (t.labels.includes("trivial")) return ["haiku", "trivial"];
  if (t.owner === "image-generator") return ["haiku", "image"];
  if (CODERS.includes(t.owner)) return t.estimate === "XS" && risk === "low" ? ["sonnet", "est:XS"] : [null, `est:${t.estimate ?? "?"} risk:${risk}`];
  return mode === "full" ? ["opus", "full mode"] : [null, "lean"];
}
function dispatch(ts, m) {
  const [t] = ts;
  const impl = IMPL.includes(t.owner) && t.kind !== "qa";
  const RANK = ["low", "med", "high"];
  const risk = RANK[Math.max(...ts.map((x) => RANK.indexOf(riskOf(x))))];
  const ctl = risk === "high" && control === "auto" ? "review" : control;
  const skills = [...new Set(ts.flatMap((x) => skillsFor(profile, x.owner, x.kind)))];
  const ids = ts.map((x) => x.id);
  let p = ts.length > 1
    ? `Tasks ${ids.join(", ")} (one bundle: one branch agent/${t.id.toLowerCase()}-<slug>, one worktree; do them in this order, commit each as '<task-id>: ...', write the same Branch: and Tour: lines on every task file, move each to In Review, one report with TASK: ${ids.join("+")}). Project root ${root}.`
    : `Task ${t.id}. Project root ${root}.`;
  if (impl) p += ` Control: ${ctl}.`;
  p += ` Mode: ${mode}. Risk: ${risk}.`;
  if (impl && risk === "high" && !t.labels.includes("plan:ok")) p += " Plan first.";
  p += ` Skills: ${skills.join(", ") || "none"}. Kit: ${skill}.`;
  const rules = rulesFor(root, t.owner);
  if (rules) p += ` Project rules: ${rules.replace(/"/g, "'")}`;
  const linked = [...new Map(ts.flatMap((x) => [...decisionsFor(root, [], x.id), ...(x.parent ? decisionsFor(root, [], x.parent) : [])]).map((d) => [d.id, d])).values()];
  if (linked.length) p += ` Decisions: ${linked.map((d) => d.id).join(", ")}.`;
  // Figma frames named in the packet: the agent looks at exactly these (via MCP or the cached picture + spec).
  const frames = [...new Set(ts.flatMap((x) => x.figma))];
  if (frames.length) p += ` Figma (${(dt["figma via"] || "auto").split(/\s/)[0]}): ${frames.join(" ")}.`;
  // Parallel work on the same story or slice: name it, so shared choices become one decision record, not two guesses.
  const sib = backlog.tickets.filter(
    (x) => !ids.includes(x.id) && x.kind && x.kind !== "story" && (x.status === "in-progress" || batch.has(x.id)) && ts.some((y) => (y.parent && x.parent === y.parent) || x.read.some((r) => y.read.includes(r))),
  );
  if (impl && sib.length)
    p += ` Parallel: ${sib.map((x) => `${x.id} (@${x.owner})`).join(", ")} on the same story/slice. Before relying on a shared choice (component, token, API shape, helper), check decisions.mjs for and record it as a proposed decision; don't build what they own.`;
  if (PLANNERS.includes(t.owner)) p += ` Validator: ${join(skill, "backlog.mjs")}. Profile: ${profile.name}.`;
  const o = [`subagent_type: "${agentType(root, t.owner)}"`];
  if (m) o.push(`model: "${m}"`);
  if (impl && ctl !== "pair") o.push(`isolation: "worktree"`);
  if (impl && ctl === "pair") o.push("run_in_background: false");
  return `Agent(${o.join(", ")}, prompt: "${p}")`;
}

const slots = (mode === "full" ? 5 : 2) - runs.length;
const limit = Number(opt("--limit") ?? Math.max(slots, 0));
const flying = ready.filter(inFlight);
// Unreviewed backlog: implementer work waiting for the human. At the cap, hold feature work.
const awaiting = backlog.tickets.filter((t) => t.status === "review");
const cap = REVIEW_CAP[mode] ?? 3;
const FEATURE = ["design", "image", "fe", "be", "app", "3d"];
const held = awaiting.length >= cap ? ready.filter((id) => !inFlight(id) && FEATURE.includes(byId.get(id).kind)) : [];
// Human tasks (label human): the user writes them; agents never take them (the panel reviews the user's branch).
const isHuman = (t) => t.labels.includes("human");
// Debt share (CLAUDE.md "- Debt share: 20%"): while done debt work is below the share, debt tasks go first.
const doneWork = backlog.tickets.filter((t) => t.status === "done" && t.kind && t.kind !== "story");
const share = Number(String(dt["debt share"] ?? "20").replace("%", "")) / 100;
const debtBehind = doneWork.filter((t) => t.labels.includes("debt")).length < share * Math.max(doneWork.length, 1);
const todo = ready
  .filter((id) => !inFlight(id) && !held.includes(id) && !isHuman(byId.get(id)))
  .map((id) => byId.get(id))
  .sort(
    (a, b) =>
      (debtBehind ? (b.labels.includes("debt") ? 1 : 0) - (a.labels.includes("debt") ? 1 : 0) : 0) ||
      prio[a.priority] - prio[b.priority] ||
      chain(b.id) - chain(a.id) ||
      a.id.localeCompare(b.id, "en", { numeric: true }),
  );
const yours = backlog.tickets.filter((t) => isHuman(t) && t.status !== "done");
// Hands-on (CLAUDE.md "- Hands-on: 1/10"): below that share of done work written by the user, suggest one.
const [hn, hd] = String(dt["hands-on"] ?? "1/10").split("/").map(Number);
const handsBehind = hd > 0 && doneWork.filter(isHuman).length < (hn / hd) * Math.max(doneWork.length, 1);
const candidate = handsBehind && !yours.length ? todo.find((t) => ["fe", "be", "app", "tech", "bug"].includes(t.kind) && ["S", "M"].includes(t.estimate) && !t.labels.includes("trivial") && riskOf(t) !== "high") : null;

const modeSrc = opt("--mode") ? "--mode" : sched ? `schedule: ${sched.note}` : "CLAUDE.md";
console.log(
  `mode ${mode} (${modeSrc}) | control ${control} | slots ${Math.max(slots, 0)} free (${runs.length} running) | ready ${todo.length}${flying.length ? ` + ${flying.length} in flight` : ""}`,
);
if (sched?.due) console.log(`schedule switch due: run projects.mjs mode ${proj.slug} (persists lean), then set "Mode: lean" in CLAUDE.md`);
if (awaiting.length)
  console.log(
    `awaiting review ${awaiting.length}/${cap}: ${awaiting.map((t) => `${t.id}${riskOf(t) === "high" ? " (HIGH)" : ""}`).join(", ")}${held.length ? ` | HELD ${held.length} feature task(s): review, brief or merge first; spare slots go to qa/bug/tech/knowledge work` : ""}`,
  );
if (errors.length) console.log(`WARNING backlog has ${errors.length} error(s): run backlog.mjs ${root}`);
if (yours.length) console.log(`yours (you write these; agents won't): ${yours.map((t) => `${t.id} ${t.title} [${t.status}]`).join("; ")} → when done: review-brief.mjs <root> <id> <your branch>`);
if (candidate) console.log(`hands-on: you've written under ${hn}/${hd} of the done work. Suggest you take ${candidate.id} "${candidate.title}" yourself: backlog task edit ${candidate.id} -l human (or "coach me on ${candidate.id}")`);
if (debtBehind && todo.some((t) => t.labels.includes("debt"))) console.log(`debt share below ${Math.round(share * 100)}%: debt tasks go first`);
// --- Overlap and bundles ---------------------------------------------------------------------------------
const DOC = /^(docs|backlog)\/|\.md$|^https?:/i;
// A path: drop §section, #anchor and :line suffixes and globs; anything else (prose, YAML markers) is not one.
const norm = (p) => p.replace(/\\/g, "/").replace(/[§#].*$/, "").replace(/:\d+(-\d+)?$/, "").replace(/^\.\//, "").replace(/\/?\*.*$/, "").replace(/\/$/, "");
const isPath = (p) => /^[\w.@-]+(\/[\w.@-]+)*$/.test(p) && /[./]/.test(p) && !DOC.test(p);
const touchesOf = (t) => (t.touches.length ? t.touches.map(norm) : t.read.map(norm).filter(isPath)).filter(Boolean);
const shared = (a, b) => a.filter((x) => b.some((y) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`)));
// Work in flight: what open agent branches actually changed (committed or not), plus in-progress tasks' declared files.
const { base } = dt;
const wts = worktrees(root);
const flyFiles = [
  ...branches.map((b) => {
    const wt = wts.find((w) => w.branch === b);
    const files = [...lines(git(root, "diff", "--name-only", `${base}...${b}`).out), ...(wt ? lines(git(wt.path, "status", "--porcelain").out).map((l) => l.slice(3)) : [])];
    return { id: b.replace(/^agent\//, "").match(/^[a-z]+-[\d.]+/i)?.[0]?.toUpperCase() ?? b, files: files.map(norm) };
  }),
  ...backlog.tickets.filter((x) => x.status === "in-progress").map((x) => ({ id: x.id, files: touchesOf(x) })),
].filter((f) => f.files.length);
const bundling = !/^(off|no)$/i.test(dt.bundle ?? "");
const small = (t) => (POINTS[t.estimate] ?? 3) <= 2;
const canBundle = (t) => bundling && control !== "pair" && IMPL.includes(t.owner) && t.kind !== "qa" && riskOf(t) !== "high" && small(t) && !t.labels.includes("solo");
const groups = [];
const after = [];
for (const t of todo) {
  const tt = touchesOf(t);
  const busy = flyFiles.find((f) => f.id.toLowerCase() !== t.id.toLowerCase() && shared(tt, f.files).length);
  if (busy) {
    after.push(`${t.id} after ${busy.id} (${shared(tt, busy.files).slice(0, 2).join(", ")})`);
    continue;
  }
  const join_ = canBundle(t) && groups.find((g) => g.open && g.owner === t.owner && g.tasks.length < 3 && g.pts + POINTS[t.estimate] <= 4 && (g.tasks.some((x) => x.parent && x.parent === t.parent) || shared(tt, g.files).length));
  if (join_) {
    join_.tasks.push(t);
    join_.pts += POINTS[t.estimate];
    join_.files.push(...tt);
    continue;
  }
  const clash = groups.find((g) => shared(tt, g.files).length);
  if (clash) {
    after.push(`${t.id} after ${clash.tasks[0].id} (${shared(tt, clash.files).slice(0, 2).join(", ")})`);
    continue;
  }
  groups.push({ owner: t.owner, open: canBundle(t), pts: POINTS[t.estimate] ?? 3, files: [...tt], tasks: [t] });
}
const picked = groups.slice(0, limit);
const batch = new Set(picked.flatMap((g) => g.tasks.map((x) => x.id)));
// The bundle's model: the strongest any member needs (default > sonnet > haiku).
const strongest = (ms) => (ms.some((m) => !m[0]) ? ms.find((m) => !m[0]) : ms.find((m) => m[0] === "opus") ?? ms.find((m) => m[0] === "sonnet") ?? ms[0]);
picked.forEach((g, i) => {
  const [m, why] = strongest(g.tasks.map(model));
  const t = g.tasks[0];
  const shown = m ?? `default (${agentDefault(t.owner)})`;
  const head = g.tasks.length > 1 ? `BUNDLE ${g.tasks.map((x) => `${x.id} est:${x.estimate ?? "?"}`).join(" + ")} ${t.kind} @${t.owner}` : `${t.id} [${t.priority || "-"}] ${t.kind} est:${t.estimate ?? "?"} @${t.owner}`;
  console.log(`${i + 1}. ${head} | model ${shown}, ${why} | chain ${Math.max(...g.tasks.map((x) => chain(x.id)))}`);
  for (const x of g.tasks) console.log(`   ${g.tasks.length > 1 ? `${x.id}: ` : ""}${x.title}${profile.agents.includes(x.owner) ? "" : `  (WARNING @${x.owner} is not in profile ${profile.name})`}`);
  console.log(`   ${dispatch(g.tasks, m)}`);
});
const bundled = picked.filter((g) => g.tasks.length > 1);
if (bundled.length) console.log(`bundles: ${bundled.length} agent(s) do ${bundled.reduce((n, g) => n + g.tasks.length, 0)} tasks; runs.mjs start <lead id>; review-brief/merge on any member act on the whole bundle`);
if (after.length) console.log(`waiting on overlap (dispatch next batch): ${after.join("; ")}`);
if (groups.length > limit) console.log(`… ${groups.length - limit} more dispatch(es) (--limit ${groups.length})`);
if (picked.length) console.log("batch: these are this session's work. When they're all awaiting you or merged, end with: \"batch done: /clear, then continue\" (a fresh coordinator re-reads only resume.mjs)");
if (flying.length) console.log(`in flight (resume via runs.mjs list, don't redispatch): ${flying.map((id) => `${id} (${inFlight(id)})`).join(", ")}`);
if (!todo.length && !flying.length) console.log("nothing ready: check backlog.mjs for blocked work");
