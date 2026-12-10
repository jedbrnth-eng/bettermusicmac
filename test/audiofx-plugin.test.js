// Loads the REAL plugins/audiofx.js in a vm with a fake Web Audio graph and fake DETACHED media elements
// (SoundCloud creates its <audio> with createElement and never appends it, so querySelector finds nothing).
// The fake analyser reads "source peak x every gain upstream of it", so a meter placed after the make-up
// gain sees the boost it caused — exactly the bug class these tests guard.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const fx = require("../core/audiofx");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "audiofx.js"), "utf8");
// The shared page watcher the plugin is driven by (startup.js injects it first): the plugin ticks on the playing
// element's timeupdate events instead of a timer.
const WATCH = fs.readFileSync(path.join(__dirname, "..", "plugins", "page-watch.js"), "utf8");

function makeEnv({ saved = { normalise: true }, attachedToDom = false, playerBar = false } = {}) {
  // ---- fake timers (virtual clock) ----
  let now = 0;
  const timers = [];
  const setInterval = (fn, ms) => { timers.push({ fn, ms, next: ms }); return timers.length; };
  const setTimeout = (fn, ms) => { timers.push({ fn, ms, next: ms, once: true }); return timers.length; };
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

  // ---- fake Web Audio ----
  const contexts = [];
  class Node { // stands in for AudioNode: the plugin hooks AudioNode.prototype.connect/disconnect
    constructor(ctx, kind) { this.ctx = ctx; this.context = ctx; this.kind = kind; this.inputs = new Set(); }
    connect(n) { n.inputs.add(this); return n; }
    disconnect(n) {
      this.ctx.discLog.push([...arguments]);
      if (typeof n === "number") { for (const x of this.ctx.nodes) x.inputs.delete(this); return; } // disconnect(output)
      if (n) { if (!n.inputs.has(this)) throw new Error("InvalidAccessError: not connected to that node"); n.inputs.delete(this); }
      else for (const x of this.ctx.nodes) x.inputs.delete(this);
    }
    factor() { return 1; }
  }
  class DestNode extends Node {}
  function signal(node, seen = new Set()) {
    if (seen.has(node)) return 0;
    seen.add(node);
    if (node.kind === "source") return node.el.paused ? 0 : node.el.__peak;
    let s = 0;
    for (const i of node.inputs) s += signal(i, new Set(seen));
    return s * node.factor();
  }
  class Ctx {
    constructor() { this.state = "running"; this.discLog = []; this.nodes = []; this.destination = this.mk("destination", null, DestNode); this.sources = []; contexts.push(this); }
    mk(kind, extra, K = Node) { const n = Object.assign(new K(this, kind), extra || {}); this.nodes.push(n); return n; }
    resume() { this.state = "running"; return Promise.resolve(); }
    createMediaElementSource(el) {
      if (el.__hasSource) throw new Error("InvalidStateError: element already connected to a source node");
      el.__hasSource = true;
      const n = this.mk("source", { el });
      this.sources.push(n);
      return n;
    }
    createBiquadFilter() { return this.mk("biquad", { type: "", frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 } }); }
    createGain() {
      const n = this.mk("gain", { gain: { value: 1 } });
      n.factor = function () { return this.gain.value; };
      return n;
    }
    createDynamicsCompressor() {
      return this.mk("compressor", { threshold: { value: -24 }, knee: { value: 30 }, ratio: { value: 12 }, attack: { value: 0.003 }, release: { value: 0.25 } });
    }
    createAnalyser() {
      const n = this.mk("analyser", { fftSize: 2048 });
      n.getFloatTimeDomainData = function (buf) { const s = signal(this); buf.fill(0); buf[0] = s; buf[1] = -s; };
      return n;
    }
  }
  const destPeak = () => contexts.length ? signal(contexts[0].destination) : 0;

  // ---- fake DOM ----
  const appended = [];
  function fakeEl(tag) {
    const el = {
      tagName: String(tag).toUpperCase(), style: {}, children: [], textContent: "", id: "",
      appendChild(c) { this.children.push(c); return c; },
      addEventListener() {}, removeEventListener() {}, remove() {},
    };
    return el;
  }
  // currentTime runs on the virtual clock while playing (unless the stream is "stuck"); play/pause fire their events
  // and a playing element fires timeupdate every 250 ms, like Chromium
  const allMedia = [];
  class HTMLMediaElement {
    constructor() { this.paused = true; this.muted = false; this.playbackRate = 1; this.__peak = 0; this.tagName = "AUDIO"; this.__t = 0; this.__since = 0; this.stuck = false; this.__l = {}; allMedia.push(this); }
    get currentTime() { return this.paused || this.stuck ? this.__t : this.__t + (now - this.__since) / 1000; }
    play() { if (this.paused) { this.__since = now; this.paused = false; this.__fire("play"); } return Promise.resolve(); }
    pause() { if (!this.paused) { this.__t = this.currentTime; this.paused = true; this.__fire("pause"); } }
    addEventListener(t, f) { (this.__l[t] = this.__l[t] || []).push(f); }
    __fire(type) { for (const f of this.__l[type] || []) f({ type, target: this }); }
  }
  timers.push({ fn: () => { for (const m of allMedia) if (!m.paused) m.__fire("timeupdate"); }, ms: 250, next: 250, harness: true });
  class HTMLAudioElement extends HTMLMediaElement {}
  const domAudio = [];
  // SoundCloud's bottom player bar (.playControls__elements), when the test asks for one
  const bar = playerBar ? Object.assign(fakeEl("div"), { contains(c) { return this.children.includes(c); } }) : null;
  const document = {
    body: { appendChild(c) { appended.push(c); return c; } },
    createElement: (t) => fakeEl(t),
    getElementById: (id) => appended.find((x) => x.id === id) || (bar && bar.children.find((x) => x.id === id)) || null,
    querySelector: (sel) => (sel === "audio" && attachedToDom ? domAudio[0] || null : bar && sel === ".playControls__elements" ? bar : null),
    querySelectorAll: (sel) => (sel === "audio" && attachedToDom ? domAudio.slice() : []),
    addEventListener() {},
  };
  const store = { "tunely.fx": JSON.stringify(saved) };
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };

  const ctxObj = {
    document, localStorage, setInterval, setTimeout, clearInterval() {}, clearTimeout() {},
    performance: { now: () => now },
    AudioContext: Ctx, BaseAudioContext: class {}, AudioNode: Node, AudioDestinationNode: DestNode, HTMLMediaElement, HTMLAudioElement, console,
    Float32Array, Uint8Array, Math, JSON, Number, Array, Object, Promise, WeakMap, WeakSet, Set, Map, String, Error,
    __tunelyFxSpec: fx.spec(),
  };
  ctxObj.window = ctxObj;
  vm.createContext(ctxObj);
  vm.runInContext(WATCH, ctxObj, { filename: "plugins/page-watch.js" });
  vm.runInContext(PLUGIN, ctxObj, { filename: "plugins/audiofx.js" });

  // SoundCloud-style detached element: created, never appended.
  function newAudio(peak) {
    const el = new HTMLAudioElement();
    el.__peak = peak;
    domAudio.push(el);
    return el;
  }
  return { win: ctxObj, advance, destPeak, contexts, newAudio, Ctx, bar, appended, timers, api: () => ctxObj.__tunelyAudioFx };
}

