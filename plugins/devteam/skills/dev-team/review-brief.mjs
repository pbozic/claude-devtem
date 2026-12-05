#!/usr/bin/env node
// Plans a multi-lens review of one task branch: which reviewers (lenses), on which files, with which model.
//   node review-brief.mjs <project-root> <task-id> [branch] [--mode lean|full] [--fresh] [--print]
//   node review-brief.mjs <project-root> <task-id> --collect             merged verdicts + one fix list
//   node review-brief.mjs <project-root> <task-id> --approve <lens> [note] after a mechanical check of exact fixes
// Branch defaults to the task's "Branch:" line. A task committed straight on the base branch: pass the base branch
// (only commits whose message starts with the task id count, never the checkout's uncommitted files).
//
// Lenses: code (correctness, tests, scope), security, ui (incl. a11y), data (migrations/schema), perf,
// visual (design/image tasks → design-lead), 3d (3d tasks). The primary lens (code, visual or 3d) always runs
// and carries the ACs. Others trigger on changed paths, labels (review:<lens> forces one) and
// risk; the profile's "lenses" limits them. Separate reviewers (each reads its own diff): risk:low → primary + at most
// one (security/data or forced); med → +2 in lean, +3 in full; high → every triggered lens. The rest FOLD into the
// primary brief (its top checks). A bundle (tasks sharing one branch) is reviewed once, under its lead.
// Context economy: each lens brief lists only that lens's files and a diff limited to them, and is written to
// .devteam/reviews/<id>/<lens>.md; the dispatch prompt only points at it. Reviewers write <lens>.verdict.md and
// reply in one line. Re-running plans only lenses that are pending, asked for changes, or whose files changed
// since they approved (--fresh re-runs all). merge.mjs refuses while any planned lens is not APPROVE.
// Gate: before any reviewer, the verify command (CLAUDE.md Verify:, else package.json verify/test) runs once via
// quiet.mjs in the worktree; FAIL dispatches no reviewer and prints the log tail for the implementer. Reviewers
// never run tests. Rounds: after 3 unapproved rounds it stops with ESCALATE (--more allows one more).
// Also flags: scope over ~400 changed lines or 8 behavioral files, removed assertions in test files, and a
// risk label lower than the paths suggest.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { asBundle, bundleOf, agentType, decisions, decisionsFor, resolveConfirm, rulesFor, verifyCommand, RISKS as TIERS, branchName, devteam, git, help, lines, loadBacklog, loadProfile, reviewDir, reviewState, riskOf, suggestRisk, worktrees } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const flagVals = new Set(["--mode", "--approve", "--grade"].map(opt).filter(Boolean));
const pos = args.filter((a) => !a.startsWith("--") && !flagVals.has(a));
const [rootArg, id, branchArg] = pos;
const fail = (m) => (console.error(m), process.exit(1));
const gradesFile = (r) => join(r, ".devteam", "review-grades.jsonl");

// --stats: is the panel earning its cost? Per lens: reviews, approvals, findings per review, and the human grades
// (noise = a finding that wasn't a problem, missed = a problem the lens should have caught).
if (args.includes("--stats")) {
  const r0 = resolve(rootArg ?? ".");
  const rdir = join(r0, ".devteam", "reviews");
  const per = {};
  for (const d of existsSync(rdir) ? readdirSync(rdir) : []) {
    const st = reviewState(r0, d);
    for (const l of st?.lenses ?? []) {
      const p = (per[l.lens] ??= { reviews: 0, approve: 0, findings: 0, good: 0, noise: 0, missed: 0 });
      p.reviews++;
      if (l.verdict === "approve") p.approve++;
      p.findings += l.findings.filter((f) => f.sev !== "unknown").length;
    }
  }
  const gf = gradesFile(r0);
  for (const g of existsSync(gf) ? readFileSync(gf, "utf8").split(/\r?\n/).filter(Boolean).map((x) => JSON.parse(x)) : []) {
    const p = (per[g.lens] ??= { reviews: 0, approve: 0, findings: 0, good: 0, noise: 0, missed: 0 });
    p[g.grade] = (p[g.grade] ?? 0) + 1;
  }
  for (const [lens, p] of Object.entries(per)) {
    const graded = p.good + p.noise;
    console.log(`${lens.padEnd(9)} reviews ${p.reviews} | approve ${p.approve} | findings/review ${(p.findings / (p.reviews || 1)).toFixed(1)} | graded ${graded}${graded ? ` (noise ${Math.round((100 * p.noise) / graded)}%)` : ""} | missed ${p.missed}`);
  }
  if (!Object.keys(per).length) console.log("no reviews yet");
  console.log("A lens with high noise and no missed problems over ~10 graded findings: fold it (profile lenses) or move it to a cheaper model.");
  process.exit(0);
}
if (!rootArg || !id) fail("usage: review-brief.mjs <project-root> <task-id> [branch] [--collect | --approve <lens> | --grade <lens> good|noise|missed] | <root> --stats   (--help)");
const root = resolve(rootArg);
const bk = loadBacklog(root);
// A bundle (tasks sharing one agent branch) is reviewed once, as its lead: all ACs, the highest risk, the summed size.
const t = asBundle(bundleOf(bk ?? { tickets: [] }, bk?.find(id) ?? fail(`unknown task ${id} in ${root}`)));
const dir = reviewDir(root, t.id);
const SEV = { blocker: 0, major: 1, minor: 2, unknown: 3 };

