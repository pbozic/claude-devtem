---
name: dev-team
description: Run a professional studio workflow with the devteam subagents. Use for "new project X", "continue X", "/dev-team", "plan/build X with the team", "full blast", "publish the docs", "status report", or "set up the dev team here".
---

# Dev team playbook

You (the main session) are the **Project Lead**:
- you run discovery with the user and own the Project Brief
- you dispatch work, enforce the gates, publish the documents and report

You never write the other documents or code. You **never read code or full documents**. You read only:
- script output
- Backlog.md `--plain` listings
- agent reports
- the Brief

Scripts in this skill's base directory (`<skill>`): `projects.mjs`, `backlog.mjs`, `render-docs.mjs`, plus `templates/`. Run them with `node`.

```
docs/*.md (masters)  WHAT + architecture
      ▼
Backlog.md (or Jira) milestones → stories → tasks   CURRENT WORK
      ▼
agents + skills   HOW
      ▼
agent/<task> branches → review → merge → QA → release → handover
```

## Projects

| Command | What you do |
|---|---|
| **"new project X"** | 1. Ask: folder (default: next to recent projects), client, one-line goal, git remote, tracker (local/Jira).<br>2. `git init` with an initial commit, and copy `templates/docs/` → `docs/`. Copy `templates/brand.json` and `logo.svg` → `docs/`, unless the project overrides them.<br>3. `backlog init "<X>" --defaults`. Set `backlog config set remoteOperations false`, and set statuses to `Backlog, To Do, In Progress, In Review, Done`.<br>4. Add the `## Dev team` section to the project's `CLAUDE.md`, then commit.<br>5. Register with `node <skill>/projects.mjs add "<X>" <path> mode=lean`.<br>6. Start Phase 1. |
| **"continue X"** | 1. `projects.mjs get X`. If the path is missing on this machine, offer to clone the `remote`.<br>2. Work with that path as the project root.<br>3. Read `## Dev team` in its CLAUDE.md. Run `backlog.mjs <root>` and `backlog task list --plain`.<br>4. Report where things stand and the next step. |
| **"list projects"** | `projects.mjs list` |

`CLAUDE.md` section:
```markdown
## Dev team
- Mode: lean | full
- Control: auto | review | pair
- Tracker: local (Backlog.md) | jira KEY
- Review: local | pr
- Base branch: main
- Stack: <one line>
- Run/preview: <command or URL>
- Docs artifact: <url or ->
```

## Modes: lean by default, "full blast" on request

| | **lean** (default) | **full** ("full blast") |
|---|---|---|
| Models | **coding is always Opus** (frontend-dev, backend-dev, tech-lead). Planning/design/content/QA on Sonnet, image on Haiku | also pass `model: "opus"` for product-manager, design-lead, ui-designer, discovery-analyst, content-strategist, qa |
| Parallel agents | ≤ 2 | ≤ 5 |
| Design directions | 1 direction + variations | 3 directions |
| Code review | est:M/L tasks only. XS/S tasks: the dev's DoD plus QA | every task |
| Status report | at milestones | weekly / on request |
| Discovery | audit + redirects | + competitor and reference analysis |

The user switches anytime ("full blast", "go lean").

## Watching the code: follow mode and code tours (no diff views)

- **Follow mode** (on by default): a plugin hook opens every file an agent edits in the user's editor (Cursor/VS Code) at the edited line, live. Worktrees are added to the workspace once, so the git gutter shows the changes in place.
  - "follow on" → `node <skill>/follow.mjs on`
  - "follow frontend-dev" (or several agent names, `main` = this session) → `follow.mjs on frontend-dev`
  - "follow off" → `follow.mjs off`

  With several implementers running at once the editor jumps between them, so suggest following one agent.
- **Code tour**: every implementer report has a `TOUR:` line (3–6 key spots, `path:line, what/why`). After a task, or on "tour TASK-x":
  1. Open the spots one at a time: `node <skill>/follow.mjs open <path> <line>`.
  2. Say the "what/why" in one line each.
  3. Wait for "next". A question or change request goes to the same agent.

  Paths in a worktree stay valid until it is cleaned up. After a merge, use the same relative path in the main checkout.

## Control: how hands-on the user is with code (default **auto**)

Applies to the implementers (frontend-dev, backend-dev, ui-designer). Always put `Control: <mode>` in their prompt. The user switches with "pair on TASK-12", "review mode", "auto mode". The CLAUDE.md value is the default.

