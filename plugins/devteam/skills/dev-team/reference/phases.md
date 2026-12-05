# Phases, tracker, documents, modes and profiles

Load when planning (phases 1–3), at QA, launch and handover gates, for tracker or label questions, for mode switches, or for profile questions. The build loop itself is in SKILL.md.

## Phases and gates (the profile skips what doesn't apply)

1. **Discovery and brief.** discovery-analyst audits the existing site or brand (site profile; full mode adds competitors). Existing code → `reference/lanes.md` §Adopt. You interview the user and write `01-project-brief.md`. **Gate**: publish, then the user approves the brief.
2. **Requirements and plan.** product-manager writes 02 and 06, then the milestones and stories (with risk labels). **Gate**: publish, then the user approves 02 and 06 and the proposed decision records (`decisions.mjs list <root> --status proposed` → `accept`).
3. **Specs, slices and breakdown, in parallel:**
   - **Figma projects** (`- Design source: figma …`): design-lead skips directions and mockups: tokens → `docs/design/tokens.json` (from the code when it already defines them, e.g. `figma.mjs tokens --from-tamagui`) (+ the CSS/Tailwind theme as a tech task), a "tokens only" decision record with `confirm: devteam:token-lint`, page slices that link each section/state to its frame, and fe tasks with `Figma: <frame url>` packet lines (no design-task dependency). Agents read only the named frames: via Figma's MCP server or `figma.mjs pull` (picture + token-named spec), per `- Figma via:`.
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
6. **Hardening and launch.** Security review (a security-lens panel over the release: `review-brief.mjs` on the release branch with `--panel`, plus tech-lead against `05-quality-security-plan.md`), cross-browser or device QA, a backup restore test, and the launch checklist from the runbook.
7. **Handover.** `handover/01–05`, plus a refreshed `docs/code/` and the brief index. **Gate: the user (client) accepts.** Then run the retro (`reference/lanes.md`) and move to maintenance.

**Status reports**: `backlog.mjs <root> --status` regenerates documents 90–92. Fill in "Decisions needed", "Awaiting review" (with low-risk TL;DRs batched) and "Token use" (`runs.mjs cost`), then render and republish.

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
- `--dep` = blocked by. `--ref` = the read pack. `--ac` = acceptance criteria. Extra info goes in labels, refs, or the `## Packet` body (`Unblocks on:`, `Touches:` = paths/folders/globs it changes, `Branch:`, `Tour:`, `Accepted:`). `Touches:` drives batching: overlapping tasks wait for the next batch; small related tasks of one agent become a **bundle** (one agent, one branch, one review). Label `solo` keeps a task out of bundles; `- Bundle: off` in CLAUDE.md disables them.
- Statuses: To Do → In Progress (the agent starts) → **In Review** (the agent reports done) → Done (`merge.mjs`).
- Create and edit only through the `backlog` CLI. Run `backlog.mjs <root>` after every planning step; errors go back to that planner. The ready list comes only from `next.mjs` / `--ready`.
- **Jira** (only if configured): the same structure (Epic = milestone) with **Blocks** links. You transition tickets.

## Documents (details: `reference/documents.md`)

Masters `docs/01–06` have one owner each. Implementers read **slices** only: at most 4 refs per task, as `file.md§Heading`. Only owners edit their documents. Others add a CHANGE to the inbox (`changes.mjs`), and you batch them to the owner. At every gate: `render-docs.mjs <root>`, publish or republish the documents artifact, and give the user the link. When the user signs off a gate, the owner sets `status: Approved`, the version, and the approvals row.

## Modes: lean by default, "full blast" on request

| | **lean** (default) | **full** ("full blast") |
|---|---|---|
| Models | coding on Opus, except trivial/XS-low tasks; planning, design, content, QA on Sonnet; image on Haiku | also `model: "opus"` for the non-coding agents; trivial tasks stay small |
| Parallel agents | ≤ 2 | ≤ 5 |
| Unreviewed backlog cap | 3 | 6 |
| Design directions | 1 direction + variations | 3 directions |
| Review panel | gate-only for XS/S risk:low; low: primary + ≤1; med: primary + ≤2 (security/data); the rest folded in | gate-only for XS risk:low; low: primary + ≤1; med: primary + ≤3; high: every triggered lens |
| Status report | at milestones | weekly / on request |
| Discovery | audit + redirects (site) | + competitor and reference analysis |

The user switches anytime ("full blast", "go lean") or schedules it: "full blast until 7" → `projects.mjs set X mode=full full_until=07:00`; "go lean at 18:00" → `lean_after=18:00`. Check the mode every turn: `next.mjs` and `resume.mjs` show it and apply a due switch. Then update CLAUDE.md and tell the user.

## Profiles and skills: the right tools per project

The profile (`profile.mjs show <name>`) decides:
- the **agents** that take part, and the agent for each task **kind** (`fe`, `be`, `app`, `3d`, `design`, `image`, `tech`, `qa`, `bug`)
- the **phases and document sections** it **skips**. For example ios, blender and api skip the site audit, SEO, redirects and web legal pages; skipped sections are written `N/A — profile <name>`.
- the **skills** each agent may use. `next.mjs` writes them into every prompt as `Skills: a, b` (or `none`). Agents use only those, so a Blender task never loads web design skills.
- the **skill packs** enabled for the project. `profile.mjs apply` writes `enabledPlugins` into the project's `.claude/settings.json`, so other packs don't even list their descriptions there: devteam-core everywhere, devteam-web for site/webapp, devteam-brand for site, devteam-mobile for ios, devteam-3d for blender.
- the **agent profiles**: the plugin's own agents, each with fixed tools and preloads; the profile adds the `Skills:` line per task, and CLAUDE.md `- Rules <agent>:` adds project rules (`reference/review.md` §Agent profiles). Planners assign from the roster in `profile.mjs show`.

The generic `engineer` covers any stack via its area slice (`docs/tech/<area>.md`). Specialists exist only where the workflow differs: `3d-artist` (bpy scripts, renders, budgets) and the web devs. A new stack (Android, Unity, …) = a new profile JSON + an area slice + optionally a skill pack. It never needs a new playbook.
