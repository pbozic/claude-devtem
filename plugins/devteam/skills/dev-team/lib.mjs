// Shared helpers for the dev-team scripts (Node ESM, no dependencies). Not a CLI.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
  const r = spawnSync(cmd, args, { encoding: "utf8", shell: process.platform === "win32" && cmd !== "git", ...opts });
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
export function devteam(root) {
  const f = join(root, "CLAUDE.md");
  const sec = existsSync(f) ? (readFileSync(f, "utf8").split(/^## Dev team[^\S\n]*\r?$/m)[1] ?? "").split(/^## /m)[0] : "";
  const o = {};
  for (const m of sec.matchAll(/^- ([^:\n]+):[^\S\n]*(.*?)\s*$/gm)) o[m[1].trim().toLowerCase()] = m[2];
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
      const mcp = { ...acc.mcp };
      for (const [k, v] of Object.entries(p.mcp ?? {})) mcp[k] = uniq(mcp[k], v);
      const rules = { ...acc.rules };
      for (const [k, v] of Object.entries(p.rules ?? {})) rules[k] = uniq(rules[k], v);
      return {
        ...acc,
        ...p,
        name,
        packs: uniq(acc.packs, p.packs),
        agents: uniq(acc.agents, p.agents),
        kinds: { ...acc.kinds, ...p.kinds },
        skip: acc.skip ? acc.skip.filter((s) => (p.skip ?? []).includes(s)) : p.skip ?? [],
        skills,
        mcp,
        rules,
        lenses: p.lenses || acc.lenses ? uniq(acc.lenses, p.lenses) : undefined,
      };
    },
    { skills: {}, mcp: {}, rules: {} },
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
export const REVIEW_CAP = { lean: 3, full: 6 };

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
  const dir = reviewDir(root, id);
  const pf = join(dir, "plan.json");
  if (!existsSync(pf)) return null;
  const plan = JSON.parse(readFileSync(pf, "utf8"));
  const lenses = plan.lenses.map((l) => {
    const file = join(dir, `${l.lens}.verdict.md`);
    if (!existsSync(file)) return { ...l, verdict: "pending", findings: [], verify: "" };
    const text = readFileSync(file, "utf8").replace(/^﻿/, "");
    const verdict = /^\s*APPROVE/i.test(text) ? "approve" : "changes";
    const findings = [...text.matchAll(/^\s*(?:[-*]|\d+\.)\s*\[(blocker|major|minor)\]\s*(.+)$/gim)].map((m) => ({ sev: m[1].toLowerCase(), text: m[2].trim(), lens: l.lens }));
    const verify = text.match(/^VERIFY:.*$/m)?.[0] ?? "";
    return { ...l, verdict, findings, verify, file };
  });
  return { ...plan, dir, lenses, approved: lenses.length > 0 && lenses.every((l) => l.verdict === "approve") };
}

// Agent profiles: per project, each agent gets only its MCP servers and skills. profile.mjs agents renders
// <root>/.claude/agents/devteam-<agent>.md from the plugin agent (same playbook) for every agent that has MCP
// servers or preloadable skills. Sources: the profile's "mcp" and "skills" (+ kind:<k> for kinds it owns,
// kind:bug for implementers, lens:<l> for the reviewer), then <root>/.claude/devteam-agents.json overrides
// ({ "<agent>": { "mcp": [...], "skills": [...], "rules": [...] } }: mcp/skills replace the profile's lists; rules
// add to the profile's "rules" for that agent and are appended to its playbook as "Project rules").
// Skills: those in a devteam pack and ≤ 8 KB are preloaded (frontmatter skills:, ≤ PRELOAD_MAX in total), so the
// agent has them without a lookup. The Skill tool stays only when some skill was not preloaded (external or big:
// invoked on demand, the listing limited by the project's enabled packs); an agent with no skills loses it.
// MCP: inline servers (profiles/mcp.json) connect only while the agent runs; other names reuse a configured server.
export const PRELOAD_MAX = 16000;
export const GEN_MARK = "<!-- devteam:generated";
const pluginsDir = join(skillDir, "..", "..", "..");
const agentsDir = join(skillDir, "..", "..", "agents");
const IMPLEMENTERS = ["frontend-dev", "backend-dev", "engineer", "3d-artist", "tech-lead"];
export const agentType = (root, name) => (existsSync(join(root, ".claude", "agents", `devteam-${name}.md`)) ? `devteam-${name}` : `devteam:${name}`);
function findSkill(name) {
  for (const pack of readdirSync(pluginsDir)) {
    const f = join(pluginsDir, pack, "skills", name, "SKILL.md");
    if (existsSync(f)) return { name, pack, ref: `${pack}:${name}`, size: readFileSync(f).length };
  }
  return null;
}
export function agentProfiles(root, profile) {
  const ovFile = join(root, ".claude", "devteam-agents.json");
  const ov = existsSync(ovFile) ? JSON.parse(readFileSync(ovFile, "utf8")) : {};
  const catalog = JSON.parse(readFileSync(join(profilesDir, "mcp.json"), "utf8"));
  const s = profile.skills ?? {};
  const names = [...new Set([...profile.agents, "reviewer", ...Object.keys(ov)])].filter((a) => existsSync(join(agentsDir, `${a}.md`)));
  return names.map((agent) => {
    const owns = Object.entries(profile.kinds ?? {}).filter(([, v]) => v === agent).map(([k]) => `kind:${k}`);
    if (IMPLEMENTERS.includes(agent)) owns.push("kind:bug");
    const lens = agent === "reviewer" ? Object.keys(s).filter((k) => k.startsWith("lens:")) : [];
    const skills = ov[agent]?.skills ?? [...new Set([...(s[agent] ?? []), ...owns.flatMap((k) => s[k] ?? []), ...lens.flatMap((k) => s[k])])];
    const mcp = ov[agent]?.mcp ?? profile.mcp?.[agent] ?? [];
    const rules = [...(profile.rules?.[agent] ?? []), ...(ov[agent]?.rules ?? [])];
    let size = 0;
    const pre = [];
    for (const f of skills.map(findSkill)) if (f && f.size <= 8000 && size + f.size <= PRELOAD_MAX) (size += f.size), pre.push(f);
    const onDemand = skills.filter((k) => !pre.some((f) => f.name === k));
    const hadSkill = /^tools:.*\bSkill\b/m.test(readFileSync(join(agentsDir, `${agent}.md`), "utf8"));
    const servers = mcp.map((m) => ({ name: m, def: typeof catalog[m] === "object" ? catalog[m] : null }));
    const skillTool = onDemand.length > 0;
    return { agent, skills, mcp, rules, servers, size, refs: pre.map((f) => f.ref), preloaded: pre.map((f) => f.name), onDemand, skillTool, generate: pre.length > 0 || mcp.length > 0 || rules.length > 0 || (hadSkill && !skillTool) };
  });
}
export function renderAgent(p, profileName) {
  const src = readFileSync(join(agentsDir, `${p.agent}.md`), "utf8").replace(/\r\n/g, "\n");
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  const { o } = frontmatter(src);
  const tools = (o.tools ?? "").split(",").map((x) => x.trim()).filter((x) => x && (x !== "Skill" || p.skillTool));
  for (const sv of p.servers) tools.push(`mcp__${sv.name.replace(/[^\w-]/g, "_")}__*`);
  const keep = m[1].split("\n").filter((l) => !/^(name|description|tools|skills|mcpServers):/.test(l) && !/^\s/.test(l));
  const fm = [`name: devteam-${p.agent}`, `description: ${JSON.stringify(`${o.description}${p.mcp.length ? ` MCP: ${p.mcp.join(", ")}.` : ""}`)}`, ...keep, `tools: ${tools.join(", ")}`];
  if (p.refs.length) fm.push("skills:", ...p.refs.map((r) => `  - ${r}`));
  if (p.servers.length) {
    fm.push("mcpServers:");
    for (const sv of p.servers) {
      if (!sv.def) fm.push(`  - ${JSON.stringify(sv.name)}`);
      else {
        fm.push(`  - ${sv.name}:`);
        // Native Windows can't spawn npx/uvx directly: wrap in cmd /c (agents are generated per machine, gitignored).
        const def = { ...sv.def };
        if (process.platform === "win32" && def.type === "stdio" && /^(npx|uvx|npm|pnpm|bunx)$/.test(def.command)) (def.args = ["/c", def.command, ...(def.args ?? [])]), (def.command = "cmd");
        for (const [k, v] of Object.entries(def)) if (k !== "for") fm.push(`      ${k}: ${JSON.stringify(v)}`);
      }
    }
  }
  const note = `${GEN_MARK} from the plugin agent "${p.agent}" + profile ${profileName}. Do not edit: change the profile or .claude/devteam-agents.json, then run profile.mjs agents <root>. -->`;
  const sk = [p.preloaded.length && `Preloaded skills: ${p.preloaded.join(", ")}.`, p.onDemand.length && `On demand (Skill tool, only when your prompt's Skills: line names it): ${p.onDemand.join(", ")}.`, !p.skills.length && "You have no skills: ignore any Skills: line."].filter(Boolean).join(" ");
  const mc = p.servers.length ? `MCP servers available to you only: ${p.servers.map((sv) => `${sv.name}${sv.def?.for ? ` (${sv.def.for})` : ""}`).join("; ")}. Prefer them over screenshots or guessing; never use one for work outside your task.` : "";
  const rl = p.rules.length ? `\n## Project rules (they win over the playbook)\n\n${p.rules.map((r) => `- ${r}`).join("\n")}\n` : "";
  return `---\n${fm.join("\n")}\n---\n${note}\n${[sk, mc].filter(Boolean).join("\n")}\n${src.slice(m[0].length).replace(/\n*$/, "\n")}${rl}`;
}
