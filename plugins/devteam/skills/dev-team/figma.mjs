#!/usr/bin/env node
// Figma for agents without browsing the file: the frames a task names, cached as a picture + a token-named spec.
//   node figma.mjs pull <root> <frame-url…> [--force]  PNG (2x) + spec per frame → .devteam/figma/<slug>.png|.spec.md
//   node figma.mjs tokens <root> <file-url>            Figma variables → docs/design/tokens.json (Variables API: Enterprise)
//   node figma.mjs tokens <root> --from <export.json>  or normalize an export (W3C/Tokens Studio/"variables to JSON")
//   node figma.mjs tokens <root> --from-tamagui [cfg]  or read them from tamagui.config (code = source of truth): names
//        as written in props ($4, $5, $background; light-theme colors preferred over the palette)
//   node figma.mjs lint <root> [path…]                 raw px/rem/hex in styles (not via a token) → file:line, exit 1
//   node figma.mjs list <root>                         cached frames
// Needs FIGMA_TOKEN (a personal access token, read-only file scope) for pull/tokens-from-Figma. lint needs nothing.
// The spec names values by token: "gap space/4 (16)", "font body-lg (18/28 500)", "color text/primary"; a value with
// no token is marked "!13px" (off the scale: ask the designer, never invent). Token names come from Figma's bound
// variables when the API exposes them (Enterprise), else by matching values against docs/design/tokens.json.
// Lint: style files and markup (css, scss, less, vue, svelte, astro, jsx, tsx, html) under src/ app/ components/
// pages/ (or the given paths); token definition files (tokens.*, *.tokens.*, tailwind.config.*, theme.*,
// variables.*) and CLAUDE.md "- Token lint ignore: <globs>" are skipped. Allowed: 0, 1px/2px hairlines, %, auto.
// Use it as a decision's confirm command: "confirm: devteam:token-lint".
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { devteam, globRe, help } from "./lib.mjs";

help(import.meta.url);
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const [cmd, rootArg, ...rest] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--from");
const fail = (m) => (console.error(m), process.exit(1));
if (!cmd || !rootArg) fail("usage: figma.mjs pull|tokens|lint|list <root> …   (--help)");
const root = resolve(rootArg);
const cacheDir = join(root, ".devteam", "figma");
const tokensFile = join(root, "docs", "design", "tokens.json");

