const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createPageSetup } = require("../core/page-setup");

// The SoundCloud <webview> fires did-stop-loading many times for ONE page: a single in-page navigation
// (/discover -> /charts/top) fired it 6 more times in the live app, and a one-line Custom JS had run 7 times in one
// document. Per-page setup (plugins, theme, Custom CSS/JS, zoom) must run once per document, and Startup Fullscreen
// once per launch, or it fights a user who left fullscreen.

test("per-page setup runs once per document, however often loading stops", () => {
  const s = createPageSetup();
  assert.equal(s.takeDocument(), false, "nothing loaded yet");
  s.onDocument(); // dom-ready of the first page
  assert.equal(s.takeDocument(), true);
  for (let i = 0; i < 6; i++) assert.equal(s.takeDocument(), false, "same document: in-page navigations, sub-frames");
  s.onDocument(); // reload or a full navigation: a fresh document has none of our scripts or CSS
  assert.equal(s.takeDocument(), true);
  assert.equal(s.takeDocument(), false);
});

test("two dom-ready events before loading stops still mean one setup (the newest document)", () => {
  const s = createPageSetup();
  s.onDocument();
  s.onDocument();
  assert.equal(s.takeDocument(), true);
  assert.equal(s.takeDocument(), false);
});

test("once-per-launch steps run once, each key on its own", () => {
  const s = createPageSetup();
  assert.equal(s.oncePerLaunch("fullscreen"), true);
  assert.equal(s.oncePerLaunch("fullscreen"), false);
  s.onDocument();
  assert.equal(s.oncePerLaunch("fullscreen"), false, "a new page does not re-arm it");
  assert.equal(s.oncePerLaunch("mini"), true);
});

test("startup.js gates its per-page and once-per-launch work on the page-setup state", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "app", "lib", "js", "startup.js"), "utf8");
  assert.match(src, /webview\.addEventListener\("dom-ready",[^\n]*pageSetup\.onDocument\(\)/);
  assert.match(src, /if \(!pageSetup\.takeDocument\(\)\) return;/);
  assert.match(src, /settings\.startupfullscreen && pageSetup\.oncePerLaunch\("fullscreen"\)/);
  const html = fs.readFileSync(path.join(__dirname, "..", "app", "index.html"), "utf8");
  assert.ok(html.indexOf('src="../core/page-setup.js"') !== -1 && html.indexOf('src="../core/page-setup.js"') < html.indexOf('src="lib/js/startup.js"'),
    "the shell loads core/page-setup.js before startup.js");
});
