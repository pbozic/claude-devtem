#!/usr/bin/env node
// Follow mode: open every file an agent edits in your editor, at the edited line, as it happens.
// As a PostToolUse hook (Edit|Write|MultiEdit) it reads the hook JSON from stdin.
// As a CLI it toggles the state in ~/.claude/devteam/follow.json:
//   node follow.mjs on [agent ...]   follow all agents, or only the named ones (e.g. frontend-dev main)
//   node follow.mjs off
//   node follow.mjs status
//   node follow.mjs open <file> [line]   open one location (used for code tours)
// Editor: $DEVTEAM_EDITOR, else `cursor`, else `code` (needs the editor's CLI on PATH).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { spawn, spawnSync } from "node:child_process";

const stateFile = process.env.DEVTEAM_FOLLOW_STATE ?? join(homedir(), ".claude", "devteam", "follow.json");
const load = () => {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return { enabled: true, agents: "all", added: [] };
  }
};
const save = (s) => {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(s, null, 2));
};

const win = process.platform === "win32";
function editor() {
  if (process.env.DEVTEAM_EDITOR) return process.env.DEVTEAM_EDITOR;
  for (const e of ["cursor", "code"]) {
    const r = spawnSync(win ? "where" : "which", [e], { stdio: "ignore" });
    if (r.status === 0) return e;
  }
  return null;
}
function run(args) {
  const e = editor();
  if (!e) return;
  spawn(e, args, { detached: true, stdio: "ignore", shell: win, windowsHide: true }).unref();
}
const q = (s) => (win ? `"${s}"` : s);
const open = (file, line = 1) => run(["-r", "-g", q(`${file}:${line}`)]);

const [cmd, ...rest] = process.argv.slice(2);
if (cmd) {
  const s = load();
  if (cmd === "on") Object.assign(s, { enabled: true, agents: rest.length ? rest : "all" });
  else if (cmd === "off") s.enabled = false;
  else if (cmd === "open") open(rest[0], Number(rest[1] ?? 1));
  if (cmd !== "open") save(s);
  if (cmd !== "open") console.log(`follow: ${s.enabled ? `on (${s.agents === "all" ? "all agents" : s.agents.join(", ")})` : "off"} · editor: ${editor() ?? "none found"}`);
  process.exit(0);
}

// Hook mode.
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  const s = load();
  if (!s.enabled) return;
  let j;
  try {
    j = JSON.parse(input);
  } catch {
    return;
  }
  const agent = (j.agent_type ?? "main").split(":").pop();
  if (s.agents !== "all" && !s.agents.includes(agent)) return;
  const ti = j.tool_input ?? {};
  const file = ti.file_path;
  if (!file || !existsSync(file)) return;

  // Line of the change: find the new text in the file (Edit/MultiEdit); Write starts at line 1.
  let line = 1;
  const needle = ti.new_string ?? ti.edits?.[0]?.new_string;
  if (needle) {
    const text = readFileSync(file, "utf8");
    const at = text.indexOf(needle);
    if (at > 0) line = text.slice(0, at).split("\n").length;
  }

  // Files in an agent worktree: add the worktree folder to the workspace once, so the editor's git
  // gutter shows the uncommitted changes live.
  const marker = `${sep}.claude${sep}worktrees${sep}`;
  const i = file.indexOf(marker);
  if (i > 0) {
    const root = file.slice(0, i + marker.length) + file.slice(i + marker.length).split(sep)[0];
    if (!s.added.includes(root)) {
      run(["--add", q(root)]);
      s.added = [...s.added.slice(-20), root];
      save(s);
    }
  }
  open(file, line);
});
