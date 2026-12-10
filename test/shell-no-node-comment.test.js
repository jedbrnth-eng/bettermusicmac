"use strict";
// The shell page is a sandboxed, isolated renderer with no Node (main.js sets sandbox: true, nodeIntegration: false,
// contextIsolation: true). A comment that says otherwise misleads the next reader about what a bug in the shell can
// reach, so the comments must agree with the window's settings.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("the shell window really has no Node", () => {
  const main = read("main.js");
  const at = main.indexOf("mainWindow = new BrowserWindow({");
  assert.ok(at > 0);
  const prefs = main.slice(at, main.indexOf("});", at));
  assert.match(prefs, /contextIsolation: true/);
  assert.match(prefs, /nodeIntegration: false/);
  assert.match(prefs, /sandbox: true/);
});

test("no comment in core/urls.js claims the shell has Node access", () => {
  const src = read("core/urls.js");
  assert.doesNotMatch(src, /shell has Node access/i);
  const doc = src.slice(src.lastIndexOf("/**", src.indexOf("function isShellUrl(")), src.indexOf("function isShellUrl("));
  assert.match(doc, /no Node/i, "the isShellUrl comment says what the shell is: " + doc.trim());
});
