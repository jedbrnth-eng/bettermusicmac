"use strict";
// Robustness regressions for core/dl/engine.js: a failing manifest write or listener must not wedge
// the queue, running downloads must be cancellable / time out, duplicate enqueues are dropped,
// watches survive a restart, and playlist feeds accept both api-v2 response shapes.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { createEngine } = require("../core/dl/engine");

// unref'd timers: a failing assertion must not leave a watch loop holding the test process open
const sched = { schedule: (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; }, unschedule: (t) => clearTimeout(t) };
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "dlr-")); }
const tickN = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };
const waitFor = async (pred, ms = 1500) => { const end = Date.now() + ms; while (!pred() && Date.now() < end) await new Promise((r) => setTimeout(r, 10)); return pred(); };

/** A child that finishes successfully right away. */
function okChild(lines = "") {
  const c = new EventEmitter();
  c.stdout = Readable.from([lines]);
  c.stderr = Readable.from([""]);
  c.kill = () => true;
  setImmediate(() => c.emit("close", 0));
  return c;
}
/** A child that never prints and never exits on its own; kill() makes it close like a real process. */
function hangingChild(log) {
  const c = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stderr = new EventEmitter();
  c.kill = (sig) => { log.push(sig || "SIGTERM"); setImmediate(() => c.emit("close", null, sig || "SIGTERM")); return true; };
  return c;
}

// ---- bug 1: finishOk outside try/catch ----------------------------------------------------------
test("a manifest write failure does not wedge the queue; the job still completes", async () => {
  const dir = tmp();
  const brokenFs = { ...fs, writeFileSync: () => { const e = new Error("ENOSPC: no space left on device"); e.code = "ENOSPC"; throw e; } };
  const uncaught = [];
  const onUncaught = (e) => uncaught.push(e);
  process.on("uncaughtException", onUncaught);
  const origWarn = console.warn; console.warn = () => {};
  try {
    let spawns = 0;
    const eng = createEngine({ ...sched, fs: brokenFs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), spawn: () => { spawns += 1; return okChild(); } });
    eng.enqueue(["https://soundcloud.com/a/one", "https://soundcloud.com/a/two"]);
    await waitFor(() => eng.stats().done === 2, 800);
    assert.deepStrictEqual(uncaught.map(String), [], "no uncaught exception");
    assert.strictEqual(eng.stats().done, 2, "both jobs completed despite the failing manifest write");
    assert.strictEqual(eng.stats().active, 0, "nothing left stuck in 'downloading'");
    assert.strictEqual(spawns, 2);
  } finally { process.off("uncaughtException", onUncaught); console.warn = origWarn; }
});

test("a throwing onEvent listener does not wedge the queue", async () => {
  const dir = tmp();
  const uncaught = [];
  const onUncaught = (e) => uncaught.push(e);
  process.on("uncaughtException", onUncaught);
  const origWarn = console.warn; console.warn = () => {};
  try {
    const eng = createEngine({
      ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"),
      onEvent: (e) => { if (e.type === "done" || e.type === "progress") throw new Error("renderer gone"); },
      spawn: () => okChild("[download]  50.0% of 1MiB\n"),
    });
    eng.enqueue(["https://soundcloud.com/a/one", "https://soundcloud.com/a/two"]);
    await waitFor(() => eng.stats().done === 2, 800);
    assert.deepStrictEqual(uncaught.map(String), []);
    assert.strictEqual(eng.stats().done, 2);
    assert.strictEqual(eng.stats().active, 0);
  } finally { process.off("uncaughtException", onUncaught); console.warn = origWarn; }
});

// ---- bug 2: running jobs cannot be cancelled ------------------------------------------------------
test("remove(id) on a downloading job kills the helper and frees the queue", async () => {
  const dir = tmp();
  const kills = [];
  let spawns = 0;
  const eng = createEngine({
    ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"),
    spawn: () => { spawns += 1; return spawns === 1 ? hangingChild(kills) : okChild(); },
  });
  const [a] = eng.enqueue(["https://soundcloud.com/a/one", "https://soundcloud.com/a/two"]);
  await tickN();
  assert.strictEqual(eng.list().find((j) => j.id === a.id).state, "downloading");
  assert.strictEqual(eng.remove(a.id).ok, true, "a running job can be removed");
  assert.strictEqual(kills.length, 1, "the helper process was killed");
  await waitFor(() => eng.stats().done === 1);
  assert.ok(!eng.list().some((j) => j.id === a.id && j.state === "downloading"), "removed job no longer downloading");
  assert.strictEqual(eng.stats().done, 1, "the next job ran");
  assert.strictEqual(spawns, 2, "the cancelled job was not retried");
});

test("stop() kills the active helper", async () => {
  const dir = tmp();
  const kills = [];
  const eng = createEngine({ ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), spawn: () => hangingChild(kills) });
  eng.enqueue(["https://soundcloud.com/a/one"]);
  await tickN();
  eng.stop();
  assert.strictEqual(kills.length, 1);
  await waitFor(() => eng.stats().active === 0);
  assert.strictEqual(eng.stats().active, 0);
});

