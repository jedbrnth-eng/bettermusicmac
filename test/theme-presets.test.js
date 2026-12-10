// Registry wiring for the presets: files on disk, palette + cycle + menu reach every theme, defaults are one line.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const T = require("../core/themes");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const NEW = ["liquid-glass", "liquid-glass-light", "walnut", "aluminium"];

test("every THEMES entry's stylesheet (and base) exists and is not empty", () => {
  const files = fs.readdirSync(path.join(ROOT, "themes"));
  for (const t of T.THEMES) {
    for (const f of [t.file, t.base]) {
      if (!f) continue;
      assert.ok(files.includes(f), `missing themes/${f} (${t.id})`);
      assert.ok(read("themes", f).trim().length > 20, `themes/${f} is empty`);
    }
  }
  for (const id of NEW) {
    const t = T.getTheme(id);
    assert.equal(t.id, id);
    assert.equal(t.base, "tunely-base.css");
    assert.equal(t.author, "BetterMusicMac");
  }
});

test("existing themes and accents are all still there; the default is Liquid Glass with Sea Glass", () => {
  const ids = T.THEMES.map((t) => t.id);
  for (const id of ["vanilla", "tunely-night", "tunely-dusk", "darkcloud"]) assert.ok(ids.includes(id), id);
  const acc = T.ACCENTS.map((a) => a.id);
  for (const id of ["sea-glass", "cyan", "rose", "amber", "lime", "phosphor", "dial-lamp"]) assert.ok(acc.includes(id), id);
  assert.equal(T.DEFAULT_THEME, "liquid-glass");
  assert.equal(T.DEFAULT_ACCENT, "sea-glass");
});

test("the theme cycle visits every preset, including the new ones", () => {
  const seen = [];
  let id = T.THEMES[0].id;
  for (let i = 0; i < T.THEMES.length; i++) { seen.push(id); id = T.cycleTheme(id, 1); }
  assert.equal(id, T.THEMES[0].id, "cycle wraps");
  for (const n of NEW) assert.ok(seen.includes(n), n);
  assert.equal(new Set(seen).size, T.THEMES.length);
});

test("the command palette offers every theme and the cycle action", () => {
  const applied = [];
  const ctx = {
    tunelyThemes: T, settings: { theme: "tunely-night" }, window: {}, console,
    document: { addEventListener() {}, getElementById() { return null; }, createElement() { return {}; } },
    tunelyApi: { on() {} }, tunelyRequire: (id) => require(path.join(ROOT, "core", path.basename(id))),
    applyThemeById: (id) => { applied.push(id); ctx.settings.theme = id; },
  };
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "palette.js") + "\n;globalThis.__reg = cmdRegistry;", ctx);
  const acts = ctx.__reg();
  for (const t of T.THEMES) {
    const a = acts.find((x) => x.id === "theme-" + t.id);
    assert.ok(a, "no palette action for " + t.id);
    assert.equal(a.label, "Theme: " + t.name);
    a.run();
    assert.equal(applied.at(-1), t.id);
  }
  // the palette's matcher finds the new presets by name
  const { filter } = require("../core/palette");
  assert.equal(filter(acts, "glass light")[0].id, "theme-liquid-glass-light");
  assert.equal(filter(acts, "glass dark")[0].id, "theme-liquid-glass");
  assert.equal(filter(acts, "walnut")[0].id, "theme-walnut");
  assert.equal(filter(acts, "aluminium")[0].id, "theme-aluminium");
  // cycling from the palette reaches all of them
  const cyc = acts.find((x) => x.id === "cycle-theme");
  ctx.settings.theme = T.THEMES[0].id;
  const seen = new Set();
  for (let i = 0; i < T.THEMES.length; i++) { cyc.run(); seen.add(applied.at(-1)); }
  for (const n of NEW) assert.ok(seen.has(n), "cycle-theme never reached " + n);
});

