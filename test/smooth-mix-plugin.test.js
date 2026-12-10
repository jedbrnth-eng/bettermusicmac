// Smooth Mix inside the REAL plugins/audiofx.js (vm, fake Web Audio, virtual clock). Off = the fade gain is never
// written; on = muted intro search + landing, last-seconds fade-out, next-track fade-in, all on the ONE element.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const fx = require("../core/audiofx");
const SM = require("../core/smooth-mix");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "audiofx.js"), "utf8");
const WATCH = fs.readFileSync(path.join(__dirname, "..", "plugins", "page-watch.js"), "utf8"); // injected first by startup.js

function makeEnv({ saved = {}, smooth = false, lib = true, rave = null } = {}) {
  let now = 1_000_000;
  const timers = [];
  const setInterval = (fn, ms) => { timers.push({ fn, ms, next: now + ms }); return timers.length; };
  const setTimeout = (fn, ms) => { timers.push({ fn, ms, next: now + ms, once: true }); return timers.length; };
  const clearTimer = (id) => { if (timers[id - 1]) timers[id - 1].dead = true; };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let t = null;
      for (const x of timers) if (!x.dead && x.next <= end && (!t || x.next < t.next)) t = x;
      if (!t) break;
      now = t.next;
      if (t.once) t.dead = true; else t.next += t.ms;
      t.fn();
    }
    now = end;
  }
  const contexts = [];
  const gainWrites = [];
  class Node {
    constructor(ctx, kind) { this.ctx = ctx; this.context = ctx; this.kind = kind; this.inputs = new Set(); }
    connect(n) { n.inputs.add(this); return n; }
    disconnect(n) { if (n) n.inputs.delete(this); else for (const x of this.ctx.nodes) x.inputs.delete(this); }
    factor() { return 1; }
  }
  class DestNode extends Node {}
  function signal(node, seen = new Set()) {
    if (seen.has(node)) return 0;
    seen.add(node);
    if (node.kind === "source") return node.el.paused ? 0 : node.el.level();
    let s = 0;
    for (const i of node.inputs) s += signal(i, new Set(seen));
    return s * node.factor();
  }
  class Ctx {
    constructor() { this.state = "running"; this.nodes = []; this.destination = this.mk("destination", null, DestNode); this.sources = []; contexts.push(this); }
    mk(kind, extra, K = Node) { const n = Object.assign(new K(this, kind), extra || {}); this.nodes.push(n); return n; }
    resume() { return Promise.resolve(); }
    createMediaElementSource(el) {
      if (el.__hasSource) throw new Error("InvalidStateError");
      el.__hasSource = true;
      const n = this.mk("source", { el });
      this.sources.push(n);
      return n;
    }
    createBiquadFilter() { return this.mk("biquad", { frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 } }); }
    createGain() {
      const n = this.mk("gain");
      let v = 1;
      n.gain = { get value() { return v; }, set value(x) { gainWrites.push({ node: n, v: x }); v = x; } };
      n.factor = function () { return this.gain.value; };
      return n;
    }
    createDynamicsCompressor() { return this.mk("compressor", { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 } }); }
    createAnalyser() {
      const n = this.mk("analyser", { fftSize: 2048 });
      n.getFloatTimeDomainData = function (buf) { const s = signal(this); buf.fill(0); buf[0] = s; buf[1] = -s; };
      return n;
    }
  }
  // play/pause fire their events; a playing element fires timeupdate every 250 ms (plugins/page-watch.js listens)
  const allMedia = [];
  class HTMLMediaElement {
    constructor() { this.paused = true; this.muted = false; this.playbackRate = 1; this.tagName = "AUDIO"; this.__t = 0; this.__since = 0; this.duration = NaN; this.currentSrc = ""; this.levelAt = () => 0; this.seeks = []; this.__l = {}; allMedia.push(this); }
    __fire(type) { for (const f of this.__l[type] || []) f({ type, target: this }); }
    get currentTime() { return this.paused ? this.__t : Math.min(this.duration || Infinity, this.__t + ((now - this.__since) / 1000) * this.playbackRate); }
    set currentTime(v) { this.seeks.push({ from: this.currentTime, to: v }); this.__t = v; this.__since = now; }
    level() { return this.levelAt(this.currentTime); }
    play() { if (this.paused) { this.__since = now; this.paused = false; this.__fire("play"); } return Promise.resolve(); }
    pause() { if (!this.paused) { this.__t = this.currentTime; this.paused = true; this.__fire("pause"); } }
    addEventListener(t, f) { (this.__l[t] = this.__l[t] || []).push(f); }
  }
  timers.push({ fn: () => { for (const m of allMedia) if (!m.paused) m.__fire("timeupdate"); }, ms: 250, next: now + 250, harness: true });
  const fakeEl = (tag) => ({ tagName: String(tag).toUpperCase(), style: {}, children: [], appendChild(c) { this.children.push(c); return c; }, addEventListener() {}, remove() {} });
  const document = {
    body: { appendChild(c) { return c; } }, createElement: fakeEl, getElementById: () => null,
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
  };
  const store = { "tunely.fx": JSON.stringify(saved) };
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const ctxObj = {
    document, localStorage, setInterval, setTimeout, clearInterval: clearTimer, clearTimeout: clearTimer,
    Date: { now: () => now },
    AudioContext: Ctx, BaseAudioContext: class {}, AudioNode: Node, AudioDestinationNode: DestNode, HTMLMediaElement, console,
    Float32Array, Uint8Array, Math, JSON, Number, Array, Object, Promise, WeakMap, WeakSet, Set, Map, String, Error,
    __tunelyFxSpec: fx.spec(),
  };
  ctxObj.window = ctxObj;
  if (rave) ctxObj.__tunelyRave = rave;
  vm.createContext(ctxObj);
  if (lib) vm.runInContext(SM.pageLibScript(smooth), ctxObj); // exactly what startup.js injects
  else ctxObj.__tunelySmoothOn = smooth;
  vm.runInContext(WATCH, ctxObj, { filename: "plugins/page-watch.js" });
  vm.runInContext(PLUGIN, ctxObj, { filename: "plugins/audiofx.js" });

  // SoundCloud's player graph: per track  gain -> gain -> gain -> destination, element wrapped before play().
  const scCtx = new Ctx();
  function scTrack({ d, levelAt, src }) {
    const el = new HTMLMediaElement();
    el.duration = d; el.levelAt = levelAt; el.currentSrc = src;
    const a = scCtx.createGain(), b = scCtx.createGain(), c = scCtx.createGain();
    a.connect(b); b.connect(c); c.connect(scCtx.destination);
    scCtx.createMediaElementSource(el).connect(a);
    return el;
  }
  const fadeNode = () => { const m = scCtx.nodes.filter((n) => n.kind === "biquad"); const last = m[m.length - 1]; return scCtx.nodes.find((n) => n.kind === "gain" && n.inputs.has(last)); };
  const out = () => signal(scCtx.destination);
  const ownTimers = () => timers.filter((t) => !t.harness && !t.dead && !t.once).map((t) => t.ms);
  return { win: ctxObj, advance, scTrack, fadeNode, out, gainWrites, ownTimers, api: () => ctxObj.__tunelyAudioFx, now: () => now };
}

