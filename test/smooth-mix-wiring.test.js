// Smooth Mix outside the page: setting (default OFF), settings markup, core script tag, the startup injection order
// (planner + flag BEFORE plugins/audiofx.js) and the live toggle path.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("setting smoothmix defaults to OFF and is persisted", () => {
  const s = read("app", "lib", "js", "settings.js");
  assert.match(s, /smoothmix: dbResolve\("settings\.smoothmix", false\)/);
  assert.match(s, /dbSetItem\("settings\.smoothmix", settings\.smoothmix\)/);
});

test("settings panel has the Smooth Mix toggle; core/smooth-mix.js loads before the shell scripts that use it", () => {
  const html = read("app", "index.html");
  assert.match(html, /<div class="name">Smooth Mix<\/div>/);
  assert.match(html, /<input name="smoothmix" type="checkbox">/);
  assert.ok(html.indexOf('src="../core/smooth-mix.js"') > 0);
  assert.ok(html.indexOf('src="../core/smooth-mix.js"') < html.indexOf('src="lib/js/startup.js"'));
});

test("startup injects the planner with the saved flag before the Audio FX plugin", () => {
  const s = read("app", "lib", "js", "startup.js");
  const lib = s.indexOf('pageLibScript(settings.smoothmix === true)');
  const plug = s.indexOf('addscript("plugins/audiofx.js")');
  assert.ok(lib > 0 && plug > lib, "planner first");
});

test("the toggle tells a live page (off restores unity through smooth.setEnabled)", () => {
  const ui = read("app", "lib", "js", "ui.js");
  assert.match(ui, /this\.name == "smoothmix"/);
  assert.match(ui, /__tunelyAudioFx\.smooth\.setEnabled\(\$\{on\}\)/);
});

test("fade-only: the plugin never creates a media element or clicks SoundCloud's next button", () => {
  const p = read("plugins", "audiofx.js");
  const block = p.slice(p.indexOf("// ---- Smooth Mix"), p.indexOf("window.__tunelyAudioFx = {"));
  assert.ok(block.length > 500);
  for (const bad of [/new Audio\(/, /createElement\(["']audio/, /playControls__next/, /\.click\(/, /fetch\(/, /XMLHttpRequest/]) {
    assert.doesNotMatch(block, bad);
  }
});