// --grade <lens> good|noise|missed [note]: the human's calibration of a reviewer (sampled, ~1 in 10 reviews).
if (args.includes("--grade")) {
  const lens = opt("--grade") ?? fail("--grade needs a lens");
  const grade = pos.find((x) => ["good", "noise", "missed"].includes(x)) ?? fail("grade: good | noise | missed");
  const note = pos.slice(2).filter((x) => x !== grade).join(" ");
  const st = reviewState(root, t.id);
  mkdirSync(join(root, ".devteam"), { recursive: true });
  appendFileSync(gradesFile(root), `${JSON.stringify({ at: new Date().toISOString(), task: t.id, lens, model: st?.lenses.find((l) => l.lens === lens)?.model ?? "", grade, note })}\n`);
  console.log(`graded ${t.id} ${lens}: ${grade}`);
  process.exit(0);
}

// --collect: merge the verdicts into one status line per lens and one deduped fix list.
if (args.includes("--collect")) {
  const st = reviewState(root, t.id) ?? fail(`no review plan for ${t.id}: run review-brief.mjs ${rootArg} ${t.id}`);
  console.log(`${t.id} review: ${st.lenses.map((l) => `${l.lens} ${l.verdict.toUpperCase()}${l.findings.length ? ` (${l.findings.length})` : ""}`).join(", ")}`);
  // Findings on the same path:line from several lenses merge into one item (worst severity, every lens named).
  const byLoc = new Map();
  for (const f of st.lenses.flatMap((l) => l.findings)) {
    // Unknowns are questions, not defects: never merged into a finding on the same line.
    const k = f.sev === "unknown" ? `?${f.lens}:${f.text}` : (f.text.match(/^\S+:\d+/)?.[0] ?? f.text);
    const g = byLoc.get(k);
    if (!g) byLoc.set(k, { ...f });
    else {
      if (SEV[f.sev] < SEV[g.sev]) g.sev = f.sev;
      if (!g.lens.split("+").includes(f.lens)) (g.text += `; ALSO (${f.lens}) ${f.text.replace(/^\S+:\d+\s*[—-]?\s*/, "")}`), (g.lens += `+${f.lens}`);
    }
  }
  const all = [...byLoc.values()].sort((a, b) => SEV[a.sev] - SEV[b.sev]);
  const must = all.filter((f) => f.sev === "blocker" || f.sev === "major");
  const minor = all.filter((f) => f.sev === "minor");
  const unknown = all.filter((f) => f.sev === "unknown");
  const pending = st.lenses.filter((l) => l.verdict === "pending").map((l) => l.lens);
  if (st.gate) console.log(`gate: ${st.gate.ok ? "PASS" : "FAIL"} ${st.gate.cmd} | round ${st.round ?? 1}`);
  if (must.length) console.log(`Fix list (send as is to the implementer):\n${must.map((f, i) => `${i + 1}. [${f.sev}] ${f.text} (${f.lens})`).join("\n")}`);
  if (minor.length) console.log(`Nits (never block, never cause a round; include only if the implementer is fixing anyway):\n${minor.map((f) => `- ${f.text} (${f.lens})`).join("\n")}`);
  if (unknown.length) console.log(`Unverified (the reviewer couldn't tell; ask the implementer in the same message, or tell the user if it matters):\n${unknown.map((f) => `- ${f.text} (${f.lens})`).join("\n")}`);
  if (pending.length) console.log(`pending: ${pending.join(", ")} (wait for their reply)`);
  else if (st.approved) {
    console.log(`ALL APPROVE (${st.lenses.map((l) => l.lens).join(", ")}) → brief per risk, then merge on the user's OK`);
    // Calibration: about one review in ten, ask the user to grade one finding (or a clean pass) of one lens.
    const rdir = join(root, ".devteam", "reviews");
    const n = existsSync(rdir) ? readdirSync(rdir).length : 0;
    const f = all.find((x) => x.sev !== "unknown");
    if (n % 10 === 0)
      console.log(`calibrate (1 in 10): show the user ${f ? `this ${f.lens} finding: "${f.text}"` : `that ${st.lenses[0].lens} found nothing`} and record their call: review-brief.mjs ${rootArg} ${t.id} --grade ${f?.lens ?? st.lenses[0].lens} good|noise|missed`);
  }
  else
    console.log(
      "next: SendMessage the fix list to the implementer. After the fix: exact one-line fixes → check mechanically (grep/verify) and --approve <lens>; otherwise re-run review-brief.mjs (re-plans only the lenses that asked for changes or whose files changed)",
    );
  process.exit(st.approved ? 0 : 1);
}

