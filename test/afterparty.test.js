"use strict";
// Afterparty mode schedule maths (core/afterparty.js). Local time, so the DST cases run in a zone that has DST.
process.env.TZ = "America/New_York";
const test = require("node:test");
const assert = require("node:assert/strict");
const ap = require("../core/afterparty");

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi, 0, 0); // local wall time
const MIN = 60000;

test("TZ is a DST zone for these tests", () => {
  assert.notEqual(at(2026, 1, 15, 12, 0).getTimezoneOffset(), at(2026, 7, 15, 12, 0).getTimezoneOffset());
});

test("defaults: off, 01:00, 60 min; sanitize clamps junk", () => {
  assert.deepEqual(ap.sanitize(null), { on: false, start: "01:00", minutes: 60 });
  assert.deepEqual(ap.sanitize({ on: "yes", start: "25:00", minutes: "abc" }), { on: false, start: "01:00", minutes: 60 });
  assert.deepEqual(ap.sanitize({ on: true, start: "3:05", minutes: 9999 }), { on: true, start: "03:05", minutes: 720 });
  assert.equal(ap.sanitize({ minutes: -5 }).minutes, 0);
  assert.equal(ap.sanitize({ minutes: 0 }).minutes, 0, "0 is a real choice, not the default");
  assert.equal(ap.sanitize({ minutes: 44.6 }).minutes, 45);
  assert.equal(ap.parseClock("23:59"), 1439);
  assert.equal(ap.parseClock("24:00"), null);
  assert.equal(ap.parseClock("1:60"), null);
});

test("01:00 for 60 min: active 01:00 <= t < 02:00 local, nothing either side", () => {
  const c = { on: true, start: "01:00", minutes: 60 };
  assert.equal(ap.windowAt(at(2026, 11, 7, 0, 59), c).active, false);
  const w = ap.windowAt(at(2026, 11, 7, 1, 0), c);
  assert.equal(w.active, true);
  assert.equal(w.endMs, at(2026, 11, 7, 2, 0).getTime());
  assert.equal(w.remainingMs, 60 * MIN);
  assert.equal(ap.windowAt(at(2026, 11, 7, 1, 59), c).active, true);
  assert.equal(ap.windowAt(at(2026, 11, 7, 2, 0), c).active, false, "end is exclusive");
  assert.equal(ap.windowAt(at(2026, 11, 7, 2, 0), c).nextStartMs, at(2026, 11, 8, 1, 0).getTime(), "next start is tomorrow");
  assert.equal(ap.windowAt(at(2026, 11, 7, 0, 30), c).nextStartMs, at(2026, 11, 7, 1, 0).getTime(), "next start is tonight");
});

test("a window that crosses midnight: 23:30 for 90 min covers both sides of midnight", () => {
  const c = { on: true, start: "23:30", minutes: 90 };
  assert.equal(ap.windowAt(at(2026, 11, 7, 23, 29), c).active, false);
  assert.equal(ap.windowAt(at(2026, 11, 7, 23, 45), c).active, true);
  const after = ap.windowAt(at(2026, 11, 8, 0, 30), c);
  assert.equal(after.active, true, "00:30 belongs to yesterday's 23:30 window");
  assert.equal(after.startMs, at(2026, 11, 7, 23, 30).getTime());
  assert.equal(after.remainingMs, 30 * MIN);
  assert.equal(ap.windowAt(at(2026, 11, 8, 1, 0), c).active, false);
  // month/year roll-over
  assert.equal(ap.windowAt(at(2027, 1, 1, 0, 15), c).active, true, "New Year's Eve window runs into Jan 1");
});

test("length 0 never activates; a 12 h window still finds yesterday's start", () => {
  const z = { on: true, start: "01:00", minutes: 0 };
  for (let h = 0; h < 24; h++) assert.equal(ap.windowAt(at(2026, 11, 7, h, 0), z).active, false, "hour " + h);
  assert.equal(ap.windowAt(at(2026, 11, 7, 1, 0), z).nextStartMs, 0);
  const long = { on: true, start: "20:00", minutes: 720 };
  assert.equal(ap.windowAt(at(2026, 11, 8, 7, 59), long).active, true);
  assert.equal(ap.windowAt(at(2026, 11, 8, 8, 0), long).active, false);
});