const music = (from, amp = 0.5) => (t) => (t >= from ? amp : 0);

test("chain: the fade gain sits between the EQ and the make-up gain (after the meter), at unity", async () => {
  const env = makeEnv({ smooth: false });
  const el = env.scTrack({ d: 120, levelAt: music(0), src: "blob:a" });
  await el.play();
  env.advance(1000);
  const f = env.fadeNode();
  assert.ok(f, "fade node fed by the last EQ band");
  assert.equal(f.gain.value, 1);
  const makeup = env.win.__tunelyAudioFx && [...f.ctx.nodes].find((n) => n.kind === "gain" && n.inputs.has(f));
  assert.ok(makeup, "fade feeds the make-up gain");
  const meter = f.ctx.nodes.find((n) => n.kind === "analyser");
  assert.ok(!meter.inputs.has(f), "the meter is NOT after the fade (normalise never reads our fades)");
});

test("OFF (default): silent intro + track end -> no seek, the fade gain is never written, output untouched", async () => {
  const env = makeEnv({ smooth: false });
  const el = env.scTrack({ d: 70, levelAt: music(6), src: "blob:a" });
  await el.play();
  for (let i = 0; i < 700; i++) env.advance(100); // the whole track
  assert.equal(el.seeks.length, 0);
  const f = env.fadeNode();
  assert.equal(env.gainWrites.filter((w) => w.node === f).length, 0, "never touched while off");
  assert.equal(env.api().smooth.state().wrote, false);
  assert.equal(env.api().smooth.log().length, 0);
});

