"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { parseLine, feedText } = require("../core/dl/progress");

test("destination, percent and postprocess lines become events", () => {
  assert.deepEqual(parseLine("[download] Destination: /x/y.mp3"), { stage: "file", file: "/x/y.mp3" });
  assert.deepEqual(parseLine("[download]  42.3% of ~  12.34MiB at 5.10MiB/s ETA 00:02"), { stage: "progress", pct: 42.3 });
  assert.deepEqual(parseLine("[EmbedThumbnail] ffmpeg: Adding thumbnail to \"/x/y.mp3\""), { stage: "postprocess", what: "embedthumbnail" });
});

test("post-processing / already-downloaded lines report the final file path", () => {
  assert.deepEqual(parseLine("[ExtractAudio] Destination: /x/y.mp3"), { stage: "file", file: "/x/y.mp3" });
  assert.deepEqual(parseLine("[Merger] Merging formats into \"/x/y.mp4\""), { stage: "file", file: "/x/y.mp4" });
  assert.deepEqual(parseLine("[download] /x/y z.mp3 has already been downloaded"), { stage: "file", file: "/x/y z.mp3" });
  assert.deepEqual(parseLine("[download] /x/y.mp3 has already been downloaded and converted"), { stage: "file", file: "/x/y.mp3" });
  const r = feedText(Buffer.from("[download] Destination: /x/y.m4a\n[ExtractAudio] Destination: /x/y.mp3\n"), null);
  assert.strictEqual(r.events.filter((e) => e.stage === "file").pop().file, "/x/y.mp3", "last file wins");
});

test("noise, blanks and junk are null; pct clamped", () => {
  assert.strictEqual(parseLine(""), null);
  assert.strictEqual(parseLine("[soundcloud] Extracting URL: https://soundcloud.com/a/b"), null);
  assert.strictEqual(parseLine("[hlsnative] Downloading m3u8 manifest"), null);
  assert.strictEqual(parseLine("[download] 100.0% of 1 bytes").pct, 100);
});

test("feedText keeps the trailing partial line until it completes", () => {
  const r1 = feedText(Buffer.from("[download] Destina"), null);
  assert.deepEqual(r1.events, []);
  const r2 = feedText(Buffer.from("tion: /a/b.flac\n[download] 50.0% of x\n"), r1.rest);
  assert.equal(r2.events.length, 2);
  assert.strictEqual(r2.rest.length, 0);
});

test("a multi-byte title split across chunks is not corrupted", () => {
  const bytes = Buffer.from("[download] Destination: /x/\u521D\u97F3\u30DF\u30AF - song.mp3\n");
  const cut = bytes.indexOf(Buffer.from("\u30DF", "utf8")) + 1; // inside the 3-byte sequence
  const r1 = feedText(bytes.subarray(0, cut), null);
  assert.deepEqual(r1.events, []);
  const r2 = feedText(bytes.subarray(cut), r1.rest);
  assert.deepEqual(r2.events[0], { stage: "file", file: "/x/\u521D\u97F3\u30DF\u30AF - song.mp3" });
});
