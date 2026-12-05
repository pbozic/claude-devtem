#!/usr/bin/env node
// Merges one reviewed task branch into the base branch, marks the task Done and cleans up.
//   node merge.mjs <project-root> <task-id> [branch] [--dry-run] [--no-verify]     (branch defaults to the task's "Branch:" line)
// 1. Checks: the base checkout is on the base branch (CLAUDE.md "Base branch:", default main), no merge in
//    progress, the branch has commits, and no file it changes (git diff --name-only <base>...<branch>) is
//    uncommitted in the base checkout. Any overlap aborts and is listed.
// 2. git merge --no-ff -m "Merge <task-id>: <title>"; retries up to 8x (~2 min) on "cannot lock ref" or a busy index.lock.
//    A conflict in the lockfile alone is regenerated (base lockfile + install); any other conflict aborts the merge.
// 3. backlog task edit <id> -s Done, then commits only that task file ("<task-id>: done"), never git commit -a.
// 4. Unlocks and removes the branch's worktree and deletes the branch (git branch -d). A Windows "Permission
//    denied" on the folder is reported and followed by git worktree prune. A dirty worktree is kept and reported.
// 5. Runs the verify command (package.json "verify", else "test") on the base unless --no-verify; a failure is re-run once (load flakes). Prints
//    "verify: PASS" or "verify: FAIL (main is red: ...)" with the last ~15 output lines and exits 1 on FAIL.
//    Never reverts: a FAIL writes .devteam/red.json, which blocks further merges until `merge.mjs <root> --recheck` passes.
// Prints a summary. --dry-run runs the checks and prints the plan (incl. the verify command); it changes nothing.
// Human ownership: a risk:high task needs docs/briefs/<task-id>.md (on the branch or the base) before it merges
// (--no-brief overrides, and is recorded). Step 3 also appends "Accepted: <git user> <date> merge=<sha> brief=<path>"
// to the task file, and accepts the decision records (docs/decisions/) the branch proposed (--keep-proposed skips). Review panel: when review-brief.mjs planned lenses for the task (.devteam/reviews/<id>/), every
// lens must be APPROVE; risk:high needs a panel at all (--no-review overrides, recorded). Afterwards it lists docs/code/ knowledge sections made stale by the merge.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { asBundle, bundleOf, branchName, decisions, supersedeOld, reviewState, devteam, git, help, lines, loadBacklog, riskOf, sh, staleKnowledge, verifyCommand, worktrees } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const noVerify = args.includes("--no-verify");
const [rootArg, id, branchArg] = args.filter((a) => !a.startsWith("--"));
const fail = (m) => (console.error(`abort: ${m}`), process.exit(1));
if (!rootArg || (!id && !args.includes("--recheck"))) fail("usage: merge.mjs <project-root> <task-id> [branch] [--dry-run] [--no-verify] | <project-root> --recheck   (--help)");
const root = resolve(rootArg);