test("ON: silent intro -> muted search, lands before the first audio, never an audible probe", async () => {
  const env = makeEnv({ smooth: true });
  const el = env.scTrack({ d: 180, levelAt: music(8.2), src: "blob:a" });
  await el.play();
  const heard = [];
  for (let i = 0; i < 120; i++) { env.advance(100); heard.push({ t: el.currentTime, out: env.out(), g: env.fadeNode().gain.value }); }
  const st = env.api().smooth.state();
  assert.equal(st.plan.introReason, "skipped", JSON.stringify(st.plan));
  assert.ok(st.plan.landed <= 8.2 && st.plan.landed >= 8.2 - 0.6, "landed " + st.plan.landed);
  assert.ok(el.seeks.length >= 2, "jumped forward");
  // every reading where the playhead was inside music BEFORE the landing was muted
  const landIdx = heard.findIndex((h) => h.t >= st.plan.landed && h.t < st.plan.landed + 0.2 && h.g < 1);
  for (const h of heard.slice(0, Math.max(0, landIdx))) assert.equal(h.out, 0, "probe heard at t=" + h.t.toFixed(2));
  assert.ok(heard[heard.length - 1].out > 0.4, "music plays at full level after the landing");
  const searchWall = heard.findIndex((h) => h.g === 1 && h.t > 8) / 10; // seconds of wall time before full gain
  assert.ok(searchWall > 0 && searchWall < 4, "search + landing took " + searchWall + " s of wall time");
});

test("ON: last 4 s fade out, SoundCloud's next element fades in over 1.5 s (one element at a time)", async () => {
  const env = makeEnv({ smooth: true });
  const a = env.scTrack({ d: 75, levelAt: music(0), src: "blob:a" });
  await a.play();
  for (let i = 0; i < 690; i++) env.advance(100); // to 69 s
  const env1 = [];
  while (a.currentTime < 75) { env.advance(100); env1.push({ t: a.currentTime, g: env.fadeNode().gain.value }); }
  const g = (t) => env1.find((x) => Math.abs(x.t - t) < 0.051).g;
  assert.equal(g(70.5), 1);
  assert.ok(Math.abs(g(73) - Math.SQRT1_2) < 0.05, "half way through the fade " + g(73));
  assert.ok(env1[env1.length - 1].g < 0.05, "faded out at the end");
  // SoundCloud advances by itself: the old element is done, the next one plays
  a.pause();
  const b = env.scTrack({ d: 120, levelAt: music(0), src: "blob:b" });
  await b.play();
  const env2 = [];
  for (let i = 0; i < 30; i++) { env.advance(100); env2.push({ t: b.currentTime, g: env.fadeNode().gain.value }); }
  assert.ok(env2[0].g < 0.3, "starts low " + env2[0].g);
  assert.ok(env2.find((x) => x.t > 0.7 && x.t < 0.9).g < 0.95, "still rising mid fade-in");
  assert.equal(env2[env2.length - 1].g, 1, "full after ~1.5 s");
  assert.equal(b.seeks.length, 0);
  assert.ok(env.api().smooth.log().length > 50, "envelope log for the live proof");
});

test("ON then switched OFF mid-fade: unity restored at once, nothing written afterwards", async () => {
  const env = makeEnv({ smooth: true });
  const a = env.scTrack({ d: 80, levelAt: music(0), src: "blob:a" });
  await a.play();
  for (let i = 0; i < 780; i++) env.advance(100); // 78 s, inside the fade
  assert.ok(env.fadeNode().gain.value < 0.9);
  env.api().smooth.setEnabled(false);
  assert.equal(env.fadeNode().gain.value, 1);
  const n = env.gainWrites.length;
  a.__t = 10; a.__since = env.now(); // replay from 10 s
  for (let i = 0; i < 100; i++) env.advance(100);
  assert.equal(env.gainWrites.filter((w) => w.node === env.fadeNode()).length, env.gainWrites.slice(0, n).filter((w) => w.node === env.fadeNode()).length);
});

