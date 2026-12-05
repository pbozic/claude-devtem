#!/usr/bin/env node
// Team mode (CLAUDE.local.md "- Team: yes"): work leaves the factory as a GitHub PR a teammate reviews. Needs gh.
//   node pr.mjs open <root> <id> [--draft]     push the branch, create or update the PR with the generated description
//   node pr.mjs body <root> <id>               print the description (no network)
//   node pr.mjs comments <root> <id>           unresolved review threads + change requests → one fix list (send as is)
//   node pr.mjs status <root> <id>             state, review decision, checks
//   node pr.mjs land <root> <id> [--merge]     --merge (the user's OK, after a teammate approved and checks are green):
//        gh pr merge --merge, then sync. Merging on GitHub instead is fine: sync (resume.mjs) picks it up
//   node pr.mjs sync <root>                    fetch, fast-forward the base, clean up agent branches whose PR merged
// open (ready) commits on the branch what merging means: the task Done + an Accepted line and its proposed
// decision records accepted, so any merge (UI or script) lands the right state on main without pushing to main.
//   node pr.mjs team <root>                    teammates' open PRs and the files they touch (cached 5 min)
// The description is what the human reviewer reads instead of a raw diff: TL;DR, ACs, gate, the review panel's
// verdicts and open nits/unknowns, decisions proposed and in force, the code tour, the brief link, "Closes #N"
// (label issue:N or a Packet line "Issue: #N"). Regenerated on every `open`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { asBundle, bundleOf, branchName, decisions, decisionsFor, supersedeOld, devteam, git, help, lines, loadBacklog, reviewState, riskOf, sh, skillDir, staleKnowledge, worktrees } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const [cmd, rootArg, id] = args.filter((a) => !a.startsWith("--"));
const fail = (m) => (console.error(m), process.exit(1));
if (!cmd || !rootArg) fail("usage: pr.mjs open|body|comments|status|land <root> <id> | team <root>   (--help)");
const root = resolve(rootArg);
const dt = devteam(root);
const base = dt.base;
const gh = (...a) => sh("gh", a, { cwd: root, maxBuffer: 32 << 20 });
const json = (r) => (r.ok ? JSON.parse(r.out || "null") : null);
const cache = join(root, ".devteam", "prs.json");

// Teammates' open PRs (not ours: not agent/* branches), with files, cached for 5 minutes.
function teamPrs() {
  if (existsSync(cache)) {
    const c = JSON.parse(readFileSync(cache, "utf8"));
    if (Date.now() - c.at < 300000) return c.prs;
  }
  const prs = json(gh("pr", "list", "--state", "open", "--limit", "50", "--json", "number,title,author,headRefName,files,url,isDraft")) ?? [];
  mkdirSync(join(root, ".devteam"), { recursive: true });
  writeFileSync(cache, JSON.stringify({ at: Date.now(), prs }));
  return prs;
}

// Merged on GitHub (UI or gh): fast-forward the base checkout and clean up the agent branches whose PR merged.
// The branch already carried the task's Done status and the accepted decision records (pr.mjs open), so nothing
// is committed to main here. Runs from resume.mjs in team mode, so a merge in the GitHub UI needs no command.
function sync() {
  const out = [];
  const cur = git(root, "branch", "--show-current").out;
  git(root, "fetch", "origin", base, "--prune");
  if (cur === base) {
    const ff = git(root, "merge", "--ff-only", `origin/${base}`);
    out.push(ff.ok ? `${base} up to date with origin` : `${base} not fast-forwarded: ${(ff.err || "").split("\n")[0]}`);
  } else out.push(`base checkout is on ${cur}: ${base} not fast-forwarded`);
  const prs = json(gh("pr", "list", "--state", "all", "--limit", "60", "--json", "number,headRefName,state,mergedAt,title")) ?? [];
  for (const b of lines(git(root, "branch", "--list", "agent/*", "--format=%(refname:short)").out)) {
    const p = prs.find((x) => x.headRefName === b);
    if (!p) continue;
    if (p.state === "MERGED" && git(root, "merge-base", "--is-ancestor", b, `origin/${base}`).ok) {
      const w = worktrees(root).find((x) => x.branch === b);
      const rm = w ? git(root, "worktree", "remove", w.path) : { ok: true };
      git(root, "branch", "-D", b);
      out.push(`landed PR #${p.number} ${p.title}${w && !rm.ok ? ` (worktree kept: ${w.path})` : ""}`);
    } else if (p.state === "CLOSED") out.push(`PR #${p.number} ${p.title} closed without merging: ask the user (rework or drop the task)`);
  }
  const stale = staleKnowledge(root);
  if (stale.length) out.push(`knowledge: ${stale.length} stale section(s) → knowledge.mjs ${rootArg}`);
  return out;
}

