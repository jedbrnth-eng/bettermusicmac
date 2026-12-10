"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { createEngine } = require("../core/dl/engine");

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "dle-")); }

/** Fake spawn: records argv, writes canned output, exits with the given code. */
function fakeSpawn(chunks, code) {
  return (bin, argv) => {
    fakeSpawn.lastArgv = [bin, ...argv];
    const child = new EventEmitter();
    child.stdout = Readable.from((async function* () { for (const c of chunks) yield c; })());
    child.stderr = Readable.from([""]);
    setImmediate(() => child.emit("close", code));
    return child;
  };
}

function mkEngine(extra) {
  const dir = tmp();
  const events = [];
  const eng = createEngine({
    fs, bin: "/usr/bin/yt-dlp", downloadsDir: dir, manifestFile: path.join(dir, "m.json"),
    onEvent: (e) => events.push(e),
    spawn: fakeSpawn(["[soundcloud] Extracting URL: x\n[download] Destination: " + path.join(dir, "x.mp3") + "\n[download] 100.0% of 100 bytes\n"], 0),
    ...extra,
  });
  return { eng, events, dir };
}

test("happy path: queue -> progress -> done, manifest records the file", async () => {
  const { eng, events, dir } = mkEngine();
  eng.enqueue(["https://soundcloud.com/a/track"]);
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  const types = events.map((e) => e.type);
  assert.ok(types.includes("started") && types.includes("done"), JSON.stringify(types));
  assert.strictEqual(eng.stats().done, 1);
  const m = JSON.parse(fs.readFileSync(path.join(dir, "m.json"), "utf8"));
  assert.ok(m.items["https://soundcloud.com/a/track"], "manifest keyed by canonical URL");
  assert.ok(fs.existsSync(path.join(dir, "m.json")));
});

test("known URLs are skipped without a spawn", async () => {
  const { eng, events, dir } = mkEngine();
  fs.writeFileSync(path.join(dir, "x.mp3"), "x"); // the file the fake helper reports
  eng.enqueue(["https://soundcloud.com/a/track?in=x"]);
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  eng.enqueue(["https://soundcloud.com/a/track"]);
  const skipped = events.filter((e) => e.type === "skipped");
  assert.strictEqual(skipped.length, 1);
  assert.strictEqual(skipped[0].reason, "already downloaded");
  assert.strictEqual(skipped[0].file, path.join(dir, "x.mp3"));
  assert.deepStrictEqual(eng.known("https://soundcloud.com/a/track"), { file: path.join(dir, "x.mp3") });
});

test("a manifest entry whose file was deleted does not block a new download", async () => {
  const { eng, events, dir } = mkEngine();
  fs.writeFileSync(path.join(dir, "x.mp3"), "x");
  eng.enqueue(["https://soundcloud.com/a/track"]);
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  fs.unlinkSync(path.join(dir, "x.mp3"));
  assert.strictEqual(eng.known("https://soundcloud.com/a/track"), null);
  assert.strictEqual(eng.enqueue(["https://soundcloud.com/a/track"]).length, 1, "queued again");
  assert.strictEqual(events.filter((e) => e.type === "skipped").length, 0);
});

test("non-SoundCloud URLs are rejected up front", () => {
  const { eng, events } = mkEngine();
  eng.enqueue(["https://evil.example/x", "https://soundcloud.com/search"]);
  assert.strictEqual(events.filter((e) => e.type === "rejected").length, 2);
});

test("failure retries with real backoff, then fails", async () => {
  const dir = tmp();
  const events = [];
  const times = [];
  const eng = createEngine({
    fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: (e) => events.push(e),
    spawn: () => { times.push(Date.now()); const c = new EventEmitter(); c.stdout = Readable.from([""]); c.stderr = Readable.from(["ERROR: boom"]); setImmediate(() => c.emit("close", 1)); return c; },
    retries: 1, backoffMs: 120, // real schedule: the retry must actually wait for the backoff
  });
  eng.enqueue(["https://soundcloud.com/a/b"]);
  // up to 10 s: CI runners are slow (a 750 ms budget failed there); the loop exits as soon as the job has failed
  for (let i = 0; i < 400 && eng.stats().failed === 0; i += 1) await new Promise((r) => setTimeout(r, 25));
  assert.strictEqual(times.length, 2, "initial + 1 retry");
  assert.ok(times[1] - times[0] >= 100, `retry waited for the backoff (gap ${times[1] - times[0]}ms, backoff 120ms)`);
  assert.strictEqual(eng.stats().failed, 1);
  assert.ok(events.some((e) => e.type === "retrying"));
});

