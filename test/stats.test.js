const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../core/stats");

const T = { title: "Song", artist: "Band" };
const run = (s, track, secs, start) => { for (let i = 0; i <= secs; i++) S.tick(s, track, true, start + i * 1000); return start + secs * 1000; };
const noon = new Date(2026, 9, 28, 12, 0, 0).getTime();

test("counts playing seconds and a play after 30s", () => {
  const s = S.createStats();
  run(s, T, 40, noon);
  const sum = S.summary(s, noon + 40_000);
  assert.equal(Math.round(sum.totalSeconds), 40);
  assert.equal(sum.totalPlays, 1);
  assert.equal(sum.topArtists[0].name, "Band");
  assert.equal(sum.peakHour, 12);
});
test("a short listen is not a play", () => {
  const s = S.createStats();
  run(s, T, 10, noon);
  assert.equal(S.summary(s, noon + 10_000).totalPlays, 0);
});
test("paused ticks and big gaps are ignored", () => {
  const s = S.createStats();
  S.tick(s, T, true, noon);
  S.tick(s, T, false, noon + 1000);
  S.tick(s, T, true, noon + 2000);
  S.tick(s, T, true, noon + 3000); // only this second counts
  assert.equal(Math.round(s.totalSeconds), 1);
  S.tick(s, T, true, noon + 3_600_000); // laptop slept
  assert.equal(Math.round(s.totalSeconds), 1);
});
test("one play per continuous run, not per tick", () => {
  const s = S.createStats();
  let t = run(s, T, 35, noon);
  t = run(s, T, 5, t + 1000); // gap > 5s resets nothing but run continues? same run continues
  assert.equal(S.summary(s, t).totalPlays, 1);
});
test("streak over consecutive days", () => {
  const s = S.createStats();
  for (let d = 0; d < 3; d++) run(s, T, 5, new Date(2026, 9, 26 + d, 12).getTime());
  assert.equal(S.streak(s, new Date(2026, 9, 28, 20).getTime()), 3);
  assert.equal(S.streak(s, new Date(2026, 9, 29, 8).getTime()), 3); // yesterday still counts
  assert.equal(S.streak(s, new Date(2026, 9, 30, 8).getTime()), 0);
});
test("revive rejects garbage, keeps valid", () => {
  assert.equal(S.revive("{nope").totalSeconds, 0);
  const s = S.createStats(); s.totalSeconds = 9;
  assert.equal(S.revive(JSON.stringify(s)).totalSeconds, 9);
});
test("tracks are bounded", () => {
  const s = S.createStats();
  for (let i = 0; i < 520; i++) { S.tick(s, { title: "t" + i, artist: "a" }, true, noon + i * 2000); S.tick(s, { title: "t" + i, artist: "a" }, true, noon + i * 2000 + 1000); }
  assert.ok(Object.keys(s.tracks).length <= 500);
});
