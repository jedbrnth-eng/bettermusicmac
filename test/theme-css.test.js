const test = require("node:test");
const assert = require("node:assert/strict");
const { createThemeCss } = require("../core/theme-css");

function fakeWebview({ failRemove = false } = {}) {
  let n = 0; const live = new Map();
  const tick = () => new Promise((r) => setTimeout(r, Math.random() * 5));
  return {
    live,
    async insertCSS(css) { await tick(); const k = "k" + ++n; live.set(k, css); return k; },
    async removeInsertedCSS(k) { await tick(); if (failRemove) throw new Error("gone"); if (!live.delete(k)) throw new Error("unknown key"); },
  };
}

test("applying replaces the previous theme", async () => {
  const wv = fakeWebview(); const t = createThemeCss(wv);
  await t.apply(["a", "b"]); await t.apply(["c"]);
  assert.deepEqual([...wv.live.values()], ["c"]);
});
test("switching to a theme with no CSS (Vanilla) leaves nothing behind", async () => {
  const wv = fakeWebview(); const t = createThemeCss(wv);
  await t.apply(["night-base", "night"]); await t.apply([]);
  assert.equal(wv.live.size, 0);
});
test("overlapping applies (repeated did-stop-loading) never leak CSS", async () => {
  const wv = fakeWebview(); const t = createThemeCss(wv);
  await Promise.all([t.apply(["x1", "x2"]), t.apply(["y1", "y2"]), t.apply(["z"]), t.apply([])]);
  assert.equal(wv.live.size, 0);
  await Promise.all([t.apply(["x1", "x2"]), t.apply(["y1", "y2"])]);
  assert.deepEqual([...wv.live.values()].sort(), ["y1", "y2"]);
});
test("a page navigation that already dropped the CSS is not an error", async () => {
  const wv = fakeWebview({ failRemove: true }); const t = createThemeCss(wv);
  await t.apply(["a"]); await t.apply(["b"]);
  assert.ok([...wv.live.values()].includes("b"));
});
