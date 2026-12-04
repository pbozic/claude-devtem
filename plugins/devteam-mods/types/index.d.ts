// The devteam-mods state contract: what the band and the replay pane keep in $.state (this session only).

/** The factory at a glance, read from the project's files (no model call, no process). */
export type Status = {
  mode: string;
  team: boolean;
  /** Tasks In Progress. */
  building: string[];
  /** Tasks In Review with their review state: not reviewed | gate failed | N reviewing | fixes | approved. */
  review: { id: string; state: string }[];
  /** Decision records waiting for the user. */
  proposed: number;
  /** Debt ledger size from own.mjs's last run, or null if never run. */
  debt: number | null;
  /** The base is red (merge.mjs left .devteam/red.json). */
  red: boolean;
  at: number;
};

/** One file edit made in this session, by the main loop or a subagent. */
export type EditRec = {
  at: number;
  /** The agent loop's id, or "main". */
  agent: string;
  /** Path relative to the project (worktree prefix removed). */
  file: string;
  tool: string;
  old: string;
  new: string;
};

/** What an agent's report said about it. */
export type AgentRec = { type: string; task: string | null };

/** The replay pane's position: which group of edits, which step. */
export type View = { group: string | null; index: number };

declare module 'claude-code' {
  interface PluginState {
    'devteam-mods': {
      status: Shaped<Status | null>;
      edits: Shaped<EditRec[]>;
      agents: Shaped<Record<string, AgentRec>>;
      view: View;
      hidden: boolean;
    };
  }
}
