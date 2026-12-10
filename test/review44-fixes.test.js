// Findings F1-F3 of the independent review of the sidebar change (F4 is an e2e case, test/e2e/lyrics-options.test.js).
// F1: after a theme apply that ran while a cover accent was active, switching the cover accent off left the
//     SoundCloud page and its waveform on the stale cover accent while the shell went back to the picked one.
// F2: an `online` event while the last cover read was still in flight was ignored.
// F3: the lyrics view's cutout for the player bar was not measured again when the sidebar or the preset changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createThemeCss, createThemeSync } = require("../core/theme-css");
const T = require("../core/themes");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const tick = () => new Promise((r) => setImmediate(r));

/** A page that remembers what CSS is inserted, in order, and which holder inserted it. */
function fakePage() {
  let n = 0;
  const live = new Map();
  const view = (who) => ({ insertCSS: async (css) => { const k = "k" + ++n; live.set(k, { css, who }); return k; }, removeInsertedCSS: async (k) => { live.delete(k); } });
  return { view, css: () => [...live.values()].map((x) => x.css), by: (who) => [...live.values()].filter((x) => x.who === who).map((x) => x.css) };
}
const accentIn = (list) => { let a = null; for (const css of list) { const m = /--tunely-accent:(#[0-9a-f]{6})/i.exec(css); if (m) a = m[1]; } return a; };
const waveIn = (list) => { const w = list.filter((c) => c.startsWith(".waveform__layer")); return w[w.length - 1] || null; };

function makeSync() {
  const page = fakePage();
  const state = { theme: "liquid-glass", accent: "sea-glass", shell: null };
  const sync = createThemeSync({
    themeCss: createThemeCss(page.view("theme")), artCss: createThemeCss(page.view("art")),
    readSheets: async () => ["/* base */", "/* preset */"],
    tokensCss: (art) => [T.themeVarsCss(state.theme, state.accent, art ? { art } : undefined), T.waveformCss(state.theme, state.accent, art ? { art } : undefined)].filter(Boolean),
    paintShell: (art) => { state.shell = T.effectiveAccent(state.theme, state.accent, art ? { art } : undefined); },
  });
  return { page, state, sync };
}
const ART = "#3fae6a";
const artAccent = T.effectiveAccent("liquid-glass", "sea-glass", { art: ART });
const picked = T.effectiveAccent("liquid-glass", "sea-glass");

test("F1: applyTheme -> cover -> another applyTheme -> cover accent off: the page and the shell agree on the picked accent", async () => {
  const { page, state, sync } = makeSync();
  assert.notEqual(artAccent.toLowerCase(), picked.toLowerCase(), "the cover really changes the accent");
  await sync.applyTheme();
  await sync.setArt(ART);
  assert.equal(accentIn(page.css()), artAccent);
  await sync.applyTheme(); // the sidebar switch, an accent change, a preset change: any re-apply while the cover is active
  assert.equal(accentIn(page.css()), artAccent, "the cover's accent is still shown after the re-apply");
  assert.equal(state.shell, artAccent);
  await sync.setArt(null); // "Accent from cover art" off, or the next cover is grey / rejected / failed to load
  assert.equal(state.shell, picked, "the shell is back on the picked accent");
  assert.equal(accentIn(page.css()), picked, "and so is the SoundCloud page");
  assert.equal(waveIn(page.css()), T.waveformCss("liquid-glass", "sea-glass"), "and its waveform");
  assert.ok(!page.css().some((c) => c.toLowerCase().includes(artAccent.toLowerCase())), "nothing of the cover's accent is left in the page");
});

test("F1: the theme's own rules always carry the picked accent; only the cover's rule carries the cover accent", async () => {
  const { page, sync } = makeSync();
  await sync.setArt(ART);
  await sync.applyTheme();
  assert.equal(accentIn(page.by("theme")), picked, "the theme sheet is resolved without the cover");
  assert.equal(accentIn(page.by("art")), artAccent, "the cover's rule comes after it and wins");
  assert.equal(accentIn(page.css()), artAccent);
  // a cover that arrives while the stylesheets are being read still ends up on the page (the earlier fix holds)
  const { page: p2, state: s2, sync: y2 } = makeSync();
  const themed = y2.applyTheme();
  await y2.setArt(ART);
  await themed;
  assert.equal(accentIn(p2.css()), artAccent);
  assert.equal(s2.shell, artAccent);
});

test("F1: startup.js resolves the page's tokens for the accent it is handed, not for whatever cover is current", () => {
  const startup = read("app", "lib", "js", "startup.js");
  const m = /tokensCss:\s*\(art\)\s*=>\s*\{?([\s\S]*?)\n\s*paintShell/.exec(startup);
  assert.ok(m, "tokensCss takes the cover accent as its argument");
  assert.ok(!/artOpts\(\)/.test(m[1]), "tokensCss still reads the current cover instead of its argument");
  assert.match(m[1], /optionsForArt\(art\)/);
  const helper = /const optionsForArt = \(art\) =>([\s\S]*?);/.exec(startup)[1];
  assert.ok(!helper.includes("artAccent"), "the helper must also resolve its argument, not the current cover");
  assert.match(helper, /settings\.artaccent !== false/);
  assert.match(read("core", "theme-css.js"), /themeCss\.apply\(tokensCss\(null\)\.concat\(sheets\)\)/);
});

// ---- F2: the cover reader, run for real with a fake Image and fake timers ----
function coverEnv() {
  const images = [], timers = [], applied = [], listeners = {};
  let pixels = null;
  function Image() { const img = { set src(v) { img._src = v; images.push(img); } }; return img; }
  const ctx = {
    Image, console,
    settings: { theme: "liquid-glass", accent: "sea-glass", artaccent: true },
    tunelyThemes: T,
    tunelyRequire: (id) => require(path.join(ROOT, "core", path.basename(id))),
    applyArtAccent: (hex) => { applied.push(hex); },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = () => {}; },
    window: { addEventListener: (name, fn) => { listeners[name] = fn; } },
    document: { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: pixels }) }) }) },
  };
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "artwork-accent.js") + "\n;globalThis.__art = tunelyArtwork;", ctx);
  const green = new Uint8ClampedArray(24 * 24 * 4); for (let i = 0; i < green.length; i += 4) { green[i] = 40; green[i + 1] = 170; green[i + 2] = 90; green[i + 3] = 255; }
  return { art: ctx.__art, images, timers, applied, listeners, ok: (img) => { pixels = green; img.onload(); }, fail: (img) => img.onerror(),
    runTimer: (i) => { const t = timers[i]; const fn = t.fn; t.fn = () => {}; fn(); } };
}
const COVER = "https://i1.sndcdn.com/artworks-abc-t500x500.jpg";

