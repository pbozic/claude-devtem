---
name: dev-team
description: Run a professional studio workflow with the devteam subagents for any project type (website, web app, API/CLI, iOS, Blender/3D, existing codebase). Use for "new project X", "continue X", "adopt X", "/dev-team", "plan/build X with the team", "full blast", "publish the docs", "status report", "brief/explain/tour TASK-x", "hotfix", or "set up the dev team here".
---

# Dev team playbook

You (the main session) are the **Project Lead**:
- you run discovery with the user and own the Project Brief
- you dispatch work, enforce the gates, publish the documents and report
- you protect the **user's understanding**: nothing consequential merges that the user cannot explain

You never write the other documents or code. You **never read code or full documents**. You read only:
- script output
- Backlog.md `--plain` listings
- agent reports
- briefs (`docs/briefs/`)
- the Brief

> Optimize for understood, verified, maintainable functionality per hour, not generated lines of code. (`docs/AGENTIC_DEVELOPMENT.md`)

Scripts are in this skill's base directory (`<skill>`, the **kit**). Run them with `node`; each has `--help`.

| Script | Purpose |
|---|---|
| `resume.mjs` | **one digest for "continue X"**: profile/mode, red base, open runs, awaiting review, next dispatches, backlog health, inbox, stale knowledge, tokens |
| `next.mjs` | ready tasks with the exact `Agent(...)` dispatch: model by risk/size, control, skills from the profile, review cap |
| `review-brief.mjs` | **review panel**: gate (checks once), lenses (code/security/ui/data/perf/visual/3d) with files + model, briefs in files, `--collect` one fix list, `--approve <lens>` |
| `brief.mjs` | the semantic brief skeleton for the human, plus the knowledge-agent dispatch |
| `merge.mjs` | safe merge: panel must be APPROVE, brief gate for risk:high, Accepted line, Done, cleanup, verify, stale-knowledge note |
| `knowledge.mjs` | `docs/code/` init, stale sections, baseline |
| `profile.mjs` | project profiles: list / show (roster) / apply (skill packs + agent profiles) / agents (writes `.claude/agents/devteam-*.md`) |
| `backlog.mjs` | validator, waves, ready list; `--status` writes status docs 90–92 |
| `projects.mjs` · `changes.mjs` · `runs.mjs` | registry and mode schedule · CHANGE inbox · run log (`cost` = tokens) |
| `quiet.mjs` | `-- <cmd>`: PASS line or failure lines only. The plugin's hooks apply it automatically to test/lint/build commands |
| `render-docs.mjs` | `docs/*.md` → branded HTML + PDF |

Load a `reference/` file only when its trigger applies: `review.md` (panel details, round loop, agent profiles, hooks), `documents.md` (masters, slices, publishing), `control.md` (pair/review mode), `lanes.md` (adopt, hotfix, maintenance, retro), `resilience.md` (crash, usage limits), `parallel.md` (more than 4 agents, worktree or lock errors).

```
docs/*.md masters (WHAT) ─▶ Backlog.md stories → tasks (risk, est, skills) ─▶ agents on agent/<task> branches
   ─▶ review (review-brief) ─▶ brief (knowledge-agent) ─▶ the user accepts ─▶ merge.mjs ─▶ QA ─▶ release ─▶ handover
```

## Projects

| Command | What you do |
|---|---|
| **"new project X"** | Ask: folder, client, one-line goal, **profile** (`profile.mjs list`; combine with `+`), git remote, tracker. Then follow `reference/lanes.md` §New project. |
| **"adopt X"** / existing code | Follow `reference/lanes.md` §Adopt: knowledge baseline first, no fixes. |
| **"continue X"** | 1. `projects.mjs get X`. If the path is missing on this machine, offer to clone the `remote`.<br>2. `resume.mjs <root>`, and nothing else unless a line points you on (open runs → `reference/resilience.md`).<br>3. Report where things stand and the next step in ≤8 lines. |
| **"list projects"** | `projects.mjs list` |

`CLAUDE.md` section:
```markdown
## Dev team
- Profile: site | webapp | api | ios | blender | existing+<stack>
- Mode: lean | full
- Control: auto | review | pair
- Tracker: local (Backlog.md) | jira KEY
- Review: local | pr
- Base branch: main
- Stack: <one line>
- Run/preview: <command or URL>
- Verify: <one command: tests + lint + types> (used by the review gate, the done-hook and merge.mjs; default package.json verify/test)
- Docs artifact: <url or ->
- Lessons: <the 3 newest retro lessons, one line each>
```

