// Graphite (clean dark, plus Graphite OLED) and TTY (green, plus amber): the registry entries with the design spec's
// token values, the shared foundation tokens every BetterMusicMac preset now resolves (third text step, strong line, status
// colours, selection, type scale, font stacks, per-preset radii and motion), the migration of a saved "BetterMusicMac OLED"
// and of the removed violet accent, and the rule for the optional scanline texture.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const T = require("../core/themes");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const PRESETS = T.THEMES.filter((t) => t.tokens);
const lower = (s) => String(s).toLowerCase();

// ---- registry ----
// The design spec's values. One token differs from the spec on purpose: --cx-line-strong (the boundary of inputs,
// checkboxes and off switches). The spec's colours (#6B6D76, #63656D, #56755F, #7A6B49) reach 3:1 on the three resting
// surfaces but fall just short on a hovered row of the panel (2.8 to 2.95:1), where a control does sit in Preferences,
// so the resolver moves each one toward the text colour by the few steps 3:1 needs there (test/theme-contrast.test.js).
// Also asserted below: the spec's own strong-line colours are what the presets declare.
const SPEC = {
  graphite: { name: "Graphite", file: "tunely-graphite.css", look: "clean",
    vars: { "--cx-bg": "#0F1011", "--cx-raise": "#16171A", "--cx-panel": "#1D1E22", "--cx-line": "rgba(255, 255, 255, 0.08)", "--cx-line-strong": "#74767E",
      "--cx-text": "#EDEDEF", "--cx-muted": "#9C9DA3", "--cx-faint": "#74757B", "--cx-accent": "#86C5E0", "--cx-accent-ink": "#86C5E0", "--cx-on-accent": "#000000",
      "--cx-error": "#FFA08F", "--cx-warn": "#E5C46B", "--cx-ok": "#7FD6A4", "--cx-hover": "rgba(255, 255, 255, 0.06)", "--cx-pressed": "rgba(255, 255, 255, 0.1)",
      "--cx-selected": "rgba(255, 255, 255, 0.09)", "--cx-hero-scrim": "rgba(15, 16, 17, 1)", "--cx-hero-text": "#EDEDEF", "--cx-hero-muted": "#9C9DA3", "--cx-shadow": "rgba(0, 0, 0, 0.5)" } },
  "graphite-oled": { name: "Graphite OLED", file: "tunely-graphite.css", look: "clean",
    vars: { "--cx-bg": "#000000", "--cx-raise": "#0B0B0C", "--cx-panel": "#141416", "--cx-line": "rgba(255, 255, 255, 0.12)", "--cx-line-strong": "#6C6E76",
      "--cx-text": "#EDEDEF", "--cx-muted": "#9C9DA3", "--cx-faint": "#6E6F76", "--cx-accent": "#86C5E0", "--cx-on-accent": "#000000",
      "--cx-hover": "rgba(255, 255, 255, 0.07)", "--cx-pressed": "rgba(255, 255, 255, 0.11)", "--cx-selected": "rgba(255, 255, 255, 0.1)",
      "--cx-hero-scrim": "rgba(0, 0, 0, 1)", "--cx-shadow": "rgba(0, 0, 0, 0)" } },
  tty: { name: "TTY", file: "tunely-tty.css", look: "tty",
    vars: { "--cx-bg": "#0A0D0B", "--cx-raise": "#101511", "--cx-panel": "#161D18", "--cx-line": "rgba(127, 169, 140, 0.26)", "--cx-line-strong": "#607D69",
      "--cx-text": "#C4EBCF", "--cx-muted": "#7FA98C", "--cx-faint": "#5F7F6A", "--cx-accent": "#4BE37C", "--cx-accent-ink": "#4BE37C", "--cx-progress": "#4BE37C",
      "--cx-on-accent": "#0A0D0B", "--cx-error": "#FF8F7A", "--cx-warn": "#E8C660", "--cx-ok": "#4BE37C", "--cx-selected": "#4BE37C", "--cx-on-selected": "#0A0D0B",
      "--cx-hero-scrim": "rgba(10, 13, 11, 1)", "--cx-hero-text": "#C4EBCF", "--cx-hero-muted": "#7FA98C", "--cx-shadow": "rgba(0, 0, 0, 0)" } },
  "tty-amber": { name: "TTY Amber", file: "tunely-tty.css", look: "tty",
    vars: { "--cx-bg": "#0D0B08", "--cx-raise": "#15120C", "--cx-panel": "#1D1911", "--cx-line": "rgba(179, 162, 124, 0.26)", "--cx-line-strong": "#827454",
      "--cx-text": "#F0E2C0", "--cx-muted": "#B3A27C", "--cx-faint": "#85775A", "--cx-accent": "#F2C14E", "--cx-on-accent": "#0D0B08", "--cx-error": "#FF8F7A",
      "--cx-warn": "#F2C14E", "--cx-ok": "#F2C14E", "--cx-selected": "#F2C14E", "--cx-on-selected": "#0D0B08", "--cx-hero-scrim": "rgba(13, 11, 8, 1)" } },
};

