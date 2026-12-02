#!/usr/bin/env node
// Prints a ready-to-paste, targeted review prompt for one task branch, plus the reviewer agent and model.
//   node review-brief.mjs <project-root> <task-id> [branch]     (branch defaults to the task's "Branch:" line)
// A task committed straight on the base branch (no-worktree design/doc work): pass the base branch. The brief
// then covers only the commits whose message starts with the task id, never the checkout's uncommitted files.
// The brief: worktree path and base sha, changed files (committed on the branch + uncommitted in its
// worktree, for review mode), the task's acceptance criteria, 3–6 risk points from labels and paths,
// the one verify command (package.json "verify" script, else CLAUDE.md "Run/preview", else "test"),
// and the rules. Reviewer: design-lead for design/image tasks, else tech-lead. Model: sonnet for est:XS/S
// or config-only changes, the default model for M/L, risk:high, or when a risk path is hit.
// Also flags: scope over ~400 changed lines or 8 files (lockfiles, generated and binary files excluded),
// removed assertions in test files (possible weakened tests), and a risk label lower than the paths suggest.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { RISKS as TIERS, branchName, devteam, git, help, lines, loadBacklog, riskOf, suggestRisk, worktrees } from "./lib.mjs";

help(import.meta.url);
const [rootArg, id, branchArg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const fail = (m) => (console.error(m), process.exit(1));
if (!rootArg || !id) fail("usage: review-brief.mjs <project-root> <task-id> [branch]   (--help)");
const root = resolve(rootArg);
const t = loadBacklog(root)?.find(id) ?? fail(`unknown task ${id} in ${root}`);
const wanted = branchArg ?? t.branch ?? fail(`${t.id} has no "Branch:" line; pass the branch`);
const branch = branchName(root, wanted) ?? fail(`unknown branch ${wanted}`);
const { base, run } = devteam(root);
const onBase = branch === branchName(root, base);
const sha = git(root, "merge-base", base, branch).out.slice(0, 10);
const wt = onBase ? null : worktrees(root).find((w) => w.branch === branch);
// On the base branch: only the task's own commits (message starts with the id), newest 20.
const idRe = id.replace(/\./g, "\\.");
const own = onBase ? lines(git(root, "log", "-20", "--format=%h", "-E", `--grep=^${idRe}([^.0-9]|$)`, base).out) : [];
if (onBase && !own.length) fail(`no commits on ${base} start with ${id}`);

// Changed files: committed on the branch (or the task's own commits on base), then uncommitted in its worktree.
const files = new Map();
const numstat = onBase
  ? own.flatMap((c) => lines(git(root, "show", "--numstat", "--format=", c).out))
  : lines(git(root, "diff", "--numstat", `${base}...${branch}`).out);
for (const l of numstat) {
  const [a, d, ...p] = l.split("\t");
  files.set(p.join("\t"), a === "-" ? "binary" : `+${a} -${d}`);
}
const z = wt ? git(wt.path, "status", "--porcelain", "-z", "--untracked-files=all").out.split("\0").filter(Boolean) : [];
const dirty = [];
for (let i = 0; i < z.length; i++) {
  dirty.push([z[i].slice(3), z[i].startsWith("??") ? "new, untracked" : "uncommitted"]);
  if (/^[RC]/.test(z[i])) i++; // rename/copy: the next entry is the old path
}
for (const [f, s] of dirty) files.set(f, files.has(f) ? `${files.get(f)}, +${s}` : s);
const paths = [...files.keys()];
if (!paths.length) fail(`${branch} has no changes against ${base}`);
const visual = ["design", "image"].includes(t.kind);

// Risk points: path/label keywords first, then dependencies, config-only, tests, size, kind.
const code = [...t.labels, ...paths.filter((f) => !/\.(md|png|jpe?g|webp|gif|svg|ico|pdf)$/i.test(f))].join("\n");
const RISKS = [
  [/auth|login|session|jwt|oauth|password|magic.?link|otp/i, "auth: protected routes and handlers check the session server-side; no tokens or PII in logs, URLs or client storage"],
  [/payment|stripe|checkout|billing|invoice/i, "payments: amounts computed server-side; webhook signatures verified; handlers idempotent"],
  [/migration|schema|prisma|\.sql$|seed/i, "schema: migration additive or reversible and matches the contract; constraints and indexes; seed and generated client in sync"],
  [/(^|\/)\.env|secret|credential|api.?key/i, "secrets: no values committed; new vars only in .env.example and docs; read from env, never logged"],
  [/rls|polic(y|ies)|grant|security|permission/i, "RLS/security: every new table has RLS on with least-privilege policies; no service-role key in client code"],
  [/upload|storage|bucket|multipart|photo|avatar/i, "uploads: type and size checked server-side; EXIF/GPS stripped; bucket not publicly writable; server-chosen file names"],
];
const risks = RISKS.filter(([re]) => re.test(code)).map(([, s]) => s);
const tier = riskOf(t);
const pathTier = suggestRisk(code);
const riskHit = risks.length > 0 || tier === "high";
if (tier === "high") risks.unshift("high risk: negative and authorization/failure tests exist for the changed behavior; invariants hold under concurrent requests and dependency failure");
const CONFIG = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|\.gitignore|\.editorconfig|\.[\w-]+rc(\.\w+)?|[\w.-]+\.config\.[cm]?[jt]s|tsconfig[\w.-]*\.json|turbo\.json)$|^\.github\/|\.(ya?ml|toml|md)$/i;
const configOnly = paths.every((f) => CONFIG.test(f));
if (paths.some((f) => /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/.test(f)))
  risks.push("dependencies: each added package is justified (ADR/allowlist) and duplicates nothing already there; lockfile matches");