test("attaches to a DETACHED media element when SoundCloud calls play(), EQ + speed apply", async () => {
  const env = makeEnv({ saved: { preset: "bass", rate: 1.5 } });
  const el = env.newAudio(0.5); // never in the DOM, querySelector('audio') is null
  env.advance(2000);
  assert.equal(env.api().available(), false, "nothing playing yet");
  await el.play();
  env.advance(1500);
  assert.equal(env.api().available(), true, "plugin found the detached, playing element");
  const ctx = env.contexts[0];
  assert.ok(ctx, "an AudioContext was created");
  assert.equal(ctx.sources.length, 1);
  assert.equal(el.playbackRate, 1.5, "speed applied to the playing element");
  const eq = ctx.nodes.filter((n) => n.kind === "biquad");
  assert.equal(eq.length, 10);
  assert.equal(eq[0].gain.value, 7, "bass preset reached the filters");
  assert.ok(env.destPeak() > 0, "the element's audio reaches the destination through the chain");
});

test("SoundCloud swapping between two elements (and back) keeps FX attached, one source per element", async () => {
  const env = makeEnv({ saved: { rate: 1.25 } });
  const a = env.newAudio(0.5), b = env.newAudio(0.5);
  await a.play(); env.advance(1500);
  assert.equal(env.api().available(), true);
  a.pause(); await b.play(); env.advance(1500);
  assert.equal(env.api().available(), true, "second element attached");
  assert.equal(b.playbackRate, 1.25);
  b.pause(); await a.play(); env.advance(1500);
  assert.equal(env.api().available(), true, "swapping back to an already-wrapped element stays available");
  assert.equal(env.contexts.length, 1, "one AudioContext");
  assert.equal(env.contexts[0].sources.length, 2, "createMediaElementSource called once per element");
  assert.ok(env.destPeak() > 0, "element A still audible through the chain after swapping back");
});

