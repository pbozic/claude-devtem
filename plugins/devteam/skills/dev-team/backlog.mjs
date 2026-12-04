#!/usr/bin/env node
// Dependency-graph validator and reporter for a Backlog.md tracker (backlog/tasks, backlog/completed, backlog/milestones).
//   node backlog.mjs [project-root]           validate + waves + ready list; exit 1 on errors
//   node backlog.mjs [project-root] --ready   ids that can start now, one per line
//   node backlog.mjs [project-root] --status  also write docs/90-status-report.md, 91-traceability-matrix.md, 92-dependency-graph.md
//
// Conventions on top of Backlog.md fields (labels/references/body survive Backlog.md edits; custom frontmatter does not):
//   assignee  @<agent>                      owner
//   labels    story | design | image | fe | be | app | 3d | tech | qa | bug    kind
//             est:XS|S|M|L   risk:low|med|high   req:FR-001   qa:pass|qa:fail   no-design   trivial   plan:ok
//   dependencies, parent_task_id, milestone, priority, references (= read pack, max 4)
//   body      "## Packet" section with lines "Unblocks on: …", "Branch: …", "Tour: …"; merge.mjs appends "Accepted: …"
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { analyze, decisions, help, loadBacklog, riskOf } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const root = args.find((a) => !a.startsWith("--")) ?? process.cwd();
const backlog = loadBacklog(root);
if (!backlog) {
  console.error(`no Backlog.md tracker in ${root} (run: backlog init)`);
  process.exit(1);
}
const { tickets, byId, done, isWork } = backlog;
const { errors, warnings, work, waves, ready } = analyze(backlog);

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
  // A brief's TL;DR (first non-comment line under "## TL;DR"), so low-risk reviews can be batched here.
  const tldr = (t) => {
    const f = join(root, "docs", "briefs", `${t.id}.md`);
    if (!existsSync(f)) return "";
    const sec = (readFileSync(f, "utf8").split(/^## TL;DR\s*$/m)[1] ?? "").split(/^## /m)[0];
    const line = sec.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("<!--"));
    return line ? `: ${line}` : ` (brief: docs/briefs/${t.id}.md)`;
  };
  writeFileSync(
    join(root, "docs", "90-status-report.md"),
    fm("DOC-90", "Status Report", "Project Lead") +
      `# Progress by milestone\n\n| Milestone | Tasks done | Estimate | Remaining |\n|---|---|---|---|\n${rowsM.join("\n")}\n\n` +
      `# In progress\n\n${list(work.filter((t) => t.status === "in-progress"), (t) => `- ${t.id} ${t.title} (@${t.owner}, risk ${riskOf(t)})`)}\n\n` +
      `# Awaiting your review\n\n${list(work.filter((t) => t.status === "review"), (t) => `- ${t.id} ${t.title} (risk ${riskOf(t)})${tldr(t)}`)}\n\n` +
      `# Ready to start\n\n${list(ready, (id) => `- ${id} ${byId.get(id).title} (@${byId.get(id).owner})`)}\n\n` +
      `# Waiting on dependencies\n\n${list(work.filter((t) => t.blocked_by.some((b) => !done(b))), (t) => `- ${t.id} ${t.title}: waits for ${t.unblocks_on ?? t.blocked_by.join(", ")}`)}\n\n` +
      `# Critical path\n\n${waves.length} remaining wave(s) of dependent work.\n\n# Decisions needed\n\n${list(decisions(root).filter((d) => d.status === "proposed"), (d) => `- ${d.id} ${d.title}: ${d.decision || "(draft)"} (${d.rel})`)}\n<!-- Project lead adds other open questions before publishing. -->\n`,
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
