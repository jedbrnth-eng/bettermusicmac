// Liquid Glass as the app's identity: the default look for a new install (following the system's light / dark setting),
// saved themes kept, the Sea Glass accent, the accent taken from the playing track's cover art and the clamp that keeps
// violet and SoundCloud orange out of the glass presets. Pure logic only: core/themes.js and core/artwork-accent.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const T = require("../core/themes");
const A = require("../core/artwork-accent");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const GLASS = ["liquid-glass", "liquid-glass-light"];
const hueOf = (hex) => A.rgbToHsl(T.color.parseHex(hex)).h;
const isViolet = (hex) => { const { h, s } = A.rgbToHsl(T.color.parseHex(hex)); return s > 0.12 && h >= 250 && h <= 320; };
const hsl = (h, s, l) => T.color.toHex(A.hslToRgb({ h, s, l }));

// ---- defaults ----
test("default: Liquid Glass with the Sea Glass accent", () => {
  assert.equal(T.DEFAULT_THEME, "liquid-glass");
  assert.equal(T.DEFAULT_ACCENT, "sea-glass");
  const sea = T.getAccent("sea-glass");
  assert.equal(sea.value.toUpperCase(), "#86C5E0");
  assert.equal(sea.light.toUpperCase(), "#175872");
  assert.equal(T.ACCENTS[0].id, "sea-glass", "Sea Glass leads the picker");
  assert.equal(T.resolve("liquid-glass", "sea-glass").vars["--cx-accent"].toUpperCase(), "#86C5E0");
  // light: the token is #175872; what is painted is that colour, darkened only as far as 3:1 over a black cover needs
  const light = T.resolve("liquid-glass-light", "sea-glass").vars;
  assert.equal(light["--tunely-accent"].toUpperCase(), "#175872");
  const want = A.rgbToHsl(T.color.parseHex("#175872")), got = A.rgbToHsl(T.color.parseHex(light["--cx-accent"]));
  assert.ok(Math.abs(got.h - want.h) < 3 && got.l <= want.l && got.l > want.l - 0.06, light["--cx-accent"]);
});

test("the glass presets carry the direction's tokens", () => {
  const d = T.getTheme("liquid-glass").tokens, l = T.getTheme("liquid-glass-light").tokens;
  assert.equal(d.bg.toUpperCase(), "#0B1417");
  assert.equal(d.glass.tint.toUpperCase(), "#101C20");
  assert.equal(d.glass.alpha, 0.58);
  assert.equal(d.glass.veilAlpha, 0.74);
  assert.equal(l.bg.toUpperCase(), "#EEF3F4");
  assert.equal(l.glass.tint.toUpperCase(), "#FFFFFF");
  assert.equal(l.glass.alpha, 0.62);
  assert.equal(l.glass.veilAlpha, 0.8);
  assert.equal(T.getTheme("liquid-glass").name, "Glass Dark");
  assert.equal(T.getTheme("liquid-glass-light").name, "Glass Light");
});

test("a new install follows the system: dark -> Glass Dark, light -> Glass Light", () => {
  assert.equal(T.systemTheme(true), "liquid-glass");
  assert.equal(T.systemTheme(false), "liquid-glass-light");
  assert.equal(T.systemTheme(undefined), T.DEFAULT_THEME, "unknown system setting: the default");
  assert.deepEqual(T.startTheme({ savedTheme: null, savedAuto: null, prefersDark: true }), { theme: "liquid-glass", auto: true });
  assert.deepEqual(T.startTheme({ savedTheme: null, savedAuto: null, prefersDark: false }), { theme: "liquid-glass-light", auto: true });
  // "follow the system" was saved: the stored theme id is only what was showing last time
  assert.deepEqual(T.startTheme({ savedTheme: "liquid-glass", savedAuto: true, prefersDark: false }), { theme: "liquid-glass-light", auto: true });
});

test("migration: a saved theme is kept, whatever the system says", () => {
  for (const t of T.THEMES) {
    for (const prefersDark of [true, false]) {
      const theme = T.isCover(t.id) ? (prefersDark ? "cover" : "cover-light") : t.id;
      assert.deepEqual(T.startTheme({ savedTheme: t.id, savedAuto: null, prefersDark }), { theme, auto: false }, t.id);
      assert.deepEqual(T.startTheme({ savedTheme: t.id, savedAuto: false, prefersDark }), { theme, auto: false }, t.id);
    }
  }
  // a saved theme that no longer ships falls back to the default, and stays a fixed choice
  assert.deepEqual(T.startTheme({ savedTheme: "nope", savedAuto: null, prefersDark: false }), { theme: T.DEFAULT_THEME, auto: false });
});