// A red base blocks further merges: .devteam/red.json is written on a failed verify and removed on a pass.
// --recheck runs only the verify (after a fix lands) and clears the mark on PASS.
const redFile = join(root, ".devteam", "red.json");
function verifyBase(task) {
  const cmd = verifyCommand(root);
  if (!cmd) return;
  let v = sh(cmd, [], { cwd: root, maxBuffer: 64 << 20 });
  let note = "";
  if (!v.ok) {
    // A loaded machine (many agents) makes timing tests flaky: one re-run tells a flake from a real failure.
    const first = lines(`${v.out}\n${v.err}`).find((l) => /^\s*Failed:/.test(l))?.trim() ?? "first run failed";
    console.log(`verify: failed once (${first}), re-running to rule out a flake`);
    v = sh(cmd, [], { cwd: root, maxBuffer: 64 << 20 });
    note = v.ok ? ` (flaky first run: ${first})` : "";
  }
  if (v.ok) {
    if (existsSync(redFile)) rmSync(redFile);
    console.log(`verify: PASS${note}`);
    return;
  }
  const tail = lines(`${v.out}\n${v.err}`).slice(-15);
  mkdirSync(dirname(redFile), { recursive: true });
  writeFileSync(redFile, JSON.stringify({ task, at: new Date().toISOString(), tail }, null, 2));
  console.log("verify: FAIL twice (main is red: fix it, then run node merge.mjs <root> --recheck)");
  console.log(tail.join("\n"));
  process.exit(1);
}
if (args.includes("--recheck")) {
  verifyBase(existsSync(redFile) ? JSON.parse(readFileSync(redFile, "utf8")).task : "recheck");
  process.exit(0);
}
if (existsSync(redFile) && !dry) {
  const red = JSON.parse(readFileSync(redFile, "utf8"));
  fail(`the base is red since the ${red.task} merge (${red.at}). Fix it, then run: node merge.mjs ${rootArg} --recheck`);
}
const bk0 = loadBacklog(root);
// A bundle (tasks sharing one agent branch) merges once, as its lead; every member is marked Done.
const crew = bundleOf(bk0 ?? { tickets: [] }, bk0?.find(id) ?? fail(`unknown task ${id} in ${root}`));
const t = asBundle(crew);
const ids = crew.map((x) => x.id).join("+");
// Team mode: nothing merges locally. The PR is merged on GitHub (after a teammate's approval); pr.mjs land does it
// (with the user's OK, which is why merge.mjs was called) and the bookkeeping. --dry-run only shows the PR status.
if (devteam(root).team) {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "pr.mjs"), "land", root, t.id, ...(dry ? [] : ["--merge"])], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const wanted = branchArg ?? t.branch ?? fail(`${t.id} has no "Branch:" line; pass the branch`);
const branch = branchName(root, wanted) ?? fail(`unknown branch ${wanted}`);
const { base } = devteam(root);
const one = (s) => lines(s).filter((l) => !/^warning: /.test(l)).slice(0, 3).join(" / ");