if (cmd === "sync") {
  for (const l of sync()) console.log(l);
  process.exit(0);
}

if (cmd === "team") {
  const prs = teamPrs().filter((p) => !p.headRefName.startsWith("agent/"));
  console.log(prs.map((p) => `#${p.number} @${p.author?.login} ${p.title} (${p.files?.length ?? 0} files)`).join("\n") || "no open teammate PRs");
  process.exit(0);
}

const bk0 = loadBacklog(root);
// A bundle (tasks sharing one branch) is one PR, under its lead; every member is marked Done on merge.
const t = asBundle(bundleOf(bk0 ?? { tickets: [] }, bk0?.find(id ?? "") ?? fail(`unknown task ${id}`)));
const branch = branchName(root, t.branch ?? "") ?? fail(`${t.id} has no "Branch:" line or the branch is gone`);
const wt = worktrees(root).find((w) => w.branch === branch);
const cwd = wt?.path ?? root;
const changed = lines(git(root, "diff", "--name-only", `${base}...${branch}`).out);
const view = () => json(gh("pr", "view", branch, "--json", "number,url,state,isDraft,reviewDecision,mergeable,statusCheckRollup,reviews,mergeCommit,title"));

function body() {
  const st = reviewState(root, t.id);
  const taskText = readFileSync(t.file, "utf8");
  const desc = (taskText.split(/^## Description\s*$/m)[1] ?? "").split(/^## /m)[0].replace(/<!--[\s\S]*?-->/g, "").trim().split(/\r?\n/).slice(0, 4).join(" ");
  const brief = existsSync(join(root, "docs", "briefs", `${t.id}.md`)) ? readFileSync(join(root, "docs", "briefs", `${t.id}.md`), "utf8") : git(root, "show", `${branch}:docs/briefs/${t.id}.md`).out;
  const tldr = (brief.split(/^## TL;DR\s*$/m)[1] ?? "").split(/^## /m)[0].split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("<!--")).join(" ");
  const issue = t.labels.find((l) => /^issue:\d+$/.test(l))?.slice(6) ?? taskText.match(/^Issue:\s*#?(\d+)/im)?.[1];
  const all = decisions(root);
  const branchAdr = changed.filter((f) => /^docs\/decisions\/\d{3,4}-/.test(f)).map((rel) => {
    const text = git(root, "show", `${branch}:${rel}`).out;
    const dec = (text.split(/^## Decision\s*$/m)[1] ?? "").split(/^## /m)[0].split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("<!--")).join(" ");
    return { id: text.match(/^id:\s*(\S+)/m)?.[1] ?? rel, title: text.match(/^title:\s*(.+)$/m)?.[1] ?? rel, status: text.match(/^status:\s*(.+)$/m)?.[1] ?? "", sup: text.match(/^supersedes:\s*(ADR-\d+)/m)?.[1], decision: dec };
  });
  const inForce = decisionsFor(root, changed, t.id).filter((d) => !branchAdr.some((b) => b.id === d.id));
  const md = [];
  md.push(`<!-- devteam:pr ${t.id} -->`);
  md.push(`**${t.id}** · ${t.kind} · est:${t.estimate ?? "?"} · risk **${riskOf(t)}**${issue ? ` · Closes #${issue}` : ""}`, "");
  md.push("### What and why", tldr || desc || t.title, "");
  if (t.acs.length) md.push("### Acceptance criteria", ...t.acs.map((a) => `- [ ] ${a}`), "");
  md.push("### Verification");
  if (st?.gate) md.push(`- Gate: ${st.gate.ok ? "✅ PASS" : "❌ FAIL"} \`${st.gate.cmd}\``);
  if (st) {
    md.push(`- Review panel (round ${st.round ?? 1}): ${st.lenses.map((l) => `${l.lens} ${l.verdict === "approve" ? "✅" : l.verdict === "pending" ? "⏳" : "❌"}`).join(" · ")}${st.folded?.length ? ` (also checked: ${st.folded.join(", ")})` : ""}`);
    const nits = st.lenses.flatMap((l) => l.findings.filter((f) => f.sev === "minor").map((f) => `${f.text} (${l.lens})`));
    const unk = st.lenses.flatMap((l) => l.findings.filter((f) => f.sev === "unknown").map((f) => `${f.text} (${l.lens})`));
    if (unk.length) md.push("", "<details><summary>Not verifiable by the automated review: please check</summary>", "", ...unk.map((x) => `- ${x}`), "</details>");
    if (nits.length) md.push("", "<details><summary>Nits (not blocking)</summary>", "", ...nits.map((x) => `- ${x}`), "</details>");
  } else md.push("- No automated review panel ran for this change.");
  md.push("");
  if (branchAdr.length || inForce.length) {
    md.push("### Decisions");
    for (const d of branchAdr) md.push(`- **${d.id} ${d.title}** (${d.status}${d.sup ? `, supersedes ${d.sup}` : ""}): ${d.decision}${all.some((x) => x.id === d.id && x.status === "accepted") ? "" : " — *merging this PR accepts it*"}`);
    for (const d of inForce) md.push(`- In force: ${d.id} ${d.title}: ${d.decision}`);
    md.push("");
  }
  if (t.tour) md.push("### Where to look", ...t.tour.split(/;\s*/).filter(Boolean).map((s) => `- ${s.trim()}`), "");
  if (brief) md.push(`Full explanation: [docs/briefs/${t.id}.md](../blob/${branch}/docs/briefs/${t.id}.md)`);
  if (all.some((d) => d.status === "proposed" && !branchAdr.some((b) => b.id === d.id))) md.push("", "_Open decisions elsewhere: see docs/decisions/README.md._");
  return md.join("\n");
}

if (cmd === "body") {
  console.log(body());
} else if (cmd === "open") {
  const st = reviewState(root, t.id);
  if (!args.includes("--draft") && st && !st.approved) fail(`${t.id}: review panel not approved yet (review-brief.mjs --collect); use --draft to open it early`);
  if (lines(git(cwd, "status", "--porcelain").out).length) fail(`${cwd} has uncommitted changes: commit them on ${branch} first`);
  const push = git(cwd, "push", "-u", "origin", branch);
  if (!push.ok) fail(`push failed: ${push.err || push.out}`);
  mkdirSync(join(root, ".devteam"), { recursive: true });
  const bf = join(root, ".devteam", `pr-${t.id}.md`);
  writeFileSync(bf, body());
  const pr = view();
  const r = pr && pr.state === "OPEN" ? gh("pr", "edit", String(pr.number), "--body-file", bf) : gh("pr", "create", "--base", base, "--head", branch, "--title", `${t.id}: ${t.title}`, "--body-file", bf, ...(args.includes("--draft") ? ["--draft"] : []));
  if (!r.ok) fail(`gh failed: ${r.err || r.out}`);
  if (pr?.isDraft && !args.includes("--draft") && st?.approved) gh("pr", "ready", String(pr.number));
  const now = view();
  // Ready PR: the branch itself carries what merging means: the task Done (+ Accepted line) and its proposed
  // decision records accepted. Whoever merges, in the GitHub UI or via merge.mjs, main gets the right state with
  // no push to a protected main. A PR closed unmerged changes nothing on main.
  if (!args.includes("--draft") && st?.approved && wt && now) {
    const marks = [];
    for (const x of t.crew ?? [t]) {
      const tf = join(wt.path, relative(root, x.file));
      if (!existsSync(tf) || /^Accepted: on merge of PR/m.test(readFileSync(tf, "utf8"))) continue;
      sh("backlog", ["task", "edit", x.id, "-s", "Done"], { cwd: wt.path });
      const tf2 = loadBacklog(wt.path)?.find(x.id)?.file ?? tf;
      writeFileSync(tf2, `${readFileSync(tf2, "utf8").replace(/\s*$/, "")}\n\nAccepted: on merge of PR #${now.number} (approvers on GitHub) risk=${riskOf(t)} review=${st.lenses.map((l) => l.lens).join("+")}${t.bundle ? ` bundle=${t.bundle.join("+")}` : ""}\n`);
      if (!marks.length) marks.push(`${t.bundle ? t.bundle.join("+") : "task"} Done on merge`);
    }
    const props = decisions(wt.path).filter((d) => d.status === "proposed" && changed.includes(d.rel));
    for (const d of props) {
      writeFileSync(d.file, readFileSync(d.file, "utf8").replace(/^status:.*$/m, "status: accepted").replace(/^deciders:.*$/m, `deciders: reviewers of PR #${now.number}`).replace(/^date:.*$/m, `date: ${new Date().toISOString().slice(0, 10)}`));
      supersedeOld({ ...d, status: "accepted" }, decisions(wt.path));
    }
    if (props.length) marks.push(`${props.map((d) => d.id).join(", ")} accepted on merge`);
    if (marks.length) {
      git(wt.path, "add", "-A", "backlog", "docs/decisions");
      const c = git(wt.path, "commit", "-m", `${t.id}: ${marks.join("; ")}`);
      if (c.ok) git(wt.path, "push"), writeFileSync(bf, body()), gh("pr", "edit", String(now.number), "--body-file", bf);
      console.log(`branch carries: ${marks.join("; ")}`);
    }
  }
  console.log(`${pr ? "updated" : "opened"} ${now?.url ?? r.out.trim()}`);
  const mine = new Set(changed);
  const overlap = teamPrs().filter((p) => p.headRefName !== branch && (p.files ?? []).some((f) => mine.has(f.path)));
  for (const p of overlap) console.log(`overlap: #${p.number} @${p.author?.login} "${p.title}" touches ${(p.files ?? []).filter((f) => mine.has(f.path)).map((f) => f.path).join(", ")}: coordinate before merging`);
} else if (cmd === "status") {
  const pr = view() ?? fail(`no PR for ${branch}`);
  const checks = pr.statusCheckRollup ?? [];
  const bad = checks.filter((c) => /FAIL|ERROR|CANCEL/i.test(c.conclusion ?? c.state ?? ""));
  const pend = checks.filter((c) => !c.conclusion && /PENDING|QUEUED|IN_PROGRESS|EXPECTED/i.test(c.status ?? c.state ?? ""));
  console.log(`#${pr.number} ${pr.state}${pr.isDraft ? " draft" : ""} | review ${pr.reviewDecision || "none yet"} | checks ${checks.length - bad.length - pend.length}/${checks.length} ok${bad.length ? `, failing: ${bad.map((c) => c.name ?? c.context).join(", ")}` : ""}${pend.length ? `, ${pend.length} pending` : ""} | ${pr.url}`);
} else if (cmd === "comments") {
  const pr = view() ?? fail(`no PR for ${branch}`);
  const repo = json(gh("repo", "view", "--json", "owner,name")) ?? fail("gh repo view failed");
  const q = `query($o:String!,$n:String!,$p:Int!){repository(owner:$o,name:$n){pullRequest(number:$p){reviewThreads(first:100){nodes{isResolved isOutdated path line comments(first:3){nodes{body author{login}}}}} reviews(last:20){nodes{state body author{login}}}}}}`;
  const r = json(gh("api", "graphql", "-f", `query=${q}`, "-F", `o=${repo.owner.login}`, "-F", `n=${repo.name}`, "-F", `p=${pr.number}`)) ?? fail("gh api graphql failed");
  const p = r.data.repository.pullRequest;
  const one = (s) => s.replace(/\s+/g, " ").trim().slice(0, 300);
  const threads = p.reviewThreads.nodes.filter((x) => !x.isResolved && !x.isOutdated);
  const asks = p.reviews.nodes.filter((x) => x.state === "CHANGES_REQUESTED" && x.body.trim());
  if (!threads.length && !asks.length) console.log(`#${pr.number}: no unresolved review comments (review ${pr.reviewDecision || "none yet"})`);
  else {
    console.log(`#${pr.number} fix list from reviewers (send as is to the implementer; they reply on GitHub only via you):`);
    let i = 0;
    for (const a of asks) console.log(`${++i}. (@${a.author?.login}) ${one(a.body)}`);
    for (const x of threads) console.log(`${++i}. ${x.path}${x.line ? `:${x.line}` : ""} (@${x.comments.nodes[0]?.author?.login}) ${one(x.comments.nodes.map((c) => c.body).join(" / "))}`);
    console.log("after the fix: re-run review-brief.mjs (changed lenses only), then pr.mjs open to push and refresh the description");
  }
} else if (cmd === "land") {
  const pr = view() ?? fail(`no PR for ${branch}: pr.mjs open first`);
  if (pr.state === "OPEN") {
    const checks = pr.statusCheckRollup ?? [];
    const bad = checks.filter((c) => /FAIL|ERROR|CANCEL/i.test(c.conclusion ?? c.state ?? ""));
    const pend = checks.filter((c) => !c.conclusion && /PENDING|QUEUED|IN_PROGRESS|EXPECTED/i.test(c.status ?? c.state ?? ""));
    const st = reviewState(root, t.id);
    const blockers = [];
    if (pr.isDraft) blockers.push("still a draft");
    if (pr.reviewDecision !== "APPROVED") blockers.push(`review ${pr.reviewDecision || "not approved yet"}`);
    if (bad.length) blockers.push(`checks failing: ${bad.map((c) => c.name ?? c.context).join(", ")}`);
    if (pend.length) blockers.push(`${pend.length} check(s) pending`);
    if (st && !st.approved) blockers.push("review panel not approved");
    if (blockers.length || !args.includes("--merge")) {
      console.log(`#${pr.number} not merged: ${blockers.join("; ") || "ready: re-run with --merge on the user's OK (or merge it on GitHub)"} | ${pr.url}`);
      process.exit(blockers.length ? 1 : 0);
    }
    const m = gh("pr", "merge", String(pr.number), "--merge", "--delete-branch");
    if (!m.ok && !/already merged|was already/i.test(m.err)) fail(`gh pr merge failed: ${m.err || m.out}`);
  } else if (pr.state === "CLOSED") fail(`#${pr.number} was closed without merging`);
  for (const l of sync()) console.log(l);
  console.log(`then: runs.mjs ${rootArg} end ${t.id} tokens=<n>`);
} else fail(`unknown command ${cmd}`);
