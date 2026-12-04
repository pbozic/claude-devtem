# Ownership: stay a programmer, keep debt near zero

Load for "I'll write …", "coach me", "weekly read", "debt", the monthly audit, or when the user says they feel they can't program anymore. The point: AI-written code the user never wrote, read or recalled is cognitive debt, and shortcuts nobody revisits are technical debt. Both are paid down on purpose, in small, regular doses.

## Hands on (on by default)

- **Human tasks**: label `human`. `next.mjs` never dispatches them and lists them as "yours". The user branches (`you/<task>-<slug>`), writes it, and asks for review: `review-brief.mjs <root> <id> <branch>` — same gate, same lenses; reviewers explain each finding's why (it's a learning review). `merge.mjs` marks the modules as written by the user.
- **Share**: CLAUDE.md `- Hands-on: 1/10` (default). Below it, `next.mjs` suggests one ready task (S/M, not trivial, not high risk, central kinds) for the user to take.
- **Coach mode**: "coach me on TASK-x" → `Agent(subagent_type: "devteam:knowledge-agent", model: "sonnet", prompt: "Coach TASK-x. Project root <root>. Kit: <kit>. Their attempt: <what they tried>")`. One hint rung per round (where to look → what to observe → a hypothesis → the spot → the fix only on "show me"). Continue with SendMessage; never solve it in your own words.

## Understanding (on by default)

- `own.mjs coverage <root>`: per module, has a human written, toured, quizzed or read it since its last change? `resume.mjs` shows the count; the dashboard shows the list. Mark every tour, quiz, weekly read and human task (`own.mjs mark`).
- **Predict before you read** (opt-in `- Predict: on`): before a brief, the user says what they expect the change did; then compare. Recall beats re-reading.
- **Task replay** (with the optional devteam-mods plugin): `/task-replay TASK-x` steps through the agent's actual edits, diff by diff, in the order it made them. **Mark read** records it like `own.mjs mark … read`. Offer it before a quiz: active reading beats a summary.
- **Weekly raw read** (opt-in `- Weekly read: on`): `own.mjs weekly` picks the week's most important merged change. The user reads the diff cold (~20 min), writes 3 lines (what, why, what would break it), then "quiz", then `own.mjs mark <root> read <TASK-x>`.

## Debt (on by default)

- `own.mjs debt <root> [--write]`: one ranked ledger: deliberate shortcuts (`ponytail:` comments), FIXME/HACK, unverified points and nits left on merged work, overdue decisions, stale knowledge, modules no human has looked at, TODOs. `--write` → `docs/code/DEBT.md`.
- `own.mjs task <root> <n…> [--human]`: ledger items → tasks (label `debt`; `--human` = the user pays it).
- **Debt share**: CLAUDE.md `- Debt share: 20%` (default). While done debt work is below it, `next.mjs` puts ready debt tasks first.
- **Monthly simplification**: `own.mjs audit <root>` prints one tech-lead dispatch (ponytail-audit) → `docs/code/SIMPLIFY.md`, a ranked deletion list. The user picks; picks become debt tasks (some as human tasks: deleting code is great practice).
- The unreviewed-work cap is 2 (lean) / 5 (full): if the user can't keep up, the factory slows down, not the understanding.
