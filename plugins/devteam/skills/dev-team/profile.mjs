#!/usr/bin/env node
// Project profiles: which agents, phases, skills and skill packs a project type uses.
//   node profile.mjs list                       profiles with one-line descriptions
//   node profile.mjs show <name>                agents, kinds → agent, skipped phases, skills per agent, packs, verify
//   node profile.mjs apply <root> [name]        enable the profile's skill packs for that project only:
//        merges enabledPlugins { "<pack>@primzy-devteam": true } into <root>/.claude/settings.json (committed,
//        so every clone gets the same skills). name defaults to CLAUDE.md "Profile:" (default site).
//        Packs the profile doesn't use are set false there, so a Blender repo never lists web skills.
// Names combine with "+": "existing+webapp" (lists unioned, later profile wins on scalars).
// Install every pack once per machine at user scope, and keep the optional ones off by default in
// ~/.claude/settings.json (enabledPlugins "<pack>@primzy-devteam": false); project settings override user ones.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { devteam, help, listProfiles, loadProfile } from "./lib.mjs";

help(import.meta.url);
const MARKET = "primzy-devteam";
const PACKS = ["devteam-core", "devteam-web", "devteam-brand", "devteam-mobile", "devteam-3d"];
const [cmd = "list", a, b] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const fail = (m) => (console.error(m), process.exit(1));

if (cmd === "list") {
  for (const n of listProfiles()) console.log(`${n.padEnd(9)} ${loadProfile(n).description}`);
} else if (cmd === "show") {
  const p = loadProfile(a ?? fail("usage: show <name>"));
  console.log(`profile  ${p.name}: ${p.description}`);
  console.log(`agents   ${p.agents.join(", ")}`);
  console.log(`kinds    ${Object.entries(p.kinds).map(([k, v]) => `${k}→${v}`).join(", ")}`);
  console.log(`skip     ${p.skip.join(", ") || "-"}`);
  console.log(`packs    ${p.packs.join(", ")}`);
  console.log(`verify   ${p.verify ?? "-"}`);
  console.log("skills");
  for (const [k, v] of Object.entries(p.skills)) console.log(`  ${k.padEnd(18)} ${v.join(", ")}`);
} else if (cmd === "apply") {
  const root = resolve(a ?? fail("usage: apply <root> [name]"));
  const p = loadProfile(b ?? devteam(root).profile);
  const f = join(root, ".claude", "settings.json");
  const s = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  s.enabledPlugins ??= {};
  for (const pack of PACKS) s.enabledPlugins[`${pack}@${MARKET}`] = p.packs.includes(pack);
  s.enabledPlugins[`devteam@${MARKET}`] = true;
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(f, JSON.stringify(s, null, 2) + "\n");
  console.log(`profile ${p.name}: packs on ${p.packs.join(", ")}; off ${PACKS.filter((x) => !p.packs.includes(x)).join(", ") || "-"}`);
  console.log(`wrote ${f} (commit it). Set "- Profile: ${p.name}" in CLAUDE.md ## Dev team if not there.`);
  console.log(`missing on this machine? claude plugin install <pack>@${MARKET}`);
} else fail(`unknown command ${cmd} (list | show | apply)`);
