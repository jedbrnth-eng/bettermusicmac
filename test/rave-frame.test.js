// Rave window: the analyser frame format and the preset-sync message (plugins/rave-frame.js). Pure; the same file is
// injected into the SoundCloud page (packs), required by the main process (checks before forwarding) and loaded by the
// Rave window (reads). Everything that crosses a process boundary is checked here: fixed size, finite, clamped.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const F = require("../plugins/rave-frame");

const sampleFrame = (over = {}) => {
  const m = new Uint8Array(1024), l = new Uint8Array(1024), r = new Uint8Array(1024);
  for (let i = 0; i < 1024; i++) { m[i] = 128 + Math.round(60 * Math.sin(i / 7)); l[i] = (i * 3) & 255; r[i] = 255 - l[i]; }
  return { time: 12.5, dt: 1 / 60, bass: 0.4, mid: 0.25, kick: 0.9, beat: 0.7, bclk: 1234.25, energy: 0.6, rms: 0.2, silent: false, levels: { timeByteArray: m, timeByteArrayL: l, timeByteArrayR: r }, ...over };
};

test("frame: fixed size, small (one 60 Hz frame is ~3 KB)", () => {
  assert.equal(F.FRAME_BYTES, 3136);
  assert.ok(F.FRAME_BYTES < 4096);
  const out = F.packFrame(sampleFrame(), 7, 1793833140123.25);
  assert.ok(out instanceof Uint8Array);
  assert.equal(out.length, F.FRAME_BYTES);
});

test("frame: pack -> read round-trips every field and all three waveforms", () => {
  const f = sampleFrame();
  const x = F.readFrame(F.packFrame(f, 42, 1793833140123.25));
  assert.ok(x);
  assert.equal(x.seq, 42);
  assert.equal(x.sampleT, 1793833140123.25, "epoch ms keeps sub-ms precision (float64)");
  for (const k of ["time", "dt", "bass", "mid", "kick", "beat", "bclk", "energy", "rms"]) assert.ok(Math.abs(x[k] - f[k]) < 1e-3, k + " " + x[k]);
  assert.equal(x.beatIdx, 1234);
  assert.equal(x.silent, false);
  assert.deepEqual(Array.from(x.levels.timeByteArray), Array.from(f.levels.timeByteArray));
  assert.deepEqual(Array.from(x.levels.timeByteArrayL), Array.from(f.levels.timeByteArrayL));
  assert.deepEqual(Array.from(x.levels.timeByteArrayR), Array.from(f.levels.timeByteArrayR));
  assert.equal(F.readFrame(F.packFrame(sampleFrame({ silent: true }), 1, 1)).silent, true);
});

test("frame: reuses the caller's buffer (no allocation per frame in the page)", () => {
  const buf = new Uint8Array(F.FRAME_BYTES);
  assert.equal(F.packFrame(sampleFrame(), 1, 5, buf), buf);
});

test("frame: wrong size, wrong version, non-finite or wild numbers are rejected", () => {
  const good = F.packFrame(sampleFrame(), 1, 1000);
  assert.ok(F.checkFrame(good));
  assert.equal(F.checkFrame(good.slice(0, 100)), false);
  assert.equal(F.checkFrame(new Uint8Array(F.FRAME_BYTES + 1)), false);
  for (const bad of [null, undefined, "x".repeat(3136), [1, 2, 3], { length: 3136 }, 3136, new Float32Array(784)]) assert.equal(F.checkFrame(bad), false, String(bad && bad.constructor && bad.constructor.name));
  const v = good.slice(); v[0] = 9;
  assert.equal(F.checkFrame(v), false, "unknown version");
  const nan = good.slice(); new DataView(nan.buffer).setFloat32(16, NaN, true);
  assert.equal(F.checkFrame(nan), false, "NaN dt");
  const inf = good.slice(); new DataView(inf.buffer).setFloat64(8, Infinity, true);
  assert.equal(F.checkFrame(inf), false, "infinite sample time");
  assert.equal(F.readFrame(nan), null);
  // out-of-range values are clamped on read, not trusted
  const loud = F.readFrame(F.packFrame(sampleFrame({ bass: 50, mid: -3, kick: 9, beat: 2, energy: 7, dt: 5 }), 1, 1));
  assert.deepEqual([loud.bass, loud.mid, loud.kick, loud.beat, loud.energy], [1, 0, 1, 1, 1]);
  assert.ok(loud.dt <= 0.25);
});

