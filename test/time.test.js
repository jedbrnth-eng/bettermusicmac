const test = require("node:test");
const assert = require("node:assert/strict");
const { toSeconds, formatClock, formatDuration, calcTimestamps, progressFraction } = require("../core/time");

test("toSeconds parses h:m:s, m:s, s and garbage", () => {
  assert.equal(toSeconds("1:02:03"), 3723);
  assert.equal(toSeconds("2:03"), 123);
  assert.equal(toSeconds("45"), 45);
  assert.equal(toSeconds(""), 0);
  assert.equal(toSeconds(undefined), 0);
  assert.equal(toSeconds("a:b"), 0);
  assert.equal(toSeconds("-1:00"), 0);
});
test("formatClock / formatDuration", () => {
  assert.equal(formatClock(65), "1:05");
  assert.equal(formatClock(3725), "1:02:05");
  assert.equal(formatClock(-4), "0:00");
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(600), "10m");
  assert.equal(formatDuration(3 * 3600 + 12 * 60 + 9), "3h 12m");
});
test("calcTimestamps", () => {
  const t = calcTimestamps("1:00", "3:00", 1_000_000);
  assert.deepEqual(t, { start: 1_000_000 - 60_000, end: 1_000_000 - 60_000 + 180_000 });
  assert.equal(calcTimestamps("1:00", "0:00"), null);
  assert.equal(calcTimestamps("1:00", ""), null);
});
test("progressFraction clamps", () => {
  assert.equal(progressFraction("1:00", "2:00"), 0.5);
  assert.equal(progressFraction("5:00", "2:00"), 1);
  assert.equal(progressFraction("1:00", ""), 0);
});
