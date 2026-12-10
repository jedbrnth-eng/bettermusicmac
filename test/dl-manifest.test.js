"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const manifest = require("../core/dl/manifest");

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "dlm-")); }

test("add/has round-trip through save+load keyed on canonical URL", () => {
  const dir = tmp(); const file = path.join(dir, "m.json");
  const data = manifest.load(fs, file);
  assert.strictEqual(manifest.add(data, "https://soundcloud.com/a/track?in=l-x", { file: "/x/1.mp3", size: 10, addedAt: 1 }), true);
  assert.strictEqual(manifest.add(data, "https://www.soundcloud.com/a/track/", { file: "/x/2.mp3" }), false, "same canonical key");
  manifest.save(fs, file, data);
  const back = manifest.load(fs, file);
  assert.strictEqual(manifest.has(back, "https://soundcloud.com/A/track"), true);
  assert.strictEqual(manifest.has(back, "https://soundcloud.com/a/other"), false);
  assert.strictEqual(fs.statSync(file).mode & 0o077, 0, "mode 600");
});

test("corrupt manifest is replaced, not trusted", () => {
  const dir = tmp(); const file = path.join(dir, "m.json");
  fs.writeFileSync(file, "{nope");
  const data = manifest.load(fs, file);
  assert.deepEqual(data, { version: manifest.VERSION, items: {} });
});

test("prune drops entries whose file vanished", () => {
  const data = { version: 1, items: { "https://soundcloud.com/a/b": { file: "/gone.mp3" }, "https://soundcloud.com/a/c": { file: "/here.mp3" } } };
  const removed = manifest.prune(fs, data, (f) => f === "/here.mp3");
  assert.strictEqual(removed, 1);
  assert.ok(manifest.has(data, "https://soundcloud.com/a/c") && !manifest.has(data, "https://soundcloud.com/a/b"));
});
