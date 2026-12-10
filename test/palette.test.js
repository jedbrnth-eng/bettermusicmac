"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { filter } = require("../core/palette");

const ACTS = [
  { id: "dl", label: "Download current track", keywords: "save fetch" },
  { id: "mini", label: "Toggle mini-player", keywords: "float" },
  { id: "set", label: "Open settings", keywords: "prefs config" },
  { id: "lib", label: "Show my downloads", keywords: "library offline" },
];

test("empty query returns a capped default list", () => {
  assert.strictEqual(filter(ACTS, "").length, 4);
});

test("all words must match some keyword prefix", () => {
  assert.deepEqual(filter(ACTS, "cur").map((a) => a.id), ["dl"]);
  assert.strictEqual(filter(ACTS, "download")[0].id, "dl"); // label-prefix beats substring match
  assert.ok(filter(ACTS, "download").length <= 2);
  assert.deepEqual(filter(ACTS, "my down").map((a) => a.id), ["lib"]);
  assert.deepEqual(filter(ACTS, "zzz"), []);
});

test("junk actions are ignored", () => {
  assert.deepEqual(filter([null, 3, { keywords: "x" }], "x"), []);
});