test("a backoff timer that fires early still runs the retry (timers vs Date.now drift)", async () => {
  const dir = tmp();
  let spawns = 0;
  const eng = createEngine({
    fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: () => {},
    spawn: () => { spawns += 1; const c = new EventEmitter(); c.stdout = Readable.from([""]); c.stderr = Readable.from(["ERROR: boom"]); setImmediate(() => c.emit("close", 1)); return c; },
    schedule: (fn, ms) => setTimeout(fn, Math.max(0, ms - 30)), // fires 30 ms before notBefore
    retries: 1, backoffMs: 60,
  });
  eng.enqueue(["https://soundcloud.com/a/b"]);
  for (let i = 0; i < 200 && eng.stats().failed === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(spawns, 2, "initial + 1 retry");
  assert.strictEqual(eng.stats().failed, 1);
});

test("retry(id) re-queues a failed job", async () => {
  const dir = tmp();
  const eng = createEngine({
    fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: () => {},
    spawn: () => { const c = new EventEmitter(); c.stdout = Readable.from([""]); c.stderr = Readable.from(["ERROR: boom"]); setImmediate(() => c.emit("close", 1)); return c; },
    retries: 0, backoffMs: 5,
  });
  eng.enqueue(["https://soundcloud.com/a/b"]);
  for (let i = 0; i < 20 && eng.stats().failed === 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  const id = eng.list()[0].id;
  assert.strictEqual(eng.retry(id).ok, true);
  assert.strictEqual(eng.stats().queued, 1, "failed job is queued again");
});

test("no yt-dlp: single tracks fall back to the built-in downloader, sets do not", async () => {
  const dir = tmp();
  const events = [];
  const eng = createEngine({
    fs, bin: null, downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: (e) => events.push(e),
    fallbackDownload: async (url) => ({ target: path.join(dir, "fallback.mp3") }),
  });
  fs.writeFileSync(path.join(dir, "fallback.mp3"), "x");
  eng.enqueue(["https://soundcloud.com/a/track", "https://soundcloud.com/a/sets/ep"]);
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.strictEqual(eng.stats().done, 1, "track via fallback");
  assert.strictEqual(eng.stats().failed, 1, "set needs yt-dlp");
});

test("watch bootstrap records silently, second tick enqueues only new tracks", async () => {
  const dir = tmp();
  let feed = [{ permalink_url: "https://soundcloud.com/a/t1", title: "T1" }];
  const eng = createEngine({
    fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"),
    apiGet: async (p) => {
      if (p.startsWith("/resolve")) return { id: 42 };
      if (p.startsWith("/users/42/tracks")) return { collection: feed };
      throw new Error("bad path " + p);
    },
  });
  assert.strictEqual(eng.addWatch("https://soundcloud.com/artist").ok, true);
  assert.strictEqual(eng.addWatch("https://soundcloud.com/artist/t1").ok, false, "tracks cannot be watched");
  await eng.tick();
  assert.strictEqual(eng.stats().queued, 0, "backlog silent on first tick");
  feed = [{ permalink_url: "https://soundcloud.com/a/t2", title: "T2" }, ...feed];
  await eng.tick();
  const started = eng.list().find((j) => j.url.endsWith("/a/t2"));
  assert.ok(started, "new upload entered the queue");
  eng.stop();
});

test("pausing the queue does not kill watch polling", async () => {
  const dir = tmp();
  let polls = 0;
  const eng = createEngine({
    fs, bin: null, downloadsDir: dir, manifestFile: path.join(dir, "m.json"),
    apiGet: async () => { polls += 1; return { id: 7, collection: [] }; },
    watchIntervalMs: 40,
  });
  eng.addWatch("https://soundcloud.com/artist");
  eng.setPaused(true);
  await new Promise((r) => setTimeout(r, 250));
  const duringPause = polls;
  eng.setPaused(false);
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(polls > duringPause, `polling resumed after unpausing (${duringPause} -> ${polls} polls)`);
  eng.stop();
});

test("a watch track whose download fails for good is offered again on the next tick", async () => {
  const dir = tmp();
  let feed = [];
  const eng = createEngine({
    fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: () => {},
    spawn: () => { const c = new EventEmitter(); c.stdout = Readable.from([""]); c.stderr = Readable.from(["ERROR: nope"]); setImmediate(() => c.emit("close", 1)); return c; },
    apiGet: async (p) => {
      if (p.startsWith("/resolve")) return { id: 42 };
      if (p.startsWith("/users/42/tracks")) return { collection: feed };
      throw new Error("bad path " + p);
    },
    retries: 0, backoffMs: 5,
  });
  eng.addWatch("https://soundcloud.com/artist");
  await eng.tick(); // bootstrap: backlog is silent
  feed = [{ permalink_url: "https://soundcloud.com/a/t1", title: "T1" }];
  await eng.tick(); // new upload -> queued
  for (let i = 0; i < 20 && eng.stats().failed === 0; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(eng.stats().failed, 1);
  await eng.tick(); // the failed track must not stay "seen"
  assert.ok(eng.list().filter((j) => j.url.endsWith("/a/t1")).length >= 2, "offered again after failure");
  eng.stop();
});

test("stop() is final: unpausing a stopped engine schedules no watch timer", () => {
  let scheduled = 0;
  const { eng } = mkEngine({ apiGet: async () => ({ collection: [] }), schedule: (fn, ms) => { scheduled++; return setTimeout(fn, ms); }, unschedule: clearTimeout });
  eng.addWatch("https://soundcloud.com/someone");
  eng.stop();
  const before = scheduled;
  eng.setPaused(true);
  eng.setPaused(false);
  assert.strictEqual(scheduled - before, 0);
  assert.strictEqual(eng.stats().watches, 0);
});
