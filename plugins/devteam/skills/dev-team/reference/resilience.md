# Resilience (crashes, usage limits)

Load on "continue X" with open runs, after a crash, or on a usage-limit (429) failure.


- **Run log.** Every dispatch is logged with `runs.mjs <root> start` (above); every report closes it with `runs.mjs <root> end <id> [status=failed|blocked]`. `.devteam/` is git-ignored (the script also self-ignores it).
- **WIP commits.** Implementers commit `<id>: wip` early on their branch (auto and review; review mode resets it before reporting), so a crash loses nothing.
- **Usage limits.** On a 429 / session or usage-limit failure: `runs.mjs <root> start <id> status=limit resume=<reset HH:MM>`, then schedule **ONE** resume at the reset time that sends SendMessage(<agent>, "continue from where you stopped"). No retry loops, no re-dispatch before then.
- **"continue X" / after `/clear` or a crash**: rebuild from the registry, the CLAUDE.md section, Backlog.md, the CHANGE inbox and `runs.mjs <root> list`. Each open run prints its resume step: SendMessage to the same agent, or, if it is gone, a fresh agent of the same type with `Resume in <worktree> on <branch>.` (no isolation). Check the mode schedule every turn (see "Modes").
