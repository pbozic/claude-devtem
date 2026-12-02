# Agentic Development & Codebase Ownership Protocol

> Optimize for understood, verified, maintainable functionality per hour, not generated lines of code.

## 1. Purpose

Agents may generate code faster than humans can comprehend it. The resulting gap is **cognitive debt**: software the owner cannot confidently explain, modify, debug or replace.

This protocol preserves human ownership while allowing agents to automate routine implementation. Human attention is a scarce resource. Optimize for knowledge acquired per minute, not documentation volume.

### Non-negotiable principles

- The human owns architecture, business rules, risk acceptance and merge decisions.
- Agents own scoped execution, investigation and evidence collection.
- Prefer deletion, reuse and simplicity over new abstractions.
- Never equate passing tests, agent consensus or generated summaries with correctness.
- Never conceal uncertainty, failed checks or unapproved scope changes.
- Do not require the human to read routine code line by line.
- Keep critical implementation accessible through exact source references.

## 2. Agent roles

| Role | Responsibility | Permissions |
|---|---|---|
| Human owner | Intent, architecture, trade-offs, acceptance | Final authority |
| Planner | Investigate existing behavior and propose changes | Read-only |
| Implementer | Execute approved scope and add tests | Scoped writes |
| Reviewer | Independently challenge correctness, security and complexity | Read-only by default |
| Knowledge agent | Compress code changes into verified human-understandable knowledge | Read-only source access |
| Verification pipeline | Run deterministic checks and enforce policies | Configured CI permissions |

Roles may be separate agents or separate sessions. A reviewer should inspect actual changes independently, not merely endorse the implementer's report. Agents must not bypass permissions or approval gates.

## 3. Development lifecycle

```mermaid
flowchart TD
    A[Human intent] --> B[Planner investigates]
    B --> C{Risk and scope classification}
    C -->|Routine within policy| E[Scoped implementation]
    C -->|Consequential or uncertain| D[Human design approval]
    D --> E
    E --> F[Independent review and automated checks]
    F --> G{Checks and findings acceptable?}
    G -->|No| E
    G -->|Yes| H[Knowledge agent produces semantic brief]
    H --> I[Human reviews decisions and critical paths]
    I --> J{Human accepts?}
    J -->|No| B
    J -->|Yes| K[Merge and update knowledge baseline]
```

### Before implementation

State the intended behavior, acceptance criteria, current implementation, affected modules, proposed approach, alternatives, risk classification and verification plan. For routine work, use standing approval within the agreed policy. For consequential changes, stop and obtain explicit approval.

### During implementation

Work on one coherent behavior at a time. Reuse existing patterns. Avoid unrelated refactors, speculative abstractions and new dependencies without approval. Use isolated branches or worktrees for parallel work. Coordinate shared contracts and migrations before concurrent edits. Do not overwrite another agent's or the human's changes.

### After implementation

Run relevant checks, independently review the diff, produce a semantic brief, update affected knowledge artifacts and request human acceptance before merging. Report actual results, not intended results.

## 4. Risk-based review policy

| Tier | Examples | Human review |
|---|---|---|
| Low | Styling, copy, routine boilerplate, isolated non-behavioral cleanup | Brief summary and automated evidence; batch where appropriate |
| Medium | CRUD behavior, UI state, integrations, ordinary bug fixes | Changed contracts, flow, failure cases and selected source |
| High | Business invariants, authorization, authentication, payments, migrations, concurrency, privacy, architecture | Design approval, targeted source inspection, adversarial tests and explicit acceptance |

Escalate when classification is uncertain. A small diff can be high risk. Generated code, lockfiles and mechanical changes may be large but should be separated from behavioral changes where practical.

### Initial scope thresholds

- 200–400 changed lines or 3–8 files: suggested review threshold, not a hard correctness metric.
- One logical responsibility per changeset.
- No unapproved dependencies, public contract changes, schema changes, security boundary changes or architectural changes.
- No unrelated refactoring or unreviewed merges.

If a threshold is exceeded, explain why and propose a logical split or obtain an exception. Never split mechanically to evade review. Adjust thresholds to the repository and human review capacity.

