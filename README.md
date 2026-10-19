# claude-devteam

A professional studio workflow for Claude Code: role subagents, an orchestration playbook, document templates rendered to branded HTML/PDF and Claude artifacts, a git-native tracker, and quality gates.

| Plugin | Contents |
|---|---|
| `devteam` | 10 subagents (discovery-analyst, product-manager, design-lead, ui-designer, image-generator, content-strategist, tech-lead, frontend-dev, backend-dev, qa), the `dev-team` playbook, scripts and templates |
| `devteam-skills` | 30 supporting skills (frontend-design, ui-ux-pro-max, caveman, ponytail, lean-build, webapp-testing, …) for machines that don't have them |

```
docs/*.md (masters: brief, requirements, design, technical, quality & security, delivery)   WHAT
      ▼
Backlog.md: milestones → stories → tasks (git-native)   CURRENT WORK
      ▼
agents + skills   HOW
      ▼
agent/<task> branches → review (local or PR) → merge → QA → release → handover pack
```

Your main session is the Project Lead. Each agent works in its own context from a small task packet (at most 4 reference files) and replies with a short report.
- **Lean mode** is the default. Say "full blast" for full mode.
- **Coding is always Opus.**

## Use

```
new project Elektro Škof        # folder, git, docs skeleton, Backlog.md, registry, discovery
continue elektro-skof           # resume from the registry + backlog
list projects
full blast / go lean
publish the docs                # render HTML + PDF, publish or update the project's documents artifact
status report
```

Boards for humans: `backlog board` (terminal) or `backlog browser` (web, drag and drop).

## Install (any machine)

```bash
claude plugin marketplace add pbozic/claude-devteam   # or a local path / git URL
claude plugin install devteam@primzy-devteam
claude plugin install devteam-skills@primzy-devteam   # skip if the skills are already in ~/.claude/skills
npm i -g backlog.md                                    # git-native tracker
```

Also needed:
- **Node 24+**, and **Chrome or Edge** for PDFs (set `DEVTEAM_BROWSER` to override the browser path).
- **Images**: the Codex CLI (`npm i -g @openai/codex`), then `codex login` → Sign in with ChatGPT.
- **PR review mode**: the GitHub CLI (`gh auth login`).
- **Jira mode** (optional): the Atlassian connector on your claude.ai account.

The project registry is per machine: `~/.claude/devteam/projects.json`. On a new machine, "continue X" offers to clone the project's remote.

## Branding

`plugins/devteam/skills/dev-team/templates/brand.json` + `logo.svg` (temporary "Your Studio"). Override per project with `docs/brand.json`.

## Scripts (`plugins/devteam/skills/dev-team/`)

| Script | Purpose |
|---|---|
| `projects.mjs` | registry: list / get / mode / add / set, incl. the `full_until` / `lean_after` mode schedule |
| `backlog.mjs` | validates the dependency graph, waves, ready list; `--status` writes the status report, traceability matrix and dependency graph docs |
| `render-docs.mjs` | `docs/*.md` → branded HTML (artifact-ready) + PDF, plus an index hub |
| `next.mjs` | ready tasks (minus in-flight ones) with the exact dispatch: agent, model, isolation, prompt |
| `review-brief.mjs` | targeted review prompt for a task branch: files, ACs, risk points, verify command, reviewer model |
| `merge.mjs` | safe merge of a task branch: overlap check, lock retries, Done + task-file commit, worktree/branch cleanup (`--dry-run`) |
| `changes.mjs` | CHANGE inbox `backlog/changes.md`: add / list by owner (one batched run each) / done |
| `runs.mjs` | run log `.devteam/runs.json` for resuming agents after crashes and usage limits |
| `lib.mjs` | shared helpers (Backlog.md parsing, git, CLAUDE.md fields, mode schedule); not a CLI |

## Customize

Edit the agents, the playbook, the templates or the scripts. Bump `version` in `plugin.json`, push, then run `claude plugin marketplace update primzy-devteam` on each machine.
