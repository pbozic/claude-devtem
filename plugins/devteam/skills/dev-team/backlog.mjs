#!/usr/bin/env node
// Dependency-graph validator and reporter for a Backlog.md tracker (backlog/tasks, backlog/completed, backlog/milestones).
//   node backlog.mjs [project-root]           validate + waves + ready list; exit 1 on errors
//   node backlog.mjs [project-root] --ready   ids that can start now, one per line
//   node backlog.mjs [project-root] --status  also write docs/90-status-report.md, 91-traceability-matrix.md, 92-dependency-graph.md
//
// Conventions on top of Backlog.md fields (labels/references/body survive Backlog.md edits; custom frontmatter does not):
//   assignee  @<agent>                      owner
//   labels    story | design | image | fe | be | tech | qa | bug    kind
//             est:XS|S|M|L   req:FR-001   qa:pass|qa:fail   no-design
//   dependencies, parent_task_id, milestone, priority, references (= read pack, max 4)
//   body      "## Packet" section with lines "Unblocks on: …" and "Branch: …"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const root = args.find((a) => !a.startsWith("--")) ?? process.cwd();
const bdir = join(root, "backlog");
if (!existsSync(join(bdir, "tasks"))) {
  console.error(`no Backlog.md tracker in ${root} (run: backlog init)`);
  process.exit(1);
}