test("normalisation measures pre-makeup and reaches the target peak (no half-way convergence)", async () => {
  const env = makeEnv({ saved: { normalise: true }, attachedToDom: true });
  const el = env.newAudio(0.25); // needs +11.1 dB to reach 0.9
  await el.play();
  for (let i = 0; i < 40; i++) env.advance(300); // 12 s
  const out = env.destPeak();
  assert.ok(Math.abs(out - fx.TARGET_PEAK) < 0.05, "output peak " + out.toFixed(3) + " should settle at " + fx.TARGET_PEAK);
});

test("a loud drop after a quiet intro: gain falls within one tick, total gain capped, limiter before destination", async () => {
  const env = makeEnv({ saved: { normalise: true, makeupDb: 6 }, attachedToDom: true });
  const el = env.newAudio(0.03); // very quiet intro: drives normalise to its ceiling
  await el.play();
  const step = 300;
  for (let i = 0; i < 60; i++) env.advance(step);
  const ctx = env.contexts[0];
  const gains = ctx.nodes.filter((n) => n.kind === "gain");
  const total = gains.reduce((g, n) => g * n.gain.value, 1);
  assert.ok(20 * Math.log10(total) <= fx.MAX_MAKEUP + 0.01, "total boost " + (20 * Math.log10(total)).toFixed(2) + " dB capped at MAX_MAKEUP");

  el.__peak = 0.9; // the drop
  let overTicks = 0, maxOut = 0;
  for (let i = 0; i < 100; i++) { // 30 s
    env.advance(step);
    const out = env.destPeak();
    maxOut = Math.max(maxOut, out);
    if (out > 1.0) overTicks++;
  }
  assert.ok(overTicks <= 1, "pre-limiter output above 1.0 for " + overTicks + " ticks (max " + maxOut.toFixed(2) + ")");

  // A brickwall-ish limiter sits on the path into the destination.
  const comp = [...ctx.destination.inputs].find((n) => n.kind === "compressor");
  assert.ok(comp, "DynamicsCompressor feeds the destination");
  assert.ok(comp.threshold.value <= -0.5 && comp.threshold.value >= -6, "limiter threshold near 0 dBFS");
  assert.ok(comp.ratio.value >= 12, "limiter ratio is brickwall-ish");
  assert.ok(comp.attack.value <= 0.005, "fast attack");
});

test("reviewer's scenario: normalise only, quiet intro then a loud drop never clips for more than one tick", async () => {
  const env = makeEnv({ saved: { normalise: true }, attachedToDom: true });
  const el = env.newAudio(0.1);
  await el.play();
  for (let i = 0; i < 60; i++) env.advance(300);
  el.__peak = 0.8;
  let overTicks = 0, maxOut = 0;
  for (let i = 0; i < 100; i++) { env.advance(300); const o = env.destPeak(); maxOut = Math.max(maxOut, o); if (o > 1.0) overTicks++; }
  assert.ok(overTicks <= 1, "output above 1.0 for " + overTicks + " ticks (max " + maxOut.toFixed(2) + ")");
});

// SoundCloud's real player (a-v2.sndcdn.com bundle, HTML5PlayerBase._initWebAudio/_createMediaElementSource):
// one shared AudioContext; per track  gain(pausePlay) -> gain(seek) -> gain(glitchCoverup) -> ctx.destination,
// then createMediaElementSource(el) -> pausePlay, BEFORE play(). On kill: glitchCoverup.disconnect(ctx.destination).
// For encrypted streams it wraps the element only once the DRM key arrives, i.e. possibly AFTER play().
function scPlayer(env, scCtx, el, { wrapBeforePlay = true } = {}) {
  const pausePlay = scCtx.createGain(), seek = scCtx.createGain(), glitch = scCtx.createGain();
  pausePlay.connect(seek); seek.connect(glitch); glitch.connect(scCtx.destination);
  const wrap = () => scCtx.createMediaElementSource(el).connect(pausePlay);
  if (wrapBeforePlay) wrap();
  return { wrap, kill: () => glitch.disconnect(scCtx.destination), glitch };
}