test("registry: Graphite, Graphite OLED, TTY and TTY Amber are BetterMusicMac presets with their own stylesheet", () => {
  const files = fs.readdirSync(path.join(ROOT, "themes"));
  for (const [id, want] of Object.entries(SPEC)) {
    const t = T.THEMES.find((x) => x.id === id);
    assert.ok(t, "no preset " + id);
    assert.equal(t.name, want.name);
    assert.equal(t.author, "BetterMusicMac");
    assert.equal(t.base, "tunely-base.css");
    assert.equal(t.file, want.file);
    assert.ok(files.includes(want.file), "themes/" + want.file);
    assert.equal(t.tokens.scheme, "dark");
    assert.equal(T.resolve(id, T.DEFAULT_ACCENT).look, want.look);
    assert.equal(T.resolve(id, T.DEFAULT_ACCENT).glass, false, id + " is flat: no glass");
  }
});

for (const [id, want] of Object.entries(SPEC)) {
  test(`tokens: ${id} resolves to the design spec's values, unchanged`, () => {
    const v = T.resolve(id, T.DEFAULT_ACCENT).vars;
    for (const [k, val] of Object.entries(want.vars)) assert.equal(lower(v[k]), lower(val), `${id} ${k}`);
    // the declared strong line is the spec's; what is resolved is at most 6% lighter
    const declared = { graphite: "#6B6D76", "graphite-oled": "#63656D", tty: "#56755F", "tty-amber": "#7A6B49" }[id];
    assert.equal(lower(T.getTheme(id).tokens.lineStrong), lower(declared));
    const a = T.color.parseHex(declared), b = T.color.parseHex(v["--cx-line-strong"]);
    assert.ok(a.every((c, i) => b[i] >= c && b[i] - c <= 16), `${id}: strong line moved too far: ${v["--cx-line-strong"]}`);
  });
}

test("flat presets: opaque surfaces, no blur, no rim, no glow, no gradient", () => {
  for (const id of Object.keys(SPEC)) {
    const t = T.getTheme(id), v = T.resolve(id, T.DEFAULT_ACCENT).vars;
    assert.equal(t.tokens.glass.alpha, 1, id);
    assert.equal(t.tokens.glass.strongAlpha, 1, id);
    assert.equal(t.tokens.glass.rim, 0, id);
    assert.equal(v["--cx-glass-filter"], "none", id + ": blur(0px) would still create a layer");
    assert.match(v["--cx-rim"], /, 0\)$/);
    assert.match(v["--cx-sheen"], /, 0\)$/, id + ": no sheen gradient");
    for (let i = 1; i <= 4; i++) assert.match(v[`--cx-field-${i}`], /, 0\)$/, id + ": no colour glow");
    const css = read("themes", t.file).replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/gradient\(/.test(css.replace(/var\(--cx-scanline\)/g, "")), `themes/${t.file} paints a gradient`);
    assert.ok(!/backdrop-filter:\s*(?!none)\S/.test(css), `themes/${t.file} blurs`);
    assert.ok(!/text-shadow:\s*(?!none)\S/.test(css) && !/drop-shadow\(/.test(css), `themes/${t.file} glows`);
    assert.match(css, /--cx-backdrop:\s*none/);
  }
});

