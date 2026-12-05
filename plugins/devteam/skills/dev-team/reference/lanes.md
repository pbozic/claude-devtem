# Lanes outside the phase flow

Load for "new project X", "adopt X", a production bug ("hotfix …", "site is down", "prod error"), client requests after handover, or a milestone retro.

## New project ("new project X")

1. Ask: **solo or team** (other developers work in the repo: then `reference/team.md` §Set-up decides which files are personal), folder (default: next to recent projects), client, one-line goal, **profile** (`profile.mjs list`: site, webapp, api, ios, blender; combine with `+`), git remote, tracker (local/Jira).
2. `git init` with an initial commit. Copy `templates/docs/` → `docs/` (only the masters the profile uses), `templates/brand.json` + `logo.svg` → `docs/`, and `templates/AGENTS.md` → root. Append it to an existing `AGENTS.md`; `backlog init` also writes one, and nothing gets discarded.
3. `backlog init "<X>" --defaults`. Run `backlog config set remoteOperations false`, and set statuses to `Backlog, To Do, In Progress, In Review, Done`.
4. Add the `## Dev team` section to `CLAUDE.md`, `.devteam/` to `.gitignore`, then run `profile.mjs apply <root>` and commit (incl. `.claude/settings.json`, the only plugin file a project needs).
5. `projects.mjs add "<X>" <path> mode=lean`.
6. Start Phase 1.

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
- Rules: <project rules for every agent, or -> ; add "- Rules <agent>: …" lines for one role
- Design source: <mockups (default) | figma <file url>>
- Figma via: <auto | mcp | script> (auto: Figma's MCP server when the agent has it, else figma.mjs)
- Token lint ignore: <optional globs the token lint skips>
- Hands-on: <share of tasks the user writes; default 1/10>
- Debt share: <share of slots for debt tasks; default 20%>
- Bundle: <on | off: one agent for small related tasks; default on>
- Predict: <on|off; default off>
- Weekly read: <on|off; default off>
- Security checks: <optional command for the security gate, e.g. semgrep / npm audit; default: audit + semgrep if installed>
- Verify: <one command: tests + lint + types> (used by the review gate, the done-hook and merge.mjs; default package.json verify/test)
- Docs artifact: <url or ->
- Lessons: <the 3 newest retro lessons, one line each>
```

## Adopt an existing codebase ("adopt X", or "new project" on a folder that already has code)

The goal is a knowledge baseline before any feature work. **No fixes in this lane.**

1. Make sure the tree is clean. Record a baseline commit with `git rev-parse --short HEAD`. Set `Profile: existing+<stack>` (e.g. `existing+webapp`), `Control: review`, then run `profile.mjs apply <root>`.
2. Add the `## Dev team` section, `AGENTS.md` and `docs/AGENTIC_DEVELOPMENT.md` from the templates. Merge with existing agent instructions and never discard project-specific rules. Then `backlog init` if there's no tracker. Commit.
3. `knowledge.mjs <root> init`, then dispatch **one** knowledge-agent: `Agent(subagent_type: "devteam:knowledge-agent", prompt: "Adopt. Project root <root>. Kit: <skill>. Build docs/code/ (CODEMAP incl. §Checks with each command → exit code, BUSINESS_RULES, DATA_FLOW with the 3 most critical journeys), the decisions the code implies as proposed records in docs/decisions/, and the ranked simplification backlog. No fixes.")`.
4. Walk the user through it as a code tour: entry points, then the 3 flows, then trust boundaries, then the top 5 simplification items. Correct what the user says is wrong (that's a knowledge-agent fix round). Then run `knowledge.mjs <root> baseline all`.
5. The product-manager turns the approved simplification backlog plus the user's goals into stories, and the tech-lead breaks them down with risk labels. From here on it's the normal Build phase. Phases 1–3 shrink to whatever the user actually needs (often only 04/05 for the stack slice).

## Hotfix (production is broken)

It skips the phase gates, not the safety.

1. Create one `bug` task with `risk:high` (unless it's clearly cosmetic) and `est:XS|S`, assigned to the area's dev. Its description holds steps, expected, actual, and logs/links.
2. Dispatch with `Control: review` (the implementer's **Bug tasks** rule applies: reproduce, root cause, narrowest fix, regression test). The agent reports `STATUS: plan`: root cause with evidence, the narrowest fix, and a regression test. Approve quickly, or redirect.
3. Implement, then review. Use a sonnet reviewer for XS unless it touches auth, payments or data.
4. Run `brief.mjs` (lite is fine for low risk). The user accepts, `merge.mjs` merges, and deploy follows the runbook. Note the incident in `docs/handover/05-maintenance-plan.md` §Incidents.
5. Follow up with a `tech` task for the real fix if the hotfix was a stopgap.

## Maintenance (after handover)

- Client requests become one task each, with `est` and `risk` set at intake. Batch low-risk ones and dispatch them on small models (`trivial` where it fits).
- Low-risk briefs are batched in a weekly status report section instead of being read one by one. Med and high risk keep per-task briefs.
- Keep the knowledge layer current: run `knowledge.mjs <root>` after each merge batch.

## Milestone retro (at each milestone gate, ≤10 minutes)

1. Gather the facts: `runs.mjs <root> cost` (token sinks), `backlog.mjs --status` (slips), failed reviews and QA bugs, and the `needs-input` reports.
2. Write 3–5 lessons as concrete rule changes: "frontend.md: always X", "split est:M forms into …", "reviewer missed Y → add risk point". Each one goes to the inbox as a CHANGE for the slice that owns it, or for the playbook if it's studio-wide (tell the user, then edit this plugin and bump its version).
3. Keep the 3 newest lessons in the project's `CLAUDE.md` `## Dev team` under `- Lessons:`. Older ones live in the slices.