test("SoundCloud's own Web Audio graph: its output is routed through the EQ, no second source node, no throw", async () => {
  const env = makeEnv({ saved: { preset: "bass", rate: 1.25 } });
  const scCtx = new env.win.AudioContext(); // SoundCloud's context, created by the page
  const el = env.newAudio(0.5);
  const p = scPlayer(env, scCtx, el);
  await el.play();
  env.advance(1500);
  assert.equal(env.api().available(), true, "FX available on SoundCloud's player");
  assert.equal(env.contexts.length, 1, "the chain lives in SoundCloud's context; no second AudioContext");
  assert.equal(scCtx.sources.length, 1, "only SoundCloud's own source node for the element");
  assert.ok(!scCtx.destination.inputs.has(p.glitch), "SoundCloud's last gain no longer bypasses the EQ");
  const eq = scCtx.nodes.filter((n) => n.kind === "biquad");
  assert.equal(eq.length, 10);
  assert.ok(eq[0].inputs.has(p.glitch), "SoundCloud's output feeds the first EQ band");
  assert.equal(eq[0].gain.value, 7, "bass preset reached the filters");
  assert.equal(el.playbackRate, 1.25, "speed still applied");
  assert.ok(env.destPeak() > 0, "audio reaches the speakers through the chain");
  assert.doesNotThrow(() => p.kill(), "SoundCloud's disconnect(destination) on track change must not throw");
  assert.ok(!eq[0].inputs.has(p.glitch), "a killed track is unhooked from the chain");
  // next track: a new player graph in the same context is routed too
  const el2 = env.newAudio(0.4);
  scPlayer(env, scCtx, el2);
  el.pause(); await el2.play(); env.advance(900);
  assert.ok(env.destPeak() > 0, "next track audible through the chain");
  assert.equal(scCtx.nodes.filter((n) => n.kind === "biquad").length, 10, "one chain, reused");
});

test("encrypted stream: SoundCloud wraps the element AFTER play() (DRM key) and the plugin never got there first", async () => {
  const env = makeEnv({ saved: { normalise: true } });
  const scCtx = new env.win.AudioContext();
  const el = env.newAudio(0.5);
  const p = scPlayer(env, scCtx, el, { wrapBeforePlay: false });
  el.stuck = true; // no key yet: play() was called but the clock does not move
  await el.play();
  env.advance(3000);
  assert.doesNotThrow(() => p.wrap(), "SoundCloud's createMediaElementSource after the key arrives must still work");
  el.stuck = false;
  env.advance(1500);
  assert.equal(scCtx.sources.length, 1, "exactly one source node: SoundCloud's");
  assert.equal(env.api().available(), true);
  assert.ok(env.destPeak() > 0, "audible through the chain");
});

test("a plain player with no Web Audio of its own is wrapped once it is audibly playing", async () => {
  const env = makeEnv({ saved: {} });
  const el = env.newAudio(0.5);
  el.stuck = true;
  await el.play();
  env.advance(1500);
  assert.equal(env.api().available(), false, "not wrapped while its clock has not started");
  el.stuck = false;
  env.advance(900);
  assert.equal(env.api().available(), true, "wrapped once playing");
  assert.equal(env.contexts.length, 1);
  assert.equal(env.contexts[0].sources.length, 1);
  assert.ok(env.destPeak() > 0);
});

test("a track SoundCloud wrapped before the plugin loaded: no FX for it, and the NEXT track is still routed", async () => {
  const env = makeEnv({ saved: { preset: "bass" } });
  const scCtx = new env.win.AudioContext();
  const first = env.newAudio(0.5);
  first.__hasSource = true; // wrapped by the page before injection: our createMediaElementSource on it throws
  await first.play();
  env.advance(1500);
  assert.equal(env.api().available(), false, "honest: FX not available for that element");
  first.pause();
  const next = env.newAudio(0.5);
  scPlayer(env, scCtx, next);
  await next.play();
  env.advance(900);
  assert.equal(env.api().available(), true, "the failed attempt left no context behind that blocks routing");
  const eq = scCtx.nodes.filter((n) => n.kind === "biquad");
  assert.equal(eq.length, 10, "chain built in SoundCloud's context");
  assert.equal(eq[0].gain.value, 7);
  assert.ok(env.destPeak() > 0, "next track audible through the chain");
});