test("the Appearance menu is built from the same registry", () => {
  assert.match(read("src", "main", "menu.js"), /\.\.\.THEMES\.map\(/);
});

test("switching the default is one line: nothing else hard-codes the default theme or accent", () => {
  for (const f of [["app", "lib", "js", "settings.js"], ["main.js"], ["app", "lib", "js", "startup.js"], ["app", "lib", "js", "ui.js"]]) {
    const src = read(...f).replace(/\/\/.*$/gm, "");
    for (const word of ["tunely-night", "violet", "liquid-glass", "liquid-glass-light", "sea-glass"]) {
      assert.ok(!new RegExp(`["']${word}["']`).test(src), f.join("/") + " hard-codes " + word);
    }
  }
  // and any preset can be the default: the resolver works for all of them with any accent
  for (const t of T.THEMES) for (const a of T.ACCENTS) assert.ok(T.resolve(t.id, a.id).vars["--cx-bg"]);
});

test("resolve(): presets without tokens (Vanilla, third-party) give the shell the default preset's look", () => {
  const d = T.resolve(T.DEFAULT_THEME, "cyan");
  for (const id of ["vanilla", "darkcloud", "nope"]) assert.deepEqual(T.resolve(id, "cyan").vars, d.vars);
  assert.equal(T.resolve("vanilla", "cyan").shellOnly, true);
});

test("accent: Walnut and Aluminium keep their own; the others follow the picker", () => {
  assert.ok(T.usesAccent("tunely-night") && T.usesAccent("liquid-glass") && T.usesAccent("liquid-glass-light"));
  assert.ok(!T.usesAccent("walnut") && !T.usesAccent("aluminium") && !T.usesAccent("vanilla"));
  assert.equal(T.resolve("tunely-night", "cyan").vars["--tunely-accent"], "#22d3ee");
  assert.equal(T.effectiveAccent("walnut", "cyan").toLowerCase(), "#57dba6");
  assert.equal(T.effectiveAccent("graphite-oled", "cyan"), "#22d3ee");
  assert.equal(T.effectiveAccent("vanilla", "rose"), "#fb7185");
  assert.equal(T.effectiveAccent("tunely-night", "soundcloud"), T.getAccent(T.defaultAccentFor("tunely-night")).value, "a removed accent shows the preset's default accent");
  assert.equal(T.effectiveAccent("graphite", "soundcloud"), T.getAccent(T.DEFAULT_ACCENT).value, "a removed accent shows the default");
});

test("themeVarsCss: one rule for the SoundCloud page, with the scheme, parsable and injection-safe", () => {
  for (const t of T.THEMES.filter((x) => x.tokens)) {
    const css = T.themeVarsCss(t.id, "violet");
    assert.match(css, /^html, html body, html body\.theme-dark, html body\.theme-light\{[^{}]+\}$/);
    assert.match(css, new RegExp(`color-scheme:${t.tokens.scheme};`));
    assert.match(css, /--cx-bg:#[0-9a-f]{6};/i);
    assert.ok(!/[<>]/.test(css));
  }
  assert.equal(T.themeVarsCss("vanilla", "violet"), "");
});

test("on-accent label colour: dark on light accents, light on dark ones (was always white)", () => {
  assert.equal(T.resolve("tunely-night", "lime").vars["--cx-on-accent"], "#000000");
  assert.equal(T.resolve("tunely-night", "amber").vars["--cx-on-accent"], "#000000");
  assert.equal(T.resolve("aluminium", "violet").vars["--cx-on-accent"].toLowerCase(), "#ffffff");
  const base = read("themes", "tunely-base.css");
  assert.match(base, /\.sc-button-cta[^{]*\{[^}]*color:\s*var\(--cx-on-accent/);
});

test("mini-player payload: only whitelisted --cx-* names and plain colour values", () => {
  const m = T.miniTheme("liquid-glass", "#8b5cf6");
  assert.equal(m.scheme, "dark");
  assert.equal(m.glass, true);
  for (const [k, v] of Object.entries(m.vars)) {
    assert.match(k, /^--cx-[a-z-]+$/);
    assert.match(v, /^(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, [\d.]+\))$/i, `${k}: ${v}`);
  }
  assert.match(m.filter, /^blur\(\d{1,3}px\) saturate\([\d.]{1,5}\) brightness\([\d.]{1,5}\)$/);
  // the mini window re-validates what it is sent: same patterns as src/mini/mini.js
  const mini = read("src", "mini", "mini.js");
  assert.match(mini, /COLOUR\.test\(String\(v\)\)/);
  assert.match(mini, /FILTER\.test\(String\(th\.filter\)\)/);
  assert.equal(T.miniTheme("walnut", "#22d3ee").vars["--cx-accent"].toLowerCase(), "#57dba6");
  assert.equal(T.miniTheme("graphite-oled", "#22d3ee").vars["--cx-accent"], "#22d3ee");
  assert.equal(T.miniTheme("graphite-oled", "javascript:1").vars["--cx-accent"], T.miniTheme("graphite-oled", undefined).vars["--cx-accent"]);
});

test("main process: the preset's scheme drives the native theme, so SoundCloud and native controls agree with it", () => {
  const main = read("main.js");
  assert.ok(main.includes('nativeTheme.themeSource = auto || tunelyThemes.isCover(id) ? "system" : known ? known.tokens.scheme : "system"'), "fixed presets set the native scheme; Cover and match-system follow the system");
  assert.match(main, /theme: tunelyThemes\.miniTheme\(uiState\.theme, t\.accent, coverOpts\)/);
  for (const t of T.THEMES.filter((x) => x.tokens)) assert.ok(["dark", "light"].includes(t.tokens.scheme), t.id);
});

// ---- removed third-party themes and the SoundCloud-orange accent ----
// Built from parts so this file is the only place the old names are spelled, and it does not match its own scan.
const GONE_THEMES = ["glass" + "morphism", "noc" + "turnal", "post" + "morphic"];
const GONE_FILES = ["Glass" + "morphism.css", "noc" + "turnal.css", "post" + "Morphic.css", "ho" + "ver.css"];
const GONE_ACCENT = "sound" + "cloud";

test("every theme is BetterMusicMac-authored, or names its licence, or ships no stylesheet at all", () => {
  for (const t of T.THEMES) {
    if (t.author === "BetterMusicMac" || !t.file) continue;
    assert.match(String(t.licence || ""), /^[A-Za-z0-9.+ -]{2,40}$/, `${t.id} (by ${t.author}) has no recorded licence`);
  }
  // every stylesheet in themes/ is accounted for: a registry entry, a base, or one of BetterMusicMac's own helper sheets
  const known = new Set(T.THEMES.flatMap((t) => [t.file, t.base]).filter(Boolean).concat(["SCI.css", "cleaner.css", "tunely-sidebar.css"]));
  for (const f of fs.readdirSync(path.join(ROOT, "themes"))) assert.ok(known.has(f), `themes/${f} is not in the registry`);
});

test("the removed themes, their files and snapshots, and the orange accent are gone", () => {
  const ids = T.THEMES.map((t) => t.id);
  for (const id of GONE_THEMES) assert.ok(!ids.includes(id), id);
  for (const f of GONE_FILES) assert.ok(!fs.existsSync(path.join(ROOT, "themes", f)), "themes/" + f);
  const snaps = path.join(ROOT, "app", "lib", "assets", "inapp", "themessnaps");
  if (fs.existsSync(snaps)) for (const id of GONE_THEMES) assert.ok(!fs.readdirSync(snaps).includes(id + ".png"), id + ".png");
  assert.ok(!T.ACCENTS.some((a) => a.id === GONE_ACCENT || a.value.toLowerCase() === "#ff5500" || a.name === "Orange"));
});

test("nothing in the app still refers to a removed theme", () => {
  const words = new RegExp("\\b(" + [...GONE_THEMES, ...GONE_FILES.map((f) => f.replace(".css", ""))].join("|") + ")\\b", "i");
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) { if (!["node_modules", "assets", "e2e"].includes(e.name)) walk(rel); continue; }
      if (!/\.(js|cjs|css|html|json)$/.test(e.name) || rel === path.join("test", "theme-presets.test.js")) continue;
      read(rel).split("\n").forEach((line, i) => {
        // "hover" is an ordinary CSS word; only the stylesheet name counts
        const l = line.replace(/:hover|\bhover\b(?!\.css)/gi, "");
        if (words.test(l)) hits.push(`${rel}:${i + 1}`);
      });
    }
  };
  for (const d of ["app", "core", "src", "plugins", "themes", "test"]) walk(d);
  for (const f of ["main.js", "forge.config.js"]) if (words.test(read(f).replace(/:hover|\bhover\b(?!\.css)/gi, ""))) hits.push(f);
  assert.deepEqual(hits, []);
});