/** Runs the shell's real settings loader over a fake localStorage. */
function loadSettings(store, prefersDark) {
  const ctx = {
    console, tunelyRequire: () => T,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  };
  if (prefersDark !== undefined) ctx.matchMedia = (q) => ({ matches: /dark/.test(q) ? prefersDark : !prefersDark });
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "LSDB.js") + "\n" + read("app", "lib", "js", "settings.js") + "\n;globalThis.__s = settings;", ctx);
  return ctx.__s;
}

test("settings loader: new install picks the glass preset for the system; an existing install keeps its theme and accent", () => {
  let store = {};
  let s = loadSettings(store, true);
  assert.equal(s.theme, "liquid-glass");
  assert.equal(s.themeauto, true);
  assert.equal(s.accent, "sea-glass");
  assert.equal(store["settings.themeauto"], "true");

  store = {};
  s = loadSettings(store, false);
  assert.equal(s.theme, "liquid-glass-light");
  assert.equal(s.themeauto, true);

  // second launch of that new install, after the system switched to dark: still following
  s = loadSettings(store, true);
  assert.equal(s.theme, "liquid-glass");
  assert.equal(s.themeauto, true);

  for (const saved of ["tunely-night", "walnut", "aluminium", "graphite-oled", "vanilla", "liquid-glass-light"]) {
    store = { "settings.theme": saved, "settings.accent": "cyan", "settings.discordrpc.optin": "1" };
    s = loadSettings(store, saved === "liquid-glass-light"); // the system disagrees with the saved scheme
    assert.equal(s.theme, saved, "saved theme kept: " + saved);
    assert.equal(s.themeauto, false, saved);
    assert.equal(s.accent, "cyan");
    assert.equal(store["settings.theme"], saved);
    assert.equal(store["settings.themeauto"], "false");
  }
  // no matchMedia at all (the loader also runs in tests): the dark default
  assert.equal(loadSettings({}, undefined).theme, T.DEFAULT_THEME);
});

test("picking a theme by hand stops following the system; the shell and main process are told which mode is on", () => {
  // includes(), not match(): a failed match would print the whole file
  const has = (src, text, why) => assert.ok(src.includes(text), why + ": missing `" + text + "`");
  const startup = read("app", "lib", "js", "startup.js");
  has(startup, 'function applyThemeById(id) {\n  changeSettings("themeauto", false);', "picking a theme turns following off");
  has(startup, "tunelyApi.reportTheme(theme.id, settings.themeauto === true)", "the main process is told the mode");
  has(startup, 'matchMedia("(prefers-color-scheme: dark)")', "the shell listens for the system setting");
  has(startup, 'else if (settings.themeauto === true) applySystemTheme();', "a live switch is followed");
  has(read("main.js"), 'nativeTheme.themeSource = auto || tunelyThemes.isCover(id) ? "system" : known ? known.tokens.scheme : "system"', "following and Cover leave the native theme to the system");
  has(read("src", "shell", "preload.js"), 'reportTheme: (id, auto) => ipcRenderer.send("tunely-theme", str(id, 40), auto === true)', "the flag crosses the bridge as a boolean");
});

// ---- accent clamp ----
test("clamp: violet hues (250-320) are rejected and become Sea Glass", () => {
  for (let h = 250; h <= 320; h += 5) {
    for (const s of [0.3, 0.6, 0.9]) for (const l of [0.35, 0.55, 0.75]) {
      const out = A.clampAccent(hsl(h, s, l), { scheme: "dark" });
      assert.equal(out.hex.toUpperCase(), "#86C5E0", `hue ${h} s ${s} l ${l}`);
      assert.equal(out.source, "fallback");
      assert.equal(A.clampAccent(hsl(h, s, l), { scheme: "light" }).hex.toUpperCase(), "#175872");
    }
  }
  assert.equal(A.clampAccent("#8b5cf6", { scheme: "dark" }).hex.toUpperCase(), "#86C5E0", "the old default accent");
});

test("clamp: saturated SoundCloud orange (hue 15-35) is rejected; a muted sand in the same hue range is kept", () => {
  assert.equal(A.clampAccent("#ff5500", { scheme: "dark" }).source, "fallback");
  assert.equal(A.clampAccent("#ff7700", { scheme: "dark" }).source, "fallback");
  for (let h = 15; h <= 35; h += 4) assert.equal(A.clampAccent(hsl(h, 0.95, 0.5), { scheme: "dark" }).source, "fallback", "hue " + h);
  const sand = A.clampAccent("#D9C3A0", { scheme: "dark" }); // hue ~37, low saturation
  assert.equal(sand.source, "artwork");
  const muted = A.clampAccent(hsl(25, 0.3, 0.6), { scheme: "dark" });
  assert.equal(muted.source, "artwork");
});

