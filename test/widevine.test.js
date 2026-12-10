const test = require("node:test");
const assert = require("node:assert/strict");
const { boundedReady } = require("../core/widevine");

test("resolves when the CDM component is ready", async () => {
  const r = await boundedReady(() => Promise.resolve(), 50, () => {});
  assert.equal(r, "ready");
});
test("offline first launch: whenReady() rejecting must not stop the app opening", async () => {
  const warns = [];
  const r = await boundedReady(() => Promise.reject(new Error("Failed to install required components")), 50, (m) => warns.push(m));
  assert.equal(r, "failed");
  assert.match(warns.join(" "), /Failed to install required components/);
});
test("a hanging whenReady() gives up after the timeout", async () => {
  const t0 = Date.now();
  const r = await boundedReady(() => new Promise(() => {}), 30, () => {});
  assert.equal(r, "timeout");
  assert.ok(Date.now() - t0 < 1000);
});
test("a synchronous throw is also contained", async () => {
  const r = await boundedReady(() => { throw new Error("boom"); }, 30, () => {});
  assert.equal(r, "failed");
});
