# Parallel work in one checkout

Load when running more than 4 agents at once, or on worktree/lock/merge errors.


- **Worktree ceiling.** About 11 worktree agents at once on Windows. Above that, creation fails ("git metadata could not be resolved"). Cap **coding** agents (they use worktrees) at about 10. Add non-coding work alongside: reviews, CHANGE batches, mockups and content in the main checkout. Launch worktrees 2 at a time.
- **Stale base.** A worktree can be created from an old `origin/<base>` when the base was never pushed. The implementer agents carry a stale-base guard (`git merge-base --is-ancestor <base> HEAD`, else `git reset --hard <base>` on a clean tree). Pushing the base removes the cause; ask the client first.
- **Main-checkout agents** (design and docs without a worktree) stay on the base branch. They never switch, stash, reset or pull, and never use `git add -A` / `commit -a`. They commit with explicit pathspecs and retry on `index.lock`. **If `.git/MERGE_HEAD` exists, they wait, polling every 10 s for up to 5 min, before editing a file the merge touches or committing.** A partial commit fails during a merge.
- **merge.mjs handles the races:**
  - It waits out `index.lock` (about 2 min) and a briefly staged index (about 1 min).
  - It regenerates lockfile-only conflicts (base lockfile + install).
  - It runs install when dependencies changed, and formats merged files the hook skipped (never files another agent has dirty).
  - It re-runs a failed verify once (load flakes) and marks a real red base in `.devteam/red.json`, which blocks merges until `merge.mjs <root> --recheck` passes.
- **Load flakes.** Timing asserts (ReDoS guards under 50 ms) and default 5 s test timeouts fail when 10+ agents share the CPU. Use generous bounds (500 ms, 30 s); a real ReDoS takes seconds.
- **CHANGE ids.** Agents append rows with id `-`; `changes.mjs` numbers them, and also renumbers a duplicate id that an agent typed itself. Give agents the absolute changes.mjs path in prompts.