test("clamp: greys, black and white carry no colour, so Sea Glass; bad input never throws", () => {
  for (const hex of ["#000000", "#ffffff", "#808080", "#7f8182"]) assert.equal(A.clampAccent(hex, { scheme: "dark" }).source, "fallback", hex);
  for (const bad of [null, undefined, "", "red", "#fff", 12, {}, "javascript:1"]) {
    assert.doesNotThrow(() => A.clampAccent(bad, { scheme: "dark" }));
    assert.equal(A.clampAccent(bad, { scheme: "dark" }).hex.toUpperCase(), "#86C5E0");
  }
});

test("clamp: an accepted colour keeps its hue, with saturation capped and lightness moved into the scheme's range", () => {
  for (let h = 0; h < 360; h += 7) {
    if (h >= 245 && h <= 325) continue;
    if (h >= 12 && h <= 38) continue;
    for (const scheme of ["dark", "light"]) {
      const out = A.clampAccent(hsl(h, 1, 0.5), { scheme });
      assert.equal(out.source, "artwork", `hue ${h}`);
      const got = A.rgbToHsl(T.color.parseHex(out.hex));
      const dh = Math.min(Math.abs(got.h - h), 360 - Math.abs(got.h - h));
      assert.ok(dh <= 3, `hue ${h} came out as ${got.h.toFixed(1)}`);
      assert.ok(got.s <= A.MAX_SATURATION + 0.02, `saturation ${got.s.toFixed(2)} not capped (hue ${h})`);
      if (scheme === "dark") assert.ok(got.l >= 0.6 && got.l <= 0.8, `dark lightness ${got.l.toFixed(2)}`);
      else assert.ok(got.l >= 0.2 && got.l <= 0.36, `light lightness ${got.l.toFixed(2)}`);
    }
  }
});

// ---- the colour of a cover ----
const pixels = (list) => { const out = new Uint8ClampedArray(list.length * 4); list.forEach(([r, g, b, a = 255], i) => out.set([r, g, b, a], i * 4)); return out; };
const fill = (n, rgb) => Array.from({ length: n }, () => rgb);

test("dominantColour: the most present colourful hue wins over grey, black, white and transparent pixels", () => {
  const teal = [40, 160, 150], red = [200, 40, 40];
  const dom = A.dominantColour(pixels([...fill(300, [128, 128, 128]), ...fill(120, teal), ...fill(40, red), ...fill(100, [255, 255, 255]), ...fill(100, [0, 0, 0]), ...fill(200, [255, 0, 255, 0])]));
  assert.ok(dom, "found a colour");
  const h = A.rgbToHsl(dom).h;
  assert.ok(Math.abs(h - A.rgbToHsl(teal).h) < 8, "hue " + h);
  assert.equal(A.dominantColour(pixels(fill(400, [120, 120, 120]))), null, "a grey cover has no colour");
  assert.equal(A.dominantColour(pixels([])), null);
  assert.equal(A.dominantColour(null), null);
  assert.equal(A.dominantColour(new Uint8ClampedArray(7)), null);
});

test("accentFromArtwork: a teal cover gives a teal accent, a violet or grey cover gives Sea Glass", () => {
  const teal = A.accentFromArtwork(pixels(fill(256, [30, 150, 140])), "dark");
  assert.equal(teal.source, "artwork");
  assert.ok(Math.abs(hueOf(teal.hex) - 175) < 10, teal.hex);
  assert.equal(A.accentFromArtwork(pixels(fill(256, [139, 92, 246])), "dark").hex.toUpperCase(), "#86C5E0");
  assert.equal(A.accentFromArtwork(pixels(fill(256, [255, 85, 0])), "dark").hex.toUpperCase(), "#86C5E0");
  assert.equal(A.accentFromArtwork(pixels(fill(256, [200, 200, 200])), "light").hex.toUpperCase(), "#175872");
  assert.equal(A.accentFromArtwork(undefined, "dark").hex.toUpperCase(), "#86C5E0");
  // the less present hue is used when the dominant one is rejected (a violet cover with a teal detail)
  const mixed = A.accentFromArtwork(pixels([...fill(300, [139, 92, 246]), ...fill(120, [30, 150, 140])]), "dark");
  assert.equal(mixed.source, "artwork");
  assert.ok(Math.abs(hueOf(mixed.hex) - 175) < 10, mixed.hex);
});

