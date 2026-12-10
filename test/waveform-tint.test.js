// SoundCloud draws its waveforms on canvases: the played part in its own orange, the rest white, the time labels on
// black. core/waveform-tint.js turns "the colours we want instead" into one SVG colour matrix, and core/themes.js
// turns that into a CSS rule for the two bar / label canvases (never the comment-avatar canvas). Pure maths: the
// rendered result is checked in test/e2e/sidebar.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../core/waveform-tint");
const T = require("../core/themes");

const hex = (h) => [0, 2, 4].map((i) => parseInt(h.slice(1).slice(i, i + 2), 16));
const near = (got, want, tol, msg) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= tol, `${msg}: got rgb(${got.map(Math.round)}), want rgb(${want})`));
const ORANGE = W.SOURCE.played;

test("matrix: SoundCloud's orange becomes the accent; white, black and greys stay exactly as they are", () => {
  for (const accent of ["#86C5E0", "#175872", "#57DBA6", "#fb7185", "#a3e635", "#000000", "#ffffff"]) {
    const m = W.tintMatrix({ played: accent });
    assert.equal(m.length, 20, "a 4x5 feColorMatrix");
    near(W.applyMatrix(m, ORANGE), hex(accent), 0.6, accent + " from orange");
    near(W.applyMatrix(m, [255, 255, 255]), [255, 255, 255], 0.01, "white");
    near(W.applyMatrix(m, [0, 0, 0]), [0, 0, 0], 0.01, "black");
    near(W.applyMatrix(m, [153, 153, 153]), [153, 153, 153], 0.01, "grey");
    assert.deepEqual(m.slice(15), [0, 0, 0, 1, 0], "alpha is untouched (bars keep SoundCloud's 75%)");
    for (const v of m) assert.ok(Number.isFinite(v));
  }
  // the played bars are a gradient of oranges (green 61..73): each end lands close to the accent
  const m = W.tintMatrix({ played: "#86C5E0" });
  for (const g of [61, 73]) near(W.applyMatrix(m, [255, g, 0]), hex("#86C5E0"), 9, "gradient end " + g);
});

test("matrix: on a light preset the white bars become ink and the black label boxes become paper", () => {
  const m = W.tintMatrix({ played: "#175872", unplayed: "#0B1417", label: "#FFFFFF" });
  near(W.applyMatrix(m, ORANGE), hex("#175872"), 0.6, "played");
  near(W.applyMatrix(m, [255, 255, 255]), hex("#0B1417"), 0.6, "unplayed");
  near(W.applyMatrix(m, [0, 0, 0]), [255, 255, 255], 0.6, "label box");
  // SoundCloud's second bar shade (230) stays between ink and paper, on the ink side
  const shade = W.applyMatrix(m, [230, 230, 230]);
  assert.ok(shade[0] > 11 && shade[0] < 60, "rgb(" + shade.map(Math.round) + ")");
});

test("matrix: invalid input gives no matrix, and no filter", () => {
  for (const bad of [undefined, null, "", "blue", "#fff", "#12345g", 42, {}, "rgb(1,2,3)", "#1234567"]) {
    assert.equal(W.tintMatrix({ played: bad }), null, String(bad));
    assert.equal(W.filterCss({ played: bad }), "", String(bad));
  }
  assert.equal(W.tintMatrix(), null);
  assert.equal(W.tintMatrix({ played: "#86C5E0", unplayed: "nope" }), null, "one bad colour: nothing is half applied");
  assert.equal(W.filterCss({ played: "#86C5E0", label: "#ggg" }), "");
});