test("ON: a resumed long mix (Player+ moved it) and a short track are left alone", async () => {
  const env = makeEnv({ smooth: true });
  const mix = env.scTrack({ d: 3600, levelAt: (t) => (t > 1800 ? 0.5 : 0), src: "blob:mix" });
  mix.__t = 1790;
  await mix.play();
  for (let i = 0; i < 100; i++) env.advance(100);
  assert.equal(mix.seeks.length, 0);
  assert.equal(env.fadeNode().gain.value, 1);
  mix.pause();
  const short = env.scTrack({ d: 40, levelAt: music(5), src: "blob:short" });
  await short.play();
  for (let i = 0; i < 400; i++) env.advance(100);
  assert.equal(short.seeks.length, 0);
  assert.ok(env.api().smooth.log().every((x) => x.g === 1), "gain 1 throughout");
});

test("beat-aware: Rave running + locked at 128 BPM -> the fade-out is 2 bars (3.75 s)", async () => {
  const rave = { state: () => ({ open: true, popout: false, locked: true, bpm: 128 }) };
  const env = makeEnv({ smooth: true, rave });
  const a = env.scTrack({ d: 90, levelAt: music(0), src: "blob:a" });
  await a.play();
  for (let i = 0; i < 700; i++) env.advance(100);
  assert.deepEqual(JSON.parse(JSON.stringify(env.api().smooth.state().plan.fade)), { sec: 3.75, bars: 2, beatAware: true, bpm: 128 });
});

test("without the planner library the plugin does nothing (and EQ/normalise still work)", async () => {
  const env = makeEnv({ smooth: true, lib: false, saved: { preset: "bass" } });
  const el = env.scTrack({ d: 70, levelAt: music(6), src: "blob:a" });
  await el.play();
  for (let i = 0; i < 700; i++) env.advance(100);
  assert.equal(el.seeks.length, 0);
  assert.equal(env.api().smooth.state().wrote, false);
  assert.equal(env.api().available(), true);
});

test("live regression: buffering start (readyState 2) then a seek to 128 s -> the plugin never jumps", async () => {
  const env = makeEnv({ smooth: true });
  const el = env.scTrack({ d: 142, levelAt: () => 0, src: "blob:city-ports" });
  el.readyState = 2; // HAVE_CURRENT_DATA: starving
  await el.play();
  for (let i = 0; i < 30; i++) env.advance(100);
  el.currentTime = 128; // Player+ / timeline click
  el.readyState = 4;
  el.levelAt = () => 0.4;
  const n = el.seeks.length;
  for (let i = 0; i < 50; i++) env.advance(100);
  assert.equal(el.seeks.length, n, JSON.stringify(el.seeks));
  assert.equal(env.fadeNode().gain.value, 1);
});

test("the 100 ms planner clock runs only while Smooth Mix is on AND a track plays", async () => {
  const off = makeEnv({ smooth: false });
  const a = off.scTrack({ d: 120, levelAt: music(0), src: "blob:a" });
  await a.play();
  off.advance(2000);
  assert.deepEqual(off.ownTimers(), [], "off: no planner clock even while playing");
  const env = makeEnv({ smooth: true });
  assert.deepEqual(env.ownTimers(), [], "on, nothing playing: no clock");
  const el = env.scTrack({ d: 120, levelAt: music(0), src: "blob:a" });
  await el.play();
  assert.deepEqual(env.ownTimers(), [100], "on + playing: the planner clock runs");
  el.pause();
  assert.deepEqual(env.ownTimers(), [], "paused: clock stopped");
  await el.play();
  assert.deepEqual(env.ownTimers(), [100]);
  env.api().smooth.setEnabled(false);
  assert.deepEqual(env.ownTimers(), [], "switched off while playing: clock stopped");
});