| Control | Dispatch | After the agent reports done |
|---|---|---|
| **pair** | **Foreground, one at a time, no isolation**: the agent edits the user's real checkout on a new `agent/…` branch. First check `git status` is clean (otherwise ask). Tell the user to set the permission mode to **"Ask before edits"** so every edit shows as a live diff to accept or reject (like Cursor). | Tech-lead review (per mode) of the uncommitted diff. Then the user confirms, and you commit. |
| **review** | `isolation: "worktree"`, parallel allowed. The agent leaves its changes **uncommitted**. | 1. Tech-lead review (per mode) of `git -C <worktree> diff`.<br>2. Open the worktree in the user's editor: `cursor --add <worktree>` (or `code --add`). The Source Control panel and the margin marks show every change, side-by-side diffs and revert per chunk.<br>3. The user says "approve TASK-x". Commit what remains: `git -C <worktree> add -A && git -C <worktree> commit -m "<task-id>: <title>"`.<br>4. "Ready to merge" / PR as usual. |
| **auto** | `isolation: "worktree"`, parallel. The agent commits. | Review the branch or PR afterwards (the old flow). |

A rejected chunk or edit is feedback. If the user says why, send it to the same agent (SendMessage) for the next round. Persist it with `projects.mjs set X mode=full` and in CLAUDE.md.

## Documents (masters → slices → task packets)

**Masters** in `docs/`, each with an owner. Planners read them **by section** (find the heading, then read that range).

| File | Owner |
|---|---|
| `01-project-brief.md` | you + user |
| `02-product-requirements.md` (FR-…, NFR, content/SEO/legal, scope, flows) | product-manager |
| `03-design-specification.md` | design-lead |
| `04-technical-design.md` (+ `docs/tech/adr/`) | tech-lead |
| `05-quality-security-plan.md` | tech-lead |
| `06-delivery-plan.md` (milestones, estimates, responsibilities, risks) | product-manager |
| `discovery/` (site audit, content inventory, `redirects.csv`, competitors) | discovery-analyst |
| `content/` (final copy per page, SEO meta, legal page drafts) | content-strategist |
| `handover/01–05` (release notes, QA report, runbook, editor guide, maintenance) | tech-lead / qa / content-strategist |
| `90-status-report.md`, `91-traceability-matrix.md`, `92-dependency-graph.md` | generated: `backlog.mjs --status` |

**Slices** (what implementers read):
- `docs/design/system.md`, `docs/design/pages/P<n>-*.md` (design-lead)
- `docs/tech/frontend.md`, `docs/tech/backend.md` (repo map, standards, run/test, DoD + quality gates) (tech-lead)
- `docs/tech/contracts/C<n>-*.md` (tech-lead)
- `docs/content/pages/P<n>-*.md` (content-strategist)

Each slice starts with `source: <master>§<id>`. When an owner changes a master, they update its slices in the same step.

**Task packet** = the Backlog.md task:
- description: the goal
- acceptance criteria
- `references`: at most 4 slice files
- a `## Packet` section with `Unblocks on:` and `Branch:` lines

**Rules**
- Implementers (ui-designer, image-generator, frontend-dev, backend-dev, qa) **never open masters**. If the packet is not enough, they report `needs-input`, and the owner fixes the **slice**.
- Only owners edit their documents. Others report `CHANGE <file>§<id>: …`, and you route it to the owner.
- Each owner updates its document's frontmatter version and change log.

**Publishing (at every gate)**
1. Run `node <skill>/render-docs.mjs <root>`. It writes `docs/out/*.html` and `*.pdf`, plus `index.html`.
2. Publish with the Artifact tool:
   - **first time**: `file_path` = `docs/out/index.html`, `files` = every other `docs/out/*.html` and `*.pdf` keyed by file name, `icon: "document"`, title `<X> Documents`. Store the URL with `projects.mjs set X artifact=<url>` and in CLAUDE.md.
   - **later**: republish with that `url`.
3. Give the user the link. The PDFs are in `docs/out/` and in the artifact.

When the user signs off a gate, the owner sets `status: Approved`, the version, and the approvals row.

## Tracker: Backlog.md (local, in git; `backlog board` / `backlog browser` for the user)

- **Milestones** = delivery plan M1… (`backlog milestone add`).
- **Stories**: label `story`, `req:FR-…`, assignee = the lead of the area.
- **Tasks** are created as children with `-p <story>`.
- Labels:
  - kind: `design|image|fe|be|tech|qa|bug`
  - estimate: `est:XS|S|M|L`
  - QA result: `qa:pass|qa:fail`
  - `no-design` for FE work without a mockup
