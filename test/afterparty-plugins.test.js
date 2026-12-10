"use strict";
// Afterparty mode in the page: the REAL plugins/rave.js (calm pool, >= 2 min auto changes, no Drop Sync ramp, lower
// energy cap) and the REAL plugins/audiofx.js (warm tilt added to the user's EQ, ramped in, restored exactly after).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { makeEnv } = require("./rave-env");
const ap = require("../core/afterparty");
const fx = require("../core/audiofx");

// 2 looks + 9 MilkDrop presets ordered calm -> energetic, like the real catalogue
const NAMES = ["M0", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"];
function raveEnv(opts) {
  const env = makeEnv(opts);
  env.win.__tunelyButterchurn.names = NAMES.slice();
  const frames = [];
  const capture = (kind) => (canvas) => ({
    canvas, set(id, blend) { env.eng.set.push([id, blend]); return true; }, blending: () => false,
    render(f) { frames.push({ kind, energy: f.energy }); }, resize() {}, destroy() {},
  });
  env.win.__tunelyRaveTestEngines = { look: capture("look"), milk: capture("milk") };
  return Object.assign(env, { frames });
}
const ids = (env) => env.api().stats().events.filter((e) => e.why === "auto" || e.why === "afterparty").map((e) => [e.why, e.preset, e.t]);

test("calmPool: the calmest third of the MilkDrop presets plus Northern Lights; nextInPool cycles in list order", () => {
  const { calmPool, nextInPool } = makeEnv().api().util;
  const list = [{ id: "rl-northern-lights", engine: "look" }, { id: "rl-silk", engine: "look" }].concat(NAMES.map((n) => ({ id: "md:" + n, engine: "milk" })));
  const pool = JSON.parse(JSON.stringify(calmPool(list, "rl-northern-lights")));
  assert.deepEqual(pool, [0, 2, 3, 4], "Northern Lights + M0..M2 (9 / 3 = 3)");
  assert.equal(nextInPool(pool, 0), 2);
  assert.equal(nextInPool(pool, 4), 0, "wraps");
  assert.equal(nextInPool(pool, 7), 0, "an energetic preset goes to the first calm one after it (wrapping)");
  assert.equal(nextInPool(pool, 1), 2, "Silk (not in the pool) -> next calm entry");
  // 46 real presets -> 16 kept (ceil), never empty
  const big = Array.from({ length: 46 }, (_, i) => ({ id: "md:" + i, engine: "milk" }));
  assert.equal(calmPool(big, "x").length, 16);
  assert.equal(calmPool([{ id: "a", engine: "look" }, { id: "b", engine: "look" }], "a").length, 2, "no MilkDrop: whole list");
  assert.equal(calmPool([], "a").length, 0);
});

test("shouldAdvance: minDwell (Afterparty) raises the wait to >= 2 min, locked or not; 0 = unchanged", () => {
  const { shouldAdvance } = makeEnv().api().util;
  const base = { auto: true, blending: false, locked: true, newBeat: true, beatIdx: 64, sinceSwitch: 50 };
  assert.equal(shouldAdvance(base), true);
  assert.equal(shouldAdvance({ ...base, minDwell: 0 }), true);
  assert.equal(shouldAdvance({ ...base, minDwell: 120 }), false);
  assert.equal(shouldAdvance({ ...base, minDwell: 120, sinceSwitch: 121 }), true);
  assert.equal(shouldAdvance({ ...base, locked: false, sinceSwitch: 100, minDwell: 120 }), false);
  assert.equal(shouldAdvance({ ...base, locked: false, sinceSwitch: 120, minDwell: 120 }), true);
});

test("Rave, Afterparty on: an energetic look blends to a calm one; auto changes stay in the pool, >= 120 s apart, slow blends", () => {
  const env = raveEnv({ saved: { preset: "md:M7", auto: true } });
  env.api().open({});
  env.advance(3000);
  assert.equal(env.api().state().preset, "md:M7");
  assert.equal(env.api().state().afterparty, false);
  env.win.__tunelyAfterparty = ap.pageFlag(true);
  env.advance(1000);
  const st = env.api().state();
  assert.equal(st.afterparty, true);
  assert.equal(st.preset, "rl-northern-lights", "M7 -> first calm entry after it, wrapping");
  assert.equal(st.calm, true);
  const moved = env.eng.set.at(-1);
  assert.ok(moved[1] >= 8 || moved[1] === 0, "slow blend (or a cross-engine fade start): " + moved[1]);
  env.advance(600000); // 10 min
  const ev = ids(env).filter((e) => e[0] === "auto");
  assert.ok(ev.length >= 3, "auto still advances: " + ev.length);
  const calm = new Set(["rl-northern-lights", "md:M0", "md:M1", "md:M2"]);
  for (const e of ev) assert.ok(calm.has(e[1]), "auto picked " + e[1]);
  const times = [ids(env).find((e) => e[0] === "afterparty")[2]].concat(ev.map((e) => e[2]));
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 120, "gap " + (times[i] - times[i - 1]).toFixed(1) + " s");
  env.api().close();
});