// --- Tokens ---------------------------------------------------------------------------------------------------------
const px = (v) => {
  const m = String(v).trim().match(/^(-?[\d.]+)(px|rem)?$/);
  return m ? Number(m[1]) * (m[2] === "rem" ? 16 : 1) : null;
};
const hex = (c) => {
  if (!c) return null;
  const to = (n) => Math.round(n * 255).toString(16).padStart(2, "0");
  if (typeof c === "object" && "r" in c) return `#${to(c.r)}${to(c.g)}${to(c.b)}${c.a !== undefined && c.a < 1 ? to(c.a) : ""}`;
  const s = String(c).trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${[...s.slice(1)].map((x) => x + x).join("")}`;
  if (/^#[0-9a-f]{8}$/.test(s)) return s.endsWith("ff") ? s.slice(0, 7) : s;
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
};
const kindOf = (name, value) => {
  const n = name.toLowerCase();
  if (hex(value)) return "color";
  if (/radius|rounded|corner/.test(n)) return "radius";
  if (/font.?size|text.?size|^font\/|^type\/|typo/.test(n)) return "font";
  if (/line.?height|leading/.test(n)) return "line";
  if (/space|spacing|gap|pad|margin|inset|size\//.test(n)) return "spacing";
  return px(value) !== null ? "spacing" : "other";
};
function loadTokens() {
  if (!existsSync(tokensFile)) return null;
  const t = JSON.parse(readFileSync(tokensFile, "utf8"));
  const by = { color: new Map(), radius: new Map(), font: new Map(), line: new Map(), spacing: new Map() };
  // "use" = what a developer writes (Tamagui: "$4", "$background"); first entry per value wins, so theme names
  // (listed first) beat palette colors and numbered keys beat "$true".
  for (const [name, d] of Object.entries(t)) {
    const v = d.value ?? d;
    const k = d.type ?? kindOf(name, v);
    const use = d.use ?? name;
    if (k === "color" && hex(v)) !by.color.has(hex(v)) && by.color.set(hex(v), use);
    else if (by[k] && px(v) !== null && !by[k].has(px(v))) by[k].set(px(v), use);
  }
  return by;
}
// Flatten an export: W3C ({a:{b:{$value}}}), Tokens Studio ({value,type}), or flat {name: value}.
function flatten(obj, pre = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const name = pre ? `${pre}/${k}` : k;
    if (v && typeof v === "object" && ("$value" in v || "value" in v)) {
      const val = v.$value ?? v.value;
      if (typeof val !== "object") out[name] = { value: String(val), type: kindOf(name, val) };
    } else if (v && typeof v === "object") flatten(v, name, out);
    else if (typeof v !== "object") out[name] = { value: String(v), type: kindOf(name, v) };
  }
  return out;
}

// Tamagui: the config in code is the source of truth. Evaluate it (npx tsx, so defaults from @tamagui/config and
// themes resolve too); if it can't load in Node (react-native imports), parse its token literals statically.
// Names are written the way developers use them: space $4 → padding="$4", font size $5 → fontSize="$5",
// theme background → bg="$background" (theme colors are preferred over palette colors, so dark mode keeps working).
function tamaguiTokens(cfgArg) {
  const cand = [cfgArg, "tamagui.config.ts", "tamagui.config.mts", "tamagui.config.js", "src/tamagui.config.ts", "src/tamagui.config.js", "app/tamagui.config.ts"].filter(Boolean);
  const cfg = cand.map((c) => resolve(root, c)).find(existsSync) ?? fail(`no tamagui.config.* found (pass its path: --from-tamagui <file>)`);
  const out = {};
  const add = (key, value, type, use) => (out[key] ??= { value, type, use });
  const dollar = (k) => (String(k).startsWith("$") ? String(k) : `$${k}`);
  const order = (entries) => entries.sort(([a], [b]) => (/true/.test(a) ? 1 : 0) - (/true/.test(b) ? 1 : 0));
  mkdirSync(join(root, ".devteam"), { recursive: true });
  const probe = join(root, ".devteam", "tamagui-probe.mts");
  writeFileSync(
    probe,
    `import { pathToFileURL } from "node:url";
const m: any = await import(pathToFileURL(${JSON.stringify(cfg)}).href);
const c: any = m.default ?? m.config ?? m.tamaguiConfig ?? Object.values(m).find((x: any) => x && x.tokens);
const val = (v: any) => (v && typeof v === "object" && "val" in v ? v.val : v);
const o: any = { tokens: {}, fonts: {}, theme: {} };
for (const [g, set] of Object.entries(c?.tokens ?? {})) o.tokens[g] = Object.fromEntries(Object.entries(set as any).map(([k, v]) => [k, val(v)]));
const font: any = c?.fonts?.body ?? Object.values(c?.fonts ?? {})[0];
if (font) o.fonts = { size: Object.fromEntries(Object.entries(font.size ?? {}).map(([k, v]) => [k, val(v)])), lineHeight: Object.fromEntries(Object.entries(font.lineHeight ?? {}).map(([k, v]) => [k, val(v)])) };
const theme: any = c?.themes?.light ?? Object.values(c?.themes ?? {})[0] ?? {};
o.theme = Object.fromEntries(Object.entries(theme).map(([k, v]) => [k, val(v)]));
console.log(JSON.stringify(o));
`,
  );
  const r = spawnSync("npx", ["-y", "tsx", probe], { cwd: root, encoding: "utf8", shell: process.platform === "win32", maxBuffer: 16 << 20 });
  const json = r.status === 0 ? r.stdout.trim().split(/\r?\n/).pop() : "";
  if (json && json.startsWith("{")) {
    const o = JSON.parse(json);
    for (const [k, v] of Object.entries(o.theme)) if (hex(v)) add(`theme.${k}`, hex(v), "color", dollar(k));
    const T = { space: "spacing", radius: "radius", color: "color", size: "size" };
    for (const [g, set] of Object.entries(o.tokens))
      for (const [k, v] of order(Object.entries(set))) if (T[g]) add(`${g}.${dollar(k)}`, T[g] === "color" ? hex(v) ?? String(v) : `${v}px`, T[g], dollar(k));
    for (const [k, v] of order(Object.entries(o.fonts.size ?? {}))) add(`font.size.${dollar(k)}`, `${v}px`, "font", dollar(k));
    for (const [k, v] of order(Object.entries(o.fonts.lineHeight ?? {}))) add(`font.lineHeight.${dollar(k)}`, `${v}px`, "line", dollar(k));
    console.log(`read ${cfg} by evaluating it (tokens, body font, ${Object.keys(o.theme).length ? "light theme" : "no theme"})`);
  } else {
    // Static fallback: numeric/hex literals inside space/size/radius/color objects of the config file.
    const text = readFileSync(cfg, "utf8");
    const T = { space: "spacing", radius: "radius", color: "color", size: "size" };
    // The object literal starting at the first "{" at or after index `from`.
    const block = (from) => {
      const i = text.indexOf("{", from);
      let depth = 0, end = i;
      for (; end < text.length; end++) if (text[end] === "{") depth++; else if (text[end] === "}" && --depth === 0) break;
      return text.slice(i + 1, end);
    };
    const pairs = (body) => [...body.matchAll(/(['"]?)(\$?[\w.-]+)\1\s*:\s*(-?[\d.]+|['"]#[0-9a-fA-F]{3,8}['"])/g)].map((m) => [m[2], m[3].replace(/['"]/g, "")]);
    // Token groups: "const space = {…}" (passed as a shorthand) or "space: {…}" inside createTokens(…).
    const ct = Math.max(0, text.indexOf("createTokens("));
    for (const g of Object.keys(T)) {
      const decl = text.search(new RegExp(`\\b(?:const|let|var)\\s+${g}\\s*=\\s*\\{`));
      const inner = text.slice(ct).search(new RegExp(`\\b${g}\\s*:\\s*\\{`));
      const at = decl >= 0 ? decl : inner >= 0 ? ct + inner : -1;
      if (at < 0) continue;
      for (const [k, v] of pairs(block(at))) add(`${g}.${dollar(k)}`, T[g] === "color" ? hex(v) ?? v : `${v}px`, T[g], dollar(k));
    }
    // Body font sizes and line heights: the first createFont({ size: {…}, lineHeight: {…} }).
    const cf = text.indexOf("createFont(");
    if (cf >= 0) {
      const font = block(cf);
      const fs = font.search(/\bsize\s*:\s*\{/);
      if (fs >= 0) for (const [k, v] of pairs(block(text.indexOf(font) + fs))) add(`font.size.${dollar(k)}`, `${v}px`, "font", dollar(k));
      const lh = font.search(/\blineHeight\s*:\s*\{/);
      if (lh >= 0) for (const [k, v] of pairs(block(text.indexOf(font) + lh))) add(`font.lineHeight.${dollar(k)}`, `${v}px`, "line", dollar(k));
    }
    // Light theme colors (first theme object named light), listed before the palette so they win the match.
    const lt = text.search(/\blight\s*:\s*\{/);
    const theme = {};
    if (lt >= 0) {
      let i = text.indexOf("{", lt), depth = 0, end = i;
      for (; end < text.length; end++) if (text[end] === "{") depth++; else if (text[end] === "}" && --depth === 0) break;
      for (const m of text.slice(i + 1, end).matchAll(/(['"]?)([\w$.-]+)\1\s*:\s*['"](#[0-9a-fA-F]{3,8})['"]/g)) theme[`theme.${m[2]}`] = { value: hex(m[3]) ?? m[3], type: "color", use: dollar(m[2]) };
    }
    Object.assign(out, { ...theme, ...out });
    for (const k of Object.keys(theme)) {
      const v = out[k];
      delete out[k];
      out[k] = v;
    }
    const why = (r.stderr || "").split(/\r?\n/).find((l) => /Error|Cannot find|ERR_/.test(l))?.trim().slice(0, 140) ?? "tsx failed";
    console.log(`could not evaluate ${cfg} (${why}): parsed its literals instead. Tokens from @tamagui/config defaults or other themes are missing: check docs/design/tokens.json, or run this where the project's node_modules are installed`);
  }
  if (!Object.keys(out).length) fail("no tokens found in the Tamagui config");
  // Theme colors first: loadTokens keeps the first name per value.
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (b.startsWith("theme.") ? 1 : 0) - (a.startsWith("theme.") ? 1 : 0)));
}