// --approve <lens> [note]: the orchestrator closes a lens after mechanically checking exact fixes.
if (args.includes("--approve")) {
  const lens = opt("--approve") ?? fail("--approve needs a lens");
  const st = reviewState(root, t.id) ?? fail(`no review plan for ${t.id}`);
  if (!st.lenses.some((l) => l.lens === lens)) fail(`lens ${lens} is not in the plan (${st.lenses.map((l) => l.lens).join(", ")})`);
  const note = pos.slice(2).join(" ") || "exact fixes checked mechanically";
  writeFileSync(join(dir, `${lens}.verdict.md`), `APPROVE\n(orchestrator: ${note})\n`);
  console.log(`${t.id} ${lens}: APPROVE recorded`);
  process.exit(0);
}

const wanted = branchArg ?? t.branch ?? fail(`${t.id} has no "Branch:" line; pass the branch`);
const branch = branchName(root, wanted) ?? fail(`unknown branch ${wanted}`);
const dt = devteam(root);
const { base } = dt;
const mode = opt("--mode") ?? dt.mode;
const profile = loadProfile(dt.profile);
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

// --- Facts every lens may use -------------------------------------------------------------------------------
const tier = riskOf(t);
const MEDIA = /\.(md|png|jpe?g|webp|gif|svg|ico|pdf|blend1?)$/i;
const code = paths.filter((f) => !MEDIA.test(f));
const text = [...t.labels, ...code].join("\n");
const pathTier = suggestRisk(text);
const GEN = /^(backlog|docs\/briefs)\/|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|Podfile\.lock|composer\.lock)$|(^|\/)(dist|build|generated|__generated__|vendor)\/|\.(min\.js|map|snap)$/i;
const behavioral = [...files].filter(([f, st]) => !GEN.test(f) && /^\+\d/.test(st));
const changedLines = behavioral.reduce((n, [, st]) => n + st.match(/\d+/g).slice(0, 2).reduce((a, b) => a + Number(b), 0), 0);
const oversize = changedLines > 400 || behavioral.length > 8;
const CONFIG = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|\.gitignore|\.editorconfig|\.[\w-]+rc(\.\w+)?|[\w.-]+\.config\.[cm]?[jt]s|tsconfig[\w.-]*\.json|turbo\.json)$|^\.github\/|\.(ya?ml|toml|md)$/i;
const configOnly = paths.every((f) => CONFIG.test(f));
// Decision records added or changed by this diff (proposed ADRs: the user decides them at merge).
const adrFiles = paths.filter((f) => /^docs\/decisions\/\d{3,4}-/.test(f));
const DEPS = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Podfile(\.lock)?|Package\.(swift|resolved)|composer\.(json|lock)|requirements[\w.-]*\.txt|pyproject\.toml|Cargo\.(toml|lock)|go\.(mod|sum)|Gemfile(\.lock)?)$/;
const deps = paths.filter((f) => DEPS.test(f));
const tests = paths.filter((f) => /\.(test|spec)\.\w+$|Tests?\.swift$|(^|\/)(__tests__|tests?|e2e|spec)\//i.test(f));
const ASSERT = /\b(expect|assert\w*|should|toBe|toEqual|toThrow|toMatch|XCTAssert\w*|pytest\.raises)\b/;
const weakened = onBase
  ? []
  : tests.filter((f) => lines(git(root, "diff", `${base}...${branch}`, "--", f).out).some((l) => l.startsWith("-") && !l.startsWith("---") && ASSERT.test(l)));

// Path classes per lens.
const SEC = /auth|login|logout|session|jwt|oauth|passw|token|magic.?link|otp|payment|stripe|checkout|billing|invoice|webhook|(^|\/)\.env|secret|credential|api.?key|\brls\b|polic(y|ies)|grant|permission|\broles?\b|acl|upload|storage|bucket|multipart|avatar|middleware|crypto|sanitiz|escape|cookie|cors|csp|headers|(^|\/)(api|routes?|controllers?|handlers?|server|functions)\/|functions\.php$|\.htaccess$/i;
const UI = /(^|\/)(components|ui|screens|pages|views?|templates?|layouts?)\/|\.(css|scss|sass|less|html|vue|svelte|astro|twig|blade\.php|storyboard|xib)$|(^|\/)(page|layout|template)\.[jt]sx?$|\.[jt]sx$|View\.swift$/i;
const DATA = /migrations?\/|schema|prisma|\.sql$|seed|(^|\/)(models?|entities|repositor(y|ies))\/|\.xcdatamodeld?\//i;
const PERF = /(^|\/)(api|routes?|controllers?|handlers?|server|services?|queries|repositor(y|ies)|models?)\/|\.sql$|(^|\/)(page|layout)\.[jt]sx?$|(^|\/)(next|vite|webpack|astro)\.config/i;
const secFiles = code.filter((f) => SEC.test(f) || DEPS.test(f));
const uiFiles = code.filter((f) => UI.test(f));
const dataFiles = code.filter((f) => DATA.test(f));
const perfFiles = code.filter((f) => PERF.test(f));
const ios = paths.some((f) => /\.swift$/.test(f));
const forced = t.labels.filter((l) => l.startsWith("review:")).map((l) => l.slice(7));
const primary = ["design", "image"].includes(t.kind) ? "visual" : t.kind === "3d" ? "3d" : "code";

// --- Lens checklists ----------------------------------------------------------------------------------------
const SEC_HITS = [
  [/auth|login|session|jwt|oauth|passw|magic.?link|otp|token/i, "auth: protected routes and handlers check the session server-side; tokens expire and rotate; nothing sensitive in logs, URLs or client storage"],
  [/payment|stripe|checkout|billing|invoice/i, "payments: amounts computed server-side; webhook signatures verified; handlers idempotent"],
  [/webhook/i, "webhooks: signature verified before parsing; replay-safe; failures don't leak internals"],
  [/(^|\/)\.env|secret|credential|api.?key/i, "secrets: no values committed; new vars only in .env.example and docs; read from env, never logged"],
  [/\brls\b|polic(y|ies)|grant|permission|\broles?\b|acl/i, "authorization: checked per object server-side; RLS on for new tables with least-privilege policies; no service-role key client-side"],
  [/upload|storage|bucket|multipart|avatar/i, "uploads: type and size checked server-side; EXIF/GPS stripped; bucket not publicly writable; server-chosen file names"],
  [/cookie|cors|csp|headers/i, "headers: cookies HttpOnly/Secure/SameSite; CORS not wildcard with credentials; CSP not weakened"],
];
const lensChecks = {
  code: () => {
    const c = [];
    if (weakened.length) c.push(`weakened tests? assertions removed in ${weakened.join(", ")}: each removal is justified by changed behavior, not to get green`);
    if (tier === "high") c.push("high risk: negative and failure tests exist for the changed behavior; invariants hold under concurrent requests and dependency failure");
    if (configOnly) c.push("config-only: confirm no behavior change; the values match the task");
    else c.push(tests.length ? `tests: ${tests.length} test file(s); they assert the ACs (not internals) and pass in the verify run` : "tests: none in the diff; each AC is covered elsewhere, or the reason is stated");
    c.push("correctness: every AC is met by the diff; edge cases and error paths handled");
    if (t.kind === "be") c.push("API: input validated at the boundary; responses and errors exactly per the contract");
    if (deps.length) c.push(`dependencies: each added package is justified by a decision record (${adrFiles.length ? `added: ${adrFiles.join(", ")}` : "none in the diff: major unless an accepted one covers it"}), duplicates nothing already there; lockfile matches`);
    if (adrFiles.length) c.push(`decision records in the diff (${adrFiles.join(", ")}): clear Decision line, real alternatives and consequences, \`applies\` globs cover the affected paths, a contradicted older record is named in supersedes:. Accepted records are never edited (a change is a new record)`);
    if (["M", "L"].includes(t.estimate)) c.push("over-engineering: no speculative abstractions, layers or deps beyond the ACs");
    c.push("scope: nothing outside the task (stray files, build output, unrelated refactors); conventions of the slice followed");
    return c;
  },
  security: () => {
    const c = SEC_HITS.filter(([re]) => re.test(`${secFiles.join("\n")}\n${t.labels.join(" ")}`)).map(([, s]) => s);
    c.push("input: validated and encoded at every new boundary (injection, XSS, path traversal, SSRF, mass assignment)");
    c.push("errors and logs: no stack traces, secrets or PII to clients or logs");
    if (deps.length) c.push(`dependencies (${deps.join(", ")}): maintained, no known vulnerabilities (ecosystem audit command), no surprising install scripts`);
    return c;
  },
  ui: () =>
    ios
      ? [
          "matches the design (screens/slice); system components and tokens; every state (loading, empty, error, disabled)",
          "accessibility: VoiceOver labels and traits, Dynamic Type without truncation, contrast, ≥44pt targets",
          "dark mode, safe areas, landscape/iPad if supported",
          "no business logic in views; state ownership clear",
        ]
      : [
          "matches the mockup and page slice; design tokens only, no magic values",
          "every state (loading, empty, error, disabled, long text) present",
          "accessibility: semantic elements, labels, keyboard and focus order, visible focus, contrast ≥4.5:1, targets ≥44px",
          "responsive at 390 and 1200 px: no overflow; images sized and lazy below the fold",
        ],
  data: () => [
    "migration: additive or reversible; destructive steps split, with backup/backfill; down path works",
    "constraints, foreign keys and indexes for the new queries; nullability and types match the contract",
    "existing rows: defaults/backfill correct; no long locks on large tables",
    "generated client/types, seed and fixtures in sync with the schema",
  ],
  perf: () => [
    "queries: no N+1, unbounded selects or missing pagination; indexes for new filters/sorts",
    "no unbounded loops, allocations or synchronous I/O on hot paths or over user input",
    "client: no heavy new dependencies or large assets in the initial load; images sized, lazy, modern formats",
    "caching: correct keys and invalidation; nothing user-specific cached publicly",
  ],
  visual: () => [
    "visual: matches the page slice and system.md; real copy verbatim from the content slice; every listed state shown",
    "budget: ≤10 frames unless est:L; DOM/script checks (overflow, ≥44px targets, contrast) over screenshots, ≤2 screenshots",
    "accessibility: contrast, focus visibility, readable type sizes in every frame",
  ],
  "3d": () => [
    "check.py passes: budgets, naming, applied transforms, no missing textures, unit scale, export settings",
    "the preview render matches the art direction (docs/design/3d.md) and the reference",
    "scripts are idempotent: a re-run produces the same scene; no absolute paths or machine-specific settings",
    "assets: naming, collections and materials per docs/design/3d.md; textures packed or relative",
  ],
};

// --- Plan the lenses ----------------------------------------------------------------------------------------
const allowed = profile.lenses ?? ["code", "security", "ui", "data", "perf", "visual", "3d"];
const trig = {
  security: primary === "code" && (secFiles.length > 0 || tier === "high"),
  ui: primary === "code" && (uiFiles.length > 0 || t.figma.length > 0),
  data: primary !== "visual" && dataFiles.length > 0,
  perf: primary === "code" && perfFiles.length > 0 && (mode === "full" || tier === "high"),
};
const PRIORITY = ["security", "data", "ui", "perf"];
const extra = PRIORITY.filter((l) => (trig[l] || forced.includes(l)) && allowed.includes(l));
// Separate reviewers cost a full read each; low risk gets the primary plus at most one (security/data or forced),
// med up to 2 extra in lean and 3 in full, high every triggered lens. The rest fold into the primary brief.
const wantsOwn = (l) => forced.includes(l) || tier === "high" || (tier === "med" && (mode === "full" || ["security", "data"].includes(l))) || (tier === "low" && ["security", "data"].includes(l));
const ownCap = tier === "high" ? 9 : tier === "med" ? (mode === "full" ? 3 : 2) : 1;
let separate = extra.filter(wantsOwn).slice(0, Math.max(ownCap, forced.length));
const folded = extra.filter((l) => !separate.includes(l));
const lensFiles = {
  code: code.length ? code : paths,
  visual: paths,
  "3d": paths,
  security: secFiles.length ? secFiles : code,
  ui: uiFiles.length ? uiFiles : code,
  data: dataFiles.length ? dataFiles : code,
  perf: perfFiles.length ? perfFiles : code,
};
const small = ["XS", "S"].includes(t.estimate) || configOnly;
const modelFor = (l) => {
  if (l === "visual") return null; // design-lead default
  if (l === "code") return tier === "high" || t.estimate === "L" ? "opus" : "sonnet";
  if (["security", "data"].includes(l)) return tier === "high" ? "opus" : "sonnet";
  return tier === "high" ? "sonnet" : "haiku"; // ui, perf, 3d: checklist lenses on a few files
};
const lenses = [primary, ...separate].map((lens) => ({
  lens,
  agent: lens === "visual" ? "design-lead" : "reviewer",
  model: modelFor(lens),
  files: lensFiles[lens],
  skills: profile.skills?.[`lens:${lens}`] ?? [],
}));

// Incremental re-review: keep an APPROVE whose files did not change since it was given.
const diffHash = (fs) => {
  const scope = ["--", ...fs];
  const d = onBase ? own.map((c) => git(root, "show", "--format=", c, ...scope).out).join("\n") : git(root, "diff", `${base}...${branch}`, ...scope).out;
  const u = wt ? git(wt.path, "diff", ...scope).out : "";
  return createHash("sha1").update(`${d}\n${u}`).digest("hex").slice(0, 12);
};
for (const l of lenses) l.hash = diffHash(l.files);
const prev = args.includes("--fresh") ? null : reviewState(root, t.id);
const kept = [];
if (prev) {
  for (const l of lenses) {
    const p = prev.lenses.find((x) => x.lens === l.lens);
    if (p?.verdict === "approve" && p.hash === l.hash) kept.push(l.lens);
  }
}
if (args.includes("--fresh") && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
for (const l of lenses) if (!kept.includes(l.lens)) rmSync(join(dir, `${l.lens}.verdict.md`), { force: true });

// --- Verify command (primary lens only) ---------------------------------------------------------------------
const kit = import.meta.dirname;
const verify = primary === "visual" ? null : verifyCommand(root);

// --- Gate: the checks run ONCE, here in a script, before any reviewer is paid for. Reviewers never run them.
// Re-runs only when the diff changed since the last gate. FAIL → no reviewers; the log tail goes to the implementer.
const allHash = diffHash(paths);
let gate = prev?.gate?.hash === allHash ? prev.gate : null;
// Decision confirm commands (accepted records governing the changed files) run in the same gate: a decision with a
// confirm command is enforced by a script. A record the diff proposes to supersede is not enforced.
const superseding = new Set(decisions(root).filter((d) => paths.includes(d.rel) && d.supersedes).map((d) => d.supersedes.toLowerCase()));
const confirms = decisionsFor(root, code, null).filter((d) => d.status === "accepted" && d.confirm && !superseding.has(d.id.toLowerCase()));
// Where the branch's code is: its worktree, or the main checkout when the branch is checked out there (pair mode,
// or a task committed on base). Elsewhere the gate would test the wrong code: skip it and say so.
const gateCwd = wt?.path ?? (onBase || git(root, "rev-parse", "--abbrev-ref", "HEAD").out === branch ? root : null);
if (!gateCwd && !gate) console.log(`gate skipped: ${branch} is not checked out (no worktree); check it out or add a worktree to gate it`);
if (!gate && gateCwd && (verify || confirms.length) && !args.includes("--no-gate")) {
  const runQ = (c) => spawnSync(process.execPath, [join(kit, "quiet.mjs"), "--tail", "30", "--cwd", gateCwd, "--", c], { encoding: "utf8", maxBuffer: 64 << 20 });
  const parts = [];
  let ok = true;
  if (verify) {
    const r = runQ(verify);
    ok = r.status === 0;
    parts.push(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim());
  }
  for (const d of confirms) {
    const r = runQ(resolveConfirm(d.confirm));
    if (r.status !== 0) (ok = false), parts.push(`DECISION ${d.id} VIOLATED (${d.decision || d.title}): ${`${r.stdout ?? ""}${r.stderr ?? ""}`.trim()}`);
  }
  gate = { hash: allHash, ok, cmd: [verify, ...confirms.map((d) => `confirm ${d.id}`)].filter(Boolean).join(" + "), at: new Date().toISOString() };
  writeFileSync(join(dir, "checks.md"), `${parts.join("\n\n")}\n`);
}
// Rounds: each re-plan after a non-approved state is a new round; past MAX_ROUNDS the loop stops for the user.
const MAX_ROUNDS = 3;
const round = prev && !prev.approved ? (prev.round ?? 1) + 1 : prev?.round ?? 1;
const savePlan = () =>
  writeFileSync(
    join(dir, "plan.json"),
    JSON.stringify(
      { task: t.id, ...(t.bundle ? { bundle: t.bundle } : {}), branch, base: sha, mode, risk: tier, primary, folded, round, gate, at: new Date().toISOString(), lenses: lenses.map(({ lens, agent, model, hash, files: f }) => ({ lens, agent, model, hash, files: f.length })) },
      null,
      1,
    ),
  );
if (gate && !gate.ok) {
  savePlan();
  console.log(`GATE FAIL ${t.id} round ${round}: ${gate.cmd} (no reviewers dispatched)`);
  console.log(readFileSync(join(dir, "checks.md"), "utf8").trim());
  console.log(`next: SendMessage the implementer "checks fail: <the lines above>; fix until the gate passes (${gate.cmd}); never weaken a test or a decision check; then report"; then re-run review-brief.mjs`);
  process.exit(1);
}
if (round > MAX_ROUNDS && !args.includes("--more")) {
  savePlan();
  console.log(`ESCALATE ${t.id}: round ${round} > ${MAX_ROUNDS}. Stop the fix loop: show the user review-brief.mjs ${rootArg} ${t.id} --collect and ask (re-scope, split, take over, or --more for one more round).`);
  process.exit(2);
}

// Security tools (non-blocking, deterministic): when a security lens runs (own or folded), the gate also runs a
// dependency audit (changed lockfile/manifest) and semgrep on the security files if it's installed, or CLAUDE.md
// "- Security checks: <cmd>". The security reviewer triages their findings first instead of searching from scratch.
const secLens = lenses.some((l) => l.lens === "security") || folded.includes("security");
let toolsNote = "";
if (secLens && gate?.ok && !args.includes("--no-gate")) {
  const cwd = gateCwd ?? root;
  const have = (bin) => spawnSync(bin, ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).status === 0;
  const cmds = [];
  if (dt["security checks"] && dt["security checks"] !== "-") cmds.push(dt["security checks"]);
  else {
    if (deps.length && existsSync(join(root, "package.json"))) {
      const pmA = existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm audit --prod --audit-level high" : existsSync(join(root, "yarn.lock")) ? "yarn npm audit --severity high" : "npm audit --omit=dev --audit-level=high";
      cmds.push(pmA);
    }
    if (secFiles.length && have("semgrep")) cmds.push(`semgrep scan --config auto --error --quiet ${secFiles.map((f) => `"${f}"`).join(" ")}`);
  }
  const outs = cmds.map((c) => {
    const r = spawnSync(process.execPath, [join(kit, "quiet.mjs"), "--tail", "25", "--cwd", cwd, "--", c], { encoding: "utf8", maxBuffer: 32 << 20 });
    return `${`${r.stdout ?? ""}${r.stderr ?? ""}`.trim()}`;
  });
  if (outs.length) {
    writeFileSync(join(dir, "security-tools.md"), `${outs.join("\n\n")}\n`);
    toolsNote = outs.some((o) => o.startsWith("FAIL"))
      ? `Security tools reported findings (${join(dir, "security-tools.md")}): triage each FIRST (confirm it as a finding with path:line, or dismiss it with a one-line reason), then the checklist.`
      : `Security tools passed (${cmds.join("; ")}): don't re-check what they cover; focus on logic (authz, data exposure, trust boundaries).`;
  }
}

// Gate-only: risk:low and XS in any mode (XS/S in lean), nothing security/data-shaped, no red flags → the passing gate is the review.
const gateOnly =
  (mode !== "full" || t.estimate === "XS") && tier === "low" && small && primary === "code" && gate?.ok && !forced.length && !extra.some((l) => ["security", "data"].includes(l)) && !weakened.length && !oversize && pathTier === "low";
if (gateOnly && !args.includes("--panel")) {
  writeFileSync(join(dir, "code.verdict.md"), `APPROVE\n(gate-only: ${mode}, risk:low, est:${t.estimate ?? "?"}; ${verify} passed; no reviewer agent)\n`);
  lenses.splice(1);
  savePlan();
  console.log(`review ${t.id} gate-only: PASS ${verify} → APPROVE recorded, no reviewer dispatched (${mode}, risk:low, est:${t.estimate ?? "?"}; --panel forces reviewers)`);
  process.exit(0);
}

// Figma frames the task names: make sure their picture + spec are cached (FIGMA_TOKEN set), for the UI lens.
const uiReviewed = lenses.some((l) => l.lens === "ui") || folded.includes("ui") || primary === "visual";
let frames = [];
if (t.figma.length && uiReviewed) {
  if (process.env.FIGMA_TOKEN) spawnSync(process.execPath, [join(kit, "figma.mjs"), "pull", root, ...t.figma], { encoding: "utf8" });
  const idxF = join(root, ".devteam", "figma", "index.json");
  const idx = existsSync(idxF) ? JSON.parse(readFileSync(idxF, "utf8")) : {};
  frames = t.figma.map((u) => {
    const m = u.match(/figma\.com\/(?:design|file|proto)\/([A-Za-z0-9]+)[^?]*\?.*?node-id=([0-9]+[-:][0-9]+)/);
    const e = m && idx[`${m[1]}:${m[2].replace("-", ":")}`];
    return e ? `- ${u}: picture ${join(root, ".devteam", "figma", `${e.slug}.png`)}, spec ${join(root, ".devteam", "figma", `${e.slug}.spec.md`)}` : `- ${u} (not cached: FIGMA_TOKEN unset; compare against the implementer's notes)`;
  });
}

// --- Write one brief per lens -------------------------------------------------------------------------------
const refsFor = (lens) => {
  if (lens === primary) return t.read;
  if (lens === "ui") return t.read.filter((r) => /design|03-|content|mockup|system/i.test(r));
  return t.read.filter((r) => /contract|backend|tech\/|04-|05-/i.test(r));
};
const diffCmd = (fs) => {
  const limit = fs.length < paths.length && fs.length <= 20 ? ` -- ${fs.map((f) => `"${f}"`).join(" ")}` : "";
  if (onBase) return `git -C "${root}" show ${own.join(" ")}${limit}`;
  return `git -C "${root}" diff ${sha}...${branch}${limit}${dirty.length ? ` and git -C "${wt.path}" diff${limit} (uncommitted)` : ""}`;
};
const others = (lens) => lenses.map((l) => l.lens).filter((x) => x !== lens);
for (const l of lenses) {
  if (kept.includes(l.lens)) continue;
  const isPrimary = l.lens === primary;
  let checks = lensChecks[l.lens]();
  if (isPrimary) for (const f of folded) checks.push(...lensChecks[f]().slice(0, 2).map((c) => `(${f}) ${c}`));
  checks = checks.slice(0, isPrimary ? 6 + 2 * folded.length : 6);
  const verdict = join(dir, `${l.lens}.verdict.md`);
  const fl = l.files.slice(0, 40).map((f) => `- ${f} (${files.get(f)})`);
  if (l.files.length > 40) fl.push(`- … ${l.files.length - 40} more`);
  const refs = refsFor(l.lens);
  const ot = others(l.lens);
  const b = [];
  b.push(`# Review ${t.id}, lens: ${l.lens}`);
  b.push(`Task "${t.title}" (${t.kind}, est:${t.estimate ?? "?"}, risk:${tier}${t.risk ? "" : " suggested"}). Project root ${root}.`);
  if (t.labels.includes("human"))
    b.push("Written by the user by hand (a learning task). Same bar, same severities; but each finding says WHY in one clause (the principle), and point out one thing done well in the verdict's first line after APPROVE/CHANGES.");
  if (TIERS.indexOf(pathTier) > TIERS.indexOf(tier)) b.push(`Risk mismatch: labelled ${tier}, changed paths suggest ${pathTier}. Review at ${pathTier}; say so in your verdict.`);
  if (isPrimary && oversize) b.push(`Scope: ${changedLines} changed lines in ${behavioral.length} behavioral files (threshold ~400 / 8). Check the size is justified, or list a logical split.`);
  if (onBase) b.push(`Committed straight on ${base} (no worktree): ${own.join(" ")}. Ignore uncommitted files in the checkout (other agents' work).`);
  else b.push(`Branch ${branch}${wt ? ` in worktree ${wt.path}` : " (no worktree)"}; base ${base} @ ${sha}.`);
  b.push(`Diff: ${diffCmd(l.files)}`);
  b.push(`\nYour files (${l.files.length}; read new untracked files directly):\n${fl.join("\n")}`);
  if (isPrimary) b.push(`\nAcceptance criteria:\n${t.acs.map((a, i) => `${i + 1}. ${a}`).join("\n") || "- (none in the task)"}`);
  b.push(`\nCheck (this lens only${ot.length ? `; ${ot.join(", ")} ${ot.length > 1 ? "are" : "is"} reviewed separately` : ""}):\n${checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}`);
  if (refs.length) b.push(`\nNamed files (the contract/slices it implements): ${refs.join(", ")}`);
  if (frames.length && (l.lens === "ui" || (isPrimary && (folded.includes("ui") || primary === "visual"))))
    b.push(`\nDesign frames (the source of truth for layout, spacing, type and color; token names in each spec, "!value" = off-scale):\n${frames.join("\n")}\nCompare: one screenshot of the built page at each frame's width (Playwright script, ≤2 screenshots), next to the picture. Spacing, type and color must use the spec's token names, not near values.`);
  const inForce = decisionsFor(root, l.files, t.id).filter((d) => !adrFiles.includes(d.rel));
  if (inForce.length)
    b.push(`\nDecisions in force for these files: the diff must not contradict them (a contradiction is a blocker unless the diff adds a proposed record superseding it):\n${inForce.map((d) => `- ${d.id} (${d.status}): ${d.decision || d.title}`).join("\n")}`);
  b.push(`Skills: ${l.skills.join(", ") || "none"}.`);
  const pr = rulesFor(root, l.agent);
  if (pr) b.push(`Project rules (check the diff against them too): ${pr}`);
  if (toolsNote && (l.lens === "security" || (isPrimary && folded.includes("security")))) b.push(`\n${toolsNote}`);
  if (primary === "visual" && isPrimary) b.push("\nOpen the mockup at 390 and 1200 px; DOM/script checks first.");
  else if (gate?.ok) b.push(`\nChecks: PASS (\`${verify}\`, ran by the gate; log ${join(dir, "checks.md")}). Do NOT run tests, builds, linters or installs. One targeted grep or tiny script to prove a finding is fine.`);
  else b.push(`\nChecks: ${verify ? "gate skipped (--no-gate)" : "no verify command found"}: rely on the implementer's VERIFY line and say so if a finding depends on it. Do NOT run the suite.`);
  b.push(
    "\nRules: read only the diff, your files and the named files; no repo exploration; judge the diff itself, not the implementer's report. Report only findings in your lens.",
    `Verdict: write ${verdict}`,
    "- line 1: APPROVE (no blocker/major) or CHANGES",
    "- then ≤12 findings, one per line: - [blocker|major|minor|unknown] path:line — problem → fix (no style or formatting: linters own it; minor = nit, never blocks; unknown = you could not verify it from the diff and named files: say what, do not guess)",
    "- nothing else",
    `Reply with exactly one line: LENS ${l.lens} <APPROVE|CHANGES> <n blocker/major>: ${verdict}`,
  );
  writeFileSync(join(dir, `${l.lens}.md`), `${b.join("\n")}\n`);
}
savePlan();

// --- Output: the plan and the dispatch lines (the briefs stay out of the orchestrator's context) ---------------
const todo = lenses.filter((l) => !kept.includes(l.lens));
const desc = (l) => `${l.lens} (${l.files.length} file${l.files.length === 1 ? "" : "s"}, ${l.model ?? "default"})`;
console.log(
  `review ${t.id} round ${round} | gate ${gate ? (gate.ok ? "PASS" : "FAIL") : verify ? "skipped" : "none"} | risk:${tier} est:${t.estimate ?? "?"} mode ${mode} | lenses: ${lenses.map(desc).join(", ")}${folded.length ? ` | folded into ${primary}: ${folded.join(", ")}` : ""}${kept.length ? ` | kept APPROVE: ${kept.join(", ")}` : ""}`,
);
if (TIERS.indexOf(pathTier) > TIERS.indexOf(tier)) console.log(`risk mismatch: labelled ${tier}, paths suggest ${pathTier} (consider: backlog task edit ${t.id} -l risk:${pathTier})`);
if (oversize) console.log(`scope: ${changedLines} lines / ${behavioral.length} files over the threshold (flagged in the ${primary} brief)`);
if (weakened.length) console.log(`weakened tests? ${weakened.join(", ")}`);
if (!todo.length) console.log(`nothing to re-review: every lens approved this diff → review-brief.mjs ${rootArg} ${t.id} --collect`);
else {
  console.log(`dispatch${todo.length > 1 ? " in ONE message (parallel)" : ""}:`);
  for (const l of todo) {
    const o = [`subagent_type: "${agentType(root, l.agent)}"`];
    if (l.model) o.push(`model: "${l.model}"`);
    if (todo.length > 1) o.push("run_in_background: true");
    console.log(`Agent(${o.join(", ")}, prompt: "Review ${t.id}, lens ${l.lens}: follow ${join(dir, `${l.lens}.md`)} exactly.")`);
  }
  console.log(`then: review-brief.mjs ${rootArg} ${t.id} --collect`);
}
if (args.includes("--print")) for (const l of todo) console.log(`\n${readFileSync(join(dir, `${l.lens}.md`), "utf8")}`);