test("Rave, Afterparty off (no flag / on:false): auto-advance exactly as before (every ~40 s, any preset)", () => {
  const env = raveEnv({ saved: { preset: "md:M5", auto: true } });
  env.win.__tunelyAfterparty = ap.pageFlag(false);
  env.api().open({});
  env.advance(300000);
  const ev = ids(env);
  assert.equal(ev.filter((e) => e[0] === "afterparty").length, 0);
  assert.ok(ev.length >= 4, "normal pace: " + ev.length + " changes in 5 min");
  assert.ok(ev.some((e) => /md:M[6-8]/.test(e[1])), "energetic presets still reached");
  assert.equal(env.api().state().afterparty, false);
  env.api().close();
});

test("Rave, Afterparty: frame energy capped; ends -> normal again", () => {
  const off = raveEnv({ saved: { preset: "md:M0", auto: true } });
  off.api().open({}); off.advance(10000);
  const maxOff = Math.max(...off.frames.slice(-300).map((f) => f.energy));
  off.api().close();
  const env = raveEnv({ saved: { preset: "md:M0", auto: true } });
  env.win.__tunelyAfterparty = ap.pageFlag(true);
  env.api().open({});
  env.advance(10000);
  const maxOn = Math.max(...env.frames.slice(-300).map((f) => f.energy));
  assert.ok(maxOn <= 0.6 + 1e-9, "capped: " + maxOn);
  assert.ok(maxOff > maxOn, "the cap actually bites on this music: off " + maxOff + " vs on " + maxOn);
  // the window ends: the next frame is normal
  env.win.__tunelyAfterparty = ap.pageFlag(false);
  env.advance(1000);
  assert.equal(env.api().state().afterparty, false);
  env.api().close();
});

test("Rave pop-out window (remote) ignores the flag: the page decides", () => {
  const env = makeEnv({ remote: true });
  env.win.__tunelyAfterparty = ap.pageFlag(true);
  assert.equal(env.api().util.readAfterparty() !== null, true, "pure reader sees it");
  // remote never runs pageFrame: nothing to assert beyond loading cleanly
});

