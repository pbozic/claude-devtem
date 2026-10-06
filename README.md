# claude-devteam

A dev team of Claude Code subagents, packaged as a plugin marketplace.

| Plugin | Contents |
|---|---|
| `devteam` | 8 subagents (product-manager, design-lead, ui-designer, image-generator, tech-lead, frontend-dev, backend-dev, qa) and the `dev-team` playbook skill |
| `devteam-skills` | 30 design and engineering skills the agents use (frontend-design, ui-ux-pro-max, caveman, ponytail, lean-build, webapp-testing, ...) |

```
PROJECT_SPEC.md (+ docs/design/spec.md)   WHAT + architecture
      ▼
backlog/ or Jira: milestones → stories → tasks   CURRENT WORK
      ▼
agents + skills   HOW TO WORK
      ▼
agent/<ticket> branches → review → merge
```

The spec template is `plugins/devteam/skills/dev-team/templates/PROJECT_SPEC.md`. Each section has one owner:
- you + the Project Lead: §1 vision
- the PM: requirements, scope, milestones
- the Tech Lead: architecture through ADRs

Leads cut small slices (page specs, API contracts, frontend/backend conventions) for implementers. `backlog.mjs` validates the dependency graph and lists ready work.

Your main Claude session is the Project Lead. Each agent works in its own context and returns a short report. Devs, designers and QA work in git worktrees on `agent/<ticket>-<slug>` branches, and you merge.

## Install (any machine)

```bash
claude plugin marketplace add pbozic/claude-devteam   # or a local path / git URL
claude plugin install devteam@primzy-devteam
claude plugin install devteam-skills@primzy-devteam   # skip if the skills are already in ~/.claude/skills
```

Update later with `claude plugin marketplace update primzy-devteam`.

## Requirements

- **Claude Code** signed in with your subscription.
- **Image Generator** only: the Codex CLI (`npm i -g @openai/codex`) and `codex login` with **Sign in with ChatGPT**.
- **Jira** (optional): the Atlassian connector on your claude.ai account. Subagents inherit it.

## Use

In a project repo with at least one commit:

```
/dev-team                         # first time: sets up the "## Dev team" section in CLAUDE.md
/dev-team plan and build <goal>
/dev-team continue the backlog
```

The tracker is set per project in `CLAUDE.md`: `jira KEY`, or `local` (ticket files in `backlog/`).

## Customize

Edit `plugins/devteam/agents/*.md` (role, model, worktree isolation) or `plugins/devteam/skills/dev-team/SKILL.md` (workflow). Bump `version` in `plugin.json`, push, then run `claude plugin marketplace update` on your machines.