// Minimal YAML subset used by Backlog.md: scalars, inline [] and block lists.
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const o = {};
  let key = null;
  for (const line of (m?.[1] ?? "").split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && key) {
      o[key].push(item[1].replace(/^['"]|['"]$/g, ""));
      continue;
    }
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    key = kv[1];
    const v = kv[2].trim();
    if (v === "") o[key] = [];
    else if (v.startsWith("[")) o[key] = v.slice(1, -1).split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
    else o[key] = v.replace(/^['"]|['"]$/g, "");
  }
  return { o, body: m ? text.slice(m[0].length) : text };
}

const files = ["tasks", "completed"].flatMap((d) =>
  existsSync(join(bdir, d)) ? readdirSync(join(bdir, d)).filter((f) => f.endsWith(".md")).map((f) => join(bdir, d, f)) : [],
);
const milestones = new Map(
  (existsSync(join(bdir, "milestones")) ? readdirSync(join(bdir, "milestones")) : [])
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const { o } = frontmatter(readFileSync(join(bdir, "milestones", f), "utf8"));
      return [o.id ?? f.split(" ")[0], o.title ?? f];
    }),
);

const STATUS = { "to do": "todo", "in progress": "in-progress", "in review": "review", done: "done", backlog: "backlog", draft: "backlog" };
const KINDS = ["story", "design", "image", "fe", "be", "tech", "qa", "bug"];
const tickets = files.map((file) => {
  const { o, body } = frontmatter(readFileSync(file, "utf8"));
  const labels = [o.labels ?? []].flat();
  const label = (p) => labels.find((l) => l.startsWith(p))?.slice(p.length);
  const packet = (k) => body.match(new RegExp(`^${k}:\\s*(.+)$`, "mi"))?.[1].trim();
  return {
    id: o.id,
    title: o.title ?? "",
    status: STATUS[(o.status ?? "").toLowerCase()] ?? "todo",
    owner: [o.assignee ?? []].flat()[0]?.replace(/^@/, "") ?? "",
    kind: KINDS.find((k) => labels.includes(k)) ?? "",
    labels,
    estimate: label("est:"),
    reqs: labels.filter((l) => l.startsWith("req:")).map((l) => l.slice(4)),
    qa: label("qa:"),
    blocked_by: [o.dependencies ?? []].flat(),
    parent: o.parent_task_id ?? "",
    milestone: milestones.get(o.milestone) ?? o.milestone ?? "",
    priority: o.priority ?? "",
    read: [o.references ?? []].flat(),
    unblocks_on: packet("Unblocks on"),
    branch: packet("Branch"),
    ac: (body.match(/<!-- AC:BEGIN -->([\s\S]*?)<!-- AC:END -->/)?.[1].match(/^- \[/gm) ?? []).length,
  };
}).filter((t) => t.id);

const byId = new Map(tickets.map((t) => [t.id, t]));
const done = (id) => byId.get(id)?.status === "done";
const isWork = (t) => t.kind && t.kind !== "story";
const errors = [];
const warnings = [];

for (const t of tickets) {
  for (const b of t.blocked_by) if (!byId.has(b)) errors.push(`${t.id}: depends on unknown ${b}`);
  if (t.parent && !byId.has(t.parent)) errors.push(`${t.id}: parent unknown ${t.parent}`);
  if (t.blocked_by.includes(t.id)) errors.push(`${t.id}: depends on itself`);
  if (!t.owner) errors.push(`${t.id}: no assignee (@agent)`);
  if (!t.kind) errors.push(`${t.id}: no kind label (${KINDS.join("|")})`);
  if (t.status === "done" && t.blocked_by.some((b) => !done(b))) errors.push(`${t.id}: done but a dependency is not done`);
  if (t.kind === "story" && !t.reqs.length) warnings.push(`${t.id}: story without req:FR-… label`);
  if (["story", "qa"].includes(t.kind) && !t.ac) warnings.push(`${t.id}: no acceptance criteria`);
  if (isWork(t)) {
    if (!t.read.length) warnings.push(`${t.id}: empty read pack (references)`);
    if (t.read.length > 4) warnings.push(`${t.id}: read pack has ${t.read.length} files (max 4)`);
    if (t.blocked_by.length && !t.unblocks_on) warnings.push(`${t.id}: dependency without "Unblocks on:" in ## Packet`);
    if (!t.estimate) warnings.push(`${t.id}: no est:XS|S|M|L label`);
    if (t.estimate === "L") warnings.push(`${t.id}: est:L, consider splitting`);
  }
  if (t.kind === "fe" && !t.labels.includes("no-design") && !t.blocked_by.some((b) => ["design", "image"].includes(byId.get(b)?.kind)))
    warnings.push(`${t.id}: FE task does not depend on a design task (label no-design if intended)`);
  if (t.status === "in-progress" && t.blocked_by.some((b) => !done(b))) warnings.push(`${t.id}: in progress while blocked`);
}

// Cycles.
const state = new Map();
const cycles = [];
const visit = (id, path) => {
  if (state.get(id) === 2 || !byId.has(id)) return;
  if (state.get(id) === 1) return cycles.push([...path.slice(path.indexOf(id)), id].join(" → "));
  state.set(id, 1);
  for (const b of byId.get(id).blocked_by) visit(b, [...path, id]);
  state.set(id, 2);
};
tickets.forEach((t) => visit(t.id, []));
cycles.forEach((c) => errors.push(`cycle: ${c}`));

// Waves over open work items.
const work = tickets.filter((t) => isWork(t) && t.status !== "done");
const level = new Map();
const lvl = (id) => {
  if (level.has(id)) return level.get(id);
  if (done(id) || !byId.has(id)) return -1;
  level.set(id, 0);
  const l = 1 + Math.max(-1, ...byId.get(id).blocked_by.map(lvl));
  level.set(id, l);
  return l;
};
if (!cycles.length) work.forEach((t) => lvl(t.id));
const waves = [];
work.forEach((t) => (waves[level.get(t.id) ?? 0] ??= []).push(t.id));
const prio = { high: 0, medium: 1, low: 2, "": 3 };
const ready = work
  .filter((t) => t.status === "todo" && t.blocked_by.every(done))
  .sort((a, b) => prio[a.priority] - prio[b.priority])
  .map((t) => t.id);

if (args.includes("--ready")) {
  console.log(ready.join("\n"));
  process.exit(errors.length ? 1 : 0);
}

if (args.includes("--status")) {
  const DAYS = { XS: 0.5, S: 1, M: 2.5, L: 5 };
  const today = new Date().toISOString().slice(0, 10);
  const fm = (id, title, owner) => `---\ndoc_id: ${id}\ntitle: ${title}\nversion: ${today}\nstatus: Generated\ndate: ${today}\nowner: ${owner}\naudience: Client, team\n---\n\n`;
  const items = tickets.filter(isWork);
  const story = (t) => {
    let p = t;
    for (let i = 0; i < 6 && p; i++) {
      if (p.kind === "story") return p;
      p = byId.get(p.parent);
    }
    return null;
  };

  // Status report by milestone.
  const ms = [...new Set(items.map((t) => t.milestone || story(t)?.milestone || "(none)"))];
  const rowsM = ms.map((m) => {
    const ts = items.filter((t) => (t.milestone || story(t)?.milestone || "(none)") === m);
    const est = ts.reduce((n, t) => n + (DAYS[t.estimate] ?? 0), 0);
    const left = ts.filter((t) => t.status !== "done").reduce((n, t) => n + (DAYS[t.estimate] ?? 0), 0);
    return `| ${m} | ${ts.filter((t) => t.status === "done").length}/${ts.length} | ${est} d | ${left} d |`;
  });
  const list = (arr, f) => arr.map(f).join("\n") || "- none";
  writeFileSync(
    join(root, "docs", "90-status-report.md"),
    fm("DOC-90", "Status Report", "Project Lead") +
      `# Progress by milestone\n\n| Milestone | Tasks done | Estimate | Remaining |\n|---|---|---|---|\n${rowsM.join("\n")}\n\n` +
      `# In progress\n\n${list(work.filter((t) => ["in-progress", "review"].includes(t.status)), (t) => `- ${t.id} ${t.title} (@${t.owner}, ${t.status})`)}\n\n` +
      `# Ready to start\n\n${list(ready, (id) => `- ${id} ${byId.get(id).title} (@${byId.get(id).owner})`)}\n\n` +
      `# Waiting on dependencies\n\n${list(work.filter((t) => t.blocked_by.some((b) => !done(b))), (t) => `- ${t.id} ${t.title}: waits for ${t.unblocks_on ?? t.blocked_by.join(", ")}`)}\n\n` +
      `# Critical path\n\n${waves.length} remaining wave(s) of dependent work.\n\n# Decisions needed\n\n<!-- Project lead fills in before publishing. -->\n- …\n`,
  );

  // Traceability: requirement → stories → tasks → QA.
  const reqs = [...new Set(tickets.flatMap((t) => t.reqs))].sort();
  const rowsT = reqs.map((r) => {
    const stories = tickets.filter((t) => t.kind === "story" && t.reqs.includes(r));
    const kids = items.filter((t) => stories.includes(story(t)) || t.reqs.includes(r));
    const impl = kids.filter((t) => t.kind !== "qa");
    const qa = kids.filter((t) => t.kind === "qa");
    return `| ${r} | ${stories.map((s) => s.id).join(", ") || "-"} | ${impl.map((t) => t.id).join(", ") || "-"} | ${impl.filter((t) => t.status === "done").length}/${impl.length} | ${qa.map((q) => `${q.id} ${q.qa ?? q.status}`).join(", ") || "no QA task"} |`;
  });
  writeFileSync(
    join(root, "docs", "91-traceability-matrix.md"),
    fm("DOC-91", "Traceability Matrix", "Product Manager") +
      `# Requirements coverage\n\nEach requirement traced to the stories and tasks that implement it and the QA task that verifies it. Generated ${today}.\n\n| Requirement | Stories | Tasks | Done | QA |\n|---|---|---|---|---|\n${rowsT.join("\n")}\n`,
  );

  // Dependency graph (Mermaid), one subgraph per wave.
  const nid = (id) => id.replace(/[^\w]/g, "_");
  const color = { done: "#2e7d32", "in-progress": "#1565c0", review: "#6a1b9a", todo: "#5b6470", backlog: "#9aa4b1" };
  let g = "flowchart LR\n";
  waves.forEach((w, i) => (g += ` subgraph W${i + 1}["Wave ${i + 1}"]\n${w.map((id) => `  ${nid(id)}["${id} ${byId.get(id).title.replace(/"/g, "'")}<br/>@${byId.get(id).owner}"]`).join("\n")}\n end\n`));
  items.filter((t) => t.status === "done").forEach((t) => (g += `  ${nid(t.id)}["${t.id} ${t.title.replace(/"/g, "'")}"]\n`));
  items.forEach((t) => t.blocked_by.filter((b) => byId.has(b) && isWork(byId.get(b))).forEach((b) => (g += `  ${nid(b)} --> ${nid(t.id)}\n`)));
  items.forEach((t) => (g += `  style ${nid(t.id)} fill:${color[t.status]},color:#fff\n`));
  writeFileSync(
    join(root, "docs", "92-dependency-graph.md"),
    fm("DOC-92", "Dependency Graph", "Product Manager") +
      `# Work waves\n\nEach wave can run in parallel once the previous waves are done. Green = done, blue = in progress, purple = in review, grey = to do.\n\n\`\`\`mermaid\n${g}\`\`\`\n`,
  );
}

console.log(`tasks ${tickets.length} | open work ${work.length} | waves ${waves.length} | ready ${ready.length}`);
waves.forEach((w, i) => console.log(`wave ${i + 1}: ${w.join(" ")}`));
console.log(`ready: ${ready.join(" ") || "-"}`);
errors.forEach((e) => console.log(`ERROR ${e}`));
warnings.forEach((w) => console.log(`warn  ${w}`));
process.exit(errors.length ? 1 : 0);
