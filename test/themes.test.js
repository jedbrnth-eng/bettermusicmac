const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../core/themes");

test("every theme file exists on disk (case-sensitive)", () => {
  for (const t of T.THEMES) {
    if (!t.file) continue;
    assert.ok(fs.readdirSync(path.join(__dirname, "..", "themes")).includes(t.file), `missing themes/${t.file}`);
  }
});
test("ids unique; default exists", () => {
  const ids = T.THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(T.DEFAULT_THEME));
});
test("getTheme falls back to default", () => assert.equal(T.getTheme("nope").id, T.DEFAULT_THEME));
test("cycleTheme wraps both ways", () => {
  const last = T.THEMES[T.THEMES.length - 1].id;
  assert.equal(T.cycleTheme(last, 1), T.THEMES[0].id);
  assert.equal(T.cycleTheme(T.THEMES[0].id, -1), last);
  assert.equal(T.cycleTheme("bogus", 1), T.THEMES[0].id);
});
test("accentCss", () => assert.match(T.accentCss("cyan"), /--tunely-accent:#22d3ee/));
test("base stylesheets exist and only BetterMusicMac presets use the accent", () => {
  const files = fs.readdirSync(path.join(__dirname, "..", "themes"));
  for (const t of T.THEMES) if (t.base) assert.ok(files.includes(t.base), t.base);
  assert.ok(T.usesAccent("tunely-night"));
  assert.ok(!T.usesAccent("vanilla"));
  for (const t of T.THEMES) assert.equal(t.swatch.length, 2);
});

test("the remaining community theme keeps its upstream credit, source link and licence", () => {
  const { THEMES } = require("../core/themes");
  const by = Object.fromEntries(THEMES.map((t) => [t.id, t]));
  assert.equal(by.darkcloud.author, "MateusRosolem");
  assert.equal(by.darkcloud.url, "https://github.com/MateusRosolem");
  assert.equal(by.darkcloud.licence, "MIT");
  for (const t of THEMES) {
    assert.notEqual(t.author, "upstream");
    assert.notEqual(t.author, "AlirezaKJ", "AlirezaKJ is the app's author, not Darkcloud's");
    if (t.url) assert.match(t.url, /^https:\/\//);
  }
});