test("frame: works on views into a bigger buffer and across realms (IPC hands over Buffers / copies)", () => {
  const good = F.packFrame(sampleFrame(), 3, 77);
  const big = new Uint8Array(F.FRAME_BYTES + 64);
  big.set(good, 32);
  const view = big.subarray(32, 32 + F.FRAME_BYTES);
  assert.equal(F.readFrame(view).seq, 3);
  assert.equal(F.readFrame(Buffer.from(good)).seq, 3);
  const other = vm.runInNewContext("new Uint8Array(" + F.FRAME_BYTES + ")");
  other.set(good);
  assert.equal(F.readFrame(other).seq, 3, "a Uint8Array from another realm (contextBridge copy)");
});

test("sync: preset id, blend, run/idle flags and optional text; strict shape, capped sizes", () => {
  const s = F.makeSync({ preset: "md:Martin - liquid arrows", blend: 2.5, seq: 4, run: true, idle: false, title: "Mix", artist: "DJ" });
  assert.equal(typeof s, "string");
  assert.ok(s.length <= F.SYNC_MAX);
  assert.deepEqual(F.parseSync(s), { preset: "md:Martin - liquid arrows", blend: 2.5, seq: 4, run: true, idle: false, title: "Mix", artist: "DJ" });
  assert.deepEqual(F.parseSync(F.makeSync({ preset: "rl-silk", blend: 0, seq: 0, run: false })), { preset: "rl-silk", blend: 0, seq: 0, run: false, idle: false, title: "", artist: "" });
  // the removed Drop Sync countdown: a `drop` field is neither sent nor read
  assert.equal("drop" in JSON.parse(F.makeSync({ preset: "rl-silk", seq: 1, run: true, drop: "DROP IN 0:12" })), false);
  assert.equal("drop" in F.parseSync(JSON.stringify({ v: 1, p: "rl-silk", b: 1, s: 1, run: true, idle: false, title: "", artist: "", drop: "DROP IN 0:12" })), false);
  // long page text is cut, control chars removed
  const long = F.parseSync(F.makeSync({ preset: "rl-silk", seq: 1, run: true, title: "T\u0000\u0007".repeat(500), artist: "a".repeat(500) }));
  assert.ok(long.title.length <= 120 && !/[\u0000-\u001f]/.test(long.title));
  assert.ok(long.artist.length <= 80);
  assert.ok(F.makeSync({ preset: "rl-silk", seq: 1, run: true, title: "x".repeat(5000), artist: "y".repeat(5000) }).length <= F.SYNC_MAX);
});

test("sync: anything else is refused", () => {
  const ok = { v: 1, p: "rl-silk", b: 1, s: 1, run: true, idle: false, title: "", artist: "" };
  const j = (o) => JSON.stringify(o);
  assert.ok(F.parseSync(j(ok)));
  assert.ok(F.parseSync(ok), "an already-parsed object is checked the same way");
  for (const bad of [
    null, "", "{", "[]", "x".repeat(F.SYNC_MAX + 1), j({ ...ok, v: 2 }),
    j({ ...ok, p: "javascript:alert(1)" }), j({ ...ok, p: "" }), j({ ...ok, p: "md:" + "x".repeat(300) }), j({ ...ok, p: "rl-<b>" }), j({ ...ok, p: "md:a\nb" }),
    j({ ...ok, b: -1 }), j({ ...ok, b: 99 }), j({ ...ok, b: "2" }), j({ ...ok, s: 1.5 }), j({ ...ok, s: -1 }), j({ ...ok, run: "yes" }),
    j({ ...ok, title: 5 }),
  ]) assert.equal(F.parseSync(bad), null, String(bad).slice(0, 60));
});

test("the same file works in a page (window global) and in Node (module.exports)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "plugins", "rave-frame.js"), "utf8");
  const win = {}; win.window = win;
  vm.runInNewContext(src, win);
  assert.equal(win.__tunelyRaveFrame.FRAME_BYTES, F.FRAME_BYTES);
  assert.ok(Object.isFrozen(win.__tunelyRaveFrame));
  // a page that already defines CommonJS globals still gets the window global (the SoundCloud page may)
  const win2 = { module: { exports: {} } }; win2.window = win2;
  vm.runInNewContext(src, win2);
  assert.equal(typeof win2.__tunelyRaveFrame.packFrame, "function");
  assert.deepEqual(win2.module.exports, {});
  // packing in the page realm, reading in Node: the real path (page -> preload -> main)
  const packed = win.__tunelyRaveFrame.packFrame(sampleFrame(), 9, 123);
  assert.equal(F.readFrame(packed).seq, 9);
});