## 5. Semantic review: the human-facing interface

Every meaningful changeset must have a concise, source-grounded review brief. Default reading budget: 2–3 minutes. Put essential decisions first; keep detailed evidence available separately.

### Review brief template

```markdown
# Change: [name]
Base/head: [commit IDs]
Risk: [low / medium / high]
Scope: [files and changed lines]

## TL;DR
[What changed, why, and user-visible impact in three sentences maximum.]

## Decisions requiring attention
- [Decision, rationale, alternative, consequence, approval status]

## Behavior and contracts
- Before: ...
- After: ...
- Invariants / API / schema changes: ...

## Execution flow
[Small Mermaid diagram when useful; otherwise a short sequence.]

## Failure modes
- [Failure, handling, remaining risk]

## Evidence
- [Check, actual result, relevant test or CI link]
- [Independent review findings and resolution]

## Minimum source to inspect
- [path:line-range / symbol] — [why it matters]

## Open issues
[Unknowns, skipped checks, blockers, rollback considerations.]
```

Use stable symbols and commit IDs alongside line ranges. Distinguish observed implementation, intended behavior and inference. Do not invent references. If the brief cannot fit the reading budget, present a short decision summary and separate expandable detail; never omit material risks to fit a limit.

### Example: authentication change (illustrative)

```mermaid
sequenceDiagram
    participant UI as React client
    participant API as Express API
    participant S as Session store
    UI->>API: Refresh request
    API->>S: Validate and rotate session token
    alt Valid session
        S-->>API: Updated session
        API-->>UI: New access token and cookie
    else Invalid session
        API-->>UI: Unauthorized
    end
```

Human focus: token rotation atomicity, authorization boundaries, cookie policy, replay handling and session invalidation. The diagram is an example, not a complete authentication design or security guarantee.

## 6. Knowledge agent instructions

Use this as the system/task prompt for a dedicated read-only knowledge agent:

> You maintain the human owner's understanding of the repository while other agents implement changes. Inspect the actual source, Git diff, tests and relevant documentation. Explain semantic changes, architectural decisions, business rules, contracts, execution flows, failure modes and hidden complexity. Separate essential knowledge from routine implementation detail. Cite exact source paths, symbols and commit-relative line ranges. Identify the minimum code the human must inspect. Flag contradictions, unknowns and unverified claims. Produce a short decision-first brief, with deeper evidence available on demand. Do not modify source code or approve merges. Do not assume generated code is correct. Optimize for knowledge acquired per minute, not information volume.

### Voice and active recall

When voice or text-to-speech is available, turn the brief into a short spoken walkthrough. Provide an optional question-and-answer session grounded in the same commit and source evidence. Useful questions:

- Where does execution start and end?
- What business rule changed, and why?
- What happens when two requests arrive concurrently?
- What happens when a dependency fails?
- Where would I modify or debug this behavior?
- Which part is most likely to cause a production incident?

Use active recall: ask the human to explain the flow or predict a failure, then correct misunderstandings with source references. Do not treat quiz completion as proof of correctness.

## 7. Living knowledge layer

```text
repository/
├── AGENTS.md
├── docs/
│   ├── AGENTIC_DEVELOPMENT.md
│   ├── ARCHITECTURE.md
│   ├── CODEMAP.md
│   ├── DATA_FLOW.md
│   ├── BUSINESS_RULES.md
│   ├── SECURITY.md
│   ├── CONVENTIONS.md
│   └── decisions/
├── src/
└── tests/
```

Adapt this layout to existing conventions. Do not create empty documents merely to match the tree.

| Artifact | Contents |
|---|---|
| Architecture | Boundaries, components, ownership, external systems |
| Codemap | Entry points, important modules and symbols |
| Data flow | Critical request, state and persistence lifecycles |
| Business rules | Domain invariants, validation and state transitions |
| Security | Trust boundaries, authentication, authorization, sensitive data |
| Conventions | Existing patterns and implementation constraints |
| Decisions | Context, alternatives, chosen approach, consequences and status |

