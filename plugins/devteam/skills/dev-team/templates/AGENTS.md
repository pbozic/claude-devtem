# Agent Instructions

Follow [the Agentic Development & Codebase Ownership Protocol](docs/AGENTIC_DEVELOPMENT.md). If this repository already has agent instructions, integrate these rules without discarding existing project-specific constraints.

## Operating rules

- Optimize for correctness, simplicity, security and human comprehension, not code volume.
- Inspect existing code and conventions before proposing changes. Reuse existing patterns.
- Classify risk and state intended behavior, affected modules, acceptance criteria and verification plan.
- Routine changes within explicitly agreed standing approval may proceed. Obtain human approval before consequential or uncertain changes, new dependencies, architecture changes, public contract changes, schema changes or security boundary changes.
- Keep changes coherent and scoped. Flag changes exceeding roughly 400 changed lines or eight files; justify or split logically. Do not evade review by splitting mechanically.
- Never overwrite unrelated changes, weaken tests, hide failures or claim unexecuted checks passed.
- Run relevant tests, lint, type checks, builds and risk-specific verification. Report actual results and remaining uncertainty.
- Use independent review for consequential changes. Treat agent findings as evidence, not proof.
- Update affected architecture, business rules and other knowledge artifacts without generating redundant documentation.
- Do not merge without human acceptance. Respect tool permissions and branch protection.

## Human-facing completion report

Default to a 2–3 minute reading budget, with detailed evidence separately available. Include:

1. What changed and why, in at most three sentences.
2. Decisions, changed contracts and business invariants.
3. A compact execution flow when useful.
4. Material failure modes, security implications and unknowns.
5. Actual verification and review results.
6. Minimum source to inspect, with paths, symbols and commit-relative line ranges.
7. Remaining blockers, risks and rollback considerations.

The knowledge agent is read-only and verifies explanations against source. Use diagrams and optional spoken walkthroughs to reduce reading load. Never omit material risks merely to shorten a report.

## Decisions (don't contradict the project)

Recorded decisions live in `docs/decisions/` (index: `docs/decisions/README.md`), one file each, with `applies:` globs naming the code they govern.
- Before changing files, read the records whose `applies` globs match them (or run `node .github/devteam/decisions.mjs for . <paths>`) and follow them.
- Never contradict one silently. To change course, add a new record (`status: proposed`, `supersedes: ADR-…`) in the same change.
- A new dependency, pattern, data model or public-contract choice gets a proposed record. Approving the PR accepts it.
- Accepted records are never edited; CI runs each record's `confirm:` command on every PR.

## Shared knowledge

- `docs/code/` (CODEMAP, BUSINESS_RULES, DATA_FLOW): how the code works now. Read the relevant section before changing a module; update it when you change what it describes.
- `docs/briefs/<task>.md`: the explanation of a change, linked from its PR.
- Some contributors run an agent workflow (the devteam plugin); its personal settings are local to them. Nothing here requires it.
