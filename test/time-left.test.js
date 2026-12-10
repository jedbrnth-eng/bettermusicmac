"use strict";
// SoundCloud's play bar shows the time LEFT ("-3:21") instead of the length once you click the time at the right of
// the seek bar, and SoundCloud remembers that choice. The bus used to drop that text (it is not a clock), so the
// track's length stayed empty or kept the previous track's value: Last.fm got 0 or the wrong length, the song
// showcase progress and the Discord progress broke, and Player+ read a negative page duration.
// Same class of bug as BetterSoundCloud #132 (upstream commit cc4f029, MIT), fixed here at the root.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { parseBusMessage } = require("../core/bus");
const { trackLength, toSeconds } = require("../core/time");
const { createTracker } = require("../core/lastfm");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("bus: a time-left clock is kept as the time left, not dropped and not taken for the length", () => {
  assert.deepEqual(parseBusMessage("EndDur", "-3:21"), { kind: "data", field: "songremaining", value: "3:21" });
  assert.deepEqual(parseBusMessage("EndDur", "\u22121:02:03"), { kind: "data", field: "songremaining", value: "1:02:03" });
  assert.deepEqual(parseBusMessage("EndDur", "3:21"), { kind: "data", field: "songduration", value: "3:21" }, "the length as before");
  for (const bad of ["-", "--3:21", "-<img>", "- 3:21", "-3:2", "+3:21", "-3:21x"]) assert.equal(parseBusMessage("EndDur", bad), null, bad);
  assert.equal(parseBusMessage("CurrentDur", "-0:10"), null, "the elapsed clock never counts down");
});

test("trackLength: the length as shown, or time passed + time left; the media element's duration when it agrees", () => {
  assert.equal(trackLength({ end: "3:25", cur: "1:00" }), 205);
  assert.equal(trackLength({ end: "-2:25", cur: "1:00", remaining: true }), 205);
  assert.equal(trackLength({ end: "-2:25", cur: "1:00", remaining: true, media: 205.4 }), 205, "media duration preferred");
  assert.equal(trackLength({ end: "-2:25", cur: "1:00", remaining: true, media: 61 }), 205, "a media duration that disagrees (the previous track) is ignored");
  assert.equal(trackLength({ end: "-2:24", cur: "1:00", remaining: true, prev: 205 }), 205, "the page sum wobbles by a second between ticks: the last answer stays");
  assert.equal(trackLength({ end: "-2:00", cur: "1:00", remaining: true, prev: 205 }), 180, "a real change is taken");
  assert.equal(trackLength({ end: "-0:00", cur: "0:00", remaining: true }), 0, "nothing to go on: unknown, not 0:00 long");
  assert.equal(trackLength({ end: "3:25", cur: "1:00", media: 400 }), 205, "with the length on screen, the screen wins");
  assert.equal(trackLength({ end: "", cur: "" }), 0);
  assert.equal(trackLength(null), 0);
  assert.equal(toSeconds("-3:21"), 0, "toSeconds itself still refuses a signed clock");
});

test("Last.fm: a length that arrives after the title is used; an unknown length scrobbles after 4 minutes, never at once", () => {
  // the bug: duration 0 at the start made the 'played' threshold 0 ms, so every skipped track was scrobbled
  const t = createTracker();
  t.tick({ title: "T1", artist: "A", durationSec: 0, playing: true }, 0);
  t.tick({ title: "T1", artist: "A", durationSec: 200, playing: true }, 1000);
  const skip = t.tick({ title: "T2", artist: "A", durationSec: 0, playing: true }, 10000);
  assert.deepEqual(skip.map((x) => x.type), ["nowPlaying"], "10 s of a 200 s track is not a play");
  const late = t.tick({ title: "T3", artist: "A", durationSec: 0, playing: true }, 10000 + 3 * 60 * 1000);
  assert.deepEqual(late.map((x) => x.type), ["nowPlaying"], "3 min of a track of unknown length is not enough");
  const out = t.tick({ title: "T4", artist: "A", durationSec: 300, playing: true }, 10000 + 3 * 60 * 1000 + 4 * 60 * 1000 + 1);
  assert.deepEqual(out.map((x) => x.type), ["scrobble", "nowPlaying"], "4 min heard counts, whatever the length");
  assert.equal(out[0].track.title, "T3");
  const later = createTracker();
  later.tick({ title: "S", artist: "A", durationSec: 0, playing: true }, 0);
  later.tick({ title: "S", artist: "A", durationSec: 180, playing: true }, 500);
  const s = later.tick({ title: "S2", artist: "A", durationSec: 180, playing: true }, 91000);
  assert.equal(s[0].type, "scrobble");
  assert.equal(s[0].track.durationSec, 180, "the scrobble carries the real length");
  const short = createTracker();
  short.tick({ title: "Jingle", artist: "A", durationSec: 20, playing: true }, 0);
  assert.deepEqual(short.tick({ title: "Next", artist: "A", durationSec: 20, playing: true }, 25000).map((x) => x.type), ["nowPlaying"], "30 s or shorter never counts (Last.fm's rule)");
});

test("shell: the time-left clock goes through trackLength, with the media duration from Player+", () => {
  const app = read("app", "lib", "js", "app.js");
  assert.match(app, /msg\.field === "songremaining"/);
  assert.match(app, /trackLength\(/);
  assert.match(app, /playerPlus\.last/);
});
