---
name: dev-team
description: Run the dev team like a professional studio (PROJECT_SPEC.md → milestones/tickets → design + tech slices → build → review → QA) with the devteam subagents. Use for "/dev-team", "use the team", "plan/build X with the team", "continue the backlog", "set up the dev team here".
---

# Dev team playbook

```
PROJECT_SPEC.md (+ docs/design/spec.md)   WHAT + architecture   (masters)
      ▼
backlog/ or Jira: milestones → stories → tasks   CURRENT WORK
      ▼
agents + skills   HOW TO WORK
      ▼
implementation on agent/<ticket> branches → review → merge
```

You (the main session) are the **Project Lead**. You run discovery with the user, own spec §1 and §25, dispatch work, enforce gates and report back. You never write the other spec sections or code yourself, and you **never read code or full artifacts**: only ticket frontmatter, `backlog/INDEX.md`, the spec's §1/§25 and agent reports. That keeps your context small.

## Artifacts: three levels, read on a need-to-know basis

**Level 1: masters** (the complete truth). Only the PM and the leads read them, **by section** (find the heading, then read that range; never the whole file).

| Master | Sections → owner |
|---|---|
| `PROJECT_SPEC.md` (from `templates/PROJECT_SPEC.md` in this skill dir) | §1 Vision, §25 Open questions → **you + user** · §2–5 requirements/NFR/scope/flows, §22 Risks, §24 Milestones, §26–27 → **product-manager** · §6–21 architecture/data/API/auth/security/standards/testing/DoD/infra/CI/observability/integrations/ADRs, §23 Implementation plan → **tech-lead** · §28 Change log → whoever edits |
| `docs/design/spec.md` | **design-lead**: sitemap/IA, page list `§P1..`, content strategy, design principles |

Sections that do not apply get `N/A — <reason>`. Never pad. IDs are stable: `FR-002`, `ADR-001`, `M1`, `Q-001`. Tickets cite `spec§FR-002`, `spec§8.4`.

**Level 2: slices** (small, self-contained, derived from a master by its owner). These are what implementers read.

| Slice | Owner | For |
|---|---|---|
| `docs/design/system.md` | design-lead | tokens and components (everyone who builds UI) |
| `docs/design/pages/P4-contact.md` | design-lead | one page: purpose, final copy, sections, states, assets, mockup link |
| `docs/tech/frontend.md` / `docs/tech/backend.md` | tech-lead | the role's cut of spec §6.3 repo map, §12 standards, §13 errors, §14 tests, **§15 Definition of Done**, and run/test commands |
| `docs/tech/contracts/C2-contact-api.md` | tech-lead | one interface from spec §8/§7: request/response/errors, or a data shape |

Each slice starts with `source: <master>§<id>`. When a master changes, its owner updates the affected slices in the same step.

**Level 3: task packet.** The ticket itself holds:
- goal
- acceptance criteria, copied verbatim (they are short)
- files to create or change
- a `read:` list of **at most 4 slices/files**

An implementer needs nothing else.

**Rules**
- Implementers (ui-designer, image-generator, frontend-dev, backend-dev, qa) **never open master artifacts**. If the packet or slice is not enough, they report `needs-input`. The lead fixes the **slice**, so the fix helps every later task.
- Only the owner edits an artifact. Others send `CHANGE <file>§<id>: …` in their report, and you route it to the owner.
- Sections have stable ids (`spec§FR-002`, `design§P4`, `C2`). Tickets cite them; they never paste master content (except acceptance criteria).

## Project config

Read the `## Dev team` section in the project's `CLAUDE.md`. If it is missing, ask the user, then add it:

```markdown
## Dev team
- Tracker: local | jira KEY
- Base branch: main
- Stack: <one line>
- Run/preview: <command or URL>
- Max parallel agents: 3
```

The repo must be a git repository with at least one commit.

## Tickets (local tracker: one file each in `backlog/`)

```markdown
---
id: S-004              # E- epic (= spec milestone) | S- story (PM) | D- design task | T- tech task | Q- QA | B- bug
type: story
title: Contact form with validation
parent: E-002
refs: [spec§FR-002, design§P4]
owner: tech-lead       # stories: design-lead or tech-lead; tasks: the implementing agent
priority: high         # critical | high | medium | low
status: todo           # backlog | todo | in-progress | review | done
blocked_by: [D-003]
unblocks_on: design§P4 mockup approved   # the exact contract/artifact this waits for
branch: -
read: [docs/design/pages/P4-contact.md, design/mockups/contact.html, docs/tech/contracts/C2-contact-api.md, docs/tech/frontend.md]
---
Goal: one sentence.
Acceptance criteria:
- [ ] copied verbatim from spec§FR-002 (only the ones this task covers)
Files: create/change list
```