const tests = paths.filter((f) => /\.(test|spec)\.\w+$|(^|\/)(__tests__|tests?|e2e)\//i.test(f));
// Weakened tests: assertion lines removed from existing test files (committed diff only).
const ASSERT = /\b(expect|assert\w*|should|toBe|toEqual|toThrow|toMatch|XCTAssert\w*|pytest\.raises)\b/;
const weakened = onBase
  ? []
  : tests.filter((f) => lines(git(root, "diff", `${base}...${branch}`, "--", f).out).some((l) => l.startsWith("-") && !l.startsWith("---") && ASSERT.test(l)));
if (weakened.length) risks.unshift(`weakened tests? assertions removed in ${weakened.join(", ")}: each removal is justified by changed behavior, not to get green`);
// Scope threshold (behavioral files only).
const GEN = /^(backlog|docs\/briefs)\/|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|Podfile\.lock|composer\.lock)$|(^|\/)(dist|build|generated|__generated__|vendor)\/|\.(min\.js|map|snap)$/i;
const behavioral = [...files].filter(([f, st]) => !GEN.test(f) && /^\+\d/.test(st));
const changedLines = behavioral.reduce((n, [, st]) => n + st.match(/\d+/g).slice(0, 2).reduce((a, b) => a + Number(b), 0), 0);
const oversize = changedLines > 400 || behavioral.length > 8;
if (visual) {
  risks.push("visual: matches the page slice and system.md; real copy verbatim from the content slice; every listed state shown");
  risks.push("budget: ≤10 frames unless est:L; DOM/script checks (overflow, ≥44px targets, contrast) over screenshots, ≤2 screenshots");
} else if (configOnly) risks.push("config-only: confirm no behaviour change; the values match the task");
else risks.push(tests.length ? `tests: ${tests.length} test file(s); they assert the ACs (not internals) and pass in the verify run` : "tests: none in the diff; each AC is covered elsewhere, or the reason is stated");
if (!visual && ["M", "L"].includes(t.estimate)) risks.push("over-engineering: no speculative abstractions, layers or deps beyond the ACs (ponytail-review if available)");
const ui = paths.some((f) => /(^|\/)(components|ui|screens|pages)\/|\.(css|scss|html|vue|svelte|astro)$|(^|\/)(page|layout|template)\.[jt]sx?$/i.test(f));
if (t.kind === "fe" && ui) risks.push("UI: matches the mockup and page slice; tokens only; keyboard, focus, ≥44px targets, contrast");
if (t.kind === "be") risks.push("API: input validated at the boundary; responses and errors exactly per the contract");
for (const f of ["correctness: every AC is met by the diff", "scope: nothing outside the task (stray files, build output, unrelated refactors)"])
  if (risks.length < 3) risks.push(f);

