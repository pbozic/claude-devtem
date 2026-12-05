# Documents: masters → slices → task packets, and publishing

Load when creating or changing documents, at gates (publishing), or when a planner reports a document problem.

**Masters** in `docs/`, each with an owner. Planners read them **by section** (find the heading, then read that range).

| File | Owner |
|---|---|
| `01-project-brief.md` | you + user |
| `02-product-requirements.md` (FR-…, NFR, content/SEO/legal, scope, flows) | product-manager |
| `03-design-specification.md` | design-lead |
| `04-technical-design.md` (+ `docs/decisions/`, shared by every owner) | tech-lead |
| `05-quality-security-plan.md` | tech-lead |
| `06-delivery-plan.md` (milestones, estimates, responsibilities, risks) | product-manager |
| `discovery/` (site audit, content inventory, `redirects.csv`, competitors) | discovery-analyst |
| `content/` (final copy per page, SEO meta, legal page drafts) | content-strategist |
| `handover/01–05` (release notes, QA report, runbook, editor guide, maintenance) | tech-lead / qa / content-strategist |
| `90-status-report.md`, `91-traceability-matrix.md`, `92-dependency-graph.md` | generated: `backlog.mjs --status` |
| `briefs/<task>.md` (semantic review briefs) | `brief.mjs` + knowledge-agent |
| `code/` (CODEMAP, BUSINESS_RULES, DATA_FLOW: the code as it is now, with `baseline:` shas) | knowledge-agent |
| `AGENTIC_DEVELOPMENT.md` (the protocol) + root `AGENTS.md` | template, adapt per project |

The profile decides which masters apply: sections a profile skips are written `N/A — profile <name>` (`profile.mjs show <name>`).

**Slices** (what implementers read):
- `docs/design/system.md`, `docs/design/pages/P<n>-*.md` (design-lead)
- `docs/tech/frontend.md`, `docs/tech/backend.md`, or `docs/tech/<area>.md` for other stacks (`ios.md`, `cli.md`) (repo map, standards, run/test, DoD + quality gates) (tech-lead)
- `docs/design/3d.md` (blender: art direction, budgets, naming, references) (design-lead)
- `docs/tech/contracts/C<n>-*.md` (tech-lead)
- `docs/content/pages/P<n>-*.md` (content-strategist)

Each slice starts with `source: <master>§<id>` and stays **≤ ~250 lines** (split bigger ones). When an owner changes a master, they update its slices in the same step.

**Task packet** = the Backlog.md task:
- description: the goal
- acceptance criteria
- `references`: at most 4 slices, as sections (`file.md§Heading`) where a part is enough, not whole files
- a `## Packet` section with `Unblocks on:`, `Touches:` (paths it changes) and `Branch:` lines

**Rules**
- Implementers (ui-designer, image-generator, frontend-dev, backend-dev, qa) **never open masters**. If the packet is not enough, they report `needs-input`, and the owner fixes the **slice**.
- Only owners edit their documents. Others add a CHANGE to the inbox (see "CHANGE inbox"), and you batch it to the owner.
- Each owner updates its document's frontmatter version and change log.

**Publishing (at every gate)**
1. Run `node <skill>/render-docs.mjs <root>`. It writes `docs/out/*.html` and `*.pdf`, plus `index.html`.
2. Publish with the Artifact tool:
   - **first time**: `file_path` = `docs/out/index.html`, `files` = every other `docs/out/*.html` and `*.pdf` keyed by file name, `icon: "document"`, title `<X> Documents`. Store the URL with `projects.mjs set X artifact=<url>` and in CLAUDE.md.
   - **later**: republish with that `url`.
3. Give the user the link. The PDFs are in `docs/out/` and in the artifact.

When the user signs off a gate, the owner sets `status: Approved`, the version, and the approvals row.