// ---- second review of the Audio FX change ----------------------------------------------------------------------

test("encrypted stream RESUMED mid-track (currentTime > 0.25 before the key): the plugin still never wraps it first", async () => {
  // Player+ resumes long mixes at the saved position, and a seek while the key is pending moves currentTime too:
  // a frozen clock at 30 s must not look like 'audibly playing'.
  const env = makeEnv({ saved: {} });
  const scCtx = new env.win.AudioContext();
  const el = env.newAudio(0.5);
  const p = scPlayer(env, scCtx, el, { wrapBeforePlay: false });
  el.__t = 30; el.stuck = true; // resumed at 30 s, no key yet: the clock does not move
  await el.play();
  env.advance(1500);
  el.__t = 95; // user seeks while still waiting for the key
  env.advance(1500);
  assert.equal(env.contexts.length, 1, "no AudioContext of our own was created for the element");
  assert.doesNotThrow(() => p.wrap(), "SoundCloud's createMediaElementSource after the key arrives must still work");
  el.stuck = false;
  env.advance(1500);
  assert.equal(scCtx.sources.length, 1, "exactly one source node: SoundCloud's");
  assert.equal(env.api().available(), true);
  assert.ok(env.destPeak() > 0, "audible through the chain");
});

test("a plain element resumed mid-track is still wrapped once its clock really runs", async () => {
  const env = makeEnv({ saved: {} });
  const el = env.newAudio(0.5);
  el.__t = 30; el.stuck = true;
  await el.play();
  env.advance(1500);
  assert.equal(env.api().available(), false, "frozen at 30 s: not wrapped");
  el.stuck = false;
  env.advance(1500);
  assert.equal(env.api().available(), true, "wrapped once the clock advances");
});

test("late-wrapped (DRM) track becomes the speed-control element", async () => {
  const env = makeEnv({ saved: {} });
  const scCtx = new env.win.AudioContext();
  const a = env.newAudio(0.5);
  scPlayer(env, scCtx, a); // a normal track first: SoundCloud wraps before play()
  await a.play(); env.advance(1500);
  a.pause();
  const b = env.newAudio(0.5);
  const p = scPlayer(env, scCtx, b, { wrapBeforePlay: false });
  b.stuck = true;
  await b.play(); env.advance(900);
  p.wrap(); // key arrived
  b.stuck = false; env.advance(1500);
  env.api().set({ rate: 1.5 });
  assert.equal(b.playbackRate, 1.5, "the Speed slider reaches the DRM track that is playing");
  assert.equal(a.playbackRate, 1, "not the previous, paused track");
});

// the make-up gain: the gain node that feeds our limiter
const makeupGain = (ctx) => { const comp = [...ctx.destination.inputs].find((n) => n.kind === "compressor"); return [...comp.inputs].find((n) => n.kind === "gain"); };

test("SoundCloud track change resets the normalisation peak hold (a loud ending does not clamp the next track)", async () => {
  const env = makeEnv({ saved: { normalise: true } });
  const scCtx = new env.win.AudioContext();
  const a = env.newAudio(0.9); // loud
  const pa = scPlayer(env, scCtx, a);
  await a.play();
  for (let i = 0; i < 20; i++) env.advance(300);
  a.pause(); pa.kill();
  const b = env.newAudio(0.1); // quiet: needs ~ +19 dB, capped at MAX_MAKEUP
  scPlayer(env, scCtx, b);
  await b.play();
  env.advance(1500); // well inside the 3 s peak-hold window
  const db = 20 * Math.log10(makeupGain(scCtx).gain.value);
  assert.ok(db > 6, "quiet next track is being boosted after 1.5 s, got " + db.toFixed(2) + " dB");
});