// Verify command.
const pkgFile = join(root, "package.json");
const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, "utf8")) : {};
const pm = pkg.packageManager?.split("@")[0] ?? (existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(root, "yarn.lock")) ? "yarn" : "npm");
const runScript = (s) => (pm === "npm" ? `npm run ${s}` : `${pm} ${s}`);
const verify = visual
  ? "open the mockup at 390 and 1200 px; DOM/script checks first"
  : pkg.scripts?.verify ? runScript("verify") : run && run !== "-" ? run : pkg.scripts?.test ? runScript("test") : "(none: use the implementer's VERIFY line)";

const reviewer = visual ? "design-lead" : "tech-lead";
const agentFile = join(import.meta.dirname, "..", "..", "agents", `${reviewer}.md`);
const agentModel = existsSync(agentFile) ? readFileSync(agentFile, "utf8").match(/^model:\s*(\S+)/m)?.[1] : "?";
const small = ["XS", "S"].includes(t.estimate) || configOnly;
const model = small && !riskHit ? "sonnet" : `default (${agentModel})`;
const why = riskHit ? "risk paths" : configOnly ? "config-only" : `est:${t.estimate ?? "?"}`;
const shown = [...files].slice(0, 40).map(([f, s]) => `- ${f} (${s})`);
if (files.size > 40) shown.push(`- … ${files.size - 40} more (git diff --stat)`);

console.log(`# reviewer: devteam:${reviewer}, model ${model} (${why}); paste everything below as the prompt`);
console.log(`Review ${t.id} "${t.title}" (${t.kind}, est:${t.estimate ?? "?"}, risk:${tier}${t.risk ? "" : " suggested"}). Project root ${root}.`);
if (TIERS.indexOf(pathTier) > TIERS.indexOf(tier)) console.log(`Risk mismatch: labelled ${tier}, changed paths suggest ${pathTier}. Review at ${pathTier}; say so in your verdict.`);
if (oversize) console.log(`Scope: ${changedLines} changed lines in ${behavioral.length} behavioral files (threshold ~400 / 8). Check the size is justified, or list a logical split.`);
if (onBase) {
  console.log(`Committed straight on ${base} (no worktree): ${own.join(" ")}. Ignore uncommitted files in the checkout (other agents' work).`);
  console.log(`Diff: git -C "${root}" show ${own.join(" ")}`);
} else {
  console.log(`Branch ${branch}${wt ? ` in worktree ${wt.path}` : " (no worktree)"}; base ${base} @ ${sha}.`);
  console.log(`Diff: git -C "${root}" diff ${sha}...${branch}${dirty.length ? ` and git -C "${wt.path}" diff (uncommitted)` : ""}`);
}
console.log(`Changed (${files.size} file${files.size === 1 ? "" : "s"}; read new untracked files directly):\n${shown.join("\n")}`);
console.log(`Acceptance criteria:\n${t.acs.map((a, i) => `${i + 1}. ${a}`).join("\n") || "- (none in the task)"}`);
console.log(`Risk points:\n${risks.slice(0, 6).map((r, i) => `${i + 1}. ${r}`).join("\n")}`);
if (t.read.length) console.log(`Named files (the contract/slices it implements): ${t.read.join(", ")}`);
console.log(`Verify once${wt ? " in the worktree" : ""}: ${verify}`);
console.log(`${visual ? "Visual review only: compare with the page slice and system.md. " : ""}Rules: read only the diff and named files; no repo exploration; judge the diff itself, not the implementer's report. Reply APPROVE or a numbered fix list ≤15 lines. One finding per line: file:line, problem, fix. Last line: VERIFY: <command> → exit <code> (or "not run: why").`);