// ---- no violet in the glass presets, whatever is picked or playing ----
test("glass presets never show violet or SoundCloud orange: every picker accent and every cover colour", () => {
  for (const id of GLASS) {
    for (const a of T.ACCENTS) {
      const v = T.resolve(id, a.id).vars;
      for (const name of ["--cx-accent", "--cx-accent-ink", "--cx-progress", "--tunely-accent"]) assert.ok(!isViolet(v[name]), `${id}/${a.id}: ${name} ${v[name]} is violet`);
    }
    for (let h = 0; h < 360; h += 6) {
      const art = hsl(h, 0.85, 0.55);
      const v = T.resolve(id, T.DEFAULT_ACCENT, { art }).vars;
      for (const name of ["--cx-accent", "--cx-accent-ink", "--cx-progress", "--tunely-accent"]) assert.ok(!isViolet(v[name]), `${id} cover ${art}: ${name} ${v[name]} is violet`);
      const { h: oh, s } = A.rgbToHsl(T.color.parseHex(v["--cx-accent"]));
      assert.ok(!(oh >= 15 && oh <= 35 && s >= 0.6), `${id} cover ${art}: accent ${v["--cx-accent"]} is SoundCloud orange`);
    }
    // the glows of the static colour field too
    for (const f of T.getTheme(id).tokens.field) if (f.color !== "accent") assert.ok(!isViolet(f.color), `${id}: field glow ${f.color}`);
    assert.ok(!isViolet(T.getTheme(id).swatch[1]));
  }
  assert.equal(T.resolve("liquid-glass", "violet").vars["--cx-accent"].toUpperCase(), "#86C5E0", "a saved violet accent shows Sea Glass on glass");
  assert.equal(T.effectiveAccent("liquid-glass", "nope").toUpperCase(), "#86C5E0");
});

test("accent from the cover applies to the glass presets only; the other presets keep the picked or own accent", () => {
  const art = "#2aa198";
  for (const id of GLASS) {
    assert.notEqual(T.resolve(id, "sea-glass", { art }).vars["--tunely-accent"], T.resolve(id, "sea-glass").vars["--tunely-accent"], id);
    assert.equal(T.usesArtwork(id), true);
  }
  for (const id of ["tunely-night", "graphite-oled", "walnut", "aluminium", "vanilla"]) {
    assert.deepEqual(T.resolve(id, "cyan", { art }).vars, T.resolve(id, "cyan").vars, id);
    assert.equal(T.usesArtwork(id), false, id);
  }
  // junk from the page is ignored
  for (const bad of ["red", "#12", null, 7, "javascript:1"]) assert.deepEqual(T.resolve("liquid-glass", "sea-glass", { art: bad }).vars, T.resolve("liquid-glass", "sea-glass").vars);
  // the mini-player is sent the same accent, clamped again in the main process
  assert.equal(T.miniTheme("liquid-glass", "#8b5cf6").vars["--cx-accent"].toUpperCase(), "#86C5E0");
  assert.equal(T.miniTheme("liquid-glass", T.effectiveAccent("liquid-glass", "sea-glass", { art })).vars["--cx-accent"], T.resolve("liquid-glass", "sea-glass", { art }).vars["--cx-accent"]);
});

test("the shell reads the cover itself (canvas, CORS), never sends it anywhere, and cross-fades the field", () => {
  const app = read("app", "lib", "js", "artwork-accent.js");
  assert.match(app, /crossOrigin = "anonymous"/);
  assert.match(app, /accentFromArtwork\(/);
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(app), "no network call besides loading the image");
  // sndcdn.com or a sub-domain, not any host that ends in those letters (#55 review; behaviour in shell-review55.test.js)
  assert.ok(app.includes(String.raw`/^https:\/\/([a-z0-9-]+\.)*sndcdn\.com\//`), "only SoundCloud's image host");
  const bg = read("plugins", "custombg.js");
  assert.ok(bg.includes('"opacity 800ms cubic-bezier(0.2, 0.8, 0.2, 1)"'), "the field cross-fades over 800 ms");
});

// ---- geometry and motion tokens ----
test("glass geometry: concentric radii, the spacing scale and one 240 ms motion curve are tokens", () => {
  const v = T.resolve("liquid-glass", "sea-glass").vars;
  assert.equal(v["--cx-r-window"], "26px");
  assert.equal(v["--cx-r-pane"], "22px");
  assert.equal(v["--cx-r-control"], "14px");
  assert.equal(v["--cx-r-chip"], "8px");
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => v["--cx-s-" + i]), ["4px", "8px", "12px", "16px", "20px", "28px"]);
  assert.equal(v["--cx-dur"], "240ms");
  assert.equal(v["--cx-ease"], "cubic-bezier(0.2, 0.8, 0.2, 1)");
  assert.equal(v["--cx-field-dur"], "800ms");
  // every preset gets the same names, so the stylesheets have one code path
  for (const t of T.THEMES) for (const k of ["--cx-r-window", "--cx-r-pane", "--cx-r-control", "--cx-r-chip", "--cx-s-1", "--cx-s-6", "--cx-dur", "--cx-ease", "--cx-hero-scrim", "--cx-error"]) {
    assert.ok(T.resolve(t.id, "sea-glass").vars[k], `${t.id}: ${k}`);
  }
});