// ---------------------------------------------------------------- Audio FX ------------------------------------------
const FX = fs.readFileSync(path.join(__dirname, "..", "plugins", "audiofx.js"), "utf8");
const FX_WATCH = fs.readFileSync(path.join(__dirname, "..", "plugins", "page-watch.js"), "utf8");
function fxEnv(saved) {
  let now = 0;
  const timers = [];
  const setInterval = (fn, ms) => { timers.push({ fn, ms, next: ms }); return timers.length; };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let t = null;
      for (const x of timers) if (x.next <= end && (!t || x.next < t.next)) t = x;
      if (!t) break;
      now = t.next; t.next += t.ms; t.fn();
    }
    now = end;
  }
  class Node {
    constructor(ctx, kind) { this.context = ctx; this.kind = kind; }
    connect(n) { return n; }
    disconnect() {}
  }
  class DestNode extends Node {}
  class Ctx {
    constructor() { this.nodes = []; this.destination = new DestNode(this, "dest"); contexts.push(this); }
    mk(kind, extra) { const n = Object.assign(new Node(this, kind), extra); this.nodes.push(n); return n; }
    createBiquadFilter() { return this.mk("biquad", { type: "", frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 } }); }
    createGain() { return this.mk("gain", { gain: { value: 1 } }); }
    createDynamicsCompressor() { return this.mk("comp", { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 } }); }
    createAnalyser() { return this.mk("analyser", { fftSize: 2048, getFloatTimeDomainData(b) { b.fill(0); } }); }
    createMediaElementSource() { return this.mk("source", {}); }
  }
  const contexts = [];
  const store = { "tunely.fx": JSON.stringify(saved) };
  const el = () => ({ style: {}, children: [], appendChild(c) { this.children.push(c); return c; }, addEventListener() {}, remove() {} });
  // SoundCloud's playing element: the plugin ticks on its timeupdate (every 250 ms, via plugins/page-watch.js)
  class HTMLMediaElement {
    constructor() { this.paused = true; this.muted = false; this.playbackRate = 1; this.currentTime = 0; this.__l = {}; }
    addEventListener(t, f) { (this.__l[t] = this.__l[t] || []).push(f); }
    fire(type) { for (const f of this.__l[type] || []) f({ type, target: this }); }
    play() { this.paused = false; this.fire("play"); return Promise.resolve(); }
    pause() { this.paused = true; this.fire("pause"); }
  }
  const win = {
    document: { body: el(), createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    setInterval, setTimeout: setInterval, clearInterval() {}, clearTimeout() {}, performance: { now: () => now },
    AudioContext: Ctx, BaseAudioContext: class {}, AudioNode: Node, AudioDestinationNode: DestNode,
    HTMLMediaElement, HTMLAudioElement: class {}, console, Float32Array, Uint8Array, Math, JSON, Number, Array, Object, Promise, WeakMap, WeakSet, Set, Map, String, Error,
    __tunelyFxSpec: fx.spec(),
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(FX_WATCH, win, { filename: "plugins/page-watch.js" });
  vm.runInContext(FX, win, { filename: "plugins/audiofx.js" });
  // SoundCloud's player graph connects to its own speakers -> re-routed into the EQ chain (attached)
  const sc = new Ctx();
  win.AudioNode.prototype.connect.call(new Node(sc, "scgain"), sc.destination);
  const filters = () => sc.nodes.filter((n) => n.kind === "biquad").map((f) => f.gain.value);
  const media = new HTMLMediaElement(); // (page-wrapped by SoundCloud in the real page; only its clock matters here)
  media.play();
  timers.push({ fn: () => { media.currentTime += 0.25; if (!media.paused) media.fire("timeupdate"); }, ms: 250, next: 250 });
  return { win, advance, filters, store, media, api: () => win.__tunelyAudioFx };
}
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

test("Audio FX: no flag = the user's EQ exactly; tilt ramps in over 30 s; ending ramps it back and restores exactly", () => {
  const user = [2, 1, 0, 0, -1, 0, 0, 1, 3, 11];
  const env = fxEnv({ preset: "flat", gains: user });
  env.advance(1000);
  assert.equal(env.api().available(), true);
  assert.ok(near(env.filters(), user), "untouched: " + env.filters());
  env.win.__tunelyAfterparty = ap.pageFlag(true);
  env.advance(15000);
  const half = env.api().afterparty.state();
  assert.ok(half.mix > 0.4 && half.mix < 0.6, "half-way after 15 s: " + half.mix);
  env.advance(16000);
  const full = env.api().afterparty.state();
  assert.equal(full.mix, 1);
  const want = user.map((g, i) => Math.max(-12, Math.min(12, g + ap.TILT[i])));
  assert.ok(near(env.filters(), want), "user + tilt (16 kHz clamped at +12 not exceeded): " + env.filters());
  assert.equal(env.filters()[9], 8, "11 - 3");
  assert.deepEqual(JSON.parse(env.store["tunely.fx"] || JSON.stringify({ gains: user })).gains, user, "saved EQ never changed");
  assert.deepEqual(Array.from(env.api().get().gains), user);
  // the window ends
  env.win.__tunelyAfterparty = ap.pageFlag(false);
  env.advance(10000);
  assert.ok(env.api().afterparty.state().mix > 0 && env.api().afterparty.state().mix < 1, "eases out, not a jump");
  env.advance(25000);
  assert.equal(env.api().afterparty.state().mix, 0);
  assert.ok(near(env.filters(), user), "restored exactly: " + env.filters());
});

test("Audio FX: the user changes EQ mid-window -> tilt rides on the new EQ; junk flag is ignored", () => {
  const env = fxEnv({ preset: "flat" });
  env.win.__tunelyAfterparty = ap.pageFlag(true, { rampSec: 0 });
  env.advance(1000);
  assert.ok(near(env.filters(), ap.TILT), "flat + tilt: " + env.filters());
  env.api().set({ preset: "bass", gains: fx.preset("bass").gains });
  env.advance(400);
  assert.ok(near(env.filters(), fx.preset("bass").gains.map((g, i) => g + ap.TILT[i])));
  env.win.__tunelyAfterparty = { on: true, tilt: [99, "x"] }; // wrong length: keeps the last good tilt
  env.advance(400);
  assert.ok(env.filters().every((g) => Math.abs(g) <= 12));
  env.win.__tunelyAfterparty = null;
  env.advance(31000);
  assert.ok(near(env.filters(), fx.preset("bass").gains), "flag gone -> back to the user's EQ");
});
