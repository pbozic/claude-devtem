#!/usr/bin/env node
// Runs a noisy command (tests, build, lint) and prints only what an agent needs: keeps logs out of context.
//   node quiet.mjs [--tail N] [--cwd DIR] -- <command …>
// Success: one line "PASS <command> (exit 0, 12s)".
// Failure: "FAIL <command> (exit N, 12s)", then up to N (default 40) lines: error/failure lines and their next
// line first, else the output's tail. The full log goes to .devteam/logs/<time>.log (path printed) for a
// targeted grep. Exits with the command's exit code.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { help } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const sep = args.indexOf("--");
if (sep < 0 || sep === args.length - 1) (console.error("usage: quiet.mjs [--tail N] [--cwd DIR] -- <command …>"), process.exit(2));
const own = args.slice(0, sep);
const opt = (k, d) => (own.includes(k) ? own[own.indexOf(k) + 1] : d);
const tail = Number(opt("--tail", 40));
const cwd = resolve(opt("--cwd", process.cwd()));
// One argument = a shell string as is; several = re-quote the ones the shell would split.
const rest = args.slice(sep + 1);
const cmd = rest.length === 1 ? rest[0] : rest.map((a) => (/[\s"'&|<>^();]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
const t0 = Date.now();
const r = spawnSync(cmd, { cwd, shell: true, encoding: "utf8", maxBuffer: 256 << 20, env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" } });
const secs = Math.round((Date.now() - t0) / 1000);
const code = r.status ?? 1;
if (code === 0) {
  console.log(`PASS ${cmd} (exit 0, ${secs}s)`);
  process.exit(0);
}
const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}${r.error ? `\n${r.error.message}` : ""}`.replace(/\x1b\[[0-9;]*m/g, "");
const all = out.split(/\r?\n/).filter((l) => l.trim());
const BAD = /\b(error|failed|failure|fail|assert|expected|exception|panic|traceback|not ok)\b|✗|×|✕/i;
const keep = new Set();
all.forEach((l, i) => BAD.test(l) && [i, i + 1].forEach((j) => j < all.length && keep.add(j)));
const picked = keep.size ? [...keep].sort((a, b) => a - b).map((i) => all[i]) : all;
const shown = picked.slice(-tail);
const dir = join(cwd, ".devteam", "logs");
let log = "";
try {
  mkdirSync(dir, { recursive: true });
  log = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  writeFileSync(log, out);
} catch {}
console.log(`FAIL ${cmd} (exit ${code}, ${secs}s)${log ? ` full log: ${log}` : ""}`);
console.log(shown.map((l) => (l.length > 300 ? `${l.slice(0, 300)}…` : l)).join("\n"));
process.exit(code);
