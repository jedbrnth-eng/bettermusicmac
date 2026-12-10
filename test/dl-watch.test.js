"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { diff, bootstrap } = require("../core/dl/watch");

test("diff emits new tracks oldest-first and records them as seen", () => {
  const seen = new Set(["u5"]);
  const out = diff(seen, [{ url: "u6", title: "New 2" }, { url: "u5", title: "Old" }, { url: "u7", title: "New 1" }]);
  assert.deepEqual(out.map((t) => t.url), ["u7", "u6"]); // feeds arrive newest-first -> we download oldest-first
  assert.ok(seen.has("u6") && seen.has("u7"));
  assert.deepEqual(diff(seen, [{ url: "u6" }]), [], "second poll: nothing new");
});

test("diff ignores junk entries", () => {
  const seen = new Set();
  assert.deepEqual(diff(seen, [null, { title: "no url" }, "str"]), []);
  assert.deepEqual(diff(seen, "nope"), []);
});

test("bootstrap records the backlog silently", () => {
  const seen = new Set();
  const n = bootstrap(seen, [{ url: "a" }, { url: "b" }]);
  assert.strictEqual(n, 2);
  assert.strictEqual(diff(seen, [{ url: "a" }]).length, 0);
});
