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
// Review cap: when tasks In Review (waiting for the human) reach the cap (lean 3, full 6), feature work
// (design/image/fe/be/app/3d) is held; only qa, bug, tech and knowledge work is listed. Understand before building more.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { agentType, decisionsFor, rulesFor, OPEN, REVIEW_CAP, analyze, devteam, frontmatter, git, help, lines, loadBacklog, loadProfile, loadRuns, modeNow, projectAt, riskOf, skillsFor } from "./lib.mjs";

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
function dispatch(t, m) {
  const impl = IMPL.includes(t.owner) && t.kind !== "qa";
  const risk = riskOf(t);
  const ctl = risk === "high" && control === "auto" ? "review" : control;
  const skills = skillsFor(profile, t.owner, t.kind);
  let p = `Task ${t.id}. Project root ${root}.`;
  if (impl) p += ` Control: ${ctl}.`;
  p += ` Mode: ${mode}. Risk: ${risk}.`;
  if (impl && risk === "high" && !t.labels.includes("plan:ok")) p += " Plan first.";
  p += ` Skills: ${skills.join(", ") || "none"}. Kit: ${skill}.`;
  const rules = rulesFor(root, t.owner);
  if (rules) p += ` Project rules: ${rules.replace(/"/g, "'")}`;
  const linked = [...new Map([...decisionsFor(root, [], t.id), ...(t.parent ? decisionsFor(root, [], t.parent) : [])].map((d) => [d.id, d])).values()];
  if (linked.length) p += ` Decisions: ${linked.map((d) => d.id).join(", ")}.`;
  // Figma frames named in the packet: the agent looks at exactly these (via MCP or the cached picture + spec).
  if (t.figma.length) p += ` Figma (${(dt["figma via"] || "auto").split(/\s/)[0]}): ${t.figma.join(" ")}.`;
  // Parallel work on the same story or slice: name it, so shared choices become one decision record, not two guesses.
  const sib = backlog.tickets.filter(
    (x) => x.id !== t.id && x.kind && x.kind !== "story" && (x.status === "in-progress" || batch.has(x.id)) && ((t.parent && x.parent === t.parent) || x.read.some((r) => t.read.includes(r))),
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
  `mode ${mode} (${modeSrc}) | control ${control} | slots ${Math.max(slots, 0)} free (${runs.length} running) | ready ${todo.length}${flying.length ? ` + ${flying.length} in flight` : ""} | showing ${Math.min(limit, todo.length)}`,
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
const batch = new Set(todo.slice(0, limit).map((x) => x.id));
todo.slice(0, limit).forEach((t, i) => {
  const [m, why] = model(t);
  const shown = m ?? `default (${agentDefault(t.owner)})`;
  console.log(`${i + 1}. ${t.id} [${t.priority || "-"}] ${t.kind} est:${t.estimate ?? "?"} @${t.owner} | model ${shown}, ${why} | chain ${chain(t.id)}`);
  console.log(`   ${t.title}${profile.agents.includes(t.owner) ? "" : `  (WARNING @${t.owner} is not in profile ${profile.name})`}`);
  console.log(`   ${dispatch(t, m)}`);
});
if (todo.length > limit) console.log(`… ${todo.length - limit} more (--limit ${todo.length})`);
if (flying.length) console.log(`in flight (resume via runs.mjs list, don't redispatch): ${flying.map((id) => `${id} (${inFlight(id)})`).join(", ")}`);
if (!todo.length && !flying.length) console.log("nothing ready: check backlog.mjs for blocked work");