test("filter CSS: a data-URL SVG filter on the bar and label canvases only, never the comment avatars", () => {
  const css = W.filterCss({ played: "#86C5E0" });
  assert.ok(css.startsWith(".waveform__layer > canvas:not(.waveformCommentsNode){filter:url(\"data:image/svg+xml,"), css.slice(0, 90));
  assert.match(css, /#[\w-]+"\) !important;\}$/, "ends in the filter's fragment id");
  assert.equal((css.match(/\{/g) || []).length, 1, "one rule");
  assert.ok(!/canvas\s*\{|canvas,/.test(css), "no selector that would catch every canvas");
  // the SVG inside: one sRGB feColorMatrix carrying exactly the matrix
  const svg = decodeURIComponent(/data:image\/svg\+xml,([^#"]+)#/.exec(css)[1]);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"><filter id="([\w-]+)" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="[-\d. ]+"\/><\/filter><\/svg>$/);
  const values = /values="([^"]+)"/.exec(svg)[1].split(" ").map(Number);
  assert.equal(values.length, 20);
  near(W.applyMatrix(values, ORANGE), hex("#86C5E0"), 1, "the written matrix (rounded)");
  assert.ok(!/[<>"'\s]/.test(/data:image\/svg\+xml,([^#"]+)#/.exec(css)[1]), "the SVG is percent-encoded");
});

test("themes: every BetterMusicMac preset tints the waveform with its own colour; Vanilla and third-party themes do not", () => {
  for (const t of T.THEMES) {
    const css = T.waveformCss(t.id, T.DEFAULT_ACCENT);
    if (!t.tokens) { assert.equal(css, "", t.id); continue; }
    // dark presets: the position colour (the accent unless the preset names another); light presets: the text-grade accent
    const want = T.resolve(t.id, T.DEFAULT_ACCENT).vars[t.tokens.adaptive ? "--cx-waveform" : t.tokens.scheme === "light" ? "--cx-accent-ink" : "--cx-progress"];
    const m = /values="([^"]+)"/.exec(decodeURIComponent(css))[1].split(" ").map(Number);
    near(W.applyMatrix(m, ORANGE), hex(want), 1, t.id);
    const white = W.applyMatrix(m, [255, 255, 255]), black = W.applyMatrix(m, [0, 0, 0]);
    if (t.tokens.scheme === "light" && !t.tokens.adaptive) {
      // SoundCloud is told to paint its dark look, so its bars are white: on a light preset they become a softened text
      // colour (dark on the light surface, but lighter than the text, so the played part stands out as the darker one)
      const text = hex(t.tokens.text), raise = hex(t.tokens.raise), L = T.color.luminance;
      assert.ok(L(white) > L(text) + 0.05 && L(white) < L(raise) - 0.4, `${t.id} unplayed rgb(${white.map(Math.round)})`);
      near(black, raise, 1, t.id + " label box");
      assert.ok(T.color.contrast(black, white) >= 4.5, t.id + ": time label on its box");
      const apart = Math.hypot(...hex(want).map((v, i) => v - white[i]));
      assert.ok(apart >= 60, `${t.id}: played ${want} and unplayed rgb(${white.map(Math.round)}) are ${apart.toFixed(0)} apart`);
    } else {
      near(white, [255, 255, 255], 0.2, t.id + " unplayed");
      near(black, [0, 0, 0], 0.2, t.id + " label box");
    }
  }
});

test("themes: the tint follows the accent, including the one taken from the cover art", () => {
  const picked = (css) => /values="([^"]+)"/.exec(decodeURIComponent(css))[1];
  const sea = T.waveformCss("liquid-glass", "sea-glass"), rose = T.waveformCss("liquid-glass", "rose");
  assert.notEqual(picked(sea), picked(rose), "another picked accent, another matrix");
  const art = T.waveformCss("liquid-glass", "sea-glass", { art: "#3fae6a" });
  assert.notEqual(picked(art), picked(sea), "the cover's accent leads on glass");
  const wantArt = T.resolve("liquid-glass", "sea-glass", { art: "#3fae6a" }).vars["--cx-progress"];
  near(W.applyMatrix(picked(art).split(" ").map(Number), ORANGE), hex(wantArt), 1, "cover accent");
  // presets with their own accent ignore both
  assert.equal(T.waveformCss("walnut", "rose", { art: "#3fae6a" }), T.waveformCss("walnut", "sea-glass"));
  // an accent that is not a colour: no rule, the waveform stays SoundCloud's
  assert.equal(T.waveformCss("nope-theme", "nope-accent").length > 0, true, "unknown ids fall back to the defaults, as everywhere");
});