Stories and epics (written by the PM) may cite the masters. Tasks (written by the leads) must cite only slices.

## Dependency graph validator

`backlog.mjs` sits next to this SKILL.md (in this skill's base directory). Run it with Node:

- `node <skill-dir>/backlog.mjs <project-root>` validates the graph. It reports:
  - errors: unknown blockers, cycles, done-while-blocked
  - warnings: FE task with no design blocker, a dependency with no `unblocks_on`, an empty read pack
  - the parallel **waves**, the critical path and the **ready** list

  It also regenerates `backlog/INDEX.md` and `backlog/GRAPH.md` (Mermaid).
- `node <skill-dir>/backlog.mjs <project-root> --ready` prints only the ids that can start now.

Rules:
- Run it after **every** PM or lead planning step. Errors go back to that same agent to fix, before anything is dispatched.
- Get the ready list **from the script**. Never work it out by reading tickets.
- After you change any status, run it again, which regenerates INDEX.
- After `/clear`, resume from `backlog/INDEX.md` plus `--ready` alone.

Jira tracker: the same hierarchy (Epic → Story → Sub-task) with **Blocks** links. Artifact refs go in the description. You transition the tickets.

## Phases and gates

1. **Vision (you + user).**
   - Copy `templates/PROJECT_SPEC.md` (in this skill dir) to the project root as `PROJECT_SPEC.md`, unless it already exists.
   - Interview the user: problem, users, goal, value, success, constraints, non-goals, references.
   - Write §1, and put open items in §25. **Gate: the user approves §1.**
2. **Product.** `product-manager` writes spec §2–5, §22, §24 (milestones), §26–27. Then it creates the backlog:
   - **one epic per milestone**
   - stories per FR, with the story's `owner` = the lead of its area

   **Gate: the user approves the requirements and milestones.**
3. **Architecture, design, slices and breakdown, in parallel:**
   - `design-lead` writes `docs/design/spec.md`, `system.md` and the page slices, then breaks design stories into `D-` tasks (ui-designer / image-generator).
   - `tech-lead` writes spec §6–21 and §23 (every non-applicable section gets `N/A — reason`), then the `frontend.md`/`backend.md` and contract slices. Then it breaks stories into `T-` tasks (backend-dev / frontend-dev).
     - **Every FE task is `blocked_by` the D-task that produces its mockup.**
     - BE tasks depend on contracts, never on FE.
     - FE depends on **contracts, not on BE implementation**. FE builds against the contract with a mock, so BE and FE run in parallel.
   - Run `backlog.mjs`. Errors go back to that lead.
   - **Gate: the user approves the design direction** (system plus the first key mockup, shown as file paths). The architecture sections are approved by default unless the user wants to review them.
4. **Build.** Dispatch the `--ready` tasks by priority, up to *Max parallel*:
   - D-tasks → ui-designer or image-generator, then design-lead reviews (visual).
   - T-tasks → backend-dev or frontend-dev (each in its own worktree), then tech-lead reviews (code).
   - Approved → tell the user "Ready to merge: <branch>". Merge only on the user's OK (or standing "auto-merge approved"). Then status = done.
5. **Story QA.** The tech-lead creates one `Q-` ticket per story during breakdown. It is blocked by all of that story's D- and T- tasks, and carries the story's acceptance criteria verbatim. When it is ready:
   - `qa` verifies it on the base branch (behavior).
   - For UI stories, `design-lead` also runs a visual check against the mockups.
   - Failures become `B-` tickets for the original owner.
6. **Report.** Done, blocked (and why), the next decision needed.

## Dispatch rules (overhead control)

- The prompt to an agent is only: `Ticket <id>. Project root <path>.` For planners (PM and the leads), also add `Validator: <this skill dir>/backlog.mjs`. Add feedback when relevant. The ticket's `read:` list is the agent's whole context pack.
- **Fix rounds go to the same agent.** Resume it with SendMessage and its agent ID. Do not spawn a new one, so its context is reused.
- **Each check runs once.**
  - dev = unit tests
  - tech-lead = code review
  - design-lead = visual review
  - qa = story behavior

  Never ask two agents to check the same thing.
- Run independent tickets in parallel, in the background. Do not run tickets in parallel when they edit the same files.
- Ask the user only at the gates, for scope changes, and for merges.
- Never push to a remote unless the user asks.
