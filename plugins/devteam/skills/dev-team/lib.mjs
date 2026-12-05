// Shared helpers for the dev-team scripts (Node ESM, no dependencies). Not a CLI.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// --help / -h: print the calling script's header comment and exit.
export function help(url, args = process.argv.slice(2)) {
  if (!args.includes("--help") && !args.includes("-h")) return;
  const lines = readFileSync(new URL(url), "utf8").split(/\r?\n/).slice(1);
  const head = lines.slice(0, lines.findIndex((l) => !l.startsWith("//")));
  console.log(head.map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(0);
}

export const sh = (cmd, args, opts = {}) => {
  // Windows runs npm shims (backlog.cmd, gh) through cmd.exe: quote arguments with spaces or metacharacters there.
  const win = process.platform === "win32" && cmd !== "git";
  const a = win ? args.map((x) => (/[\s"&|<>^()%!,;=]/.test(x) ? `"${String(x).replace(/"/g, '""')}"` : x)) : args;
  const r = spawnSync(cmd, a, { encoding: "utf8", shell: win, ...opts });
  return { ok: r.status === 0, out: (r.stdout ?? "").trimEnd(), err: ((r.stderr ?? "").trim() || r.error?.message) ?? "" };
};
// GIT_OPTIONAL_LOCKS=0: read commands (status) never write the index; fewer "cannot lock" races with other git users.
export const git = (root, ...args) =>
  sh("git", ["-c", "core.quotepath=false", "-C", root, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
export const lines = (s) => s.split(/\r?\n/).filter(Boolean);

// A local branch's real name (refs are case-insensitive on Windows, so "Branch:" lines can differ in case), or null.
export const branchName = (root, b) =>
  lines(git(root, "branch", "--list", "--format=%(refname:short)").out).find((x) => x.toLowerCase() === String(b).toLowerCase()) ?? null;
export const worktrees = (root) =>
  git(root, "worktree", "list", "--porcelain").out.split(/\r?\n\r?\n/).map((b) => ({
    path: b.match(/^worktree (.+)$/m)?.[1],
    branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1],
    locked: /^locked/m.test(b),
  }));

// The project's verify command as a shell string, or null: CLAUDE.md "- Verify: <cmd>" (any stack: xcodebuild,
// pytest, blender -b … check.py), else package.json "verify" script, else "test".
export function verifyCommand(root) {
  const v = devteam(root).verify;
  if (v && v !== "-") return v;
  const f = join(root, "package.json");
  const pkg = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  const pm = pkg.packageManager?.split("@")[0] ?? (existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(root, "yarn.lock")) ? "yarn" : "npm");
  const s = pkg.scripts?.verify ? "verify" : pkg.scripts?.test ? "test" : null;
  return s && (pm === "npm" ? `npm run ${s}` : `${pm} ${s}`);
}

// CLAUDE.md "## Dev team" fields, keys lowercased ("base branch", "run/preview", ...), plus base/mode/control/run.
// Team mode keeps the section in CLAUDE.local.md (gitignored, yours); CLAUDE.md's section is the solo/shared one.
// Both are read; CLAUDE.local.md wins key by key.
export const devteamFiles = (root) => ["CLAUDE.md", "CLAUDE.local.md"].map((n) => join(root, n));
export function devteam(root) {
  const o = {};
  for (const f of devteamFiles(root)) {
    const sec = existsSync(f) ? (readFileSync(f, "utf8").split(/^## Dev team[^\S\n]*\r?$/m)[1] ?? "").split(/^## /m)[0] : "";
    for (const m of sec.matchAll(/^- ([^:\n]+):[^\S\n]*(.*?)\s*$/gm)) o[m[1].trim().toLowerCase()] = m[2];
  }
  o.team = /^(yes|true|on)\b/i.test(o.team ?? "");
  const word = (v, d) => (v || d).split(/[\s|]/)[0];
  return {
    ...o,
    base: word(o["base branch"], "main"),
    mode: word(o.mode, "lean"),
    control: word(o.control, "auto"),
    profile: word(o.profile, "site"),
    run: o["run/preview"] ?? "",
  };
}

// Project profiles (<skill>/profiles/<name>.json): agents, phases, skills per agent/kind, skill packs, verify hint.
export const skillDir = dirname(fileURLToPath(import.meta.url));
export const profilesDir = join(skillDir, "profiles");
export const listProfiles = () => readdirSync(profilesDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
// "existing+webapp" merges profiles left to right: lists are unioned, skills unioned per key, scalars from the last.
export function loadProfile(name = "site") {
  const uniq = (a, b) => [...new Set([...(a ?? []), ...(b ?? [])])];
  return name.split("+").reduce(
    (acc, n) => {
      const f = join(profilesDir, `${n}.json`);
      if (!existsSync(f)) throw new Error(`unknown profile "${n}" (have: ${listProfiles().join(", ")})`);
      const p = JSON.parse(readFileSync(f, "utf8"));
      const skills = { ...acc.skills };
      for (const [k, v] of Object.entries(p.skills ?? {})) skills[k] = uniq(skills[k], v);
      return {
        ...acc,
        ...p,
        name,
        packs: uniq(acc.packs, p.packs),
        agents: uniq(acc.agents, p.agents),
        kinds: { ...acc.kinds, ...p.kinds },
        skip: acc.skip ? acc.skip.filter((s) => (p.skip ?? []).includes(s)) : p.skip ?? [],
        skills,
        lenses: p.lenses || acc.lenses ? uniq(acc.lenses, p.lenses) : undefined,
      };
    },
    { skills: {} },
  );
}
// Skills an agent may use for a task: profile.skills[agent] + profile.skills[kind], deduped. [] = none.
export function skillsFor(profile, agent, kind) {
  const s = profile.skills ?? {};
  return [...new Set([...(s[agent] ?? []), ...(s[`kind:${kind}`] ?? [])])];
}

// Risk: a task's risk:low|med|high label, and what its text/paths suggest. A small diff can be high risk.
export const RISK_HIGH = /auth|login|session|jwt|oauth|password|permission|\broles?\b|payment|stripe|checkout|billing|invoice|schema|migration|prisma|\.sql\b|\.env|secret|credential|security|\brls\b|polic(y|ies)|privacy|gdpr|\bpii\b|upload|concurren|race condition|crypto|(access|refresh|csrf|bearer|api)[ _-]?(token|key)/i;
export const RISK_MED = /\bapi\b|endpoint|route|\bforms?\b|state|store|cache|integration|webhook|e-?mail|queue|cron|\bsync|import|export|search|i18n/i;
export const RISKS = ["low", "med", "high"];
export function suggestRisk(text) {
  return RISK_HIGH.test(text) ? "high" : RISK_MED.test(text) ? "med" : "low";
}
export const riskOf = (t) => t.risk || suggestRisk([t.title, ...t.labels, ...t.read].join(" "));

// Minimal YAML subset used by Backlog.md: scalars, inline [] and block lists, folded/literal (>- |) scalars.
export function frontmatter(text) {
  // A UTF-8 BOM (some Windows editors and PowerShell writes add one) would hide the front matter.
  const m = text.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const o = {};
  let key = null;
  let block = null;
  for (const line of (m?.[1] ?? "").split(/\r?\n/)) {
    if (block && /^\s+\S/.test(line)) {
      o[block.key] += (o[block.key] ? block.sep : "") + line.trim();
      continue;
    }
    block = null;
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
    else if (/^[>|][-+]?$/.test(v)) (o[key] = ""), (block = { key, sep: v[0] === ">" ? " " : "\n" });
    else if (v.startsWith("["))o[key] = v.slice(1, -1).split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
    else o[key] = v.replace(/^['"]|['"]$/g, "");
  }
  return { o, body: m ? text.slice(m[0].length) : text };
}

const STATUS = { "to do": "todo", "in progress": "in-progress", "in review": "review", done: "done", backlog: "backlog", draft: "backlog" };
export const KINDS = ["story", "design", "image", "fe", "be", "app", "3d", "tech", "qa", "bug"];

// Tasks of a Backlog.md tracker (backlog/tasks + backlog/completed), or null when there is none.
export function loadBacklog(root) {
  const bdir = join(root, "backlog");
  if (!existsSync(join(bdir, "tasks"))) return null;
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
  const tickets = files.map((file) => {
    const { o, body } = frontmatter(readFileSync(file, "utf8"));
    const labels = [o.labels ?? []].flat();
    const label = (p) => labels.find((l) => l.startsWith(p))?.slice(p.length);
    const packet = (k) => body.match(new RegExp(`^${k}:\\s*(.+)$`, "mi"))?.[1].trim();
    const acs = (body.match(/<!-- AC:BEGIN -->([\s\S]*?)<!-- AC:END -->/)?.[1].match(/^- \[.\] .*$/gm) ?? []).map((l) => l.replace(/^- \[.\] (#\d+ )?/, "").trim());
    return {
      id: o.id,
      title: o.title ?? "",
      file,
      status: STATUS[(o.status ?? "").toLowerCase()] ?? "todo",
      owner: [o.assignee ?? []].flat()[0]?.replace(/^@/, "") ?? "",
      kind: KINDS.find((k) => labels.includes(k)) ?? "",
      labels,
      estimate: label("est:"),
      risk: RISKS.includes(label("risk:")) ? label("risk:") : "",
      reqs: labels.filter((l) => l.startsWith("req:")).map((l) => l.slice(4)),
      qa: label("qa:"),
      blocked_by: [o.dependencies ?? []].flat(),
      parent: o.parent_task_id ?? "",
      milestone: milestones.get(o.milestone) ?? o.milestone ?? "",
      priority: o.priority ?? "",
      read: [o.references ?? []].flat(),
      unblocks_on: packet("Unblocks on"),
      branch: packet("Branch"),
      tour: packet("Tour"),
      // Paths, folders or globs the task will change (planners write it; next.mjs keeps overlapping work apart).
      touches: (packet("Touches") ?? "").split(/[\s,]+/).filter((p) => p && p !== "-"),
      figma: (packet("Figma") ?? "").split(/[\s,]+/).filter((u) => /figma\.com\//.test(u)),
      ac: (body.match(/<!-- AC:BEGIN -->([\s\S]*?)<!-- AC:END -->/)?.[1].match(/^- \[/gm) ?? []).length,
      acs,
    };
  }).filter((t) => t.id);
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const find = (id) => byId.get(id) ?? tickets.find((t) => t.id.toLowerCase() === String(id).toLowerCase());
  const done = (id) => byId.get(id)?.status === "done";
  const isWork = (t) => t.kind && t.kind !== "story";
  return { tickets, byId, find, done, isWork };
}

// Validation, cycles, waves and the ready list (ids, by priority) over a loadBacklog() result.
export function analyze({ tickets, byId, done, isWork }) {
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
      const hint = suggestRisk([t.title, ...t.labels, ...t.read].join(" "));
      if (!t.risk) warnings.push(`${t.id}: no risk:low|med|high label (text suggests risk:${hint})`);
      else if (RISKS.indexOf(hint) > RISKS.indexOf(t.risk)) warnings.push(`${t.id}: risk:${t.risk} but its text suggests risk:${hint}; escalate or confirm`);
      if (t.risk === "high" && t.labels.includes("trivial")) errors.push(`${t.id}: risk:high cannot be trivial`);
    }
    if (t.kind === "fe" && !t.labels.includes("no-design") && !t.blocked_by.some((b) => ["design", "image"].includes(byId.get(b)?.kind)))
      warnings.push(`${t.id}: FE task does not depend on a design task (label no-design if intended)`);
    if (t.status === "in-progress" && t.blocked_by.some((b) => !done(b))) warnings.push(`${t.id}: in progress while blocked`);
  }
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
  return { errors, warnings, cycles, work, waves, level, ready, prio };
}

// Project registry (~/.claude/devteam/projects.json) and its mode schedule.
export const registryFile = process.env.DEVTEAM_PROJECTS ?? join(homedir(), ".claude", "devteam", "projects.json");
export const loadRegistry = () => (existsSync(registryFile) ? JSON.parse(readFileSync(registryFile, "utf8")) : { projects: [] });
const norm = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
export const projectAt = (root) => loadRegistry().projects.find((p) => norm(p.path) === norm(root));
const hhmm = (d) => d.toTimeString().slice(0, 5);
// "HH:MM" → its next occurrence as ISO; anything else (ISO, "") unchanged.
export function nextTime(v, now = new Date()) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v ?? "");
  if (!m) return v;
  const d = new Date(now);
  d.setHours(+m[1], +m[2], 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d.toISOString();
}
// full_until: full now, lean from then. lean_after: the stored mode now, lean from then. due = a switch time has passed.
export function modeNow(p, now = new Date()) {
  const fu = p.full_until ? new Date(p.full_until) : null;
  const la = p.lean_after ? new Date(p.lean_after) : null;
  if (fu && now < fu) return { mode: "full", note: `full until ${hhmm(fu)}` };
  const sw = [fu, la].filter((d) => d && now >= d).sort((a, b) => a - b)[0];
  if (sw) return { mode: "lean", note: `lean since ${hhmm(sw)}`, due: true };
  return { mode: p.mode, note: la ? `lean after ${hhmm(la)}` : "" };
}

// Run log (<root>/.devteam/runs.json, written by runs.mjs). Open = still to finish or resume.
export const runsFile = (root) => join(root, ".devteam", "runs.json");
export const OPEN = ["running", "limit"];
// Awaiting the human: tasks In Review (implementer done, not merged). The unreviewed backlog cap counts these.
export const REVIEW_CAP = { lean: 2, full: 5 };

// Living knowledge layer (docs/code/*.md). A doc's frontmatter "baseline: <sha>"; a section is stale when a
// path it cites (`path` or `path:line`) changed in baseline..HEAD. Stateless: derived from git every time.
export function staleKnowledge(root) {
  const dir = join(root, "docs", "code");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".md"))) {
    const text = readFileSync(join(dir, f), "utf8");
    const base = frontmatter(text).o.baseline;
    if (!base || base === "-") {
      out.push({ doc: f, section: "*", paths: [], why: "no baseline sha" });
      continue;
    }
    const changed = new Set(lines(git(root, "diff", "--name-only", `${base}..HEAD`).out));
    if (!changed.size) continue;
    for (const sec of text.split(/^(?=#{2,3} )/m)) {
      const head = sec.match(/^#{2,3} (.+)$/m)?.[1]?.trim();
      if (!head) continue;
      const cited = [...sec.matchAll(/`([\w./@-]+\.[\w]+)(?::\d+(?:-\d+)?)?`/g)].map((m) => m[1]);
      const hit = [...new Set(cited.filter((p) => changed.has(p)))];
      if (hit.length) out.push({ doc: f, section: head, paths: hit, why: `changed since ${base.slice(0, 8)}` });
    }
  }
  return out;
}

export const loadRuns = (root) => (existsSync(runsFile(root)) ? JSON.parse(readFileSync(runsFile(root), "utf8")).runs ?? [] : []);

// Review lenses (review-brief.mjs): .devteam/reviews/<id>/ holds plan.json, one brief per lens (<lens>.md) and
// the reviewers' verdicts (<lens>.verdict.md: line 1 APPROVE|CHANGES, then "- [blocker|major|minor] path:line — problem → fix").
// APPROVE may carry minors. A lens with no verdict file is pending.
export const reviewDir = (root, id) => join(root, ".devteam", "reviews", id.toLowerCase());
export function reviewState(root, id) {
  let dir = reviewDir(root, id);
  let pf = join(dir, "plan.json");
  // A bundled task is reviewed under its lead: find the plan whose bundle names it.
  if (!existsSync(pf)) {
    const rd = join(root, ".devteam", "reviews");
    const k = String(id).toLowerCase();
    const hit = (existsSync(rd) ? readdirSync(rd) : []).find((d) => {
      const p = join(rd, d, "plan.json");
      return existsSync(p) && (JSON.parse(readFileSync(p, "utf8")).bundle ?? []).some((x) => x.toLowerCase() === k);
    });
    if (!hit) return null;
    dir = join(rd, hit);
    pf = join(dir, "plan.json");
  }
  const plan = JSON.parse(readFileSync(pf, "utf8"));
  const lenses = plan.lenses.map((l) => {
    const file = join(dir, `${l.lens}.verdict.md`);
    if (!existsSync(file)) return { ...l, verdict: "pending", findings: [], verify: "" };
    const text = readFileSync(file, "utf8").replace(/^﻿/, "");
    const findings = [...text.matchAll(/^\s*(?:[-*]|\d+\.)\s*\[(blocker|major|minor|unknown)\]\s*(.+)$/gim)].map((m) => ({ sev: m[1].toLowerCase(), text: m[2].trim(), lens: l.lens }));
    // Only blockers and majors send work back: CHANGES with nothing but minors/unknowns counts as APPROVE.
    const must = findings.some((f) => f.sev === "blocker" || f.sev === "major");
    const verdict = /^\s*APPROVE/i.test(text) ? (must ? "changes" : "approve") : must || !findings.length ? "changes" : "approve";
    const verify = text.match(/^VERIFY:.*$/m)?.[0] ?? "";
    return { ...l, verdict, findings, verify, file };
  });
  // Approved = every lens approves AND the last gate passed (a red gate is never an approval).
  return { ...plan, dir, lenses, approved: lenses.length > 0 && lenses.every((l) => l.verdict === "approve") && plan.gate?.ok !== false };
}

// Agent profiles are the plugin's own agents (devteam:<name>): each one's tools, preloaded skills and playbook live
// in its frontmatter and body, so a project needs no agent files. Per task, the profile adds a "Skills:" line
// (skillsFor) and CLAUDE.md "## Dev team" can add project rules: "- Rules: …" (every agent) and
// "- Rules <agent>: …" (one role). No MCP: agents use CLIs (Playwright scripts, xcodebuild/simctl, blender -b).
export const agentType = (_root, name) => `devteam:${name}`;
export function rulesFor(root, agent) {
  const dt = devteam(root);
  return [dt.rules, dt[`rules ${agent}`]].filter((r) => r && r !== "-").join("; ");
}

// Decision records (docs/decisions/NNNN-*.md; decisions.mjs). Each: id, title, status, kind, date, tasks,
// applies (globs), decision (the "## Decision" text, one line), match(path) against applies.
export function globRe(g) {
  let r = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") (r += g[i + 2] === "/" ? "(?:.*/)?" : ".*"), (i += g[i + 2] === "/" ? 2 : 1);
    else if (c === "*") r += "[^/]*";
    else if (c === "?") r += "[^/]";
    else r += /[.+^${}()|[\]\\]/.test(c) ? `\\${c}` : c;
  }
  return new RegExp(`^${r}(?:/.*)?$`, "i");
}
export function decisions(root) {
  const dir = join(root, "docs", "decisions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{3,4}-.*\.md$/.test(f))
    .sort()
    .map((f) => {
      const text = readFileSync(join(dir, f), "utf8");
      const { o } = frontmatter(text);
      const dec = (text.split(/^## Decision\s*$/m)[1] ?? "").split(/^## /m)[0].split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("<!--")).join(" ");
      const applies = [].concat(o.applies ?? []).filter(Boolean);
      const res = applies.map(globRe);
      const norm = (p) => p.replace(/\\/g, "/").replace(/^\.\//, "");
      return {
        file: join(dir, f),
        rel: `docs/decisions/${f}`,
        num: Number(f.match(/^\d+/)[0]),
        id: o.id ?? `ADR-${f.match(/^\d+/)[0]}`,
        title: o.title ?? f,
        status: (o.status ?? "proposed").trim(),
        kind: o.kind ?? "",
        date: o.date ?? "",
        tasks: [].concat(o.tasks ?? []).filter(Boolean),
        applies,
        supersedes: o.supersedes && o.supersedes !== "-" ? o.supersedes : "",
        confirm: o.confirm && o.confirm !== "-" ? o.confirm : "",
        reviewed: o.reviewed ?? "",
        reviewDue: (o.status ?? "").trim() === "accepted" && !o.reviewed && o.date && (Date.now() - new Date(o.date)) / 864e5 > 30,
        decision: dec.length > 400 ? `${dec.slice(0, 400)}…` : dec,
        match: (p) => res.some((re) => re.test(norm(p))),
        matchOne: (g, p) => globRe(g).test(norm(p)),
      };
    });
}
// The accepted/proposed decisions that govern a set of paths (or name the task): what agents must not contradict.
export const decisionsFor = (root, paths, task) =>
  decisions(root).filter((d) => /^(accepted|proposed)/.test(d.status) && ((task && d.tasks.some((x) => x.toLowerCase() === task.toLowerCase())) || paths.some((p) => d.match(p))));
// Accepting a record that names supersedes: <id> marks that record "superseded by <new>". Returns the ids changed.
export function supersedeOld(d, all) {
  const old = d.supersedes && all.find((x) => x.id.toLowerCase() === d.supersedes.toLowerCase());
  if (!old || old.status.startsWith("superseded")) return [];
  writeFileSync(old.file, readFileSync(old.file, "utf8").replace(/^status:.*$/m, `status: superseded by ${d.id}`));
  return [old.id];
}

// Decision confirm commands may name a built-in check: "devteam:token-lint" (figma.mjs lint). Resolved next to this
// file, so it works from the plugin kit and from the copy vendored into .github/devteam/ for CI.
export const resolveConfirm = (cmd) => (cmd === "devteam:token-lint" ? `node "${join(skillDir, "figma.mjs").split(sep).join("/")}" lint .` : cmd);

// Bundles: small related tasks one agent does together on ONE branch (next.mjs groups them; the agent writes the
// same "Branch:" line on each). The lead (lowest id) carries the review and the merge; the others ride along.
export const POINTS = { XS: 1, S: 2, M: 3, L: 5, XL: 8 };
const byNum = (a, b) => a.id.localeCompare(b.id, "en", { numeric: true });
const branchKey = (b) => (b ?? "").trim().replace(/^refs\/heads\//, "").toLowerCase();
export function bundleOf(bk, t) {
  const k = branchKey(t.branch);
  const crew = k ? bk.tickets.filter((x) => branchKey(x.branch) === k && (x.status !== "done" || x.id === t.id)) : [];
  return crew.length > 1 ? crew.sort(byNum) : [t];
}
// One task-shaped view of a bundle: every AC (prefixed with its task), the highest risk, the summed size.
export function asBundle(crew) {
  if (crew.length === 1) return { ...crew[0], bundle: null };
  const [lead] = crew;
  const risk = RISKS[Math.max(...crew.map((x) => RISKS.indexOf(riskOf(x))))];
  const pts = crew.reduce((n, x) => n + (POINTS[x.estimate] ?? 3), 0);
  const estimate = Object.keys(POINTS).find((e) => POINTS[e] >= pts) ?? "XL";
  return {
    ...lead,
    title: `${lead.title} (+ ${crew.slice(1).map((x) => x.id).join(", ")})`,
    risk,
    estimate,
    labels: [...new Set(crew.flatMap((x) => x.labels))].filter((l) => !l.startsWith("risk:") && !l.startsWith("est:")).concat(`risk:${risk}`, `est:${estimate}`),
    acs: crew.flatMap((x) => x.acs.map((a) => `${x.id}: ${a}`)),
    read: [...new Set(crew.flatMap((x) => x.read))],
    figma: [...new Set(crew.flatMap((x) => x.figma))],
    bundle: crew.map((x) => x.id),
    crew,
  };
}
