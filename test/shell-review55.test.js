// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Two shell fixes from the #55 cross-family review (P2), each run on the real shell file in a vm.
//  1. The cover reader (app/lib/js/artwork-accent.js) took any host ending in "sndcdn.com" as SoundCloud's image CDN:
//     https://evilsndcdn.com/... was loaded (the shell's CSP happened to stop it). It now uses the same host rule as
//     the mini-player: https://sndcdn.com or a sub-domain of it.
//  2. A saved Cover theme ignored the Mac's light appearance at start-up: core/themes.js startTheme() picks Cover
//     Light, but settings.js only used that pick for "follow the system", which Cover never is. Cover now starts as
//     the variant for the current appearance (the system-change listener already switched it later on).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const T = require("../core/themes");
const tick = () => new Promise((r) => setImmediate(r));

function coverReader() {
  const images = [], applied = [];
  function Image() { const img = { set src(v) { img._src = v; images.push(img); } }; return img; }
  const ctx = {
    Image, console,
    settings: { theme: "liquid-glass", accent: "sea-glass", artaccent: true },
    tunelyThemes: T,
    tunelyRequire: (id) => require(path.join(ROOT, "core", path.basename(id))),
    applyArtAccent: (hex) => { applied.push(hex); },
    setTimeout: () => 0, clearTimeout() {},
    window: { addEventListener() {} },
    document: { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4) }) }) }) },
  };
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "artwork-accent.js") + "\n;globalThis.__art = tunelyArtwork;", ctx);
  return { art: ctx.__art, images, applied };
}

test("cover reader: only SoundCloud's image CDN is read; look-alike hosts are not even requested", async () => {
  for (const url of ["https://i1.sndcdn.com/artworks-abc-t500x500.jpg", "https://sndcdn.com/artworks-abc-t500x500.jpg"]) {
    const r = coverReader();
    r.art.onCover(url); await tick(); // the read waits for the image, which this fake never loads
    assert.equal(r.images.length, 1, url + " is read");
    assert.match(r.images[0]._src, /-t120x120\.jpg$/);
  }
  for (const url of ["https://evilsndcdn.com/artworks-abc-t500x500.jpg", "https://i1.evilsndcdn.com/a-t500x500.jpg", "https://i1.sndcdn.com.evil.example/a-t500x500.jpg",
    "https://evil.example@i1.sndcdn.com/a-t500x500.jpg", "http://i1.sndcdn.com/a-t500x500.jpg", "https://evil.example/?u=https://i1.sndcdn.com/a.jpg"]) {
    const r = coverReader();
    r.art.onCover("https://i1.sndcdn.com/artworks-ok-t500x500.jpg"); await tick(); // a real cover first
    assert.equal(r.images.length, 1);
    r.art.onCover(url); await tick(); // not awaited: a wrongly started read would wait for an image that never loads
    assert.equal(r.images.length, 1, url + " must not be requested");
    assert.deepEqual(r.applied, [null], url + ": the accent goes back to the picked one");
  }
});

test("the cover reader and the mini-player use the same image-host rule", () => {
  const art = /const HOST = (\/.*\/[a-z]*);/.exec(read("app", "lib", "js", "artwork-accent.js"));
  const mini = /(\/\^https:\\\/\\\/\(\[a-z0-9-\]\+\\\.\)\*sndcdn\\\.com\\\/\/[a-z]*)/.exec(read("src", "mini", "mini.js"));
  assert.ok(art && mini, "both rules found");
  assert.equal(art[1].replace(/i$/, ""), mini[1].replace(/i$/, ""));
});

/** The shell's real settings loader over a fake localStorage (as test/glass-identity.test.js does). */
function loadSettings(store, prefersDark) {
  const ctx = {
    console, tunelyRequire: () => T,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    matchMedia: (q) => ({ matches: /dark/.test(q) ? prefersDark : !prefersDark }),
  };
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "LSDB.js") + "\n" + read("app", "lib", "js", "settings.js") + "\n;globalThis.__s = settings;", ctx);
  return ctx.__s;
}

test("a saved Cover theme starts in the variant for the Mac's appearance; other saved themes are kept as they are", () => {
  let store = { "settings.theme": "cover", "settings.themeauto": "false" };
  let s = loadSettings(store, false);
  assert.equal(s.theme, "cover-light", "light Mac: Cover Light from the first frame");
  assert.equal(s.themeauto, false, "still a picked theme, not 'follow the system'");
  assert.equal(store["settings.theme"], "cover-light");
  s = loadSettings(store, true);
  assert.equal(s.theme, "cover", "dark Mac again: Cover");
  store = { "settings.theme": "graphite", "settings.themeauto": "false" };
  assert.equal(loadSettings(store, false).theme, "graphite", "a fixed non-Cover theme does not follow the system");
  store = { "settings.theme": "liquid-glass", "settings.themeauto": "true" };
  assert.equal(loadSettings(store, false).theme, "liquid-glass-light", "follow the system still follows");
});