// --- Figma API ------------------------------------------------------------------------------------------------------
const parseUrl = (u) => {
  const m = String(u).match(/figma\.com\/(?:design|file|proto)\/([A-Za-z0-9]+)[^?]*(?:\?.*?node-id=([0-9]+[-:][0-9]+))?/);
  return m ? { key: m[1], node: m[2]?.replace("-", ":") } : null;
};
async function api(path) {
  const token = process.env.FIGMA_TOKEN || fail("FIGMA_TOKEN is not set (Figma → Settings → Security → personal access token, read-only file scope)");
  const r = await fetch(`https://api.figma.com/v1/${path}`, { headers: { "X-Figma-Token": token } });
  if (!r.ok) return { error: `${r.status} ${(await r.text()).slice(0, 160)}` };
  return r.json();
}

// --- Spec: a compact, token-named outline of one frame ---------------------------------------------------------------
function spec(node, tok, vars) {
  const out = [];
  let count = 0;
  const name = (kind, v, bound) => {
    if (bound && vars?.[bound]) return `${vars[bound]}`;
    if (v === undefined || v === null) return null;
    if (kind === "color") return tok?.color.get(v) ?? `!${v}`;
    const n = Math.round(v * 100) / 100;
    if (n === 0) return "0";
    const t = tok?.[kind]?.get(n);
    return t ? `${t} (${n})` : `!${n}px`;
  };
  const fill = (n, key = "fills") => {
    const f = (n[key] ?? []).find((x) => x.visible !== false && x.type === "SOLID");
    if (!f) return null;
    const c = hex({ ...f.color, a: (f.opacity ?? 1) * (f.color?.a ?? 1) });
    return name("color", c, n.boundVariables?.[key]?.[0]?.id);
  };
  const walk = (n, depth) => {
    if (n.visible === false || count > 150) return;
    count++;
    const b = n.absoluteBoundingBox;
    const bits = [`${n.type === "TEXT" ? "Text" : n.type === "INSTANCE" ? "Instance" : n.type === "COMPONENT" ? "Component" : "Box"} "${n.name}"`];
    if (b) bits.push(`${Math.round(b.width)}×${Math.round(b.height)}`);
    if (n.layoutMode && n.layoutMode !== "NONE") {
      bits.push(n.layoutMode === "HORIZONTAL" ? "row" : "col");
      if (n.itemSpacing) bits.push(`gap ${name("spacing", n.itemSpacing, n.boundVariables?.itemSpacing?.id)}`);
      const p = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"].map((k) => name("spacing", n[k] ?? 0, n.boundVariables?.[k]?.id));
      if (p.some((x) => x !== "0")) bits.push(`pad ${new Set(p).size === 1 ? p[0] : p.join(" ")}`);
      if (n.primaryAxisAlignItems && n.primaryAxisAlignItems !== "MIN") bits.push(`justify ${n.primaryAxisAlignItems.toLowerCase()}`);
      if (n.counterAxisAlignItems && n.counterAxisAlignItems !== "MIN") bits.push(`align ${n.counterAxisAlignItems.toLowerCase()}`);
    }
    if (n.cornerRadius) bits.push(`radius ${name("radius", n.cornerRadius, n.boundVariables?.topLeftRadius?.id)}`);
    const bg = n.type !== "TEXT" && fill(n);
    if (bg) bits.push(`bg ${bg}`);
    const st = fill(n, "strokes");
    if (st && n.strokeWeight) bits.push(`border ${n.strokeWeight}px ${st}`);
    if ((n.effects ?? []).some((e) => e.visible !== false && /SHADOW/.test(e.type))) bits.push("shadow");
    if (n.type === "TEXT") {
      const s = n.style ?? {};
      const fs = name("font", s.fontSize, n.boundVariables?.fontSize?.[0]?.id ?? n.boundVariables?.fontSize?.id);
      bits.push(`font ${fs} ${s.fontFamily ?? ""} ${s.fontWeight ?? ""}${s.lineHeightPx ? ` lh ${tok?.line?.size ? name("line", Math.round(s.lineHeightPx)) : Math.round(s.lineHeightPx)}` : ""}`.replace(/\s+/g, " ").trim());
      const c = fill(n);
      if (c) bits.push(`color ${c}`);
      bits.push(`"${String(n.characters ?? "").replace(/\s+/g, " ").slice(0, 90)}"`);
    }
    out.push(`${"  ".repeat(depth)}${bits.join(" · ")}`);
    if (n.type !== "TEXT" && n.type !== "INSTANCE" && depth < 7) for (const c of n.children ?? []) walk(c, depth + 1);
    else if (n.type === "INSTANCE" && depth < 7) for (const c of (n.children ?? []).filter((c) => c.type === "TEXT")) walk(c, depth + 1);
  };
  walk(node, 0);
  if (count > 150) out.push("… (truncated at 150 nodes: name a smaller frame)");
  return out;
}

