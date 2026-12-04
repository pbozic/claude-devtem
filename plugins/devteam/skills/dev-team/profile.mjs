#!/usr/bin/env node
// Project profiles: which agents, phases, skills, review lenses and skill packs a project type uses.
//   node profile.mjs list                  profiles with one-line descriptions
//   node profile.mjs show <name>           roster (agent → kinds, skills, preloads), skipped phases, lenses, packs, verify
//   node profile.mjs apply <root> [name]   the ONE project file: <root>/.claude/settings.json gets enabledPlugins
//        (this profile's packs on, the others off, so a Blender repo never lists web skills) and
//        extraKnownMarketplaces (new machines and cloud sessions install the plugin from it). Commit it.
//        name defaults to CLAUDE.md "Profile:" (default site).
// Everything else is in the plugin: agents (tools, preloaded skills, playbooks), hooks, scripts. Project rules go in
// CLAUDE.md "## Dev team": "- Rules: …" for every agent, "- Rules <agent>: …" for one role (next.mjs adds them).
// Names combine with "+": "existing+webapp" (lists unioned, later profile wins on scalars).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { devteam, frontmatter, help, listProfiles, loadProfile, skillDir } from "./lib.mjs";

help(import.meta.url);
const MARKET = "primzy-devteam";
const PACKS = ["devteam-core", "devteam-web", "devteam-brand", "devteam-mobile", "devteam-3d"];
const [cmd = "list", a, b] = process.argv.slice(2).filter((x) => !x.startsWith("--"));
const fail = (m) => (console.error(m), process.exit(1));
const agentsDir = join(skillDir, "..", "..", "agents");

if (cmd === "list") {
  for (const n of listProfiles()) console.log(`${n.padEnd(9)} ${loadProfile(n).description}`);
} else if (cmd === "show") {
  const p = loadProfile(a ?? fail("usage: show <name>"));
  console.log(`profile  ${p.name}: ${p.description}`);
  console.log(`skip     ${p.skip.join(", ") || "-"}`);
  console.log(`packs    ${p.packs.join(", ")}`);
  console.log(`verify   ${p.verify ?? "-"}`);
  console.log(`lenses   ${(p.lenses ?? ["all"]).join(", ")}`);
  console.log("roster   (planners: assign each task to the agent whose kinds and skills fit it)");
  const kindsOf = (ag) => Object.entries(p.kinds).filter(([, v]) => v === ag).map(([k]) => k);
  for (const ag of [...p.agents, "reviewer"]) {
    const f = join(agentsDir, `${ag}.md`);
    const pre = existsSync(f) ? [].concat(frontmatter(readFileSync(f, "utf8")).o.skills ?? []).map((s) => s.split(":").pop()) : [];
    const skills = [...(p.skills[ag] ?? []), ...kindsOf(ag).flatMap((k) => p.skills[`kind:${k}`] ?? [])];
    console.log(`  ${ag.padEnd(18)} kinds ${kindsOf(ag).join("/") || "-"} | skills ${skills.join(", ") || "-"}${pre.length ? ` | preloaded ${pre.join(", ")}` : ""}`);
  }
} else if (cmd === "apply") {
  const root = resolve(a ?? fail("usage: apply <root> [name]"));
  const p = loadProfile(b ?? devteam(root).profile);
  const f = join(root, ".claude", "settings.json");
  const s = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  s.enabledPlugins ??= {};
  for (const pack of PACKS) s.enabledPlugins[`${pack}@${MARKET}`] = p.packs.includes(pack);
  s.enabledPlugins[`devteam@${MARKET}`] = true;
  // New machines and cloud sessions: the project names the marketplace, so the plugin installs from it.
  const url = spawnSync("git", ["-C", skillDir, "remote", "get-url", "origin"], { encoding: "utf8" }).stdout?.trim() ?? "";
  const repo = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/)?.[1] ?? "pbozic/claude-devtem";
  s.extraKnownMarketplaces ??= {};
  s.extraKnownMarketplaces[MARKET] ??= { source: { source: "github", repo } };
  // Claude is never a co-author: no Co-Authored-By trailer on commits, no "Generated with" line on PRs.
  s.attribution = { commit: "", pr: "" };
  s.includeCoAuthoredBy = false;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(s, null, 2) + "\n");
  console.log(`profile ${p.name}: packs on ${p.packs.join(", ")}; off ${PACKS.filter((x) => !p.packs.includes(x)).join(", ") || "-"}`);
  console.log(`wrote ${f}: commit it (the only plugin file a project needs). Set "- Profile: ${p.name}" in CLAUDE.md ## Dev team.`);
} else fail(`unknown command ${cmd} (list | show | apply)`);
