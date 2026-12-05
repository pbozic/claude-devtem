# Review panel, agent profiles and hooks

Load when a review runs into something its output lines don't settle, when you set up agent profiles, or for "tour/explain/quiz".

## Review panel (`review-brief.mjs`)

The goal is several specialised reviewers for the context cost of one: every brief lives in a file, every reviewer reads only its own files, and you only ever see short lines.

1. **Gate** (deterministic first). Once, in the branch's worktree, via `quiet.mjs`:
   - verify (CLAUDE.md `- Verify:`, else package.json verify/test);
   - the `confirm:` command of every accepted decision record governing the changed files (a violation fails the gate: decisions are enforced by script, not memory);
   - when a security lens runs: a dependency audit (changed manifests) and semgrep on the security files if installed, or CLAUDE.md `- Security checks: <cmd>`. These don't block; the security reviewer triages their findings first.

   FAIL → no reviewer runs; the printed tail goes to the implementer. The gate only re-runs when the diff changed. A branch checked out nowhere is not gated (it would test the wrong code).
2. **Gate-only** (risk:low and XS in any mode, or XS/S in lean; no security/data paths, no red flags): the passing gate *is* the review. A `code` APPROVE is recorded and no agent runs. `--panel` forces reviewers.
3. **Lenses**. The primary lens always runs: `code`, `visual` (design/image → design-lead) or `3d`. It carries the acceptance criteria. The others trigger on what changed:

| Lens | Triggers on | Checks |
|---|---|---|
| security | auth/session/token, payments, webhooks, secrets, permissions/RLS, uploads, headers, API routes, dependency manifests; always at risk:high | authz server-side, input validation, secrets/PII, headers, dependency risk |
| ui | components/pages/views/templates, CSS, `.tsx`, SwiftUI views, or Figma frames in the task | mockup/slice match, tokens, states, a11y, responsive (iOS: VoiceOver, Dynamic Type) |
| data | migrations, schema, prisma, SQL, models | reversible, constraints/indexes, backfill/locks, generated client in sync |
| perf | routes/services/queries/pages, bundler config; only in full mode or at risk:high | N+1/unbounded queries, hot loops, bundle/assets, caching |

   The profile's `lenses` limits them (blender: 3d, visual; api: no ui). A `review:<lens>` label forces one.
4. **Separate or folded**. Each separate reviewer reads its own diff, so they scale with risk: **low** → the primary plus at most one (security/data, or forced); **med** → up to 2 more in lean, 3 in full; **high** → every triggered lens. The rest fold their top two checks into the primary brief. A **bundle** (tasks sharing one branch) gets one panel under its lead, over all its ACs, at its highest risk.
5. **Models** (the dispatch line carries them): code → sonnet (opus at risk:high or est:L); security/data → sonnet (opus at risk:high); ui/perf/3d → haiku (sonnet at risk:high); visual → design-lead default.
6. **Dispatch**. Send every printed `Agent(...)` line in ONE message (they're background agents), then end your turn. Each reviewer writes `.devteam/reviews/<id>/<lens>.verdict.md` and replies in one line.
6b. **Severity**: `blocker`/`major` send work back; `minor` is a nit (never blocks, never causes a round); `unknown` = the reviewer couldn't verify it (a question for the implementer, never a guessed finding). No style findings: linters own them.
7. **Collect**. `review-brief.mjs <root> <id> --collect` prints each lens's state and one fix list for the implementer: blockers and majors numbered, findings on the same `path:line` merged, minors listed separately. Send it to the implementer as-is (SendMessage).
8. **Next round**. After the fix, run `review-brief.mjs` again. Lenses whose files didn't change keep their APPROVE; the gate re-runs. For exact one-line fixes, check with a grep and run `--approve <lens> "<note>"`: no agent. Round 4 → **ESCALATE**: show the user the `--collect` output and ask whether to re-scope, split, take it over, or allow one more round (`--more`).
8b. **Calibration**: model reviewers are unreliable judges until checked against a human. About one review in ten, `--collect` asks you to show the user one finding; record it with `--grade <lens> good|noise|missed`. `review-brief.mjs <root> --stats` shows per lens: reviews, findings per review, noise rate, missed problems. A noisy lens that misses nothing gets folded or a cheaper model.
9. **Merge**. `merge.mjs` refuses while any planned lens isn't APPROVE, and refuses risk:high without a panel. `--no-review` overrides; it is recorded in the `Accepted:` line, as `review=code+security…`.

Visual QA on the base branch, the knowledge brief and story QA stay separate checks, and each runs once.

## Agent profiles (all in the plugin)

Each role is a plugin agent (`devteam:<role>`). Its own file holds its tools, preloaded skills and playbook, so a project needs no agent files:
- **Preloaded** where the role is fixed: 3d-artist ← blender-bpy, backend-dev ← migration, content-strategist ← brand. These agents have no Skill tool and see no skill listing. Agents with no skills (product-manager, discovery-analyst, image-generator, knowledge-agent) have no Skill tool either.
- **On demand** where it depends on the profile: the prompt's `Skills:` line (from the profile: `<agent>`, `kind:<k>`, `lens:<l>`) names the only ones to use. The listing they see is limited to the packs enabled for the project.
- **No MCP servers**: agents use CLIs through Bash (Playwright scripts from webapp-testing, `xcodebuild`/`simctl`, `blender -b`). That costs zero context and works in the cloud and on any machine.
- **Project rules**: CLAUDE.md `## Dev team` `- Rules: …` (every agent) and `- Rules <agent>: …` (one role, e.g. `- Rules ui-designer: colors and sizes only from design/tokens.json`). `next.mjs` puts them in the dispatch prompt, and review briefs check the diff against them.
- **Planners** assign by the roster: `profile.mjs show <profile>` lists each agent's kinds and skills.
- **The one project file** is `.claude/settings.json` from `profile.mjs apply`: `enabledPlugins` (this profile's packs) plus `extraKnownMarketplaces` (new machines and cloud sessions install the plugin from it).

## Hooks (plugin, automatic)

- **PreToolUse(Bash)**: plain test/lint/build/typecheck commands (npm/pnpm/yarn scripts, vitest, jest, eslint, tsc, playwright test, pytest, cargo, go, xcodebuild, swiftlint, blender -b, make …) are rewritten to run through `quiet.mjs`. Pipes, redirects, `$` and compound commands are left alone. Prefix `DEVTEAM_RAW=1` for raw output once. CLAUDE.md `- Quiet: off` disables it; `- Quiet: allow` also auto-approves the rewritten command. Otherwise your permission rules apply to it.
- **SubagentStop**: when an implementer reports `STATUS: done`, verify runs in its worktree. A failure blocks the stop and hands the agent the failing lines, so red work never reaches you. CLAUDE.md `- Gate: off` disables it.
- Both run only in projects whose CLAUDE.md has `## Dev team`.

## Watching the code: tours, explain, quiz (no diff dumps)

- **Code tour**: implementers write `Tour:` into the task's `## Packet` (3–6 spots `path:line, what/why`) and put it in their report. On "tour TASK-x", walk the spots one at a time, citing each `path:line` with its one-line what/why, and wait for "next". A question or change request goes to the same agent. Worktree paths stay valid until cleanup; after the merge, the same relative path is in the main checkout.
- **"explain <topic|TASK-x>"** → knowledge-agent `Explain …` (source-grounded, ≤20 lines). **"quiz TASK-x"** → knowledge-agent `Quiz …`.