test("Graphite follows the accent picker; TTY brings its own accent and its amber variant is a second preset", () => {
  assert.ok(T.usesAccent("graphite") && T.usesAccent("graphite-oled"));
  assert.ok(!T.usesAccent("tty") && !T.usesAccent("tty-amber"));
  assert.equal(T.resolve("graphite", "lime").vars["--cx-accent"], "#a3e635");
  assert.equal(lower(T.effectiveAccent("tty", "rose")), "#4be37c");
  assert.equal(lower(T.effectiveAccent("tty-amber", "rose")), "#f2c14e");
  assert.equal(T.resolve("tty", "rose").accentName, "P1 Green");
  assert.equal(T.resolve("tty-amber", "rose").accentName, "P3 Amber");
  // the amber is yellow-leaning: outside the band the app treats as SoundCloud's orange
  const A = require("../core/artwork-accent");
  const { h } = A.rgbToHsl(T.color.parseHex("#F2C14E"));
  assert.ok(h > 37 && h < 60, "amber hue " + h.toFixed(1));
  // neither is used when the theme follows the system
  assert.ok(!["graphite", "graphite-oled", "tty", "tty-amber"].includes(T.systemTheme(true)));
});

// ---- foundation tokens, every BetterMusicMac preset ----
test("foundation: every BetterMusicMac preset resolves the third text step, the strong line, status colours, states and focus", () => {
  for (const t of PRESETS) {
    const v = T.resolve(t.id, T.DEFAULT_ACCENT).vars;
    for (const k of ["--cx-faint", "--cx-line-strong", "--cx-warn", "--cx-ok", "--cx-error", "--cx-focus", "--cx-on-selected"]) assert.match(v[k] || "", /^#[0-9a-f]{6}$/i, `${t.id} ${k}: ${v[k]}`);
    for (const k of ["--cx-pressed", "--cx-hover", "--cx-well"]) assert.match(v[k] || "", /^rgba\(\d+, \d+, \d+, [\d.]+\)$/, `${t.id} ${k}: ${v[k]}`);
    assert.match(v["--cx-selected"] || "", /^(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, [\d.]+\))$/i, `${t.id} --cx-selected`);
    assert.equal(v["--cx-focus"], v["--cx-accent"], t.id + ": the focus ring is the accent");
  }
  // the old orange status text: the warn token is a yellow on dark presets, a dark ochre on light ones, never orange
  const A = require("../core/artwork-accent");
  for (const t of PRESETS) {
    const { h } = A.rgbToHsl(T.color.parseHex(T.resolve(t.id, T.DEFAULT_ACCENT).vars["--cx-warn"]));
    assert.ok(h > 37 && h < 70, `${t.id}: --cx-warn hue ${h.toFixed(1)} is not a yellow`);
  }
});