test("disconnect overloads on a re-routed node: output index clears the route, extra arguments are forwarded", async () => {
  const env = makeEnv({ saved: {} });
  const scCtx = new env.win.AudioContext();
  const el = env.newAudio(0.5);
  const p = scPlayer(env, scCtx, el);
  await el.play(); env.advance(900);
  const eq0 = scCtx.nodes.filter((n) => n.kind === "biquad")[0];
  assert.ok(eq0.inputs.has(p.glitch));
  scCtx.discLog.length = 0;
  p.glitch.disconnect(scCtx.destination, 0, 0);
  assert.deepEqual(scCtx.discLog[0], [eq0, 0, 0], "output/input indices forwarded to the chain input");
  // reconnect, then the output-index overload
  p.glitch.connect(scCtx.destination);
  assert.ok(eq0.inputs.has(p.glitch));
  p.glitch.disconnect(0);
  assert.ok(!eq0.inputs.has(p.glitch));
  assert.throws(() => p.glitch.disconnect(scCtx.destination), /InvalidAccessError/, "no stale route: behaves like the native node (not connected)");
});

test("page audio in a different AudioContext than our chain: FX honestly reports unavailable", async () => {
  const env = makeEnv({ saved: { preset: "bass" } });
  const plain = env.newAudio(0.5); // a plain element plays first: our chain is built in our own context
  await plain.play(); env.advance(1500);
  assert.equal(env.api().available(), true);
  plain.pause();
  const scCtx = new env.win.AudioContext(); // SoundCloud's player starts later, in its own context
  const el = env.newAudio(0.5);
  scPlayer(env, scCtx, el);
  await el.play(); env.advance(900);
  assert.ok(scCtx.destination.inputs.size > 0, "SoundCloud's audio still reaches its speakers (connected as asked)");
  assert.equal(env.api().available(), false, "but it bypasses the EQ, so FX must not claim to be on");
  await (el.pause(), plain.play()); env.advance(900);
  assert.equal(env.api().available(), true, "back on our own element: available again");
});

test("FX chip sits in SoundCloud's player bar (layout flow), not floated over the page", () => {
  const env = makeEnv({ saved: {}, playerBar: true });
  env.advance(900);
  const chip = env.bar.children.find((c) => c.id === "tunely-fx-chip");
  assert.ok(chip, "chip mounted inside .playControls__elements");
  assert.ok(!/position:\s*fixed|z-index/.test(chip.style.cssText || ""), "no fixed position / z-index: " + chip.style.cssText);
  assert.ok(!env.appended.some((c) => c.id === "tunely-fx-chip"), "not on document.body");
});

// ---- Rave mode hooks (plugins/rave.js hangs its analysers off tap().node) ----
test("tap(): null before SoundCloud's graph is routed, then the chain output in SoundCloud's own context", async () => {
  const env = makeEnv({ saved: {} });
  assert.equal(env.api().tap(), null, "no chain yet");
  const scCtx = new env.win.AudioContext();
  const el = env.newAudio(0.5);
  scPlayer(env, scCtx, el);
  await el.play();
  env.advance(900);
  const t = env.api().tap();
  assert.ok(t, "tap available once the player graph reaches the chain");
  assert.equal(t.context, scCtx, "same AudioContext as SoundCloud's player (no second context)");
  assert.equal(t.node.kind, "compressor", "the limiter: post-EQ, the last node before the speakers");
  assert.ok(scCtx.destination.inputs.has(t.node));
  assert.equal(env.api().playingEncrypted(), false);
  el.mediaKeys = {}; // an EME stream
  assert.equal(env.api().playingEncrypted(), true);
});

test("push, not poll: no timer of its own; ticks ride the playing element's timeupdate and stop on pause", async () => {
  const env = makeEnv({ saved: { normalise: true }, playerBar: true });
  const own = () => env.timers.filter((t) => !t.harness && !t.dead);
  assert.deepEqual(own().map((t) => t.ms), [], "no setInterval/setTimeout at load (Smooth Mix off)");
  assert.ok(env.bar.children.some((c) => c.id === "tunely-fx-chip"), "chip mounted from the first page-change run");
  const el = env.newAudio(0.25);
  await el.play();
  env.advance(3000);
  assert.equal(env.api().available(), true, "attached from timeupdate ticks alone");
  const makeup = env.contexts[0].nodes.filter((n) => n.kind === "gain").map((n) => n.gain.value);
  assert.ok(makeup.some((g) => g > 1.5), "normalise is boosting the quiet track while it plays");
  el.pause();
  const frozen = env.contexts[0].nodes.filter((n) => n.kind === "gain").map((n) => n.gain.value);
  env.advance(30000);
  assert.deepEqual(env.contexts[0].nodes.filter((n) => n.kind === "gain").map((n) => n.gain.value), frozen, "nothing ticks while paused");
  assert.deepEqual(own().map((t) => t.ms), [], "still no timer");
});
