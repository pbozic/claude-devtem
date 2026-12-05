# claude-devteam

A professional studio workflow for Claude Code, for any project type: role subagents, an orchestration playbook, project profiles, risk-tiered review with semantic briefs, document templates rendered to branded HTML/PDF and Claude artifacts, a git-native tracker, and quality gates. It follows the [Agentic Development & Codebase Ownership Protocol](plugins/devteam/skills/dev-team/templates/docs/AGENTIC_DEVELOPMENT.md): optimize for understood, verified, maintainable functionality per hour, not lines of code.

| Plugin | Contents |
|---|---|
| `devteam` | 14 subagents (discovery-analyst, product-manager, design-lead, ui-designer, image-generator, content-strategist, tech-lead, frontend-dev, backend-dev, engineer, 3d-artist, qa, knowledge-agent, reviewer), the `dev-team` playbook, profiles, scripts, templates and token-saving hooks |
| `devteam-core` | skills for every project: ponytail, caveman, lean-build, surgical-patch, investigate-first, safe-refactor, migration, verify-and-stop |
| `devteam-web` | web design and frontend: frontend-design, design-taste-frontend, ui-ux-pro-max, ui-styling, design-system, motion, webapp-testing, …, modern-web-guidance (vendored, Apache-2.0) |
| `devteam-brand` | brand, brandkit, banner-design, imagegen-frontend-web |
| `devteam-mobile` | ios-swiftui, imagegen-frontend-mobile |
| `devteam-mods` | optional mod: factory band above the prompt + `/task-replay` (Claude Code 2.1.287+) |
| `devteam-3d` | blender-bpy (headless bpy, `check.py` budgets, preview renders) |

```
docs/*.md masters (WHAT) ─▶ Backlog.md stories → tasks (est, risk, skills) ─▶ agents on agent/<task> branches
   ─▶ gate + review panel (lenses) ─▶ semantic brief (knowledge agent) ─▶ you accept ─▶ merge ─▶ QA ─▶ release ─▶ handover
```