test("foundation: a five-step type scale and the system font stacks are tokens, with weight 500 for labels and chips", () => {
  for (const t of PRESETS) {
    const v = T.resolve(t.id, T.DEFAULT_ACCENT).vars;
    for (const step of ["display", "title", "body", "label", "caption"]) assert.match(v[`--cx-type-${step}`] || "", /^\d{3} \d{2}px\/[\d.]+$/, `${t.id} --cx-type-${step}: ${v[`--cx-type-${step}`]}`);
    assert.match(v["--cx-type-label"], /^500 /, t.id + ": labels and chips are weight 500");
    assert.match(v["--cx-type-body"], /^400 13px/);
    const sizes = ["display", "title", "body", "label", "caption"].map((s) => parseInt(/ (\d+)px/.exec(v[`--cx-type-${s}`])[1], 10));
    assert.deepEqual([...sizes].sort((a, b) => b - a), sizes, t.id + ": the scale steps down");
    assert.ok(v["--cx-font-ui"] && v["--cx-font-mono"]);
    assert.match(v["--cx-font-mono"], /^ui-monospace, |"JetBrains Mono", ui-monospace, /);
    assert.ok(!/Inter/.test(v["--cx-font-ui"].split(",")[0]), t.id + ": Inter is not the first face");
  }
  const g = T.resolve("graphite", T.DEFAULT_ACCENT).vars;
  assert.match(g["--cx-font-ui"], /^-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif$/);
  assert.equal(g["--cx-type-display"], "650 28px/1.15");
  assert.equal(g["--cx-type-title"], "600 17px/1.3");
  assert.equal(g["--cx-type-caption"], "500 11px/1.3");
  const tty = T.resolve("tty", T.DEFAULT_ACCENT).vars;
  assert.equal(tty["--cx-font-ui"], tty["--cx-font-mono"], "TTY: one monospace face for the whole UI");
  assert.match(tty["--cx-font-ui"], /ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace$/);
  assert.equal(tty["--cx-type-display"], "700 24px/1.2");
  assert.equal(tty["--cx-type-body"], "400 13px/1.55");
  assert.equal(tty["--cx-tracking-display"], "0", "no negative tracking in monospace");
  assert.equal(g["--cx-tracking-display"], "-0.02em");
  // nothing in a font value can break out of the declaration it is written into
  for (const t of PRESETS) for (const [k, val] of Object.entries(T.resolve(t.id, T.DEFAULT_ACCENT).vars)) assert.ok(!/[;{}<>]/.test(val), `${t.id} ${k}`);
});

test("foundation: radii and motion are per preset (clean 12/10/6/4, sharp 0, glass and the older flat set unchanged)", () => {
  const r = (id) => { const v = T.resolve(id, T.DEFAULT_ACCENT).vars; return ["--cx-r-window", "--cx-r-pane", "--cx-r-control", "--cx-r-chip"].map((k) => v[k]); };
  assert.deepEqual(r("graphite"), ["12px", "10px", "6px", "4px"]);
  assert.deepEqual(r("graphite-oled"), ["12px", "10px", "6px", "4px"]);
  assert.deepEqual(r("tty"), ["0px", "0px", "0px", "0px"]);
  assert.deepEqual(r("liquid-glass"), ["26px", "22px", "14px", "8px"]);
  assert.deepEqual(r("walnut"), ["16px", "14px", "10px", "6px"]);
  const g = T.resolve("graphite", T.DEFAULT_ACCENT).vars, tty = T.resolve("tty", T.DEFAULT_ACCENT).vars, glass = T.resolve("liquid-glass", T.DEFAULT_ACCENT).vars;
  assert.equal(g["--cx-r-art"], "6px");
  assert.equal(g["--cx-r-pill"], "6px", "Graphite has no full capsules: stateful chips take the control radius");
  assert.equal(tty["--cx-r-art"], "0px");
  assert.equal(tty["--cx-r-pill"], "0px");
  assert.equal(tty["--cx-radius"], "0px");
  assert.equal(glass["--cx-r-pill"], "999px");
  assert.deepEqual([g["--cx-dur"], g["--cx-dur-fast"], g["--cx-ease"]], ["160ms", "100ms", "cubic-bezier(0.2, 0, 0, 1)"]);
  assert.deepEqual([tty["--cx-dur"], tty["--cx-dur-fast"], tty["--cx-ease"]], ["80ms", "0ms", "linear"]);
  assert.deepEqual([glass["--cx-dur"], glass["--cx-ease"]], ["240ms", "cubic-bezier(0.2, 0.8, 0.2, 1)"]);
});

