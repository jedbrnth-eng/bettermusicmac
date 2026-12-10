// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The user-facing docs must state the runtime the lockfile actually installs. #52 moved Electron 42 -> 45; Electron 44
// dropped macOS 12, so the install docs must not promise macOS 12 any more, and nothing may still say the app runs on
// the old, out-of-support Electron 42. History (CHANGELOG entries about older versions) is allowed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const lock = JSON.parse(read("package-lock.json"));
const major = Number(String(lock.packages["node_modules/electron"].version).split(".")[0]);
// Electron's own support matrix: 44 and later need macOS 13 (Ventura); 38-43 ran on macOS 12.
const minMac = major >= 44 ? 13 : 12;
const DOCS = ["README.md", "SECURITY.md", "docs/RELEASE_NOTES_DRAFT.md"];

test("install docs give the macOS minimum of the Electron the lockfile installs", () => {
  const readme = read("README.md"), notes = read("docs/RELEASE_NOTES_DRAFT.md");
  for (const [name, text] of [["README.md", readme], ["docs/RELEASE_NOTES_DRAFT.md", notes]]) {
    assert.match(text, new RegExp(`macOS ${minMac} or later`), name + ": states the minimum");
    for (let v = 10; v < minMac; v++) assert.doesNotMatch(text, new RegExp(`macOS ${v} or later|macOS ${v} to \\d+`), `${name}: still offers macOS ${v}`);
  }
  assert.match(readme, new RegExp(`badge/macOS-${minMac}%2B`), "README badge");
});

test("no doc says the app runs on an Electron major other than the locked one", () => {
  const re = /\bElectron[- ](\d+)\b(?! ?\.\d)/g;
  for (const f of DOCS) {
    for (const m of read(f).matchAll(re)) {
      const line = read(f).slice(0, m.index).split("\n").length;
      assert.equal(Number(m[1]), major, `${f}:${line} says Electron ${m[1]}, the lockfile installs ${major}`);
    }
  }
});