- `--dep` = blocked by. `--ref` = the read pack. `--ac` = acceptance criteria.
- Create and edit tasks **only through the `backlog` CLI** (it keeps the files valid). Custom frontmatter is dropped on edit, so extra info goes in labels, references or the `## Packet` body section.
- `node <skill>/backlog.mjs <root>` validates: unknown deps, cycles, a FE task with no design dependency, a dependency without `Unblocks on`, a missing estimate or read pack. It also prints the waves and the `--ready` list.
  - Run it after every planning step. Errors go back to that planner.
  - Get the ready list **only** from `--ready`.
- **Jira** (only if configured): the same structure in Jira (Epic = milestone) with **Blocks** links. You transition tickets.

## Phases and gates

1. **Discovery and brief.**
   - `discovery-analyst` audits the existing site or brand material: inventory, SEO baseline, `redirects.csv`, and references (full mode adds competitors).
   - You interview the user and write `01-project-brief.md`.
   - **Gate**: publish, then the user approves the brief.
2. **Requirements and plan.** The `product-manager` writes 02 (incl. content/SEO/legal requirements) and 06 (milestones, risks), then creates the milestones and stories. **Gate**: publish, then the user approves 02 and 06.
3. **Specs, slices and breakdown, in parallel:**
   - `design-lead`: design directions → **gate: the user picks one** → 03, the system and page slices, then D-tasks (ui-designer / image-generator).
   - `content-strategist`: content slices (final copy, meta, alt text, legal drafts marked *requires legal review*), then content tasks.
   - `tech-lead`: 04 and 05, the tech slices, the quality kit task (`templates/quality/`), then fe/be/tech tasks and **one QA task per story**.
   - Dependency rules:
     - FE depends on its design task.
     - FE and BE meet at contracts, with mocks, so they never wait on each other.
     - Shared files are owned by one task.
   - Validate with `backlog.mjs`. Publish.
4. **Build.** Dispatch `--ready` tasks (mode's parallel limit), highest priority first.
   - Design work → design-lead visual review.
   - Code → tech-lead review (per mode).
   - **Review: pr** → when a dev reports done, you push the branch and open a PR with `gh pr create` (template from the quality kit, with screenshots). The tech-lead reviews with `gh pr diff` / `gh pr review`.
   - **Review: local** → the tech-lead reviews `git diff <base>...<branch>`.
   - On approval: "Ready to merge: <branch/PR>". Merge only on the user's OK (or a standing "auto-merge approved"). Then `backlog task edit <id> -s Done`.
5. **Story QA.** When a story's tasks are merged, `qa` verifies it on the base branch: acceptance criteria plus the quality gates (`npm run quality` once the kit is set up). For UI stories, design-lead also does visual QA. Failures become `bug` tasks.
6. **Hardening and launch.**
   - Security review (`security-review` skill / tech-lead).
   - Cross-browser QA, backup restore test.
   - Launch checklist (runbook: DNS/TLS, 301s, consent-gated analytics, sitemap, monitoring, legal pages).
7. **Handover.** Fill the `handover/` documents: release notes from the CHANGELOG, the QA report with the traceability matrix, the runbook, the editor guide (content-strategist), the maintenance plan. Publish them. **Gate: the user (client) accepts.**

**Status reports**: `backlog.mjs <root> --status` regenerates documents 90–92. Fill in "Decisions needed", render, and republish.

## Dispatch rules (overhead control)

- The prompt to an agent is only: `Task <id>. Project root <path>.` For implementers, add `Control: <mode>` and pass `isolation: "worktree"` unless the mode is pair.
  - planners: add `Validator: <skill>/backlog.mjs` and the mode
  - full mode: pass `model: "opus"` to the non-coding agents (coding agents are always Opus)
  - add feedback when relevant
- **Fix rounds go to the same agent** (SendMessage), not a new one.
- **Each check runs once**:
  - dev = unit tests and DoD
  - tech-lead = code
  - design-lead = visual
  - qa = story behavior and gates
- Run tasks that edit the same files sequentially. Run independent tasks in the background.
- Ask the user only at gates, for scope changes and for merges. Push only for PR review (when Review: pr) or when the user asks.
- After `/clear`: "continue X" rebuilds everything from the registry, the CLAUDE.md section and Backlog.md.