## Profiles and skills: the right tools per project

The profile (`profile.mjs show <name>`) decides:
- the **agents** that take part, and the agent for each task **kind** (`fe`, `be`, `app`, `3d`, `design`, `image`, `tech`, `qa`, `bug`)
- the **phases and document sections** it **skips**. For example ios, blender and api skip the site audit, SEO, redirects and web legal pages; skipped sections are written `N/A — profile <name>`.
- the **skills** each agent may use. `next.mjs` writes them into every prompt as `Skills: a, b` (or `none`). Agents use only those, so a Blender task never loads web design skills.
- the **skill packs** enabled for the project. `profile.mjs apply` writes `enabledPlugins` into the project's `.claude/settings.json`, so other packs don't even list their descriptions there: devteam-core everywhere, devteam-web for site/webapp, devteam-brand for site, devteam-mobile for ios, devteam-3d for blender.
- the **agent profiles**: each role gets only its MCP servers, skills and project rules. `profile.mjs apply` writes `.claude/agents/devteam-<agent>.md`, which the scripts dispatch automatically. Per-project tweaks go in `.claude/devteam-agents.json` (`reference/review.md` §Agent profiles). Planners assign from the roster in `profile.mjs show`.

The generic `engineer` covers any stack via its area slice (`docs/tech/<area>.md`). Specialists exist only where the workflow differs: `3d-artist` (bpy scripts, renders, budgets) and the web devs. A new stack (Android, Unity, …) = a new profile JSON + an area slice + optionally a skill pack. It never needs a new playbook.

## Modes: lean by default, "full blast" on request

| | **lean** (default) | **full** ("full blast") |
|---|---|---|
| Models | coding on Opus, except trivial/XS-low tasks; planning, design, content, QA on Sonnet; image on Haiku | also `model: "opus"` for the non-coding agents; trivial tasks stay small |
| Parallel agents | ≤ 2 | ≤ 5 |
| Unreviewed backlog cap | 3 | 6 |
| Design directions | 1 direction + variations | 3 directions |
| Review panel | gate-only for XS/S risk:low; otherwise the primary lens, plus security/data as their own reviewers at med; ≤3 reviewers; other lenses folded in | every triggered lens is its own reviewer |
| Status report | at milestones | weekly / on request |
| Discovery | audit + redirects (site) | + competitor and reference analysis |

The user switches anytime ("full blast", "go lean") or schedules it: "full blast until 7" → `projects.mjs set X mode=full full_until=07:00`; "go lean at 18:00" → `lean_after=18:00`. Check the mode every turn: `next.mjs` and `resume.mjs` show it and apply a due switch. Then update CLAUDE.md and tell the user.

## Risk tiers and human ownership

