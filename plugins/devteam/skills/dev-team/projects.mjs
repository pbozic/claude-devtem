#!/usr/bin/env node
// Project registry for the dev team (per machine): ~/.claude/devteam/projects.json
//   node projects.mjs list
//   node projects.mjs get <name|slug>                    → JSON (exit 1 if unknown)
//   node projects.mjs add <name> <path> [key=value ...]  → registers (remote/jira/mode/artifact optional)
//   node projects.mjs set <name|slug> key=value ...      → e.g. artifact=https://claude.ai/... mode=full status=paused
//   node projects.mjs mode <name|slug>                   → effective mode now; applies a due schedule switch (persists lean)
// Mode schedule (optional): full_until=HH:MM (full now, lean from then) or lean_after=HH:MM (lean from then).
// HH:MM is stored as its next occurrence; an empty value clears it. The lead checks `mode` every turn
// (session crons die with the session; this survives crashes).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { help, loadRegistry as load, modeNow, nextTime, registryFile as file } from "./lib.mjs";

help(import.meta.url);
const save = (db) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(db, null, 2) + "\n");
};
const slugify = (s) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const find = (db, q) => db.projects.find((p) => p.slug === slugify(q) || p.name.toLowerCase() === q.toLowerCase());
const kv = (pairs) =>
  Object.fromEntries(pairs.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]).map(([k, v]) => [k, /^(lean_after|full_until)$/.test(k) ? nextTime(v) : v]));
const gitRemote = (path) => {
  try {
    return execFileSync("git", ["-C", path, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

const [cmd, ...rest] = process.argv.slice(2);
const db = load();
const today = new Date().toISOString().slice(0, 10);

if (cmd === "list") {
  if (!db.projects.length) console.log("no projects registered");
  for (const p of db.projects)
    console.log(`${p.slug.padEnd(24)} ${p.status.padEnd(8)} ${p.mode.padEnd(5)} ${existsSync(p.path) ? p.path : `(missing here) ${p.remote || "no remote"}`}  ${p.artifact || "-"}`);
} else if (cmd === "get") {
  const p = find(db, rest.join(" "));
  if (!p) {
    console.error(`unknown project "${rest.join(" ")}". Known: ${db.projects.map((x) => x.slug).join(", ") || "none"}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ ...p, pathExists: existsSync(p.path), modeNow: modeNow(p) }, null, 2));
} else if (cmd === "mode") {
  const p = find(db, rest.join(" "));
  if (!p) throw new Error(`unknown project "${rest.join(" ")}"`);
  const m = modeNow(p);
  if (m.due) {
    Object.assign(p, { mode: "lean", lean_after: "", full_until: "", updated: today });
    save(db);
    console.log(`lean (${m.note}; registry updated: set "Mode: lean" in CLAUDE.md, tell the user)`);
  } else console.log(`${m.mode}${m.note ? ` (${m.note})` : ""}`);
} else if (cmd === "add") {
  const [name, path, ...pairs] = rest;
  if (!name || !path) throw new Error("usage: add <name> <path> [key=value ...]");
  if (find(db, name)) throw new Error(`project "${name}" already registered`);
  const abs = resolve(path);
  const p = { name, slug: slugify(name), path: abs, remote: gitRemote(abs), jira: "", mode: "lean", status: "active", artifact: "", created: today, updated: today, ...kv(pairs) };
  db.projects.push(p);
  save(db);
  console.log(JSON.stringify(p, null, 2));
} else if (cmd === "set") {
  const [q, ...pairs] = rest;
  const p = find(db, q);
  if (!p) throw new Error(`unknown project "${q}"`);
  Object.assign(p, kv(pairs), { updated: today });
  if (!p.remote) p.remote = gitRemote(p.path);
  save(db);
  console.log(JSON.stringify(p, null, 2));
} else {
  console.log("usage: projects.mjs list | get <name> | mode <name> | add <name> <path> [k=v ...] | set <name> k=v ...  (--help)");
  process.exit(cmd ? 1 : 0);
}
