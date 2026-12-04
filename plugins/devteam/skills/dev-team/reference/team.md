# Team mode

Load when `- Team: yes`, or when the user asks how the factory works with other developers. You run the factory; teammates (Claude Code, Cursor, Codex or no AI at all) see normal PRs, shared docs and one CI check. They never need the plugin.

## Set-up ("set up the dev team here" on a shared repo)

1. Personal (gitignored, yours): `CLAUDE.local.md` with the `## Dev team` section (add `- Team: yes`), `.claude/settings.local.json` (packs, attribution off), and `.devteam/`. `backlog/` stays committed and shared (`- Tracker: private` gitignores it as your own queue).
2. Run `profile.mjs apply <root>`. It writes the personal settings, the gitignore lines, `AGENTS.md` if missing (the shared, tool-agnostic rules: decisions, knowledge), `@AGENTS.md` at the top of `CLAUDE.md`, and the CI check (`.github/workflows/devteam.yml` + `.github/devteam/` scripts).
3. Commit only the shared part: `AGENTS.md`, `CLAUDE.md`, `docs/`, `.github/`. Re-run apply after a plugin update (refreshes the vendored scripts).

## Flow per task

1. Dispatch, gate and review panel exactly as solo (`next.mjs`, `review-brief.mjs`). Agents commit on their branch (`Control: auto` suits team mode; `review` leaves changes uncommitted and blocks `pr.mjs open`).
2. APPROVE (+ brief for med/high) → `pr.mjs open <root> <id>`: pushes and opens or updates the PR. The description carries the TL;DR, ACs, gate, each review lens's verdict, nits and unverifiable points, the decisions it proposes and those in force, the code tour, the brief link and "Closes #N" (task label `issue:N` or a Packet line `Issue: #N`). `--draft` opens early.
3. Teammates review on GitHub. `pr.mjs comments <root> <id>` turns unresolved threads and change requests into one fix list for the same implementer (never paste threads into your context). After the fix: `review-brief.mjs` (changed lenses only), then `pr.mjs open` again to push and refresh the description.
4. **Merging: either way works.** A ready `pr.mjs open` already committed on the branch what merging means (the task Done with an `Accepted: on merge of PR #n` line, and its proposed decision records accepted), so whoever merges lands the right state on `main` without anyone pushing to `main`. Merge in the GitHub UI and `resume.mjs` picks it up (`pr.mjs sync`: fetch, fast-forward your base, clean up merged agent branches, flag PRs closed unmerged). Or, on the user's OK, `merge.mjs <root> <id>` merges via gh once a teammate approved and checks are green. `pr.mjs status` shows the review decision and checks.

## Teammates

- **Their PRs**: CI runs verify and every decision's `confirm:` command on all PRs, and lists the decision records a PR changes in the job summary. A teammate's merged PR that left a record `proposed` shows up in `resume.mjs` → `decisions.mjs accept` (via a small PR if `main` is protected).
- **Overlap**: `pr.mjs open` warns when an open teammate PR touches the same files. `pr.mjs team` lists their open PRs (cached 5 min); `resume.mjs` and the dashboard show them.
- **Moving main**: worktrees rebase on the fresh base (stale-base guard); knowledge staleness comes from git, so their changes flag `docs/code` sections too.
- **Their tools**: `AGENTS.md` is read by Codex and Cursor; `CLAUDE.md` imports it for Claude Code. Your `CLAUDE.local.md` stays yours.
- **Attribution**: commits and PRs carry your name only. No AI co-author lines (settings + the plugin hook).