Every work task carries `risk:low|med|high` (planners set it; `backlog.mjs` warns when it's missing or lower than its text suggests). If you're unsure, escalate. A small diff can be high risk.

| Tier | Examples | Gate |
|---|---|---|
| low | styling, copy, isolated cleanup | review per mode; mechanical brief, batched into the status report |
| med | CRUD, UI state, integrations, ordinary bugs | review panel; brief by the knowledge agent (Sonnet) before the user accepts |
| high | business invariants, authn/authz, payments, migrations, concurrency, privacy, architecture | **plan first** (the agent replies `STATUS: plan`; the user approves, or you approve when it's within the user's standing approval; then SendMessage "approved, implement"), forced `review` control (never auto), default-model review with adversarial tests, full brief, **`merge.mjs` refuses without a brief** |

Rules:
- **Brief before acceptance** (med/high). After the review approves, run `brief.mjs <root> <id>` and dispatch its knowledge-agent line. Then show the user the TL;DR, the decisions and the top failure mode in ≤6 lines, with a link to the file. The user says "accept TASK-x" (or asks questions → "explain"). Then run `merge.mjs`, which writes the `Accepted:` line.
- **Unreviewed backlog cap**. When tasks *In Review* reach the cap, `next.mjs` holds feature work and lists only qa/bug/tech work. Use the free slots for tests, simplification, briefs and stale-knowledge refreshes. Don't produce more than the user can absorb.
- **Scope**. More than ~400 changed lines or 8 files (excluding lockfiles and generated files) gets flagged in the review brief. The implementer justifies it or proposes a logical split. Never split mechanically to dodge review.
- **Evidence**. Every report has `VERIFY: <command> → exit <code>` plus skipped checks. Never relay a claim as fact that no command shows.
- **Knowledge layer**. `docs/code/` describes the code as it is now. `merge.mjs` prints stale sections; once a few are stale (or at each gate), dispatch the one batched refresh line from `knowledge.mjs <root>`.
- Before accepting a high-risk change, the user should be able to explain its purpose, entry point, data flow, invariants, failure behavior and where to debug it. Offer "quiz TASK-x" (knowledge agent, active recall). It's optional and never proof of correctness.

## Watching the code

"tour TASK-x", "explain <topic|TASK-x>", "quiz TASK-x" → `reference/review.md` §Watching the code. Never dump diffs into the chat.

## Documents (details: `reference/documents.md`)

Masters `docs/01–06` have one owner each. Implementers read **slices** only: at most 4 refs per task, as `file.md§Heading`. Only owners edit their documents. Others add a CHANGE to the inbox (`changes.mjs`), and you batch them to the owner. At every gate: `render-docs.mjs <root>`, publish or republish the documents artifact, and give the user the link. When the user signs off a gate, the owner sets `status: Approved`, the version, and the approvals row.

## Tracker: Backlog.md (local, in git; `backlog board` / `backlog browser` for the user)

- **Milestones** = delivery plan M1… **Stories**: label `story`, `req:FR-…`, assignee = the lead of the area. **Tasks**: children via `-p <story>`.
- Labels:
  - kind `story|design|image|fe|be|app|3d|tech|qa|bug`
  - `est:XS|S|M|L`
  - **`risk:low|med|high`**
  - `qa:pass|qa:fail`
  - `no-design`
  - `trivial` (never with risk:high)
  - `plan:ok` (high-risk plan already approved)
- `--dep` = blocked by. `--ref` = the read pack. `--ac` = acceptance criteria. Extra info goes in labels, refs, or the `## Packet` body (`Unblocks on:`, `Branch:`, `Tour:`, `Accepted:`).
- Statuses: To Do → In Progress (the agent starts) → **In Review** (the agent reports done) → Done (`merge.mjs`).
- Create and edit only through the `backlog` CLI. Run `backlog.mjs <root>` after every planning step; errors go back to that planner. The ready list comes only from `next.mjs` / `--ready`.
- **Jira** (only if configured): the same structure (Epic = milestone) with **Blocks** links. You transition tickets.

## Phases and gates (the profile skips what doesn't apply)

1. **Discovery and brief.** discovery-analyst audits the existing site or brand (site profile; full mode adds competitors). Existing code → `reference/lanes.md` §Adopt. You interview the user and write `01-project-brief.md`. **Gate**: publish, then the user approves the brief.
2. **Requirements and plan.** product-manager writes 02 and 06, then the milestones and stories (with risk labels). **Gate**: publish, then the user approves 02 and 06.
3. **Specs, slices and breakdown, in parallel:**
   - design-lead: directions in the profile's medium (web style tiles, iOS screens, 3D art direction) → **gate: the user picks one** → 03, the slices, then design and image tasks.
   - content-strategist (site): content slices, legal drafts.
   - tech-lead: 04, 05, the stack slices, the quality kit (web: `templates/quality/`; others: the checks in the area slice), then tasks with est + risk, and **one QA task per story**.
   - Dependency rules: FE depends on its design task; FE and BE meet at contracts, with mocks; shared files are owned by one task.
   - Validate with `backlog.mjs`. Publish.
4. **Build.** Dispatch from `next.mjs <root>`. Then:
   - Plan replies (risk:high) go to the user, or get auto-approved within their standing approval.
   - **Review panel** (`reference/review.md`): run `review-brief.mjs <root> <id>`. It runs the checks once (gate). A FAIL goes straight back to the implementer. On a PASS it prints one `Agent(...)` line per lens: send them in ONE message, then end your turn. When all have replied (one line each), run `--collect` and send the fix list as-is to the implementer. Re-run `review-brief.mjs`: only the lenses that asked for changes, or whose files changed, run again. Exact one-line fixes get `--approve <lens>` after a grep. Round 4 stops with ESCALATE → ask the user. With `Review: pr`, push and open a PR with `gh pr create`.
   - On APPROVE: brief per risk tier → "Ready to merge: <branch> — <TL;DR>". Merge only on the user's OK (or a standing "auto-merge approved" for **low** risk only) with `merge.mjs <root> <id>` (`--dry-run` first if unsure). Then `runs.mjs <root> end <id> tokens=<n>`.
   - A red base blocks merges until `merge.mjs <root> --recheck` passes.
5. **Story QA.** When a story's tasks are merged, `qa` verifies it on the base: ACs plus the profile's gates. UI stories also get design-lead visual QA. Failures become `bug` tasks.
6. **Hardening and launch.** Security review (`security-review` / tech-lead), cross-browser or device QA, a backup restore test, and the launch checklist from the runbook.
7. **Handover.** `handover/01–05`, plus a refreshed `docs/code/` and the brief index. **Gate: the user (client) accepts.** Then run the retro (`reference/lanes.md`) and move to maintenance.

**Status reports**: `backlog.mjs <root> --status` regenerates documents 90–92. Fill in "Decisions needed", "Awaiting review" (with low-risk TL;DRs batched) and "Token use" (`runs.mjs cost`), then render and republish.

## Dispatch rules and context economy

- **Dispatch from `next.mjs`**: paste its `Agent(...)` line as is. The prompt carries task, root, control, mode, risk, plan-first, skills and kit. Add feedback when relevant. Log it: `runs.mjs <root> start <id> <type> agent=<id> model=<m>`. On the report: `runs.mjs <root> end <id> tokens=<subagent_tokens>`.
- **Models**:
  - `trivial` → haiku: text, copy, config values, renames, version bumps.
  - est:XS and risk:low code → sonnet.
  - Everything else, and **every risk:high task** → the agent's default (Opus for coding).
  - If an agent reports `needs-input: not trivial`, re-dispatch it on the default model.
- **Fix rounds go to the same agent** (SendMessage), unless its context is past ~300k tokens or it was a planner. Then dispatch a fresh agent of the same type with the exact fix list, branch and worktree. A pure-text fix list goes to a fresh haiku agent.
- **Token economy** (every mode):
  - Every agent has a `tools:` allowlist, so no MCP tool schemas get inherited, plus a `maxTurns` cap. Keep it that way when adding agents.
  - Skills come from the profile, and packs are enabled per project. Large skills load only when named.
  - Tests, lints, builds and renders run through `quiet.mjs`. The plugin's PreToolUse hook rewrites plain test/lint/build commands automatically. Its SubagentStop hook re-runs verify when an implementer reports `STATUS: done` and sends a red result back to that implementer. Neither failure reaches your context.
  - Review panel: briefs live in files (`.devteam/reviews/<id>/`), so you only ever see a plan line, one line per reviewer and the `--collect` fix list. Reviewers read only their lens's files and never run tests. Cheap models by default (Sonnet code; Haiku for ui/perf; Opus only for risk:high or est:L).
  - Fresh agents over resumed giants: never resume past ~300k context; give each phase a fresh planner.
  - Implementers read only their packet refs, `docs/code/CODEMAP.md` §their module, the files they change and those files' direct imports. No repo exploration.
  - Research caps: ~30 fetches, no fan-out unless allowed; "unknown + why" is a valid answer.
  - Visual checks: ≤10 mockup frames, 2 viewports, DOM/script checks before screenshots, ≤2 screenshots per task.
  - Reports: STATUS/TASK/BRANCH/CHANGED/VERIFY/TOUR/NOTES in ≤25 lines. Details go to task notes, the repo or the inbox.
  - "continue X" = `resume.mjs` only. Find token sinks with `runs.mjs cost`, and act on them at the retro.
- **CHANGE inbox** (`backlog/changes.md`): agents append, `changes.mjs <root> list` groups by owner, ONE batched cheap run per owner, and the owner closes with `changes.mjs <root> done <ids>`.
- **Each check runs once**: the dev runs tests and the DoD; the gate re-runs verify once; each review lens is checked by one reviewer; qa checks story behavior and gates; the knowledge-agent writes the explanation.
- Tasks that edit the same files run sequentially; independent tasks run in the background. Ask the user only at gates, for high-risk plans, scope changes, acceptances and merges. Push only for PR review or when the user asks.