const slugOf = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const indexFile = join(cacheDir, "index.json");
const loadIndex = () => (existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : {});

if (cmd === "pull") {
  const urls = rest.filter((u) => parseUrl(u)?.node);
  if (!urls.length) fail("give frame URLs with ?node-id= (right-click the frame in Figma → Copy link)");
  mkdirSync(cacheDir, { recursive: true });
  const idx = loadIndex();
  const tok = loadTokens();
  if (!tok) console.log("no docs/design/tokens.json: values stay raw (run figma.mjs tokens first)");
  const byKey = {};
  for (const u of urls) (byKey[parseUrl(u).key] ??= []).push(u);
  for (const [key, list] of Object.entries(byKey)) {
    const meta = await api(`files/${key}?depth=1`);
    if (meta.error) fail(`Figma file ${key}: ${meta.error}`);
    const ids = list.map((u) => parseUrl(u).node);
    const todo = ids.filter((id) => args.includes("--force") || idx[`${key}:${id}`]?.version !== meta.version);
    for (const id of ids.filter((x) => !todo.includes(x))) console.log(`cached  ${idx[`${key}:${id}`].slug} (file unchanged)`);
    if (!todo.length) continue;
    const nodes = await api(`files/${key}/nodes?ids=${encodeURIComponent(todo.join(","))}`);
    if (nodes.error) fail(`nodes: ${nodes.error}`);
    const imgs = await api(`images/${key}?ids=${encodeURIComponent(todo.join(","))}&format=png&scale=2`);
    // Bound variable names: only with the Variables API (Enterprise); otherwise matched by value.
    const vr = await api(`files/${key}/variables/local`);
    const vars = vr.error ? null : Object.fromEntries(Object.values(vr.meta?.variables ?? {}).map((v) => [v.id, v.name]));
    for (const id of todo) {
      const doc = nodes.nodes?.[id]?.document;
      if (!doc) {
        console.log(`missing ${id}: not in file ${key}`);
        continue;
      }
      const slug = slugOf(`${meta.name}-${doc.name}-${id.replace(":", "-")}`);
      const png = imgs.images?.[id];
      if (png) writeFileSync(join(cacheDir, `${slug}.png`), Buffer.from(await (await fetch(png)).arrayBuffer()));
      const lines = spec(doc, tok, vars);
      const off = lines.join("\n").match(/!#?[\w.]+/g) ?? [];
      writeFileSync(
        join(cacheDir, `${slug}.spec.md`),
        `# ${doc.name} (${meta.name})\nSource: https://www.figma.com/design/${key}?node-id=${id.replace(":", "-")} · file version ${meta.version} · ${new Date().toISOString().slice(0, 10)}\nPicture: ${slug}.png (2x). Token names come from ${vars ? "Figma variables" : "docs/design/tokens.json (matched by value)"}; "!value" = off the token scale: ask, don't invent.\n\n${lines.join("\n")}\n`,
      );
      idx[`${key}:${id}`] = { slug, url: `https://www.figma.com/design/${key}?node-id=${id.replace(":", "-")}`, version: meta.version, at: new Date().toISOString() };
      console.log(`pulled  ${slug}: .devteam/figma/${slug}.png + .spec.md (${lines.length} nodes${off.length ? `, ${off.length} off-scale value(s)` : ""})`);
    }
  }
  writeFileSync(indexFile, JSON.stringify(idx, null, 1));
} else if (cmd === "tokens") {
  let flat;
  if (args.includes("--from-tamagui")) flat = tamaguiTokens(opt("--from-tamagui"));
  else if (opt("--from")) flat = flatten(JSON.parse(readFileSync(resolve(opt("--from")), "utf8")));
  else {
    const p = parseUrl(rest[0] ?? "") ?? fail("give the Figma file URL, or --from <export.json>");
    const vr = await api(`files/${p.key}/variables/local`);
    if (vr.error)
      fail(`Variables API unavailable (${vr.error.slice(0, 60)}): it needs Figma Enterprise. Instead: (a) with the Figma MCP server, ask the design lead to run get_variable_defs on the token frames and write docs/design/tokens.json as {"name": {"value": "16px", "type": "spacing"}}, or (b) export variables with a Figma plugin (W3C or Tokens Studio JSON) and run: figma.mjs tokens <root> --from export.json`);
    const vs = Object.values(vr.meta?.variables ?? {});
    const cols = vr.meta?.variableCollections ?? {};
    flat = {};
    for (const v of vs) {
      const mode = cols[v.variableCollectionId]?.defaultModeId;
      const val = v.valuesByMode?.[mode];
      if (val === undefined || typeof val === "object" && !("r" in val)) continue;
      const value = typeof val === "object" ? hex(val) : v.resolvedType === "FLOAT" ? `${val}px` : String(val);
      flat[v.name] = { value, type: kindOf(v.name, value) };
    }
  }
  mkdirSync(join(root, "docs", "design"), { recursive: true });
  writeFileSync(tokensFile, `${JSON.stringify(flat, null, 1)}\n`);
  const n = Object.values(flat).reduce((a, d) => ((a[d.type] = (a[d.type] ?? 0) + 1), a), {});
  console.log(`wrote docs/design/tokens.json: ${Object.entries(n).map(([k, v]) => `${v} ${k}`).join(", ")} (commit it; generate CSS variables / Tailwind theme from it)`);
} else if (cmd === "lint") {
  const dt = devteam(root);
  const ignore = (dt["token lint ignore"] ?? "").split(/[,\s]+/).filter(Boolean).map(globRe);
  const DEF = /(^|\/)(tokens?|[\w-]+\.tokens|tailwind\.config|tamagui\.config|themes?|variables|design-tokens)\.[\w.]+$/i;
  const EXT = /\.(css|scss|sass|less|vue|svelte|astro|jsx|tsx|html)$/i;
  const starts = rest.length ? rest : ["src", "app", "components", "pages", "styles"].filter((d) => existsSync(join(root, d)));
  const files = [];
  const walk = (p) => {
    const f = join(root, p);
    if (!existsSync(f)) return;
    if (statSync(f).isDirectory()) {
      for (const n of readdirSync(f)) if (!/^(node_modules|dist|build|\.next|\.git|coverage)$/.test(n)) walk(`${p}/${n}`);
    } else if (EXT.test(p)) files.push(p.replace(/^\.\//, ""));
  };
  starts.forEach(walk);
  const hits = [];
  // Raw lengths in declarations / inline styles / Tailwind arbitrary values, and raw colors. 0, 1–2px and % pass.
  const LEN = /(?:(?:margin|padding|gap|row-gap|column-gap|font-size|line-height|border-radius|top|left|right|bottom|width|height|inset|letter-spacing)\s*:\s*[^;"'}{]*?|\b(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|text|leading|rounded|space-x|space-y|w|h|top|left|right|bottom|inset|tracking)-\[)(-?\d*\.?\d+)(px|rem)\b/gi;
  const COL = /(?:color|background|background-color|border(?:-\w+)?-color|fill|stroke|outline-color)\s*:\s*[^;"'}{]*?(#[0-9a-f]{3,8}\b|rgba?\([^)]*\))|\b(?:bg|text|border|fill|stroke|from|to|via)-\[(#[0-9a-f]{3,8}|rgba?\([^\]]*\))\]/gi;
  for (const f of files) {
    if (DEF.test(f) || ignore.some((re) => re.test(f))) continue;
    readFileSync(join(root, f), "utf8")
      .split(/\r?\n/)
      .forEach((l, i) => {
        if (/token-lint:\s*ignore/.test(l) || /var\(--/.test(l) && !/#[0-9a-f]{3,8}\b/i.test(l.replace(/var\([^)]*\)/g, ""))) return;
        for (const m of l.matchAll(LEN)) {
          const v = Number(m[1]) * (m[2] === "rem" ? 16 : 1);
          if (v !== 0 && Math.abs(v) > 2) hits.push(`${f}:${i + 1} raw ${m[1]}${m[2]}`);
        }
        for (const m of l.matchAll(COL)) hits.push(`${f}:${i + 1} raw color ${m[1] ?? m[2]}`);
        // Tamagui / React Native props: padding={16} p={16} gap="12px" fontSize={18} br={8} bg="#fff" color={'#333'}
        // (tokens are "$4", "$background": anything else on these props is raw). Sizes (w/h) are left alone.
        for (const m of l.matchAll(/\s(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|padding\w*|margin\w*|gap|rowGap|columnGap|space|spaceDirection|br|borderRadius\w*|rounded|fontSize|lineHeight|letterSpacing)=(?:\{\s*(-?\d*\.?\d+)\s*\}|["'{]+\s*(-?\d*\.?\d+)(px|rem)?\s*["'}]+)/g)) {
          const n = m[1] ?? m[2];
          const v = Number(n) * (m[3] === "rem" ? 16 : 1);
          if (v !== 0 && Math.abs(v) > 2) hits.push(`${f}:${i + 1} raw ${n}${m[3] ?? ""} (prop: use a $token)`);
        }
        for (const m of l.matchAll(/\s(?:bg|backgroundColor|color|borderColor|outlineColor|shadowColor|placeholderTextColor)=["'{]+\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*["'}]+/gi)) hits.push(`${f}:${i + 1} raw color ${m[1]} (prop: use a $token)`);
        // JSX/inline style objects: fontSize: "18px", padding: 12, color: "#333"
        for (const m of l.matchAll(/\b(?:margin|padding|gap|rowGap|columnGap|fontSize|lineHeight|borderRadius|letterSpacing)\w*\s*:\s*["'`]?(-?\d*\.?\d+)(px|rem)?["'`]?\s*[,}]/g)) {
          const v = Number(m[1]) * (m[2] === "rem" ? 16 : 1);
          if (v !== 0 && Math.abs(v) > 2 && !(m[1] && !m[2] && /lineHeight/.test(m[0]))) hits.push(`${f}:${i + 1} raw ${m[1]}${m[2] ?? ""} (style object)`);
        }
        for (const m of l.matchAll(/\b(?:color|background(?:Color)?|borderColor|fill|stroke)\s*:\s*["'`](#[0-9a-f]{3,8}|rgba?\([^)]*\))["'`]/gi)) hits.push(`${f}:${i + 1} raw color ${m[1]} (style object)`);
      });
  }
  if (hits.length) {
    console.log(`${hits.length} raw value(s) outside the tokens (use the token, or add "token-lint: ignore" with a reason):\n${hits.slice(0, 40).join("\n")}${hits.length > 40 ? `\n… ${hits.length - 40} more` : ""}`);
    process.exit(1);
  }
  console.log(`token lint ok (${files.length} file(s))`);
} else if (cmd === "spec") {
  // Offline: the spec of a saved node JSON (a Figma /nodes "document", or what an MCP call returned as JSON).
  const doc = JSON.parse(readFileSync(resolve(opt("--from") ?? fail("usage: spec <root> --from node.json")), "utf8"));
  console.log(spec(doc.document ?? doc, loadTokens(), null).join("\n"));
} else if (cmd === "list") {
  const idx = loadIndex();
  console.log(Object.values(idx).map((e) => `${e.slug}  ${e.url}  (${e.at.slice(0, 10)})`).join("\n") || "no frames cached");
} else fail(`unknown command ${cmd}`);
