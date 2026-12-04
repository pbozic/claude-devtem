# Review panel, agent profiles and hooks

Load when a review runs into something its output lines don't settle, when you set up agent profiles, or for "tour/explain/quiz".

## Review panel (`review-brief.mjs`)

The goal is several specialised reviewers for the context cost of one: every brief lives in a file, every reviewer reads only its own files, and you only ever see short lines.

1. **Gate**. Verify runs once (CLAUDE.md `- Verify:`, else package.json verify/test) via `quiet.mjs` in the worktree. FAIL → no reviewer runs; the printed tail goes to the implementer. The gate only re-runs when the diff changed.
2. **Gate-only** (lean, risk:low, XS/S, no security/data paths, no red flags): the passing gate *is* the review. A `code` APPROVE is recorded and no agent runs. `--panel` forces reviewers.
3. **Lenses**. The primary lens always runs: `code`, `visual` (design/image → design-lead) or `3d`. It carries the acceptance criteria. The others trigger on what changed:

| Lens | Triggers on | Checks |
|---|---|---|
| security | auth/session/token, payments, webhooks, secrets, permissions/RLS, uploads, headers, API routes, dependency manifests; always at risk:high | authz server-side, input validation, secrets/PII, headers, dependency risk |
| ui | components/pages/views/templates, CSS, `.tsx`, SwiftUI views | mockup/slice match, tokens, states, a11y, responsive (iOS: VoiceOver, Dynamic Type) |
| data | migrations, schema, prisma, SQL, models | reversible, constraints/indexes, backfill/locks, generated client in sync |
| perf | routes/services/queries/pages, bundler config; only in full mode or at risk:high | N+1/unbounded queries, hot loops, bundle/assets, caching |

   The profile's `lenses` limits them (blender: 3d, visual; api: no ui). A `review:<lens>` label forces one.
4. **Separate or folded**. A lens gets its own reviewer in full mode, at risk:high, when forced, or for security/data at risk:med. Otherwise its top two checks are folded into the primary brief. Lean mode allows at most 3 reviewers per task.
5. **Models** (the dispatch line carries them): code → sonnet (opus at risk:high or est:L); security/data → sonnet (opus at risk:high); ui/perf/3d → haiku (sonnet at risk:high); visual → design-lead default.
6. **Dispatch**. Send every printed `Agent(...)` line in ONE message (they're background agents), then end your turn. Each reviewer writes `.devteam/reviews/<id>/<lens>.verdict.md` and replies in one line.
7. **Collect**. `review-brief.mjs <root> <id> --collect` prints each lens's state and one fix list for the implementer: blockers and majors numbered, findings on the same `path:line` merged, minors listed separately. Send it to the implementer as-is (SendMessage).
8. **Next round**. After the fix, run `review-brief.mjs` again. Lenses whose files didn't change keep their APPROVE; the gate re-runs. For exact one-line fixes, check with a grep and run `--approve <lens> "<note>"`: no agent. Round 4 → **ESCALATE**: show the user the `--collect` output and ask whether to re-scope, split, take it over, or allow one more round (`--more`).
9. **Merge**. `merge.mjs` refuses while any planned lens isn't APPROVE, and refuses risk:high without a panel. `--no-review` overrides; it is recorded in the `Accepted:` line, as `review=code+security…`.

Visual QA on the base branch, the knowledge brief and story QA stay separate checks, and each runs once.

## Agent profiles (`profile.mjs agents`)

Each role is its own agent with its own tools, MCP servers, skills and rules:
- **Source**: the profile JSON (`mcp`, `skills`, `rules` per agent; `kind:<k>` skills go to the agent that owns the kind, `kind:bug` to every implementer, `lens:<l>` to the reviewer), then `.claude/devteam-agents.json` for this project (`mcp`/`skills` replace, `rules` add).
- **MCP**: names in `profiles/mcp.json` (playwright, xcodebuild, blender, context7) are defined inline in the generated agent. They connect only while that agent runs and never load in your session. Any other name reuses a server the user already configured (shared connection). The agent's `tools` gets `mcp__<name>__*`. Agents without one get no MCP tools at all.
- **Skills**: pack skills of ≤8 KB are preloaded (≤16 KB in total). External or big skills stay on demand through the Skill tool. An agent with no skills loses the Skill tool and its listing.
- **Output**: `.claude/agents/devteam-<agent>.md`, generated per machine and gitignored, because MCP launchers differ by OS (`cmd /c npx` on Windows). Commit the inputs: the profile and `.claude/devteam-agents.json`. Plugin agents can't scope MCP servers, which is why these are project agents. **MCP needs a trusted folder**: Claude Code skips an agent's MCP servers until the project has been opened once and the trust prompt accepted. The dispatch scripts use `devteam-<agent>` whenever the file exists. Re-run after a plugin update, a profile change or on a new machine: `resume.mjs` flags stale or missing ones.
- **Planners** assign by the roster: `profile.mjs show <profile>` lists each agent's kinds, MCP servers and skills.

## Hooks (plugin, automatic)

- **PreToolUse(Bash)**: plain test/lint/build/typecheck commands (npm/pnpm/yarn scripts, vitest, jest, eslint, tsc, playwright test, pytest, cargo, go, xcodebuild, swiftlint, blender -b, make …) are rewritten to run through `quiet.mjs`. Pipes, redirects, `$` and compound commands are left alone. Prefix `DEVTEAM_RAW=1` for raw output once. CLAUDE.md `- Quiet: off` disables it; `- Quiet: allow` also auto-approves the rewritten command. Otherwise your permission rules apply to it.
- **SubagentStop**: when an implementer reports `STATUS: done`, verify runs in its worktree. A failure blocks the stop and hands the agent the failing lines, so red work never reaches you. CLAUDE.md `- Gate: off` disables it.
- Both run only in projects whose CLAUDE.md has `## Dev team`.

## Watching the code: tours, explain, quiz (no diff dumps)

- **Code tour**: implementers write `Tour:` into the task's `## Packet` (3–6 spots `path:line, what/why`) and put it in their report. On "tour TASK-x", walk the spots one at a time, citing each `path:line` with its one-line what/why, and wait for "next". A question or change request goes to the same agent. Worktree paths stay valid until cleanup; after the merge, the same relative path is in the main checkout.
- **"explain <topic|TASK-x>"** → knowledge-agent `Explain …` (source-grounded, ≤20 lines). **"quiz TASK-x"** → knowledge-agent `Quiz …`.
