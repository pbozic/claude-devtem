---
doc_id: CODE-MAP
title: Codemap
baseline: -
owner: knowledge-agent
---

<!-- Owner: knowledge-agent. Facts about the code as it is now, not plans (those live in 04). Cite every claim as `path:12-30` so knowledge.mjs can mark sections stale when those files change. Keep it short: entry points and boundaries, not every file. "(unverified)" for anything not confirmed in source. -->

## Entry points
<!-- How execution starts: app/main, routes, CLI commands, jobs, scenes. One line each with `path:line`. -->

## Modules
<!-- module | responsibility | key symbols (`path:line`) | depends on -->

## External services
<!-- service | used for | where (`path:line`) | failure handling -->

## Checks
<!-- The commands that exist and their baseline status: lint, types, tests, build, e2e, quality. command → exit code at the baseline. -->

## Simplification backlog
<!-- Ranked: duplication, dead code, needless abstractions, missing tests. Verify before deleting. -->
