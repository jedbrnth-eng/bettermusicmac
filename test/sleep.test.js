"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { createSleepTimer } = require("../core/sleep");

test("set schedules, fires once, status counts down", () => {
  let now = 0; let fired = 0; let cb = null;
  const st = createSleepTimer({ now: () => now, onExpire: () => { fired += 1; } });
  const r = st.set(30, { schedule: (fn) => { cb = fn; return 1; }, unschedule: () => {} });
  assert.strictEqual(r.running, true);
  assert.strictEqual(r.remainingMs, 30 * 60000);
  now = 10 * 60000;
  assert.strictEqual(st.status().remainingMs, 20 * 60000);
  cb();
  assert.strictEqual(fired, 1, "fires exactly once");
  assert.strictEqual(st.status().running, false);
});

test("re-set replaces the old deadline; 0 and junk cancel", () => {
  let cb = null; let cleared = 0;
  const st = createSleepTimer({ onExpire: () => {} });
  const inj = { schedule: (fn) => { cb = fn; return 7; }, unschedule: () => { cleared += 1; } };
  st.set(15, inj);
  st.set(45, inj);
  assert.strictEqual(cleared, 1, "old timer cleared on re-set");
  assert.strictEqual(st.set(0).running, false);
  assert.strictEqual(st.set(-5).running, false);
  assert.strictEqual(st.set(9999).running, false, "over a day is junk");
});
