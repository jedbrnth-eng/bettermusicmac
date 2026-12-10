"use strict";
// Shared fake page for the Rave plugin tests: loads the REAL plugins/rave.js in a vm with a fake DOM, a fake rAF and a
// fake Audio FX tap (SoundCloud's own AudioContext stand-in). Engines are swapped for counting fakes via
// window.__tunelyRaveTestEngines (no WebGL in Node). remote: true loads it the way the Rave window does.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "rave.js"), "utf8");
const FRAME_SRC = fs.readFileSync(path.join(__dirname, "..", "plugins", "rave-frame.js"), "utf8");

function makeEnv({ saved = null, playing = true, tap = true, encrypted = false, reduced = false, audio = "music", hidden = false, pulse = null, remote = false, frames = false, realEngines = false, milkFps = 60 } = {}) {
  // ---- virtual clock, timers, rAF ----
  let now = 0;
  const timers = [];
  let tid = 0;
  const setInterval = (fn, ms) => { timers.push({ id: ++tid, fn, ms, next: now + ms }); return tid; };
  const setTimeout = (fn, ms) => { timers.push({ id: ++tid, fn, ms, next: now + (ms || 0), once: true }); return tid; };
  const clearTimer = (id) => { for (const t of timers) if (t.id === id) t.dead = true; };
  let rafQ = [], rafCalls = 0, rafId = 0;
  const requestAnimationFrame = (fn) => { rafCalls++; rafQ.push({ id: ++rafId, fn }); return rafId; };
  const cancelAnimationFrame = (id) => { rafQ = rafQ.filter((r) => r.id !== id); };
  function runTimers(end) {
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
  // advance ms of wall time at 60 fps, running rAF callbacks and timers in order
  function advance(ms, frameMs = 1000 / 60) {
    const end = now + ms;
    while (now < end) {
      const step = Math.min(frameMs, end - now);
      runTimers(now + step);
      const q = rafQ; rafQ = [];
      for (const r of q) r.fn(now);
    }
  }

  // ---- fake DOM ----
  const listeners = { window: {}, document: {} };
  const on = (bag) => ({
    addEventListener(type, fn) { (bag[type] = bag[type] || []).push(fn); },
    removeEventListener(type, fn) { bag[type] = (bag[type] || []).filter((f) => f !== fn); },
  });
  function fakeEl(tag) {
    const own = {};
    const el = {
      tagName: String(tag).toUpperCase(), style: {}, children: [], textContent: "", id: "", className: "", attrs: {}, parentNode: null,
      classList: { _s: new Set(), contains(c) { return this._s.has(c); }, add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); } },
      appendChild(c) { if (c.parentNode) c.parentNode.children = c.parentNode.children.filter((x) => x !== c); c.parentNode = this; this.children.push(c); return c; },
      insertBefore(c, ref) { if (c.parentNode) c.parentNode.children = c.parentNode.children.filter((x) => x !== c); c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; },
      get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.children.indexOf(this); return p.children[i + 1] || null; },
      remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
      contains(c) { for (let n = c; n; n = n.parentNode) if (n === this) return true; return false; },
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; },
      querySelector(sel) { // ".class" lookups inside our own UI
        const cls = sel.replace(/^\./, "");
        const walk = (n) => { for (const c of n.children) { if (c.className === cls) return c; const r = walk(c); if (r) return r; } return null; };
        return walk(this);
      },
      focus() { el.focused = true; },
      ...on(own),
      _l: own,
    };
    if (el.tagName === "CANVAS") {
      el.width = 300; el.height = 150;
      el.getContext = (kind) => (kind === "2d" ? ctx2d : realEngines && kind === "webgl2" ? (el._gl = el._gl || fakeGl(el)) : null);
    }
    return el;
  }
  // ---- realEngines: the REAL makeLooks/makeMilk run against a recording WebGL2 stand-in and a Butterchurn stand-in that
  // keeps Butterchurn 2.6.7's sizing contract (lib/butterchurn.js Renderer): width/height are DRAWING-BUFFER pixels, the
  // final pass draws into viewport(0, 0, width, height) of the default framebuffer, internal textures are
  // width * pixelRatio * textureRatio. test/rave-fill.test.js pins that contract against the vendored bundle.
  const gpu = { looks: [], milk: [] };
  function fakeGl(canvas) {
    const rec = { canvas, viewport: null, uRes: null };
    gpu.looks.push(rec);
    const gl = {
      createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, createShader: () => ({}), shaderSource() {}, compileShader() {},
      getShaderParameter: () => true, getShaderInfoLog: () => "", createProgram: () => ({}), attachShader() {}, bindAttribLocation() {},
      linkProgram() {}, getProgramParameter: () => true, getUniformLocation: (_p, n) => n, useProgram() {}, uniform1f() {},
      uniform2f(loc, x, y) { if (loc === "uRes") rec.uRes = [x, y]; }, enable() {}, disable() {}, blendColor() {}, blendFunc() {},
      drawArrays() { rec.drawn = [canvas.width, canvas.height]; }, viewport(x, y, w, h) { rec.viewport = [x, y, w, h]; },
      enableVertexAttribArray() {}, vertexAttribPointer() {}, getExtension: () => null,
    };
    return gl;
  }
  const fakeButterchurn = {
    createVisualizer(_actx, canvas, o) {
      const r = { canvas, created: { ...o }, resized: [] };
      const st = { width: o.width || 1200, height: o.height || 900, pixelRatio: o.pixelRatio || 1, textureRatio: o.textureRatio || 1 };
      const sizes = () => { r.texsize = [st.width * st.pixelRatio * st.textureRatio, st.height * st.pixelRatio * st.textureRatio]; };
      sizes();
      gpu.milk.push(r);
      // Butterchurn 2.6.7's blend clock (Renderer.loadPreset / calcTimeAndFPS): time += 1 / fps per render, where fps is
      // its OWN smoothed estimate, and blendProgress = (time - blendStartTime) / blendDuration. milkFps sets that
      // estimate (wrong on purpose in the tests: the real one lags behind hitches and ProMotion rate changes).
      const R = r.renderer = { time: 0, fps: milkFps, blending: false, blendStartTime: 0, blendDuration: 0, blendProgress: 0, loads: [] };
      return {
        renderer: R,
        loadPreset(_p, d) { R.loads.push(d); R.blending = true; R.blendStartTime = R.time; R.blendDuration = d; R.blendProgress = 0; },
        setRendererSize(w, h, opt = {}) { r.resized.push([w, h, { ...opt }]); st.width = w; st.height = h; st.pixelRatio = opt.pixelRatio || st.pixelRatio; sizes(); },
        render() {
          R.time += 1 / R.fps;
          if (R.blending) { R.blendProgress = (R.time - R.blendStartTime) / R.blendDuration; if (R.blendProgress > 1) R.blending = false; }
          r.viewport = [0, 0, st.width, st.height]; r.drawn = [canvas.width, canvas.height];
        },
      };
    },
  };

  // the 32x18 read-back canvas returns whatever frame the test says is on screen
  let pixelFn = () => 40;
  const ctx2d = {
    globalAlpha: 1, fillStyle: "", fillRect() {}, drawImage() {},
    getImageData(_x, _y, w, h) { const v = pixelFn(now); const d = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255; } return { data: d }; },
  };

  const documentElement = fakeEl("html");
  const body = fakeEl("body");
  documentElement.appendChild(body);
  const bar = fakeEl("div");
  const fxChip = fakeEl("button"); fxChip.id = "tunely-fx-chip"; bar.appendChild(fxChip);
  const playBtn = fakeEl("button"); if (playing) playBtn.classList.add("playing");
  const title = fakeEl("span"); title.textContent = "Test Track";
  const artist = fakeEl("a"); artist.textContent = "Test Artist";
  const coverSpan = fakeEl("span"); coverSpan.setAttribute("style", 'background-image: url("https://i1.sndcdn.com/artworks-abc-t120x120.jpg");');
  const sel = {
    ".playControls__elements": bar, ".playControls__play": playBtn,
    ".playbackSoundBadge__titleLink span[aria-hidden]": title, ".playbackSoundBadge__lightLink": artist,
    ".playControls__soundBadge .image__lightOutline span": coverSpan,
  };
  const findId = (id) => { const walk = (n) => { if (n.id === id) return n; for (const c of n.children) { const r = walk(c); if (r) return r; } return null; }; return walk(documentElement); };
  const document = {
    documentElement, body, visibilityState: hidden ? "hidden" : "visible", hidden,
    createElement: (t) => fakeEl(t),
    querySelector: (s) => sel[s] || null,
    getElementById: (id) => findId(id) || (bar.children.find((c) => c.id === id) || null),
    ...on(listeners.document),
  };
  const store = saved ? { "tunely.rave": JSON.stringify(saved) } : {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };

  // ---- fake Audio FX tap: SoundCloud's context + the chain output node ----
  const created = [], connections = [];
  let sound = audio; // "music" | "silent"
  const level = () => (sound === "silent" ? 0 : 1);
  class Node {
    constructor(kind) { this.kind = kind; }
    connect(n, out) { connections.push([this, n, out]); return n; }
    disconnect(n) { const i = connections.findIndex((c) => c[0] === this && c[1] === n); if (i < 0) throw new Error("not connected"); connections.splice(i, 1); }
  }
  const fxCtx = {
    sampleRate: 48000,
    createChannelSplitter() { const n = new Node("splitter"); created.push(n); return n; },
    createAnalyser() {
      const n = new Node("analyser");
      n.fftSize = 2048; n.smoothingTimeConstant = 0.8;
      n.getByteTimeDomainData = (a) => { for (let i = 0; i < a.length; i++) a[i] = 128 + Math.round(level() * 60 * Math.sin(i / 7)); };
      n.getByteFrequencyData = (a) => {
        // 128 BPM kick: bass bins high for 60 ms after each beat
        const beat = 60000 / 128, ph = now % beat;
        a.fill(0);
        const b = level() * (ph < 60 ? 230 : 40);
        for (let i = 0; i < 8; i++) a[i] = b;
        for (let i = 10; i < 60; i++) a[i] = level() * 90;
      };
      created.push(n);
      return n;
    },
  };
  const fxNode = new Node("limiter");
  let tapOn = tap;

  // ---- counting fake engines ----
  const eng = { set: [], renders: { look: 0, milk: 0 }, destroyed: 0, made: 0 };
  const fakeEngine = (kind) => (canvas) => {
    eng.made++;
    return {
      canvas,
      set(id, blend) { eng.set.push([id, blend]); return true; },
      blending: () => false,
      render() { eng.renders[kind]++; },
      resize() {},
      destroy() { eng.destroyed++; },
    };
  };

  // stand-in for the shared page watcher (plugins/page-watch.js): pageChange() = SoundCloud changed the page
  const pageSubs = [];
  const page = { onChange(f) { pageSubs.push(f); f(); return () => {}; }, onMedia() { return () => {}; }, playing: () => false };
  const win = {
    document, localStorage, setInterval, setTimeout, clearInterval: clearTimer, clearTimeout: clearTimer,
    __tunelyPage: remote ? undefined : page,
    requestAnimationFrame, cancelAnimationFrame,
    performance: { now: () => now, timeOrigin: 1.7e12 },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2,
    matchMedia: (q) => ({ matches: reduced && /reduced-motion/.test(q) }),
    console, Math, JSON, Number, Array, Object, String, Date, Float32Array, Uint8Array, Uint8ClampedArray, Set, Map, Error, Promise,
    __tunelyAudioFx: { tap: () => (tapOn ? { context: fxCtx, node: fxNode } : null), playingEncrypted: () => encrypted },
    __tunelyRaveLooks: { common: "", looks: [{ id: "rl-northern-lights", name: "Northern Lights" }, { id: "rl-silk", name: "Silk" }] },
    __tunelyButterchurn: realEngines
      ? { butterchurn: fakeButterchurn, names: ["Preset A", "Preset B", "Preset C"], presets: { "Preset A": {}, "Preset B": {}, "Preset C": {} } }
      : { names: ["Preset A", "Preset B", "Preset C"], presets: {} },
    OfflineAudioContext: function OfflineAudioContext() {},
    // Rave window: frames / sync messages the page hands to the guest preload (copied, like contextBridge does)
    __tunelyBus: { sent: [], frames: [], syncs: [], send(t, v) { this.sent.push([t, v]); return true; }, raveFrame(b) { this.frames.push({ at: now, b: b.slice() }); return true; }, raveSync(s) { this.syncs.push({ at: now, s }); return true; } },
    ...on(listeners.window),
  };
  if (!realEngines) win.__tunelyRaveTestEngines = { look: fakeEngine("look"), milk: fakeEngine("milk") };
  win.window = win;
  // ---- comment collector + Player+ fakes (only when the test asks for them: collector off = no __tunelyPulse) ----
  // media position runs with the virtual clock; seek() jumps it, like a user dragging the timeline
  const media = { base: 0, at: 0, calls: 0 };
  const mediaT = () => media.base + (playBtn.classList.contains("playing") ? (now - media.at) / 1000 : 0);
  const seek = (sec) => { media.base = sec; media.at = now; };
  if (pulse) {
    const pz = { path: pulse.path || "/artist/mix", peaks: pulse.peaks || [], nextCalls: 0 };
    win.__tunelyPulse = {
      used: () => (pz.off ? 0 : 200),
      _z: pz,
    };
    win.__tunelyPlayer = { state: () => { media.calls++; return { t: mediaT(), d: 3600, paused: !playBtn.classList.contains("playing"), rate: 1 }; } };
  }
  if (remote) { win.__tunelyRaveRemote = true; delete win.__tunelyBus; delete win.__tunelyAudioFx; }
  vm.createContext(win);
  if (frames || remote) vm.runInContext(FRAME_SRC, win, { filename: "plugins/rave-frame.js" });
  vm.runInContext(PLUGIN, win, { filename: "plugins/rave.js" });

  const key = (k, extra) => { const e = { key: k, ...(extra || {}), prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; for (const f of listeners.window.keydown || []) f(e); return e; };
  return {
    win, api: () => win.__tunelyRave, advance, gpu,
    resizeTo: (w, h, dpr) => { win.innerWidth = w; win.innerHeight = h; if (dpr) win.devicePixelRatio = dpr; for (const f of listeners.window.resize || []) f({}); }, key, store, bar, playBtn, eng, created, connections, fxNode, listeners,
    rafCalls: () => rafCalls, rafPending: () => rafQ.length,
    setPixels: (fn) => { pixelFn = fn; }, setSound: (s) => { sound = s; }, setTap: (v) => { tapOn = v; },
    setHidden: (h) => { document.visibilityState = h ? "hidden" : "visible"; document.hidden = h; for (const f of listeners.document.visibilitychange || []) f(); },
    liveTimers: () => timers.filter((t) => !t.dead).length,
    pageSubs, pageChange: () => pageSubs.forEach((f) => f()),
    seek, mediaT, media, now: () => now,
  };
}

module.exports = { makeEnv };