// ---- migration ----
test("migration: a saved 'BetterMusicMac OLED' becomes Graphite OLED, without an error, and the old preset is gone", () => {
  assert.ok(!T.THEMES.some((t) => t.id === "tunely-oled"), "the old OLED preset is still listed");
  assert.ok(!fs.existsSync(path.join(ROOT, "themes", "tunely-oled.css")));
  assert.equal(T.normaliseTheme("tunely-oled"), "graphite-oled");
  assert.equal(T.getTheme("tunely-oled").id, "graphite-oled");
  assert.doesNotThrow(() => T.resolve("tunely-oled", "violet"));
  assert.equal(T.resolve("tunely-oled", "cyan").id, "graphite-oled");
  assert.equal(T.startTheme({ savedTheme: "tunely-oled", savedAuto: false, prefersDark: false }).theme, "graphite-oled");
  assert.equal(T.miniTheme("tunely-oled", "#22d3ee").vars["--cx-bg"], "#000000");
});

function loadSettings(store) {
  const ctx = {
    console, tunelyRequire: () => T,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  };
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "LSDB.js") + "\n" + read("app", "lib", "js", "settings.js") + "\n;globalThis.__s = settings;", ctx);
  return ctx.__s;
}

test("migration: the settings loader rewrites a stored 'tunely-oled' and a stored violet accent once", () => {
  const store = { "settings.theme": "tunely-oled", "settings.accent": "violet", "settings.themeauto": "false", "settings.discordrpc.optin": "1" };
  let s;
  assert.doesNotThrow(() => { s = loadSettings(store); });
  assert.equal(s.theme, "graphite-oled");
  assert.equal(store["settings.theme"], "graphite-oled", "stored theme was rewritten");
  assert.equal(s.accent, T.defaultAccentFor("graphite-oled"));
  assert.equal(store["settings.accent"], T.defaultAccentFor("graphite-oled"), "stored accent was rewritten");
  // a second start changes nothing
  const again = loadSettings(store);
  assert.equal(again.theme, "graphite-oled");
  assert.equal(again.accent, s.accent);
});

test("violet: the accent is gone; a saved violet becomes the preset's default accent, which is never violet", () => {
  const A = require("../core/artwork-accent");
  assert.ok(!T.ACCENTS.some((a) => a.id === "violet" || /violet|purple/i.test(a.name)));
  for (const a of T.ACCENTS) for (const hex of [a.value, a.light].filter(Boolean)) {
    const { h, s } = A.rgbToHsl(T.color.parseHex(hex));
    assert.ok(!(h >= 250 && h <= 320 && s >= 0.15), `accent ${a.id} ${hex} is violet (hue ${h.toFixed(0)})`);
  }
  for (const t of T.THEMES) {
    const d = T.defaultAccentFor(t.id);
    assert.ok(T.ACCENTS.some((a) => a.id === d), `${t.id}: default accent ${d} is not in the list`);
    assert.equal(T.normaliseAccent("violet", t.id), d, t.id);
    assert.equal(T.normaliseAccent("cyan", t.id), "cyan", "a saved accent that still exists is kept");
  }
  assert.equal(T.normaliseAccent("violet"), T.DEFAULT_ACCENT);
  // Night: its own default, and its card no longer shows violet
  const night = T.getTheme("tunely-night");
  assert.equal(T.defaultAccentFor("tunely-night"), "cyan");
  for (const c of night.swatch) { const { h, s } = A.rgbToHsl(T.color.parseHex(c)); assert.ok(!(h >= 250 && h <= 320 && s >= 0.15), "Night swatch " + c); }
  // settings loader: violet on Night
  const store = { "settings.theme": "tunely-night", "settings.accent": "violet", "settings.themeauto": "false", "settings.discordrpc.optin": "1" };
  const s = loadSettings(store);
  assert.equal(s.theme, "tunely-night");
  assert.equal(s.accent, "cyan");
  assert.equal(store["settings.accent"], "cyan");
  // the page and the mini-player never see violet, even if it is handed in
  assert.doesNotThrow(() => T.themeVarsCss("tunely-night", "violet"));
  assert.equal(T.resolve("tunely-night", "violet").vars["--cx-accent"], T.resolve("tunely-night", "cyan").vars["--cx-accent"]);
});

