#!/usr/bin/env node
// devteam plugin hooks: keep test/lint/build output out of every agent's context. Active only inside a project
// whose CLAUDE.md has a "## Dev team" section. Never fails a tool call: any error → exit 0 (no-op).
//
// PreToolUse(Bash) "quiet": a plain test/lint/build/typecheck command (npm test, pnpm lint, vitest, tsc, eslint,
//   pytest, cargo test, xcodebuild, blender -b, …, optionally after "cd <dir> &&") is rewritten to run through
//   quiet.mjs: PASS → one line; FAIL → the error lines + a log path. Pipes, redirects, $vars, compound commands and
//   anything mentioning quiet.mjs or DEVTEAM_RAW are left alone (prefix DEVTEAM_RAW=1 to get raw output once).
//   CLAUDE.md "- Quiet: off" disables it; "- Quiet: allow" also auto-approves the rewritten command (otherwise the
//   normal permission rules apply to it).
// SubagentStop "gate": when a devteam implementer (frontend-dev, backend-dev, engineer, tech-lead, 3d-artist)
//   reports STATUS: done, the verify command (CLAUDE.md "- Verify:", else package.json verify/test) runs in its
//   worktree. FAIL blocks the stop and hands the agent the failing lines, so a red "done" never reaches the
//   orchestrator. CLAUDE.md "- Gate: off" disables it.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const kit = join(import.meta.dirname, "..", "skills", "dev-team");
const quiet = join(kit, "quiet.mjs").replace(/\\/g, "/");
const done = (obj) => {
  if (obj) process.stdout.write(JSON.stringify(obj));
  process.exit(0);
};

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  done();
}

// Project root: nearest folder up from cwd whose CLAUDE.md has "## Dev team".
function projectRoot(start) {
  let d = resolve(start ?? process.cwd());
  for (let i = 0; i < 12; i++) {
    for (const n of ["CLAUDE.local.md", "CLAUDE.md"]) {
      const f = join(d, n);
      if (existsSync(f) && /^## Dev team/m.test(readFileSync(f, "utf8"))) return d;
    }
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

// No AI attribution, in every project: strip Co-Authored-By trailers naming Claude/Anthropic and "Generated with
// Claude Code" lines from git commit / gh pr commands before they run. (Settings attribution="" is the first line
// of defence; this catches agents that write the trailer themselves.)
if (input.hook_event_name === "PreToolUse" && input.tool_name === "Bash") {
  const cmd = String(input.tool_input?.command ?? "");
  if (/\bgit\b[^\n]*\bcommit\b|\bgh\s+pr\s+(create|edit)\b|\bgit\b[^\n]*\btag\b/.test(cmd)) {
    const AI = /^[ \t]*(Co-Authored-By:[^\n]*(claude|anthropic)[^\n]*|🤖?[ \t]*Generated with \[?Claude Code\]?[^\n]*)\r?\n?/gim;
    if (AI.test(cmd)) {
      const clean = cmd.replace(AI, "").replace(/\n{3,}/g, "\n\n");
      done({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...input.tool_input, command: clean }, permissionDecisionReason: "devteam: removed AI attribution (Claude is never a co-author)" } });
    }
  }
}

try {
  const root = projectRoot(input.cwd);
  if (!root) done();
  const { devteam, verifyCommand, worktrees } = await import(new URL("../skills/dev-team/lib.mjs", import.meta.url));
  const dt = devteam(root);
  const ev = input.hook_event_name;

  if (ev === "PreToolUse" && input.tool_name === "Bash") {
    if (/^off/i.test(dt.quiet ?? "")) done();
    const cmd = String(input.tool_input?.command ?? "").trim();
    if (!cmd || /quiet\.mjs|DEVTEAM_RAW/.test(cmd)) done();
    const m = cmd.match(/^(cd\s+(?:"[^"]+"|'[^']+'|[^\s;&|]+)\s*&&\s*)?([\s\S]+)$/);
    const pre = m[1] ?? "";
    const body = m[2].trim();
    if (/[|<>`$;\n]|&&|\|\||(^|\s)&(\s|$)/.test(body)) done(); // only one plain command
    const PM = String.raw`(?:(?:npx|pnpx|bunx|pnpm|yarn|bun|npm)\s+(?:run\s+|exec\s+)?)?`;
    const SCRIPT = String.raw`(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t|tests|lint|lint:\S+|build|verify|check|typecheck|type-check|types|e2e|test:\S+|ci|quality)(?:\s|$)`;
    const TOOL = String.raw`${PM}(?:vitest|jest|mocha|ava|eslint|tsc|vue-tsc|svelte-check|prettier\s+--check|biome\s+(?:check|lint|ci)|stylelint|playwright\s+test|cypress\s+run|html-validate|lhci|next\s+(?:build|lint)|vite\s+build|astro\s+(?:check|build))(?:\s|$)`;
    const OTHER = String.raw`(?:python3?\s+-m\s+)?(?:pytest|ruff\s+check|mypy|flake8|pylint|tox)(?:\s|$)|go\s+(?:test|build|vet)\s|cargo\s+(?:test|build|clippy|check)(?:\s|$)|swift\s+(?:test|build)(?:\s|$)|xcodebuild\s|swiftlint(?:\s|$)|(?:vendor\/bin\/)?(?:phpunit|phpstan)(?:\s|$)|(?:\.\/)?gradlew?\s+(?:test|build|check|lint)|mvn\s+(?:test|verify|package)|blender\s+(?:-b|--background)\s|make\s+(?:test|lint|build|check|verify)(?:\s|$)`;
    if (!new RegExp(`^(?:${SCRIPT}|${TOOL}|${OTHER})`).test(`${body} `)) done();
    const command = `${pre}node "${quiet}" -- ${body}`;
    const out = { hookEventName: "PreToolUse", updatedInput: { ...input.tool_input, command }, permissionDecisionReason: "devteam: output condensed by quiet.mjs (DEVTEAM_RAW=1 for raw)" };
    if (/^allow/i.test(dt.quiet ?? "")) out.permissionDecision = "allow";
    done({ hookSpecificOutput: out });
  }

  if (ev === "SubagentStop") {
    if (input.stop_hook_active || /^off/i.test(dt.gate ?? "")) done();
    if (!/(^|[:-])(frontend-dev|backend-dev|engineer|tech-lead|3d-artist)$/.test(input.agent_type ?? "")) done();
    const msg = String(input.last_assistant_message ?? "");
    if (!/STATUS:\s*done/i.test(msg)) done(); // plans, blocked, needs-input and reviews pass through
    const cmd = verifyCommand(root);
    if (!cmd) done();
    // Run where the agent worked: its BRANCH's worktree, else the hook's cwd.
    const br = msg.match(/BRANCH:\s*(\S+)/)?.[1];
    const wt = br && worktrees(root).find((w) => w.branch === br);
    const cwd = wt?.path ?? input.cwd ?? root;
    const r = spawnSync(process.execPath, [quiet, "--tail", "30", "--cwd", cwd, "--", cmd], { encoding: "utf8", maxBuffer: 64 << 20 });
    if (r.status === 0) done();
    done({
      decision: "block",
      reason: `devteam gate: \`${cmd}\` fails in ${cwd}. Fix the cause (never weaken or skip tests), re-run it via quiet.mjs, then report again.\n${`${r.stdout ?? ""}${r.stderr ?? ""}`.trim()}`,
    });
  }
} catch {
  done();
}
done();
