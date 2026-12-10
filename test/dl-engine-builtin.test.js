"use strict";
// The engine's built-in path (default): tracks AND sets without yt-dlp, set -> per-track jobs with album/track
// tags, Go+ previews skipped, permanent errors not retried, live folder/template changes.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEngine } = require("../core/dl/engine");

const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function mk(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlb-"));
  const events = [], calls = [];
  const eng = createEngine({
    fs, bin: "/usr/bin/yt-dlp", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: (e) => events.push(e),
    spawn: () => { throw new Error("yt-dlp must not run when the built-in can do the job"); },
    backoffMs: 0, schedule: (fn) => setImmediate(fn),
    fallbackDownload: async (url, d, ctx) => {
      calls.push({ url, dir: d, ctx });
      ctx.onProgress({ stage: "resolved", title: "Title of " + url.split("/").pop(), quality: "AAC 160 kbps" });
      ctx.onProgress({ stage: "segment", done: 1, total: 2 });
      const f = path.join(d, url.split("/").pop() + ".m4a");
      fs.writeFileSync(f, "x");
      return { target: f, title: "Title of " + url.split("/").pop(), quality: "AAC 160 kbps" };
    },
    expandSet: async () => ({ title: "My EP", artist: "A", total: 3, tracks: [
      { url: "https://soundcloud.com/a/one", title: "One", index: 1, preview: false },
      { url: "https://soundcloud.com/a/two", title: "Two", index: 2, preview: true },
      { url: "https://soundcloud.com/a/three", title: "Three", index: 3, preview: false },
    ] }),
    ...extra,
  });
  return { eng, events, calls, dir };
}

test("built-in is preferred even when yt-dlp exists; job shows title, quality and progress", async () => {
  const { eng, events, calls } = mk();
  eng.enqueue(["https://soundcloud.com/a/song"]);
  await tick();
  assert.strictEqual(calls.length, 1);
  const j = eng.list()[0];
  assert.deepStrictEqual([j.state, j.title, j.quality, j.pct], ["done", "Title of song", "AAC 160 kbps", 100]);
  assert.ok(events.some((e) => e.type === "progress" && e.pct === 50));
});

test("a set expands to one job per track with album/track tags and a set folder; Go+ previews are skipped", async () => {
  const { eng, events, calls } = mk();
  eng.enqueue(["https://soundcloud.com/a/sets/ep"]);
  await tick(12);
  assert.deepStrictEqual(calls.map((c) => c.url), ["https://soundcloud.com/a/one", "https://soundcloud.com/a/three"]);
  assert.deepStrictEqual(calls.map((c) => [c.ctx.album, c.ctx.track, c.ctx.trackTotal, c.ctx.subdirs[0]]), [["My EP", 1, 3, "My EP"], ["My EP", 3, 3, "My EP"]]);
  const set = eng.list().find((j) => j.kind === "set");
  assert.strictEqual(set.state, "done");
  assert.match(set.note, /2 tracks queued, 1 Go\+ preview skipped/);
  const skip = events.find((e) => e.type === "skipped");
  assert.strictEqual(skip.reason, "Go+ preview only");
  // re-queueing the set later only fetches what is new or missing
  eng.enqueue(["https://soundcloud.com/a/sets/ep"]);
  await tick(12);
  assert.strictEqual(calls.length, 2, "nothing downloaded twice");
  assert.match(eng.list().filter((j) => j.kind === "set").pop().note, /0 tracks queued, 2 already downloaded/);
});

test("setFolders:false keeps set tracks in the main folder; configure() changes folder and template for new jobs", async () => {
  const { eng, calls } = mk({ setFolders: false });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "dlb2-"));
  eng.configure({ downloadsDir: other, pathPattern: "{album}/{title}", setFolders: false });
  eng.enqueue(["https://soundcloud.com/a/sets/ep"]);
  await tick(12);
  assert.deepStrictEqual(calls[0].ctx.subdirs, []);
  assert.strictEqual(calls[0].dir, other);
  assert.strictEqual(calls[0].ctx.template, "{album}/{title}");
  assert.deepStrictEqual(eng.configure({ downloadsDir: "relative" }).downloadsDir, other, "relative paths ignored");
});

test("permanent errors (Go+ preview, 404) fail at once; network errors still retry", async () => {
  let n = 0;
  const { eng, events } = mk({ retries: 2, fallbackDownload: async (url) => {
    n += 1;
    if (url.endsWith("gone")) { const e = new Error("“X” is a Go+ track: SoundCloud only plays a 30-second preview here, so BetterMusicMac won't download it."); e.permanent = true; e.code = "PREVIEW_ONLY"; throw e; }
    throw new Error("Could not reach SoundCloud (are you offline?)");
  } });
  eng.enqueue(["https://soundcloud.com/a/gone"]);
  await tick(10);
  assert.strictEqual(n, 1, "no retry for a preview-only track");
  const f = events.find((e) => e.type === "failed");
  assert.match(f.error, /Go\+ track/);
  assert.strictEqual(f.code, "PREVIEW_ONLY");
  eng.enqueue(["https://soundcloud.com/a/offline"]);
  await tick(30);
  assert.strictEqual(n, 1 + 3, "offline: first try + 2 retries");
});

test("sections still go to yt-dlp; a profile URL fails with a clear message", async () => {
  const { eng, events } = mk(); // yt-dlp present: it must still not be pointed at a whole profile
  eng.enqueue(["https://soundcloud.com/someuser"]);
  await tick();
  assert.match(events.find((e) => e.type === "failed").error, /Whole profiles are not downloaded/);
});
