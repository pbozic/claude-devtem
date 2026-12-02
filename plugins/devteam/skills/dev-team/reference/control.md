# Control modes: how hands-on the user is with code

Load when dispatching in pair or review mode, or when the user switches modes.


Applies to the implementers (frontend-dev, backend-dev, ui-designer). Always put `Control: <mode>` in their prompt. The user switches with "pair on TASK-12", "review mode", "auto mode". The CLAUDE.md value is the default.

| Control | Dispatch | After the agent reports done |
|---|---|---|
| **pair** | **Foreground, one at a time, no isolation**: the agent edits the user's real checkout on a new `agent/…` branch. First check `git status` is clean (otherwise ask). Tell the user to set the permission mode to **"Ask before edits"** so every edit shows as a live diff to accept or reject (like Cursor). | Tech-lead review (per mode) of the uncommitted diff. Then the user confirms, and you commit. |
| **review** | `isolation: "worktree"`, parallel allowed. The agent leaves its changes **uncommitted** (its WIP commits are reset before it reports). | 1. Tech-lead review (per mode) from `review-brief.mjs` (it covers the uncommitted worktree diff).<br>2. Open the worktree in the user's editor: `cursor --add <worktree>` (or `code --add`). The Source Control panel and the margin marks show every change, side-by-side diffs and revert per chunk.<br>3. The user says "approve TASK-x". Commit what remains: `git -C <worktree> add -A && git -C <worktree> commit -m "<task-id>: <title>"`.<br>4. "Ready to merge" / PR as usual. |
| **auto** | `isolation: "worktree"`, parallel. The agent commits. | Review the branch or PR afterwards, then `merge.mjs`. |

A rejected chunk or edit is feedback. If the user says why, send it to the same agent (SendMessage) for the next round. If it is a lasting preference (a convention, not a one-off), add a CHANGE for the slice that owns it (`docs/tech/frontend.md§Conventions`, `docs/design/system.md§…`), so the next agent follows it too.

High-risk tasks are never dispatched in auto: next.mjs upgrades them to review.