Your main session is the Project Lead. Each agent works in its own context from a small task packet and replies with a short report.
- **Lean mode** is the default. Say "full blast" for full mode.
- **Profiles** pick the agents, phases and skills: `site`, `webapp`, `api`, `ios`, `blender`, `existing` (combine with `+`, e.g. `existing+webapp`). A Blender project never loads web skills.
- **Agent profiles live in the plugin**: each role (designer, UI builder, frontend dev, QA, …) has its own tools, preloaded skills and playbook. The profile adds per-task skills; CLAUDE.md `- Rules <agent>:` adds project rules. No MCP servers: CLIs instead (zero context). A project only needs `.claude/settings.json`.
- **Review panel**: checks run once in a script (gate). Then one cheap reviewer per lens: code, security, ui, data, perf, visual, 3d. Each reads only its files, writes a verdict file and replies in one line. You get one merged fix list. Reviewers scale with risk: low-risk work gets the main reviewer plus at most one more (XS is gate-only in any mode, XS/S in lean), med up to 3, high every lens that applies.
- **Fewer, fuller agents**: `next.mjs` groups small related tasks (same story or same files, each XS/S, not high risk) into one **bundle**: one agent, one branch, one review, one merge. A task whose files (`Touches:` line) overlap work in flight waits for the next batch instead of causing a merge conflict. Each batch runs in its own coordinator session: when it's done, `/clear` and `continue` (the band says when).
- **Dashboard** (`dashboard.mjs <root> --serve`, then open http://127.0.0.1:4747): an animated pipeline diagram (tasks flow between stages, a rework loop lights up on red gates or requested changes, each active stage lists its tasks and agents), the tasks on the line with their position in the pipeline (stalled ones flagged), story progress bars, an activity feed with toasts as tasks move, and a filterable board (`/` to search). Click any task for its full detail (stage, gate, each review lens and its findings, brief, decisions, tokens, Playwright screenshots/videos/traces and renders). It's for you; the model never reads it, so it costs no context.
- **Decision records** (`docs/decisions/`): agents check the decisions governing the files they touch and record new choices as proposed; reviewers block contradictions; a record's `confirm:` command is enforced by the gate. Accepting a task accepts its records; old ones are superseded, never edited; a 30-day look-back keeps them honest.
- **Team mode** (`- Team: yes` in your gitignored `CLAUDE.local.md`): you run the factory, teammates (Claude Code, Cursor, Codex or none) see normal PRs. Each PR has a generated description: TL;DR, ACs, gate, review verdicts, decisions, code tour. Their review comments come back as one fix list (`pr.mjs comments`). Merge in the GitHub UI or via `merge.mjs`; either way the branch already carries the task's Done status and the accepted decisions, and `resume.mjs` syncs. `AGENTS.md` holds the shared rules; a CI workflow runs verify and every decision's `confirm:` check on everyone's PRs, with no plugin needed.
- **Figma** (`- Design source: figma <file url>`): tasks name the exact frames (`Figma:` packet line). Agents read only those, either through Figma's MCP server (Dev seat; add it per project with `claude mcp add --scope local`) or through `figma.mjs`, which caches a 2x picture plus a spec with token names (`gap space/4`, `font body-lg`; `!13px` = off the scale). Pick with `- Figma via: mcp | script | auto` to compare. Tokens live in `docs/design/tokens.json`, imported from the code when it defines them (Tamagui: `figma.mjs tokens --from-tamagui`, names as written in props, like `$4` and `$background`); a token lint (`devteam:token-lint`) fails raw px/hex values in the gate and in CI. The UI reviewer compares a screenshot of the build with the cached frame; the dashboard shows them side by side.
- **Stay a programmer, keep debt near zero**: about 1 in 10 tasks is yours (label `human`; agents never take it; the review panel reviews you, explaining each finding). "Coach me" turns the knowledge agent into a tutor that gives one hint at a time, never the answer unless you ask. Understanding coverage shows the modules that changed since you last wrote, toured or read them. A debt ledger (`own.mjs debt`) collects shortcuts, FIXMEs, leftover nits and unverified points, overdue decisions and unknown modules, and turns them into tasks that get a guaranteed share of the work. A monthly simplification audit lists what to delete. Optional: predict before you read a brief, and a weekly cold read of the most important diff.
- **devteam-mods** (optional, Claude Code 2.1.287+): a one-row **band above the prompt** with the factory's state (what's building, each review's state, decisions waiting, debt, a red base, context fill), read from the project's files in-process: no tokens. **`/task-replay [TASK-x]`** steps through each agent's actual edits as diffs, grouped by task, with Prev/Next and **Mark read** (counts toward your understanding coverage). `/devteam-band` hides or shows the band.
- **No AI co-author**: commits and PRs carry your name only (settings `attribution` off; the plugin hook strips any leftover trailer).
- **Hooks** keep tool output small: plain test/lint/build commands run through `quiet.mjs` automatically, and an implementer can't report done while verify is red.
- **Risk tiers** (`risk:low|med|high`): high-risk tasks plan first, never run unattended, and can't merge without a brief you've read.
- **The unreviewed backlog is capped**: when you're behind on reviews, agents switch to tests, fixes and knowledge work instead of producing more features.

## Use

```
new project Elektro Škof        # asks the profile; folder, git, docs, AGENTS.md, Backlog.md, skill packs, registry
adopt ~/code/legacy-app         # existing codebase: knowledge baseline (codemap, rules, flows) before any change
continue elektro-skof           # one digest (resume.mjs): runs, reviews waiting, next dispatches, inbox
list projects
full blast / go lean
tour TASK-12 / explain checkout / quiz TASK-12
accept TASK-12                  # after reading its brief
hotfix: <what broke>
publish the docs
status report
```

Boards for humans: `backlog board` (terminal) or `backlog browser` (web, drag and drop).

## Keep the context small

Each piece below costs tokens on every turn of every session, so the plugin keeps them small:
- The playbook core is ~1.4k tokens. Details live in `reference/*.md`, loaded only when needed.
- Agent descriptions are one line each.
- Pack skill descriptions are one line each.
- Developer agents don't preload skills: the YAGNI ladder and bug rules are in their playbooks.

On your side:
- **The plugin is self-sufficient**: no global skills are needed. A fresh machine or cloud session gets everything from the project's `.claude/settings.json` (`extraKnownMarketplaces` + `enabledPlugins`, written by `profile.mjs apply`), and `resume.mjs` regenerates the per-machine agents.
- **Remove user-level skills that duplicate the packs** (`~/.claude/skills/<name>`: ponytail*, caveman*, the design/brand skills, migration, surgical-patch, …). They're listed in every session, in every project, on top of the pack copies. Keep personal non-dev skills in a personal plugin that you enable only where needed.
- Enable only the packs a project needs (`profile.mjs apply` does this per project).
- Disable plugins and connectors you don't use in coding sessions (each MCP server adds tool definitions or deferred entries).

## Install (any machine)

```bash
claude plugin marketplace add pbozic/claude-devteam   # or a local path / git URL
claude plugin install devteam@primzy-devteam
claude plugin install devteam-core@primzy-devteam
claude plugin install devteam-web@primzy-devteam       # and devteam-brand / devteam-mobile / devteam-3d as needed
npm i -g backlog.md                                    # git-native tracker
```

**Keep optional packs off by default** in `~/.claude/settings.json`. Each project turns on what its profile needs (`profile.mjs apply` writes the project's `.claude/settings.json`; project settings override user settings):

```json
{ "enabledPlugins": { "devteam-web@primzy-devteam": false, "devteam-brand@primzy-devteam": false,
                      "devteam-mobile@primzy-devteam": false, "devteam-3d@primzy-devteam": false } }
```

Upgrading from `devteam-skills`: run `claude plugin uninstall devteam-skills@primzy-devteam`, then install the packs above. Skills you also keep in `~/.claude/skills` show up twice in every session's skill list. Keep one copy.

Also needed:
- **Node 24+**, and **Chrome or Edge** for PDFs (set `DEVTEAM_BROWSER` to override the browser path).
- **Images**: the Codex CLI (`npm i -g @openai/codex`), then `codex login` → Sign in with ChatGPT.
- **PR review mode**: the GitHub CLI (`gh auth login`).
- **iOS**: Xcode with command-line tools. **Blender**: `blender` on PATH (tested with 5.2).
- **Jira mode** (optional): the Atlassian connector on your claude.ai account.

The project registry is per machine: `~/.claude/devteam/projects.json`. On a new machine, "continue X" offers to clone the project's remote.

## Branding

`plugins/devteam/skills/dev-team/templates/brand.json` + `logo.svg` (temporary "Your Studio"). Override per project with `docs/brand.json`.

## Scripts (`plugins/devteam/skills/dev-team/`)

| Script | Purpose |
|---|---|
| `resume.mjs` | one ≤40-line digest for "continue X" (replaces running five scripts) |
| `next.mjs` | ready tasks with the exact dispatch: agent, model (by size and risk), control, skills (by profile), review-backlog cap |
| `review-brief.mjs` | review panel: gate (verify once), lenses by changed paths/risk/profile, per-lens briefs in `.devteam/reviews/`, parallel dispatch lines, `--collect` merged fix list, `--approve`, 3-round escalation |
| `brief.mjs` | semantic review brief skeleton `docs/briefs/<task>.md` (shas, scope, line ranges, tour) + knowledge-agent dispatch |
| `merge.mjs` | safe merge: every review lens APPROVE, brief gate for risk:high, `Accepted:` record, overlap check, lock retries, Done, cleanup, verify, stale-knowledge note |
| `knowledge.mjs` | `docs/code/` knowledge layer: init, stale sections (from git, per cited path), baseline |
| `dashboard.mjs` | pipeline dashboard for the human: static HTML or `--serve` (live, local, read-only) |
| `own.mjs` | ownership and debt: coverage, mark, weekly read, debt ledger → tasks, monthly simplification audit |
| `figma.mjs` | Figma frames → cached picture + token-named spec; tokens import; token lint |
| `decisions.mjs` | decision records: new, list, for <paths>, accept/reject, supersede, reviewed, check [--run], index |
| `profile.mjs` | project profiles: list / show (roster) / apply (writes `.claude/settings.json`: packs + marketplace) |
| `quiet.mjs` | runs tests/builds/renders and prints PASS or only the failure lines; full log in `.devteam/logs/` |
| `backlog.mjs` | validates the dependency graph, risk labels, waves, ready list; `--status` writes status report (incl. awaiting review), traceability matrix, dependency graph |
| `projects.mjs` | registry: list / get / mode / add / set, incl. the `full_until` / `lean_after` mode schedule |
| `changes.mjs` | CHANGE inbox `backlog/changes.md`: add / list by owner (one batched run each) / done |
| `runs.mjs` | run log `.devteam/runs.json` for resuming agents; `cost` = token use by agent, model, task |
| `render-docs.mjs` | `docs/*.md` → branded HTML (artifact-ready) + PDF, plus an index hub |
| `lib.mjs` | shared helpers (Backlog.md parsing, git, CLAUDE.md fields, profiles, risk, knowledge staleness); not a CLI |

Profiles live in `profiles/*.json`. Add a stack by adding a profile, an area slice (`docs/tech/<area>.md`) and optionally a skill pack. No new agent is needed unless the workflow itself differs.

## Customize

Edit the agents, the playbook (`SKILL.md` + `reference/`), the profiles, the templates or the scripts. Bump `version` in `plugin.json`, push, then run `claude plugin marketplace update primzy-devteam` on each machine.