test("F2: coming back online while the last read is in flight grants a fresh round if that read then fails", async () => {
  const e = coverEnv();
  e.art.onCover(COVER); await tick();
  e.fail(e.images[0]); await tick(); await tick(); e.runTimer(0); await tick();
  e.fail(e.images[1]); await tick(); await tick(); e.runTimer(1); await tick();
  assert.equal(e.images.length, 3, "the third and last read is in flight");
  e.listeners.online(); await tick();
  assert.equal(e.images.length, 3, "no second read while one is in flight");
  e.fail(e.images[2]); await tick(); await tick();
  assert.equal(e.timers.length, 3, "the failed read is given a fresh round: a retry is scheduled");
  e.runTimer(2); await tick();
  assert.equal(e.images.length, 4, "and the cover is read again");
  e.ok(e.images[3]); await tick(); await tick();
  assert.match(String(e.applied[e.applied.length - 1]), /^#[0-9a-f]{6}$/i);
  // the fresh round is bounded like the first, and is granted once per online event
  const f = coverEnv();
  f.art.onCover(COVER); await tick();
  f.fail(f.images[0]); await tick(); await tick(); f.runTimer(0); await tick();
  f.fail(f.images[1]); await tick(); await tick(); f.runTimer(1); await tick();
  f.listeners.online(); await tick();
  for (let i = 2; i < 5; i++) { f.fail(f.images[i]); await tick(); await tick(); if (f.timers[i]) f.runTimer(i); await tick(); }
  assert.equal(f.images.length, 5, "three more reads at most, then it stops");
  assert.equal(f.timers.length, 4);
});

test("F2: an online event during a read that then succeeds changes nothing", async () => {
  const e = coverEnv();
  e.art.onCover(COVER); await tick();
  e.listeners.online(); await tick();
  e.ok(e.images[0]); await tick(); await tick();
  assert.equal(e.images.length, 1);
  assert.equal(e.timers.length, 0);
});

// ---- F3: layout only; the lyrics view measures the player bar again when the window's layout changes ----
test("F3: the lyrics view re-measures its player-bar cutout when the sidebar or the preset changes, and only while it is open", () => {
  const lyrics = read("app", "lib", "js", "lyrics.js");
  assert.match(lyrics, /function layoutChanged\(\)\s*\{[^}]*if \(!open\) return;[^}]*fitAroundBar\(\)/, "a layout hook that re-runs fitAroundBar() while the view is open");
  assert.match(lyrics, /window\.lyricsLayoutChanged = layoutChanged;/);
  const startup = read("app", "lib", "js", "startup.js");
  const shell = /function applyShellTheme\(\)\s*\{([\s\S]*?)\n\}/.exec(startup);
  assert.ok(shell);
  assert.match(shell[1], /lyricsLayoutChanged\(\)/, "every shell repaint (preset, sidebar switch) tells the lyrics view");
  assert.ok(shell[1].indexOf("tunelySidebar.apply(") < shell[1].indexOf("lyricsLayoutChanged()"), "after the sidebar has been laid out");
  // and once more when the page has its new stylesheets (the bar's own box changes with the preset)
  const apply = /async function applyTheme\(\)\s*\{([\s\S]*?)\n\}/.exec(startup);
  assert.ok(apply[1].indexOf("themeSync.applyTheme()") < apply[1].indexOf("lyricsLayoutChanged()"));
});

test("F3: the hook itself, run from the real lyrics.js source: closed = no measurement, open = now and once the page has laid out", () => {
  const src = read("app", "lib", "js", "lyrics.js");
  const m = /function layoutChanged\(\)\s*\{[\s\S]*?\n  \}/.exec(src);
  assert.ok(m, "layoutChanged is a function of the lyrics module");
  let fits = 0;
  const later = [];
  const ctx = { open: false, fitAroundBar: () => { fits++; }, setTimeout: (fn) => { later.push(fn); } };
  vm.createContext(ctx);
  vm.runInContext(m[0] + "\n;globalThis.__hook = layoutChanged;", ctx);
  ctx.__hook();
  assert.equal(fits, 0, "closed: nothing is measured");
  assert.equal(later.length, 0);
  ctx.open = true;
  ctx.__hook();
  assert.equal(fits, 1);
  assert.equal(later.length, 1, "measured again after the page has laid out");
  later[0]();
  assert.equal(fits, 2);
  ctx.open = false; // closed in the meantime: the late measurement is dropped
  ctx.__hook(); ctx.open = true; ctx.__hook(); ctx.open = false; later[1]();
  assert.equal(fits, 3);
  assert.ok(!/shouldFetch|fetch|cancel|lookup|request/i.test(m[0]), "layout only: the hook touches nothing of the lyrics lookup");
});
