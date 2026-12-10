// BPM and key HUD in the page: the REAL plugins/bpm-hud.js in a vm with a tiny fake DOM, fake timers and a fake
// Audio FX tap whose AnalyserNodes return dB spectra of a synthetic track (124 BPM clicks over an A minor chord loop).
// Off = no timers, no analysers, nothing drawn; on = dashes until stable, then "BPM 124 · 8A"; track change resets;
// pause disconnects the analysers; off again cleans everything up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const B = require("../core/bpm-key");
const S = require("./bpm-signals");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "bpm-hud.js"), "utf8");
const SR = 48000;
const DASH = "BPM \u2014 \u00b7 \u2014";

function fakeEl(tag) {
  return {
    tagName: String(tag).toUpperCase(), style: {}, children: [], attrs: {}, parentNode: null, className: "", _text: "",
    set innerHTML(_v) { throw new Error("innerHTML must never be used"); },
    get innerHTML() { return ""; },
    set textContent(v) { if (typeof v !== "string") throw new Error("textContent must be a string"); this._text = v; },
    get textContent() { return this._text; },
    appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
    contains(c) { for (let n = c; n; n = n.parentNode) if (n === this) return true; return false; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
  };
}

let PCM = null;
function track() {
  if (PCM) return PCM;
  const secs = 40;
  const tri = (root, minor) => [root - 12, root, root + (minor ? 3 : 4), root + 7];
  const clicks = S.clickTrack({ bpm: 124, seconds: secs, sr: SR, offbeat: 0.4 });
  const chords = S.chordTrack({ chords: [tri(57, 1), tri(62, 1), tri(64, 0), tri(57, 1)], chordSec: 2, seconds: secs, sr: SR });
  PCM = new Float32Array(clicks.length);
  for (let i = 0; i < PCM.length; i++) PCM[i] = clicks[i] * 0.6 + chords[i];
  return PCM;
}

function makeEnv({ on = false, playing = true, href = "/artist/track-one", fx = true } = {}) {
  let fxReady = fx;
  const timers = new Map();
  let tid = 0;
  const body = fakeEl("body"), timeline = fakeEl("div"), badge = fakeEl("a");
  timeline.className = "playbackTimeline";
  body.appendChild(timeline);
  badge.setAttribute("href", href);
  const analysers = [], conns = [];
  const ctx = {
    currentTime: 0, sampleRate: SR,
    createAnalyser() {
      const a = { fftSize: 2048, smoothingTimeConstant: 0.8, reads: 0,
        getFloatFrequencyData(buf) {
          a.reads++;
          assert.equal(buf.length, a.fftSize / 2);
          const db = S.spectrumDb(track(), Math.round(ctx.currentTime * SR), a.fftSize);
          buf.set(db);
        } };
      analysers.push(a);
      return a;
    },
  };
  const node = {
    connect(a) { conns.push(a); },
    disconnect(a) { const i = conns.indexOf(a); if (i < 0) throw new Error("not connected"); conns.splice(i, 1); },
  };
  const media = { t: 0, paused: !playing };
  const win = {
    __tunelyBpmOn: on,
    __tunelyAudioFx: { tap: () => (fxReady ? { context: ctx, node } : null) },
    __tunelyPlayer: { state: () => ({ t: media.t, paused: media.paused, hasMedia: true, rate: 1 }) },
    getComputedStyle: () => ({ position: "static" }),
    setInterval: (fn, ms) => { timers.set(++tid, { fn, ms }); return tid; },
    clearInterval: (id) => { timers.delete(id); },
  };
  const document = {
    querySelector: (sel) => (sel === ".playControls .playbackTimeline" ? timeline : sel === ".playbackSoundBadge__titleLink" ? badge : null),
    createElement: (t) => fakeEl(t),
  };
  win.window = win; win.document = document;
  win.Date = { now: () => Math.round(ctx.currentTime * 1000) };
  const sandbox = vm.createContext(Object.assign(win, { Float32Array, Math, Number, String, Array, JSON }));
  vm.runInContext(B.pageLibScript(on).replace("window.__tunelyBpmOn = " + on + ";", ""), sandbox);
  vm.runInContext(PLUGIN, sandbox, { filename: "bpm-hud.js" });
  const api = sandbox.__tunelyBpm;
  /** Advance the audio clock in 20 ms timer ticks (128-sample quanta), firing timers like the page would. */
  function run(seconds) {
    const steps = Math.round(seconds / 0.02);
    for (let i = 0; i < steps; i++) {
      ctx.currentTime = Math.ceil(((ctx.currentTime + 0.02) * SR) / 128) * 128 / SR;
      if (!media.paused) media.t = ctx.currentTime;
      const ms = Math.round(ctx.currentTime * 1000);
      for (const t of [...timers.values()]) {
        if (t.ms <= 20 || ms % t.ms < 20) t.fn();
      }
    }
  }
  const hud = () => timeline.children.find((c) => c.className === "tunely-bpm") || null;
  return { api, timers, analysers, conns, media, badge, ctx, run, hud, timeline, setFx: (v) => { fxReady = v; } };
}

test("off (the default): no timers, no analysers, nothing drawn — zero work", () => {
  const env = makeEnv({ on: false });
  assert.equal(env.timers.size, 0);
  assert.equal(env.analysers.length, 0);
  assert.equal(env.hud(), null);
  env.run(3);
  assert.equal(env.analysers.length, 0);
  const st = env.api.state();
  assert.equal(st.enabled, false); assert.equal(st.polling, false); assert.equal(st.sampling, false);
});

test("on: dashes until stable, then 'BPM 124 · 8A' for a 124 BPM A-minor track; textContent + fixed placement", () => {
  const env = makeEnv({ on: true });
  env.run(1.1);
  const h = env.hud();
  assert.ok(h, "HUD in the player-bar timeline");
  assert.equal(h.textContent, DASH);
  assert.equal(h.style.position, "absolute");
  assert.equal(h.style.pointerEvents, "none");
  assert.equal(env.timeline.style.position, "relative", "host positioned for the absolute HUD");
  assert.equal(env.analysers.length, 2);
  assert.deepEqual(env.analysers.map((a) => [a.fftSize, a.smoothingTimeConstant]), [[2048, 0], [16384, 0]]);
  env.run(4);
  assert.match(h.textContent, /^BPM \u2014/, "no tempo before the 6 s window + 5 agreeing estimates");
  env.run(30);
  assert.equal(h.textContent, "BPM 124 \u00b7 8A", JSON.stringify(env.api.state()));
  assert.match(h.getAttribute("title"), /124 BPM, A minor \(8A\)/);
});

test("pause disconnects the analysers and stops the sampler; play reconnects", () => {
  const env = makeEnv({ on: true });
  env.run(2);
  assert.equal(env.conns.length, 2);
  env.media.paused = true;
  env.run(1.1);
  assert.equal(env.conns.length, 0, "analysers off the FX chain while paused");
  assert.equal(env.api.state().sampling, false);
  assert.equal(env.timers.size, 1, "only the 1 s status poll");
  const reads = env.analysers.reduce((s, a) => s + a.reads, 0);
  env.run(3);
  assert.equal(env.analysers.reduce((s, a) => s + a.reads, 0), reads, "no analyser reads while paused");
  env.media.paused = false;
  env.run(1.1);
  assert.equal(env.conns.length, 2);
  assert.equal(env.api.state().sampling, true);
});

test("track change resets the readout to dashes", () => {
  const env = makeEnv({ on: true });
  env.run(36);
  assert.equal(env.hud().textContent, "BPM 124 \u00b7 8A");
  env.badge.setAttribute("href", "/artist/track-two");
  env.run(1.1);
  assert.equal(env.hud().textContent, DASH);
  assert.equal(env.api.state().path, "/artist/track-two");
});

test("switching off: timers cleared, analysers disconnected, HUD removed; on again restarts cleanly", () => {
  const env = makeEnv({ on: true });
  env.run(3);
  env.api.setEnabled(false);
  assert.equal(env.timers.size, 0);
  assert.equal(env.conns.length, 0);
  assert.equal(env.hud(), null);
  env.run(2);
  assert.equal(env.hud(), null, "nothing comes back while off");
  env.api.setEnabled(true);
  env.run(1.1);
  assert.equal(env.hud().textContent, DASH);
  assert.equal(env.conns.length, 2);
});

test("no FX chain yet (nothing played through Audio FX): dashes, retried on the next poll, then it starts", () => {
  const env = makeEnv({ on: true, fx: false });
  env.run(2.1);
  assert.equal(env.hud().textContent, DASH);
  assert.equal(env.analysers.length, 0);
  assert.equal(env.api.state().sampling, false);
  env.setFx(true);
  env.run(1.1);
  assert.equal(env.analysers.length, 2);
  assert.equal(env.api.state().sampling, true);
});

test("the plugin makes no requests and never writes HTML", () => {
  assert.doesNotMatch(PLUGIN, /fetch\(|XMLHttpRequest|innerHTML|insertAdjacentHTML|outerHTML/);
});