test("DST fall back (US 2026-11-01, 02:00 -> 01:00): 01:00 + 60 lasts 60 real minutes from the FIRST 01:00", () => {
  const c = { on: true, start: "01:00", minutes: 60 };
  const first = at(2026, 11, 1, 1, 0).getTime(); // JS picks the earlier (EDT) 01:00
  assert.equal(ap.windowAt(first, c).active, true);
  assert.equal(ap.windowAt(first, c).endMs - first, 60 * MIN, "real elapsed length");
  assert.equal(ap.windowAt(first + 59 * MIN, c).active, true);
  assert.equal(ap.windowAt(first + 60 * MIN, c).active, false, "the repeated 01:00 hour (EST) is not a second window");
  assert.equal(ap.windowAt(first + 90 * MIN, c).active, false);
});

test("DST spring forward (US 2026-03-08, 02:00 -> 03:00): windows keep local start times", () => {
  const c = { on: true, start: "01:00", minutes: 60 };
  const s = at(2026, 3, 8, 1, 0).getTime();
  const w = ap.windowAt(s + 30 * MIN, c);
  assert.equal(w.active, true);
  assert.equal(w.endMs - s, 60 * MIN, "60 real minutes: ends at 03:00 local (02:00 does not exist)");
  assert.equal(new Date(w.endMs).getHours(), 3);
  // a 23:30 window started before the change still covers the right real time after it
  const late = { on: true, start: "23:30", minutes: 120 };
  assert.equal(ap.windowAt(at(2026, 3, 8, 0, 30), late).active, true);
  assert.equal(ap.windowAt(at(2026, 3, 8, 1, 29), late).active, true);
  assert.equal(ap.windowAt(at(2026, 3, 8, 1, 30), late).active, false);
  // the day after a change: the start is again 01:00 local (not shifted by an hour)
  assert.equal(new Date(ap.windowAt(at(2026, 3, 9, 0, 0), c).nextStartMs).getHours(), 1);
  assert.equal(new Date(ap.windowAt(at(2026, 11, 2, 0, 0), c).nextStartMs).getHours(), 1);
  // a start time that does not exist that night (02:30) rolls forward, never throws or vanishes
  const gone = { on: true, start: "02:30", minutes: 60 };
  const g = ap.windowAt(at(2026, 3, 8, 3, 45), gone);
  assert.equal(g.active, true);
});

test("isActive: the setting gates the clock; force true/false overrides; toggling mid-window flips at once", () => {
  const c = { on: true, start: "01:00", minutes: 60 };
  const mid = at(2026, 11, 7, 1, 30);
  assert.equal(ap.isActive(mid, c), true);
  assert.equal(ap.isActive(mid, { ...c, on: false }), false, "toggled off mid-window: inactive now");
  assert.equal(ap.isActive(mid, { ...c, on: true }), true, "toggled back on mid-window: active again (remaining time unchanged)");
  assert.equal(ap.windowAt(mid, c).remainingMs, 30 * MIN);
  assert.equal(ap.isActive(at(2026, 11, 7, 12, 0), { ...c, on: false }, true), true, "force on");
  assert.equal(ap.isActive(mid, c, false), false, "force off");
  assert.equal(ap.isActive(mid, c, null), true, "null follows the clock");
});

test("page flag: plain data, tilt is warm (highs down 2-3 dB, small low-mid lift), 30 s ramp by default", () => {
  const f = ap.pageFlag(true);
  assert.equal(f.on, true);
  assert.equal(f.rampSec, 30);
  assert.equal(f.tilt.length, 10);
  assert.ok(f.tilt[9] <= -2 && f.tilt[9] >= -3, "16 kHz " + f.tilt[9]);
  assert.ok(f.tilt[8] <= -2 && f.tilt[8] >= -3, "8 kHz " + f.tilt[8]);
  assert.ok(Math.max(...f.tilt) <= 2 && f.tilt[3] > 0, "small low-mid lift");
  assert.equal(f.tilt[0], 0, "no sub boost");
  assert.ok(f.minDwell >= 120);
  assert.equal(ap.pageFlag(false, { rampSec: 2 }).rampSec, 2);
  assert.equal(ap.pageFlag(true, { rampSec: NaN }).rampSec, 30);
  const s = ap.pageScript(true);
  assert.match(s, /^window\.__tunelyAfterparty = \{.*\}; true;$/);
  assert.deepEqual(JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)), f);
});