// 1. Checks.
const cur = git(root, "branch", "--show-current").out;
if (cur !== base) fail(`the base checkout is on "${cur}", not "${base}"`);
const gitDir = git(root, "rev-parse", "--absolute-git-dir").out;
if (existsSync(join(gitDir, "MERGE_HEAD"))) fail("a merge is already in progress in the base checkout");
const changed = git(root, "diff", "--name-only", "-z", `${base}...${branch}`).out.split("\0").filter(Boolean);
if (!changed.length) fail(`${branch} has no commits beyond ${base} (review mode: commit the approved changes first)`);
const z = git(root, "status", "--porcelain", "-z").out.split("\0").filter(Boolean);
const dirty = new Set();
for (let i = 0; i < z.length; i++) {
  dirty.add(z[i].slice(3));
  if (/^[RC]/.test(z[i])) dirty.add(z[++i]); // rename/copy: the old path follows
}
const overlap = changed.filter((f) => dirty.has(f));
if (overlap.length) fail(`uncommitted in the base checkout and changed by ${branch}:\n  ${overlap.join("\n  ")}\ncommit or stash these first`);
// Agents committing in the same checkout stage files for a few seconds: wait up to ~1 min before giving up.
let staged = lines(git(root, "diff", "--cached", "--name-only").out);
for (let i = 0; staged.length && !dry && i < 6; i++) {
  console.log(`index busy (${staged.length} staged by another commit), waiting ${i + 1}/6`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
  staged = lines(git(root, "diff", "--cached", "--name-only").out);
}
if (staged.length) fail(`staged changes in the base checkout (git merge needs a clean index):\n  ${staged.join("\n  ")}\ncommit or unstage them first`);
const wt = worktrees(root).find((w) => w.branch === branch);
const msg = `Merge ${ids}: ${t.title}`;
// Brief: required for risk:high (the human must be able to explain the change before it lands).
const briefRel = `docs/briefs/${t.id}.md`;
const hasBrief = existsSync(join(root, briefRel)) || git(root, "cat-file", "-e", `${branch}:${briefRel}`).ok || (wt && existsSync(join(wt.path, briefRel)));
const risk = riskOf(t);
if (risk === "high" && !hasBrief && !args.includes("--no-brief"))
  fail(`${t.id} is risk:high and has no ${briefRel}. Run brief.mjs ${rootArg} ${t.id} and the knowledge agent, review it with the user, or pass --no-brief (recorded).`);
// Review panel: every planned lens APPROVE; risk:high must have had one.
const panel = reviewState(root, t.id);
const noReview = args.includes("--no-review");
if (panel && !panel.approved && !noReview)
  fail(`${t.id} review not approved: ${panel.lenses.filter((l) => l.verdict !== "approve").map((l) => `${l.lens} ${l.verdict}`).join(", ")}. Run review-brief.mjs ${rootArg} ${t.id} --collect, or pass --no-review (recorded).`);
if (!panel && risk === "high" && !noReview) fail(`${t.id} is risk:high and was never reviewed: run review-brief.mjs ${rootArg} ${t.id}, or pass --no-review (recorded).`);
const reviewTag = panel ? panel.lenses.map((l) => l.lens).join("+") : noReview ? "skipped(--no-review)" : "-";
const user = git(root, "config", "user.name").out || "unknown";
const accepted = `Accepted: ${user} ${new Date().toISOString().slice(0, 16).replace("T", " ")} risk=${risk} review=${reviewTag} brief=${hasBrief ? briefRel : args.includes("--no-brief") ? "skipped(--no-brief)" : "-"}`;
const vcmd = verifyCommand(root);
const taskRel =(file) => relative(root, file).replace(/\\/g, "/");

if (dry) {
  console.log(`dry-run, nothing changed. checks ok: on ${base}, ${changed.length} changed file(s), none uncommitted here (${dirty.size} unrelated dirty)`);
  console.log(`would merge   git merge --no-ff -m "${msg}" ${branch}`);
  console.log(`would mark    backlog task edit ${crew.map((x) => x.id).join(", ")} -s Done; append "${accepted}"; commit only ${crew.map((x) => taskRel(x.file)).join(", ")}`);
  console.log(`would clean   ${wt ? `${wt.locked ? "unlock + " : ""}remove worktree ${wt.path}; ` : "no worktree; "}git branch -d ${branch}`);
  console.log(`would verify  ${noVerify ? "skipped (--no-verify)" : vcmd ?? "no verify/test script found, skipped"}`);
  process.exit(0);
}

// 2. Merge, retrying lock races. A lock failure after the merge was staged leaves MERGE_HEAD: conclude it with commit.
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Agents committing in the same checkout hold index.lock for a few seconds: wait it out like a ref lock.
const LOCK = /cannot lock ref|index\.lock'?: File exists/i;
const retry = (fn, what) => {
  let res;
  for (let i = 0; i <= 8; i++) {
    res = fn();
    if (res.ok || !LOCK.test(`${res.err}\n${res.out}`)) break;
    if (i < 8) console.log(`${what}: git lock busy, retry ${i + 1}/8`), sleep(3000 * (i + 1)); // up to ~110 s: lint-staged commits hold the lock
  }
  return res;
};
const r = retry(() => (existsSync(join(gitDir, "MERGE_HEAD")) ? git(root, "commit", "--no-edit") : git(root, "merge", "--no-ff", "-m", msg, branch)), "merge");
// Windows: an editor or a test server can hold a node_modules junction for a moment (EPERM): retry once.
const install = (pm, pmArgs) => {
  let res = sh(pm, pmArgs, { cwd: root, maxBuffer: 64 << 20 });
  if (!res.ok && /EPERM|EBUSY/.test(`${res.err}
${res.out}`)) sleep(10000), (res = sh(pm, pmArgs, { cwd: root, maxBuffer: 64 << 20 }));
  return res;
};
// Lockfile-only conflicts are regenerated, not hand-merged: base's lockfile + both sides' package.json → install.
const LOCKS = { "pnpm-lock.yaml": ["pnpm", ["install", "--no-frozen-lockfile"]], "package-lock.json": ["npm", ["install"]], "yarn.lock": ["yarn", ["install"]] };
let resolved = false;
if (!r.ok && existsSync(join(gitDir, "MERGE_HEAD"))) {
  const unmerged = lines(git(root, "diff", "--name-only", "--diff-filter=U").out);
  if (unmerged.length === 1 && LOCKS[unmerged[0]]) {
    const [pm, pmArgs] = LOCKS[unmerged[0]];
    git(root, "checkout", "--ours", "--", unmerged[0]);
    const inst = install(pm, pmArgs);
    const add = inst.ok ? git(root, "add", "--", unmerged[0]) : inst;
    const done = add.ok ? retry(() => git(root, "commit", "--no-edit"), "merge commit") : add;
    resolved = done.ok;
    console.log(`lockfile ${unmerged[0]} conflict: regenerated with ${pm} ${pmArgs.join(" ")} ${resolved ? "ok" : `failed: ${one(done.err || done.out)}`}`);
  }
}
if (!r.ok && !resolved) {
  const conflicts = git(root, "diff", "--name-only", "--diff-filter=U").out;
  if (existsSync(join(gitDir, "MERGE_HEAD"))) git(root, "merge", "--abort");
  fail(conflicts ? `conflicts, merge aborted:\n  ${lines(conflicts).join("\n  ")}\nsend ${branch} back to its agent to rebase on ${base}` : one(`${r.err}\n${r.out}`));
}
const mergeSha = git(root, "rev-parse", "--short", "HEAD").out;

// 3. Done + commit only the task files (a file may be renamed by the edit: commit both paths).
const marked = [];
const notMarked = [];
const paths = [];
for (const x of crew) {
  const before = taskRel(loadBacklog(root).find(x.id).file);
  const ed = sh("backlog", ["task", "edit", x.id, "-s", "Done"], { cwd: root });
  if (!ed.ok) {
    notMarked.push(`${x.id} (${one(ed.err || ed.out)})`);
    continue;
  }
  const after = taskRel(loadBacklog(root).find(x.id)?.file ?? before);
  paths.push(before, after);
  marked.push({ id: x.id, after });
}
let task = notMarked.length ? `NOT marked Done: ${notMarked.join("; ")}` : "";
if (marked.length) {
  // Decision records the branch proposed are decided by this merge (the user's OK): accepted, same commit.
  const allAdr = decisions(root);
  const adrs = args.includes("--keep-proposed") ? [] : allAdr.filter((d) => d.status === "proposed" && changed.includes(d.rel));
  const retired = [];
  for (const d of adrs) {
    let s = readFileSync(d.file, "utf8");
    s = s.replace(/^status:.*$/m, "status: accepted").replace(/^deciders:.*$/m, `deciders: ${user}`).replace(/^date:.*$/m, `date: ${new Date().toISOString().slice(0, 10)}`);
    writeFileSync(d.file, s);
    for (const id of supersedeOld(d, allAdr)) retired.push(allAdr.find((x) => x.id === id).rel);
  }
  for (const m of marked) appendFileSync(join(root, m.after), `\n${accepted} merge=${mergeSha}${adrs.length ? ` decisions=${adrs.map((d) => d.id).join("+")}` : ""}${crew.length > 1 ? ` bundle=${ids}` : ""}\n`);
  const all = [...new Set([...paths, ...adrs.map((d) => d.rel), ...retired])];
  const doneIds = marked.map((m) => m.id).join("+");
  if (!git(root, "status", "--porcelain", "--", ...all).out) task = `${doneIds} Done (task files unchanged or already committed)${task ? `; ${task}` : ""}`;
  else {
    retry(() => git(root, "add", "--", ...all), "add");
    const c = retry(() => git(root, "commit", "-m", `${doneIds}: done`, "--", ...all), "commit");
    task = (c.ok ? `${doneIds} Done, committed ${marked.map((m) => m.after).join(", ")} (${git(root, "rev-parse", "--short", "HEAD").out})` : `${doneIds} Done but NOT committed: ${one(c.err || c.out)}`) + (task ? `; ${task}` : "");
  }
}

// 4. Cleanup.
const clean = [];
if (wt) {
  if (wt.locked) git(root, "worktree", "unlock", wt.path);
  const rm = git(root, "worktree", "remove", wt.path);
  const busy = rm.err.match(/permission denied|directory not empty|resource busy|being used|invalid argument/i)?.[0];
  if (rm.ok) clean.push("worktree removed");
  else if (busy) {
    git(root, "worktree", "prune");
    clean.push(`folder left (${busy}), worktree pruned; delete ${wt.path} later`);
  } else clean.push(`worktree kept (${one(rm.err).slice(0, 80)}); inspect, then git worktree remove --force "${wt.path}"`);
}
const del = git(root, "branch", "-d", branch);
clean.push(del.ok ? `branch ${branch} deleted` : `branch kept (${one(del.err)})`);

console.log(`merged   ${branch} → ${base} as ${mergeSha} (${changed.length} files)`);
console.log(`task     ${task}`);
console.log(`cleanup  ${clean.join("; ")}`);
// The user wrote this one: their understanding of those modules is fresh.
if (t.labels.includes("human")) spawnSync(process.execPath, [join(import.meta.dirname, "own.mjs"), "mark", root, "wrote", t.id], { stdio: "inherit" });
const stale = staleKnowledge(root);
if (stale.length)
  console.log(`knowledge ${stale.length} stale section(s): ${stale.slice(0, 4).map((s) => `${s.doc}§${s.section}`).join(", ")}${stale.length > 4 ? ", …" : ""} (knowledge.mjs ${rootArg} for the refresh dispatch)`);

// 5. Verify the base. Red stays red: report it, never revert.
// Rebases replay commits without the pre-commit hook, so conflict-resolved files can land unformatted and turn the
// base red on a format check. When the project uses prettier, format the merged files and commit that separately.
const rootPkg = existsSync(join(root, "package.json")) ? JSON.parse(readFileSync(join(root, "package.json"), "utf8")) : {};
if (!dry && (rootPkg.devDependencies?.prettier || rootPkg.dependencies?.prettier)) {
  // Skip files another agent is editing in this checkout right now: formatting them would sweep their work in.
  const busy = new Set(lines(git(root, "diff", "--name-only").out));
  const files = changed.filter((f) => existsSync(join(root, f)) && !busy.has(f));
  if (files.length) {
    sh(existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : "npx", ["exec", "prettier", "--write", "--ignore-unknown", ...files], { cwd: root, maxBuffer: 64 << 20 });
    const fmt = lines(git(root, "diff", "--name-only", "--", ...files).out);
    if (fmt.length) {
      retry(() => git(root, "add", "--", ...fmt), "add");
      const c = retry(() => git(root, "commit", "-m", `chore: format after ${t.id} merge`, "--", ...fmt), "commit");
      console.log(`format   ${fmt.length} merged file(s) reformatted${c.ok ? "" : ` but NOT committed: ${one(c.err || c.out)}`}`);
    }
  }
}

if (!noVerify && vcmd) {
  // The base checkout's node_modules predate the merge: install when dependencies changed (new apps, postinstall hooks).
  // Also on schema changes that a postinstall hook generates code from (prisma generate in apps/api).
  if (changed.some((f) => /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$|\.prisma$/.test(f))) {
    const pm = existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(root, "yarn.lock")) ? "yarn" : "npm";
    const inst = install(pm, ["install"]);
    console.log(`install  ${pm} install ${inst.ok ? "ok" : `failed: ${one(inst.err || inst.out)}`}`);
  }
  // A schema change with no dependency change doesn't re-run postinstall: regenerate the Prisma client directly.
  const schemaDirs = new Set();
  for (const f of changed.filter((x) => x.endsWith(".prisma"))) {
    let dir = dirname(join(root, f));
    while (dir.length > root.length && !existsSync(join(dir, "package.json"))) dir = dirname(dir);
    if (existsSync(join(dir, "package.json"))) schemaDirs.add(dir);
  }
  for (const dir of schemaDirs) {
    const gen = sh(existsSync(join(root, "pnpm-lock.yaml")) ? "pnpm" : "npx", ["exec", "prisma", "generate"], { cwd: dir, maxBuffer: 64 << 20 });
    console.log(`generate prisma in ${relative(root, dir) || "."} ${gen.ok ? "ok" : `failed: ${one(gen.err || gen.out)}`}`);
  }
  verifyBase(t.id);
}