test("a helper with no output for inactivityMs is killed and the job retries/fails", async () => {
  const dir = tmp();
  const kills = [];
  const events = [];
  const eng = createEngine({
    ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), onEvent: (e) => events.push(e),
    spawn: () => hangingChild(kills), inactivityMs: 40, retries: 1, backoffMs: 10,
  });
  eng.enqueue(["https://soundcloud.com/a/one"]);
  await waitFor(() => eng.stats().failed === 1, 10000); // generous: returns as soon as true; shared CI runners are slow
  assert.strictEqual(eng.stats().failed, 1, "stalled job ends up failed");
  assert.strictEqual(kills.length, 2, "initial attempt + 1 retry were both killed");
  assert.ok(events.some((e) => e.type === "retrying"), "stall goes through the retry path");
  assert.match(eng.list()[0].error, /stall|no output/i);
});

// ---- bug 3: enqueue does not dedupe ---------------------------------------------------------------
test("enqueuing the same canonical URL repeatedly creates one job", async () => {
  const dir = tmp();
  const eng = createEngine({ ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), spawn: () => hangingChild([]) });
  const added = [];
  for (let i = 0; i < 5; i += 1) added.push(...eng.enqueue(["https://soundcloud.com/a/one" + (i % 2 ? "?in=x/sets/y" : "")]));
  added.push(...eng.enqueue(["https://soundcloud.com/a/two", "https://soundcloud.com/a/two"]));
  assert.strictEqual(added.length, 2, "one job per canonical URL");
  assert.strictEqual(eng.list().length, 2);
  await tickN();
  assert.strictEqual(eng.enqueue(["https://soundcloud.com/a/one"]).length, 0, "a downloading URL is not re-queued");
  eng.stop();
});

// ---- bug 4: watches live only in memory -----------------------------------------------------------
test("watches persist across a restart and new uploads made while closed are still downloaded", async () => {
  const dir = tmp();
  let feed = [{ permalink_url: "https://soundcloud.com/a/t1", title: "T1" }];
  const apiGet = async (p) => {
    if (p.startsWith("/resolve")) return { id: 42 };
    if (p.startsWith("/users/42/tracks")) return { collection: feed };
    throw new Error("bad path " + p);
  };
  const opts = { ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), apiGet, spawn: () => hangingChild([]) };
  const e1 = createEngine(opts);
  e1.addWatch("https://soundcloud.com/artist");
  await e1.tick(); // bootstrap: t1 is backlog
  e1.stop();

  // app closed; artist uploads t2
  feed = [{ permalink_url: "https://soundcloud.com/a/t2", title: "T2" }, ...feed];
  const e2 = createEngine(opts);
  assert.deepStrictEqual(e2.watches().map((w) => w.url), ["https://soundcloud.com/artist"], "watch restored on start");
  await e2.tick();
  const urls = e2.list().map((j) => j.url);
  assert.ok(urls.includes("https://soundcloud.com/a/t2"), "upload made while closed is enqueued: " + JSON.stringify(urls));
  assert.ok(!urls.includes("https://soundcloud.com/a/t1"), "backlog stays seen");
  e2.stop();

  // removing a watch is persisted too
  const e3 = createEngine(opts);
  e3.removeWatch("https://soundcloud.com/artist");
  e3.stop();
  assert.strictEqual(createEngine(opts).watches().length, 0);
});

test("set watches accept both {collection:[...]} and bare-array playlist feeds", async () => {
  for (const wrap of [(rows) => rows, (rows) => ({ collection: rows })]) {
    const dir = tmp();
    let rows = [{ permalink_url: "https://soundcloud.com/a/t1", title: "T1" }];
    const eng = createEngine({
      ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), spawn: () => hangingChild([]),
      apiGet: async (p) => {
        if (p.startsWith("/resolve")) return { id: 9 };
        if (p.startsWith("/playlists/9/tracks")) return wrap(rows);
        throw new Error("bad path " + p);
      },
    });
    eng.addWatch("https://soundcloud.com/a/sets/ep");
    await eng.tick();
    rows = [...rows, { permalink_url: "https://soundcloud.com/a/t2", title: "T2" }];
    await eng.tick();
    assert.ok(eng.list().some((j) => j.url === "https://soundcloud.com/a/t2"), "new playlist track enqueued for shape " + JSON.stringify(wrap([])));
    eng.stop();
  }
});

// ---- bug 5: job.file points at the deleted pre-conversion file -------------------------------------
test("job.file is the final post-processed file (ExtractAudio / already downloaded)", async () => {
  const cases = [
    ["[download] Destination: {d}/x.m4a\n[download] 100.0% of 1MiB\n[ExtractAudio] Destination: {d}/x.mp3\nDeleting original file {d}/x.m4a (pass -k to keep)\n", "x.mp3"],
    ["[download] {d}/y.mp3 has already been downloaded\n", "y.mp3"],
  ];
  for (const [out, want] of cases) {
    const dir = tmp();
    const eng = createEngine({ ...sched, fs, bin: "x", downloadsDir: dir, manifestFile: path.join(dir, "m.json"), spawn: () => okChild(out.split("{d}").join(dir)) });
    eng.enqueue(["https://soundcloud.com/a/one"]);
    await waitFor(() => eng.stats().done === 1);
    assert.strictEqual(eng.list()[0].file, path.join(dir, want));
    const m = JSON.parse(fs.readFileSync(path.join(dir, "m.json"), "utf8"));
    assert.strictEqual(m.items["https://soundcloud.com/a/one"].file, path.join(dir, want));
  }
});
