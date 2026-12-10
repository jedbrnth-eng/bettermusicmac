// The theme picker's cards: each one is a small, honest picture of its preset, drawn from the preset's own resolved
// tokens (page, sidebar strip, two lines of text in the preset's own type, the accent bar), in groups.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../core/themes");
const P = require("../core/theme-preview");

const read = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8");

test("preview model: every BetterMusicMac preset is drawn from its own resolved tokens", () => {
  for (const t of T.THEMES.filter((x) => x.tokens)) {
    const r = T.resolve(t.id, T.DEFAULT_ACCENT), m = P.previewModel(t, r);
    assert.equal(m.page, r.vars["--cx-bg"], t.id);
    assert.equal(m.side, r.glass ? r.vars["--cx-glass"] : r.vars["--cx-raise"], t.id);
    assert.equal(m.text, r.vars["--cx-text"]);
    assert.equal(m.muted, r.vars["--cx-muted"]);
    assert.equal(m.accent, r.vars["--cx-accent"]);
    assert.equal(m.progress, r.vars["--cx-progress"]);
    assert.equal(m.line, r.vars["--cx-line"]);
    assert.equal(m.radius, r.vars["--cx-r-chip"]);
    assert.equal(m.font, r.vars["--cx-font-ui"]);
    assert.equal(m.look, r.look);
    assert.equal(m.own, true);
  }
});

test("preview model: the looks differ where the themes differ", () => {
  const m = (id) => P.previewModel(T.getTheme(id), T.resolve(id, T.DEFAULT_ACCENT));
  // TTY: square, monospace, lowercase sample, inverse-video selection, and its own accent whatever is picked
  const tty = m("tty");
  assert.equal(tty.radius, "0px");
  assert.match(tty.font, /monospace$/);
  assert.equal(tty.sample, "aa");
  assert.equal(tty.selected, "#4BE37C");
  assert.equal(m("tty-amber").accent.toUpperCase(), "#F2C14E");
  // Graphite: no glow; OLED really is black
  const g = m("graphite");
  assert.equal(g.sample, "Aa");
  assert.deepEqual(g.glows, []);
  assert.equal(m("graphite-oled").page, "#000000");
  // glass: its colour field shows behind the pane
  assert.ok(m("liquid-glass").glows.length >= 1);
  for (const glow of m("liquid-glass").glows) assert.match(glow, /^rgba\(/);
  // the picked accent shows on the presets that follow it, and only there
  const lime = P.previewModel(T.getTheme("graphite"), T.resolve("graphite", "lime"));
  assert.equal(lime.accent, "#a3e635");
  assert.equal(P.previewModel(T.getTheme("tty"), T.resolve("tty", "lime")).accent, "#4BE37C");
});

test("preview model: presets that only restyle SoundCloud's page say so instead of borrowing the app's look", () => {
  for (const id of ["vanilla", "darkcloud"]) {
    const t = T.getTheme(id), m = P.previewModel(t, T.resolve(id, T.DEFAULT_ACCENT));
    assert.equal(m.own, false, id);
    assert.equal(m.page, t.swatch[0], id + ": its card shows its own page colour, not the default preset's");
    assert.equal(m.accent, t.swatch[1]);
    assert.match(m.note, /SoundCloud's page/);
  }
  assert.equal(P.previewModel(T.getTheme("graphite"), T.resolve("graphite", T.DEFAULT_ACCENT)).note, "");
});

test("groups: Dark, Light, then the page-only themes; every preset is in exactly one, new presets lead the dark group", () => {
  const groups = P.groups(T.THEMES);
  assert.deepEqual(groups.map((g) => g.title), ["Adaptive", "Dark", "Light", "SoundCloud's page only"]);
  const ids = groups.flatMap((g) => g.themes.map((t) => t.id));
  assert.deepEqual([...ids].sort(), T.THEMES.filter(t => t.id !== "cover-light").map((t) => t.id).sort());
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(groups[0].themes.map(t => t.id), ["cover"]);
  const dark = groups[1].themes.map((t) => t.id);
  assert.deepEqual(dark.slice(0, 5), ["liquid-glass", "graphite", "graphite-oled", "tty", "tty-amber"], "the default, then the new presets");
  assert.deepEqual(groups[2].themes.map((t) => t.id), ["liquid-glass-light", "aluminium"]);
  assert.deepEqual(groups[3].themes.map((t) => t.id), ["vanilla", "darkcloud"]);
  for (const t of groups[1].themes) assert.equal(t.tokens.scheme, "dark");
});

test("the picker draws the cards from the model, marks the chosen one with an outline and a check, and uses no HTML strings", () => {
  const ui = read("app", "lib", "js", "ui.js");
  const fn = ui.slice(ui.indexOf("function renderThemeGrid"), ui.indexOf("renderThemeGrid();"));
  assert.match(fn, /previewModel\(/);
  assert.match(fn, /\.groups\(tunelyThemes\.THEMES\)/);
  assert.match(fn, /"aria-pressed"/);
  assert.match(fn, /themecheck/);
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(fn));
  assert.ok(!/themessnaps|\.png/.test(fn), "no stale screenshot thumbnails");
  const css = read("app", "lib", "css", "controls.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.themeitem\.active\s*\{[^}]*outline:\s*2px solid var\(--cx-accent\)/);
  assert.match(css, /\.themegroup\s*\{[^}]*font:\s*var\(--cx-type-caption\) var\(--uifont\)/);
  assert.match(read("app", "index.html"), /<script src="\.\.\/core\/theme-preview\.js"><\/script>/);
});