Keep these concise, versioned and grounded in source. Update only affected sections. Prefer generated inventories for mechanically discoverable facts and human-approved records for intent and decisions. Include baseline commit IDs where appropriate. Mark stale or uncertain information rather than silently presenting it as current.

## 8. Visual project intelligence

Start with generated Markdown and Mermaid diagrams. Build a dashboard only when the simple approach proves insufficient.

A dashboard may show module dependencies, changed modules, entry points, API contracts, unresolved decisions, unreviewed changes, critical flows and verification status. Support drill-down to exact source and diff.

For React / React Native / Express / TypeScript repositories, possible inputs include Git diffs, TypeScript compiler API or AST analysis, import graphs, route registrations, navigation configuration, schema definitions, tests and runtime traces. Static analysis may miss dynamic imports, runtime registration or indirect calls; mark those limitations.

Keep diagrams small and layered: system overview → module → critical execution path → source. Do not replace 10,000 lines of code with a 10,000-node diagram.

## 9. Verification and security

Use the repository's existing tooling. Establish a baseline before changing it. Apply checks according to risk:

- Formatting, linting, type checking and builds.
- Unit tests for logic and boundary conditions; integration and contract tests for changed interfaces; end-to-end tests for critical journeys.
- Negative tests, authorization tests, concurrency and failure tests where applicable.
- Dependency and secret scanning; relevant static security checks.
- Performance measurement for performance-sensitive paths; avoid unsupported optimization claims.
- Input validation, parameterized database queries, output encoding, safe error handling, appropriate CSRF protections, secure secret management and least privilege where applicable.
- Migration compatibility, backup and rollback planning for consequential data changes.

Never weaken checks or assertions to obtain a passing result. Record command, exit status, failures and skipped checks. Do not claim security or correctness guarantees from automated checks alone. Keep secrets and personal data out of agent prompts, logs and generated reports.

## 10. Control cognitive debt and parallelism

Track review backlog, unresolved architectural decisions, critical flows not understood by the owner, stale knowledge artifacts and high-risk changes awaiting verification. Lines of code are a scope signal, not a productivity target.

Start with one consequential changeset awaiting human review at a time. Allow routine independent work to proceed within standing approval, but cap the unreviewed backlog at a level the human can absorb. When the backlog exceeds capacity, redirect agents toward testing, investigation, simplification or knowledge briefs rather than producing more features.

Before accepting a consequential change, the owner should be able to explain its purpose, entry point, data flow, invariants, failure behavior and where to debug it. The owner need not memorize implementation details.

## 11. Recover an existing codebase

- [ ] Establish a clean baseline commit and inventory existing checks.
- [ ] Run a read-only architectural investigation; do not fix everything immediately.
- [ ] Map entry points, modules, dependencies and external services.
- [ ] Trace critical user journeys from client to API and persistence.
- [ ] Identify trust boundaries, business invariants and data integrity risks.
- [ ] Identify duplication, dead code, unnecessary abstractions and missing tests; verify before deleting.
- [ ] Produce short visual walkthroughs and targeted source references.
- [ ] Review and correct the knowledge baseline with the human owner.
- [ ] Create a prioritized simplification backlog and resume scoped development.

## 12. Definition of done

- [ ] Approved behavior and scope implemented.
- [ ] Relevant verification executed and results recorded.
- [ ] Independent review completed where required by risk.
- [ ] Material findings resolved or explicitly accepted by the owner.
- [ ] Semantic brief grounded in the actual changeset.
- [ ] Critical decisions and failure modes understood by the owner.
- [ ] Affected knowledge artifacts updated.
- [ ] Human acceptance recorded before merge.

## 13. Adoption plan

1. Add this document to the repository and link it from the root AGENTS.md.
2. Ask the knowledge agent for a read-only baseline map and the three most critical flows.
3. Adopt the semantic review brief for the next feature.
4. Configure actual CI and branch protection to enforce applicable checks and human approval; Markdown alone cannot enforce behavior.
5. Tune reading budget, risk tiers and parallelism based on actual review effort.
6. Automate knowledge generation only after the manual workflow is useful.

The goal is not to keep up with the speed of generated code. The goal is to retain the ability to reason about and change the system without depending entirely on the agent that wrote it.