test("migration: a saved theme or accent that no longer exists falls back to the default, once, without an error", () => {
  for (const id of [...GONE_THEMES, "", null, undefined, 42, "nope"]) {
    assert.equal(T.normaliseTheme(id), T.DEFAULT_THEME, String(id));
    assert.equal(T.getTheme(id).id, T.DEFAULT_THEME);
    assert.doesNotThrow(() => T.resolve(id, GONE_ACCENT));
    assert.doesNotThrow(() => T.themeVarsCss(id, GONE_ACCENT));
    assert.equal(T.cycleTheme(T.normaliseTheme(id), 1), T.cycleTheme(T.DEFAULT_THEME, 1));
  }
  for (const id of [GONE_ACCENT, "", null, undefined, {}, "nope"]) assert.equal(T.normaliseAccent(id), T.DEFAULT_ACCENT, String(id));
  for (const t of T.THEMES) assert.equal(T.normaliseTheme(t.id), t.id);
  for (const a of T.ACCENTS) assert.equal(T.normaliseAccent(a.id), a.id);

  // the shell's settings loader applies it to what is in storage and writes the corrected value back
  const store = { "settings.theme": GONE_THEMES[0], "settings.accent": GONE_ACCENT, "settings.discordrpc.optin": "1" };
  const ctx = {
    console, tunelyRequire: () => T,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  };
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "LSDB.js") + "\n" + read("app", "lib", "js", "settings.js") + "\n;globalThis.__s = settings;", ctx);
  assert.equal(ctx.__s.theme, T.DEFAULT_THEME);
  assert.equal(ctx.__s.accent, T.DEFAULT_ACCENT);
  assert.equal(store["settings.theme"], T.DEFAULT_THEME, "stored theme was rewritten");
  assert.equal(store["settings.accent"], T.DEFAULT_ACCENT, "stored accent was rewritten");
});