// ---- scanlines (TTY) ----
test("scanlines: a static texture token on TTY only, on by default there, with an off switch and off for reduced motion or more contrast", () => {
  for (const t of PRESETS) {
    const v = T.resolve(t.id, T.DEFAULT_ACCENT).vars;
    if (t.id === "tty" || t.id === "tty-amber") assert.equal(v["--cx-scanline"], "repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0.1) 0 1px, transparent 1px 3px)", t.id);
    else assert.equal(v["--cx-scanline"], "none", t.id);
  }
  const tty = T.resolve("tty", T.DEFAULT_ACCENT), graphite = T.resolve("graphite", T.DEFAULT_ACCENT);
  assert.equal(T.scanlinesOn({ theme: tty }), true, "the spec's default: on with TTY");
  assert.equal(T.scanlinesOn({ theme: tty, setting: true }), true);
  assert.equal(T.scanlinesOn({ theme: tty, setting: false }), false, "the off switch");
  assert.equal(T.scanlinesOn({ theme: tty, setting: true, reducedMotion: true }), false, "off under reduced motion");
  assert.equal(T.scanlinesOn({ theme: tty, setting: true, moreContrast: true }), false, "off when more contrast is asked for");
  assert.equal(T.scanlinesOn({ theme: graphite, setting: true }), false, "never on another preset");
  assert.equal(T.scanlinesOn({ theme: T.resolve("vanilla", T.DEFAULT_ACCENT), setting: true }), false);
  assert.equal(T.scanlinesOn(), false);
  // the saved setting and its switch
  const settings = read("app", "lib", "js", "settings.js");
  assert.match(settings, /crtscanlines: dbResolve\("settings\.crtscanlines", true\)/);
  assert.match(settings, /dbSetItem\("settings\.crtscanlines", settings\.crtscanlines\)/);
  assert.match(read("app", "index.html"), /<input name="crtscanlines" type="checkbox">/);
});

test("scanlines: the overlay never takes a click, is hidden unless switched on, and CSS turns it off again for reduced motion", () => {
  const html = read("app", "index.html");
  assert.match(html, /<div id="crtlines" aria-hidden="true"><\/div>/);
  const css = read("app", "lib", "css", "looks.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const base = /(?:^|\})\s*#crtlines\s*\{([^}]*)\}/.exec(css);
  assert.ok(base, "a #crtlines rule");
  assert.match(base[1], /display:\s*none/);
  assert.match(base[1], /pointer-events:\s*none/);
  const on = /html\[data-crt="on"\] #crtlines\s*\{([^}]*)\}/.exec(css);
  assert.ok(on, "shown only with the flag");
  assert.match(on[1], /display:\s*block/);
  assert.match(on[1], /background(-image)?:\s*var\(--cx-scanline\)/);
  assert.ok(!/pointer-events:\s*(auto|all)/.test(css.match(/[^{}]*#crtlines[^{}]*\{[^}]*\}/g).join("\n")), "no rule gives the overlay pointer events back");
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\),\s*\(prefers-contrast:\s*more\)\s*\{\s*html\[data-crt="on"\] #crtlines\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  assert.ok(!/animation[^;]*crt|@keyframes\s+crt/.test(css), "the texture is static: no flicker");
  // the shell decides through the one rule, with the system's two settings
  const startup = read("app", "lib", "js", "startup.js");
  assert.match(startup, /tunelyThemes\.scanlinesOn\(/);
  assert.match(startup, /prefers-reduced-motion: reduce/);
  assert.match(startup, /prefers-contrast: more/);
  // the SoundCloud page gets no overlay of its own that could sit on its controls
  assert.ok(!/crtlines|--cx-scanline/.test(read("themes", "tunely-tty.css").replace(/\/\*[\s\S]*?\*\//g, "")));
});
