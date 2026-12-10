// The accent taken from the cover and the theme's stylesheets reach the SoundCloud page on separate paths. Two things
// went wrong there (review of the glass identity change): a cover that finished loading while a theme was being read
// left the page on the old accent and the shell on the new one, and a cover that failed to load once was never tried
// again. core/theme-css.js createThemeSync orders the two paths; app/lib/js/artwork-accent.js retries, a bounded
// number of times.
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

/** A page that remembers what CSS is inserted, in order. */
function fakePage() {
  let n = 0;
  const live = new Map();
  return {
    view: { insertCSS: async (css) => { const k = "k" + ++n; live.set(k, css); return k; }, removeInsertedCSS: async (k) => { live.delete(k); } },
    css: () => [...live.values()],
  };
}
/** The accent the page ends up with: the last inserted rule that sets it wins, as in the cascade. */
const pageAccent = (page) => { let a = null; for (const css of page.css()) { const m = /--tunely-accent:(#[0-9a-f]{6})/i.exec(css); if (m) a = m[1]; } return a; };

function makeSync() {
  const page = fakePage();
  const state = { theme: "liquid-glass", accent: "sea-glass", shell: null, reads: [] };
  const sync = createThemeSync({
    themeCss: createThemeCss(page.view), artCss: createThemeCss(page.view),
    // stylesheet reads are slow and resolve when the test says so
    readSheets: () => new Promise((resolve) => state.reads.push(() => resolve(["/* base */", "/* preset */"]))),
    tokensCss: (art) => [T.themeVarsCss(state.theme, state.accent, art ? { art } : undefined), T.waveformCss(state.theme, state.accent, art ? { art } : undefined)].filter(Boolean),
    paintShell: (art) => { state.shell = T.effectiveAccent(state.theme, state.accent, art ? { art } : undefined); },
  });
  return { page, state, sync };
}
const ART = "#3fae6a";
const artAccent = T.effectiveAccent("liquid-glass", "sea-glass", { art: ART });

test("a cover that arrives while the theme's stylesheets are being read is not lost: page and shell end on the same accent", async () => {
  const { page, state, sync } = makeSync();
  assert.notEqual(artAccent.toLowerCase(), "#86c5e0", "the cover really changes the accent");
  const themed = sync.applyTheme();
  await tick();
  assert.equal(state.reads.length, 1, "the theme is waiting for its stylesheets");
  await sync.setArt(ART); // the cover finishes first
  assert.equal(state.shell, artAccent);
  state.reads.shift()(); // now the stylesheets arrive
  await themed;
  assert.equal(pageAccent(page), artAccent, "the SoundCloud page shows the cover's accent");
  assert.equal(state.shell, artAccent, "and so does the shell");
  assert.ok(page.css().includes("/* base */") && page.css().includes("/* preset */"));
  // and the waveform rule that is live last carries the same colour
  const waves = page.css().filter((c) => c.startsWith(".waveform__layer"));
  assert.equal(waves[waves.length - 1], T.waveformCss("liquid-glass", "sea-glass", { art: ART }));
});

test("the cover's accent going away during a theme swap is not lost either, and nothing is left behind", async () => {
  const { page, state, sync } = makeSync();
  const first = sync.applyTheme(); await tick(); state.reads.shift()(); await first;
  await sync.setArt(ART);
  assert.equal(pageAccent(page), artAccent);
  const again = sync.applyTheme(); await tick();
  await sync.setArt(null); // the track ended while the theme was being read
  state.reads.shift()(); await again;
  assert.equal(pageAccent(page), "#86C5E0");
  assert.equal(state.shell, "#86C5E0");
  assert.equal(page.css().filter((c) => /--tunely-accent/.test(c)).length, 1, "one token rule: the cover's rule was removed");
});

test("two theme swaps in a row: only the newer one is inserted, whichever read finishes first", async () => {
  const { page, state, sync } = makeSync();
  const a = sync.applyTheme(); await tick();
  state.theme = "liquid-glass-light";
  const b = sync.applyTheme(); await tick();
  assert.equal(state.reads.length, 2);
  state.reads[1](); await b;       // the newer read lands first
  state.reads[0](); await a;       // the older one must not overwrite it
  assert.equal(page.css().filter((c) => /color-scheme:/.test(c)).length, 1);
  assert.match(page.css().find((c) => /color-scheme:/.test(c)), /color-scheme:light;/);
  assert.equal(page.css().filter((c) => c === "/* base */").length, 1, "no duplicate stylesheets");
});

test("setArt with the same colour does nothing; a failed stylesheet read leaves the page as it was", async () => {
  const page = fakePage();
  let paints = 0, fail = false;
  const sync = createThemeSync({ themeCss: createThemeCss(page.view), artCss: createThemeCss(page.view),
    readSheets: async () => { if (fail) throw new Error("asset unavailable"); return ["/* base */"]; },
    tokensCss: (art) => ["html{--tunely-accent:" + (art || "#86C5E0") + ";}"], paintShell: () => { paints++; } });
  await sync.applyTheme();
  const before = paints;
  await sync.setArt(null);
  assert.equal(paints, before);
  fail = true;
  await sync.applyTheme(); // must not throw
  assert.ok(page.css().includes("/* base */"));
  assert.equal(sync.art, null);
});

test("startup.js applies themes through the shared sync, and nothing clears the cover's rule blindly any more", () => {
  const startup = read("app", "lib", "js", "startup.js");
  assert.match(startup, /createThemeSync\(/);
  assert.ok(!/artCss\.apply\(\[\]\)/.test(startup), "the unconditional removal of the cover's tokens is gone");
  assert.match(startup, /tunelyThemes\.waveformCss\(/, "the waveform rule is sent with the tokens");
});

// ---- the cover reader (app/lib/js/artwork-accent.js), run for real with a fake Image and fake timers ----
function coverEnv() {
  const images = [], timers = [], applied = [], listeners = {};
  let pixels = null; // what a successful read draws: RGBA bytes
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

test("cover reader: a failed read is retried after a delay, and the retry's colour is applied", async () => {
  const e = coverEnv();
  const p = e.art.onCover(COVER); await tick();
  assert.equal(e.images.length, 1);
  assert.equal(e.images[0]._src, "https://i1.sndcdn.com/artworks-abc-t120x120.jpg");
  e.fail(e.images[0]); await p; await tick();
  assert.deepEqual(e.applied, [null], "no accent from this cover yet");
  assert.equal(e.timers.length, 1, "one retry is scheduled");
  assert.ok(e.timers[0].ms >= 2000, "not immediately: " + e.timers[0].ms);
  e.runTimer(0); await tick();
  assert.equal(e.images.length, 2, "the cover is read again");
  e.ok(e.images[1]); await tick(); await tick();
  assert.match(String(e.applied[e.applied.length - 1]), /^#[0-9a-f]{6}$/i, "the cover's accent arrives after the retry");
});

test("cover reader: retries are bounded; a cover that never loads is given up on, with longer waits in between", async () => {
  const e = coverEnv();
  e.art.onCover(COVER); await tick();
  e.fail(e.images[0]); await tick(); await tick();
  assert.equal(e.timers.length, 1); e.runTimer(0); await tick();
  e.fail(e.images[1]); await tick(); await tick();
  assert.equal(e.timers.length, 2); e.runTimer(1); await tick();
  e.fail(e.images[2]); await tick(); await tick();
  assert.equal(e.images.length, 3, "three reads in all, then it stops");
  const waits = e.timers.map((t) => t.ms);
  assert.equal(waits.length, 2);
  assert.ok(waits[1] > waits[0], "the second wait is longer: " + waits);
  // asking again for the same cover does not start over
  await e.art.onCover(COVER); await e.art.refresh(); await tick();
  assert.equal(e.images.length, 3);
});

test("cover reader: no second read while one is in flight or after one succeeded; a new cover or coming back online starts fresh", async () => {
  const e = coverEnv();
  e.art.onCover(COVER); await tick();
  e.art.onCover(COVER); e.art.refresh(); await tick();
  assert.equal(e.images.length, 1, "in flight: not read twice");
  e.ok(e.images[0]); await tick(); await tick();
  e.art.onCover(COVER); e.art.refresh(); await tick();
  assert.equal(e.images.length, 1, "read once, done");
  assert.equal(e.timers.length, 0, "nothing scheduled after a success");
  // a cover that failed three times is tried again when the connection comes back
  const other = "https://i1.sndcdn.com/artworks-xyz-t500x500.jpg";
  e.art.onCover(other); await tick();
  for (let i = 1; i <= 3; i++) { e.fail(e.images[i]); await tick(); await tick(); if (e.timers[i - 1]) e.runTimer(i - 1); await tick(); }
  assert.equal(e.images.length, 4);
  assert.equal(typeof e.listeners.online, "function", "listens for the connection coming back");
  e.listeners.online(); await tick();
  assert.equal(e.images.length, 5, "one fresh read when back online");
});

test("cover reader: a retry that is due after the track changed reads nothing", async () => {
  const e = coverEnv();
  e.art.onCover(COVER); await tick();
  e.fail(e.images[0]); await tick(); await tick();
  e.art.onCover(""); await tick(); // playback stopped: no cover
  e.runTimer(0); await tick();
  assert.equal(e.images.length, 1);
});

test("wording: the cover colour is described as it works (one small image from SoundCloud's image CDN, pixels read here)", () => {
  const html = read("app", "index.html");
  const row = /<div class="name">Accent from cover art<\/div>\s*<div class="description">([^<]+)</.exec(html);
  assert.ok(row, "the setting's description");
  assert.ok(!/nothing is sent anywhere/i.test(row[1]), row[1]);
  assert.match(row[1], /image/i);
  assert.match(row[1], /SoundCloud/);
  for (const f of [["README.md"], ["docs", "GUIDE.md"], ["CHANGELOG.md"], ["app", "lib", "js", "settings.js"], ["app", "lib", "js", "artwork-accent.js"]]) {
    for (const para of read(...f).split(/\n\s*\n|\n(?=[-#])/)) {
      if (/cover/i.test(para)) assert.ok(!/nothing is sent anywhere|nothing leaves the computer/i.test(para.replace(/\s+/g, " ")), f.join("/") + ": " + para.slice(0, 160));
    }
  }
});
