// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Injected into the SoundCloud page (guest). Rave mode: a full-window music visualizer over the page.
//  - MilkDrop presets through Butterchurn (MIT, plugins/rave-vendor.js) and a few looks ported from RAVE LIVE
//    (plugins/rave-looks.js). The shell injects those two only when Rave mode first opens.
//  - Audio comes from the Audio FX chain (plugins/audiofx.js), which already sits inside SoundCloud's own
//    AudioContext: we hang three AnalyserNodes off its output while Rave mode is open, and remove them on close.
//  - Off = nothing runs: no requestAnimationFrame, no analyser, no polling beyond keeping the chip in the player bar.
//  - Safety: full-frame luminance swings are limited to <= 3 flashes per second (WCAG 2.3.1), measured on the rendered
//    frame every frame; prefers-reduced-motion gets slower changes and no auto-advance.
//  - Comment bubbles (setting, off by default): cleaned timed comments from the comment collector float in at their second; see
//    "Comment bubbles" below. Off = no planner, no DOM. Reduce Motion = none. The Rave window shows them only with its
//    track-text toggle (T) on; with it off the main process strips them before they reach the window.
// Nothing here touches the network. Settings (last preset, auto-advance) live in the page's localStorage.
// Rave window (pop-out for OBS, src/ravewin/): the SAME file runs in two roles.
//  - In the page, popout(true) keeps the audio side running without the overlay (analysers, beat clock, auto-advance,
//    comment bubbles) and hands each analysed frame + every preset decision to the window (plugins/rave-frame.js format,
//    window.__tunelyBus.raveFrame / raveSync). The page stays the one place that decides; it renders nothing unless the
//    in-app overlay is open too.
//  - In the Rave window (window.__tunelyRaveRemote), it has no audio at all: it draws the same engines from the fed
//    frames, takes presets only from sync, and runs its own flash limiter on its own pixels.
(function () {
  if (window.__tunelyRave) return;
  const KEY = "tunely.rave";
  const ROOT_ID = "tunely-rave";
  const CHIP_ID = "tunely-rave-chip";
  const MAX_PIXEL_RATIO = 1.25;   // MilkDrop is soft anyway; full retina costs ~2.5x the GPU time for little gain
  const SILENT_SECS = 3;          // playing but the analyser reads silence this long -> idle look
  const IDLE_LOOK = "rl-northern-lights";
  const REMOTE = !!window.__tunelyRaveRemote; // this copy is the Rave window's renderer (no audio, no page)
  const POP_FPS = 60;             // frames per second the page sends to the Rave window
  const STALE_MS = 500;           // window: a feed older than this draws as silence (page paused / reloading)
  const HINT_MS = 8000;
  const LIKE_MS = 2000;           // how long "Liked: <preset>" stays
  const HINT_TEXT = (head) => head + " \u00B7 K like \u00B7 Esc exit";
  const REMOTE_MIN_DT = 1 / 60 - 0.003; // window: at most ~60 draws/s on 120 Hz displays (OBS captures 60)

  // ================= pure helpers (exported as __tunelyRave.util for the tests) =================
  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }

  /** Mean WCAG relative luminance (0..1) of RGBA bytes, as shown through CSS brightness(b) (a multiply on the sRGB values). */
  function meanLuminance(px, b) { return lumFromHist(weightHist(px), b == null ? 1 : b); }
  // A frame as one weighted histogram: W[v] = sum of the luminance weights of every channel byte equal to v. Then the
  // mean luminance at any brightness is a 256-step sum, so the limiter can search brightness cheaply every frame.
  const HIST = new Float64Array(256);
  function weightHist(px) {
    HIST.fill(0);
    let n = 0;
    for (let i = 0; i + 2 < px.length; i += 4) { HIST[px[i]] += 0.2126; HIST[px[i + 1]] += 0.7152; HIST[px[i + 2]] += 0.0722; n++; }
    HIST.n = n;
    return HIST;
  }
  function lumFromHist(h, b) {
    if (!h.n) return 0;
    let s = 0;
    for (let v = 1; v < 256; v++) { const w = h[v]; if (w) s += w * LIN[Math.min(255, Math.round(v * b))]; }
    return s / h.n;
  }

  /** WCAG 2.3.1 general-flash transitions: a change of >= 0.1 relative luminance where the darker side is < 0.8.
   *  Two opposing transitions = one flash. push() returns true when the sample completed a transition. */
  function createTransitionCounter() {
    // dir: direction of the last counted transition. After an up-swing we track the peak (a fall from it counts next),
    // after a down-swing the trough; before the first one, both.
    let dir = 0, lo = null, hi = null;
    const times = [];
    return {
      push(t, L) {
        if (lo === null) { lo = hi = L; return false; }
        let hit = false;
        if (dir !== -1 && hi - L >= 0.1 && L < 0.8) { dir = -1; hit = true; lo = hi = L; }
        else if (dir !== 1 && L - lo >= 0.1 && lo < 0.8) { dir = 1; hit = true; lo = hi = L; }
        else { if (L > hi) hi = L; if (L < lo) lo = L; }
        if (hit) { times.push(t); if (times.length > 64) times.shift(); }
        return hit;
      },
      inLast(t, win) { let n = 0; for (let i = times.length - 1; i >= 0 && t - times[i] < win; i--) n++; return n; },
      times: () => times.slice(),
    };
  }
  /** Largest number of flashes (transition pairs) inside any 1 s window of a list of transition times. */
  function maxFlashesPerSecond(times) {
    let m = 0, j = 0;
    for (let i = 0; i < times.length; i++) { while (times[i] - times[j] >= 1) j++; m = Math.max(m, (i - j + 1) / 2); }
    return m;
  }

  /** Flash limiter. Each frame: measure the frame (raw), move a target luminance toward it at a bounded rate, and pick
   *  the CSS brightness that shows the target. When the last second already holds 5 transitions it only lets the
   *  picture get darker (never brighter), so no 1 s window can reach 7 transitions (3.5 flashes). */
  function createFlashLimiter(opts) {
    const o = opts || {};
    const slew = o.slew || 2.0;               // luminance units per second the shown mean may move
    const guardAt = o.guardAt == null ? 5 : o.guardAt;
    const bMin = 0.2, bMax = 1.8;
    const counter = createTransitionCounter();
    let y = null, lastT = null, b = 1;
    function solve(h, target) {
      let lo = bMin, hi = bMax;
      if (lumFromHist(h, hi) <= target) return hi;
      if (lumFromHist(h, lo) >= target) return lo;
      for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (lumFromHist(h, mid) < target) lo = mid; else hi = mid; }
      return (lo + hi) / 2;
    }
    return {
      /** gain (>= 1, optional): the frame as the energy ramp wants it shown; the limiter bounds that, like any frame. */
      step(t, px, gain) {
        const h = weightHist(px);
        const g = gain > 1 ? Math.min(gain, bMax) : 1;
        const drawn = lumFromHist(h, 1);
        const raw = g === 1 ? drawn : lumFromHist(h, g);
        const dt = lastT === null ? 0 : Math.max(0, Math.min(0.25, t - lastT));
        lastT = t;
        if (y === null) y = raw;
        else if (counter.inLast(t, 1) < guardAt) y += Math.max(-slew * dt, Math.min(slew * dt, raw - y));
        else y = Math.min(y, lumFromHist(h, bMax)); // guarded: only forced darkening
        b = Math.abs(raw - y) < 0.002 ? g : solve(h, y);
        const shown = b === g ? raw : lumFromHist(h, b);
        y = shown; // track what is really on screen (clipping, the black floor)
        counter.push(t, shown);
        return { brightness: b, raw: drawn, shown };
      },
      transitions: () => counter.times(),
      maxFlashesPerSecond: () => maxFlashesPerSecond(counter.times()),
    };
  }

  /** Beat clock from bass power (linear): onsets -> tempo (75-150 BPM folded) -> a phase-locked beat counter. Unlocked, it
   *  free-runs at 120 BPM like RAVE LIVE, so the visuals still breathe. */
  function createBeatClock() {
    let mean = 0, prev = 0, lastOnset = -1, kick = 0, bclk = 0, period = 0.5, locked = false, lastT = null, lastBeatSeen = -1;
    const onsets = [];
    function tempo() {
      if (onsets.length < 5) return null;
      const bins = new Float32Array(41); // 10 ms bins over 0.40..0.80 s
      for (let i = 1; i < onsets.length; i++) for (let j = Math.max(0, i - 4); j < i; j++) {
        let d = onsets[i] - onsets[j];
        while (d < 0.4) d *= 2;
        while (d >= 0.8) d /= 2;
        const k = Math.round((d - 0.4) * 100);
        if (k >= 0 && k <= 40) { bins[k] += 1; if (k > 0) bins[k - 1] += 0.5; if (k < 40) bins[k + 1] += 0.5; }
      }
      let best = 0;
      for (let k = 1; k <= 40; k++) if (bins[k] > bins[best]) best = k;
      return bins[best] >= 4 ? 0.4 + best / 100 : null;
    }
    return {
      update(t, bass) {
        const dt = lastT === null ? 0 : Math.max(0, Math.min(0.25, t - lastT));
        lastT = t;
        mean += (bass - mean) * Math.min(1, dt * 1.5);
        const flux = bass - prev;
        prev = bass;
        let onset = false;
        // bass is linear power (not dB bytes): a kick is a jump well above the running mean
        if (bass > mean * 1.5 && flux > mean * 0.4 && bass > 1e-5 && t - lastOnset > 0.28) {
          onset = true; lastOnset = t; kick = 1;
          onsets.push(t); if (onsets.length > 16) onsets.shift();
          const p = tempo();
          if (p) { period = period * 0.7 + p * 0.3; locked = true; }
          const err = bclk - Math.round(bclk);
          if (locked && Math.abs(err) < 0.3) bclk -= err * 0.25; // nudge the phase toward the kick
        }
        if (locked && t - lastOnset > 6) locked = false;      // break-down: keep counting, say we're not locked
        if (!locked) period += (0.5 - period) * Math.min(1, dt * 0.2);
        bclk += dt / period;
        kick *= Math.exp(-dt / 0.15);
        const ph = bclk - Math.floor(bclk);
        const beatIdx = Math.floor(bclk);
        const newBeat = beatIdx !== lastBeatSeen;
        lastBeatSeen = beatIdx;
        return { bclk, beatIdx, newBeat, beat: Math.exp(-(ph * period) / 0.12), kick, onset, locked, bpm: 60 / period, period };
      },
    };
  }

  /** Auto-advance: only on a phrase boundary (every 32 beats = 8 bars) once a preset has had its time; with no beat
   *  grid (ambient, speech), after a longer fixed time. Never while a blend is still running. */
  const PHRASE = 32, MIN_DWELL = 40, FREE_DWELL = 75;
  function shouldAdvance(s) {
    if (!s.auto || s.blending) return false;
    const dwell = s.minDwell > 0 ? s.minDwell : 0; // Afterparty: a longer minimum on every change
    if (s.locked) return s.newBeat && s.beatIdx % PHRASE === 0 && s.sinceSwitch >= Math.max(MIN_DWELL, dwell);
    return s.sinceSwitch >= Math.max(FREE_DWELL, dwell);
  }

  // ================= Afterparty mode (core/afterparty.js; the shell writes window.__tunelyAfterparty) =================
  // While on: automatic changes (auto-advance) pick only from the calm pool, at most every flag.minDwell s with slow
  // blends; frame energy is capped. Manual [ ] keys stay free, and the flash
  // limiter and dark guard run exactly as always. No flag (or on:false) = nothing changes.
  /** list: catalogue() (looks first, then MilkDrop presets ordered calm -> energetic in core/rave-presets.js) ->
   *  indices of the calmest third of the MilkDrop presets plus the idle look; no MilkDrop presets = the whole list. */
  function calmPool(list, idleId) {
    const L = Array.isArray(list) ? list : [];
    const milk = [];
    L.forEach((p, i) => { if (p && p.engine === "milk") milk.push(i); });
    if (!milk.length) return L.map((_, i) => i);
    const keep = milk.slice(0, Math.ceil(milk.length / 3));
    const idle = L.findIndex((p) => p && p.id === idleId);
    return (idle >= 0 ? [idle] : []).concat(keep).sort((a, b) => a - b);
  }
  /** next pool entry after cur in list order (cyclic); cur outside the pool -> the first pool entry after it */
  function nextInPool(pool, cur) {
    if (!pool || !pool.length) return cur + 1;
    for (const i of pool) if (i > cur) return i;
    return pool[0];
  }
  /** the page flag as plain numbers, or null when Afterparty is off */
  function readAfterparty() {
    let f = null;
    try { f = window.__tunelyAfterparty; } catch (_) { f = null; }
    if (!f || typeof f !== "object" || f.on !== true) return null;
    const num = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
    return { minDwell: num(f.minDwell, 40, 3600, 120), energyCap: num(f.energyCap, 0.1, 1, 0.6), blend: num(f.blend, 2, 20, 8) };
  }
  /** Blend length for an automatic change: two bars when locked (4-10 s), 6 s otherwise. */
  function blendSeconds(locked, period, reduced) {
    const b = locked ? Math.max(4, Math.min(10, 8 * period)) : 6;
    return reduced ? Math.max(b, 8) : b;
  }

  // ================= Comment bubbles: timed comments float in at their second =================
  // Setting "Comment bubbles in Rave mode" (off by default; the comment collector keeps text only while it is on).
  // The page plans: a comment whose timestamp the playing position just passed is queued; at most BUBBLE.max are on
  // screen and a new one starts at most every BUBBLE.minGap s (<= 2/s). Denser moments are sampled (the newest few are
  // kept, older ones dropped), a seek or a track change re-plans from the new position with no burst. Bubbles fade in
  // and out slowly (opacity moves < 1/s) and drift a little; they sit in the stage, under the flash limiter's brightness,
  // and the limiter measures them too (compositeBubbles). Reduce Motion: no bubbles. Text only via textContent.
  const BUBBLE = Object.freeze({ max: 6, minGap: 0.5, queueMax: 3, staleMs: 3000, seekMs: 2000, fadeIn: 1.6, hold: 4.5, fadeOut: 2.0, dieSec: 1.2, alpha: 0.92, drift: 5, textMax: 200 });
  const BUBBLE_LIFE = BUBBLE.fadeIn + BUBBLE.hold + BUBBLE.fadeOut;
  /** -> { step({ t (s), posMs, list: [{ t ms, text }] sorted, key, onScreen }) -> { t, text } | null, stats() } */
  function createBubblePlanner(opts) {
    const o = Object.assign({}, BUBBLE, opts || {});
    let key = null, lastPos = null, queue = [], lastSpawn = -Infinity;
    const st = { crossed: 0, sampled: 0, stale: 0, seeks: 0, spawned: 0 };
    // first index with list[i].t > ms
    const after = (list, ms) => { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t > ms) hi = m; else lo = m + 1; } return lo; };
    return {
      step(s) {
        if (!s || !Array.isArray(s.list) || typeof s.posMs !== "number" || !Number.isFinite(s.posMs)) return null;
        const pos = s.posMs;
        if (s.key !== key || lastPos === null) { key = s.key; lastPos = pos; queue = []; return null; } // new track: start here
        const d = pos - lastPos;
        if (d < 0 || d > o.seekMs) { st.seeks++; lastPos = pos; queue = []; return null; } // a seek: re-plan, no burst
        for (let i = after(s.list, lastPos); i < s.list.length && s.list[i].t <= pos; i++) {
          st.crossed++;
          queue.push(s.list[i]);
          if (queue.length > o.queueMax) { queue.shift(); st.sampled++; } // denser than we show: keep the newest
        }
        lastPos = pos;
        while (queue.length && queue[0].t < pos - o.staleMs) { queue.shift(); st.stale++; }
        if (!queue.length || !(s.onScreen < o.max) || s.t - lastSpawn < o.minGap) return null;
        lastSpawn = s.t;
        st.spawned++;
        return queue.shift();
      },
      stats: () => Object.assign({}, st),
    };
  }
  const smooth01 = (x) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };
  /** Opacity of a bubble `age` s after it started (slow fade in, hold, slow fade out); dying = fading out early. */
  function bubbleAlpha(age, dieAge, dieFrom) {
    if (dieAge != null) return (dieFrom == null ? BUBBLE.alpha : dieFrom) * (1 - smooth01(dieAge / BUBBLE.dieSec));
    if (age < 0) return 0;
    if (age < BUBBLE.fadeIn) return BUBBLE.alpha * smooth01(age / BUBBLE.fadeIn);
    if (age < BUBBLE.fadeIn + BUBBLE.hold) return BUBBLE.alpha;
    return BUBBLE.alpha * (1 - smooth01((age - BUBBLE.fadeIn - BUBBLE.hold) / BUBBLE.fadeOut));
  }
  // where bubbles sit (left, top as fractions of the view): two loose columns at the sides, clear of the corner info,
  // the top countdown and the bottom hint; the middle stays the visuals'
  const BUBBLE_SLOTS = [[0.05, 0.16], [0.6, 0.2], [0.08, 0.36], [0.57, 0.4], [0.04, 0.56], [0.6, 0.6]];
  function pickSlot(used, seq) {
    const n = BUBBLE_SLOTS.length;
    for (let k = 0; k < n; k++) { const i = (((seq * 5) % n) + k) % n; if (!used.has(i)) return i; }
    return -1;
  }
  // a bubble's light as the limiter sees it: its dark glass over the visuals, plus its (bright) text on ~25% of the box
  const BUBBLE_BG = [14, 12, 24], BUBBLE_BG_A = 0.5, BUBBLE_TEXT = 245, BUBBLE_TEXT_COVER = 0.25;
  /** Composite bubble boxes (fractions of the view, top-left origin, opacity a) into a W x H RGBA frame read from GL
   *  (rows bottom-up). Writes into `out` (same size) and returns it; px is not changed. */
  function compositeBubbles(px, W, H, rects, out) {
    const o = out && out.length === px.length ? out : new Uint8ClampedArray(px.length);
    o.set(px);
    for (const r of rects || []) {
      if (!r || !(r.a > 0)) continue;
      const x0 = Math.max(0, r.x0 * W), x1 = Math.min(W, r.x1 * W), y0 = Math.max(0, r.y0 * H), y1 = Math.min(H, r.y1 * H);
      if (!(x1 > x0) || !(y1 > y0)) continue;
      for (let cy = Math.floor(y0); cy < Math.ceil(y1); cy++) {
        const cov_y = Math.min(y1, cy + 1) - Math.max(y0, cy);
        const row = H - 1 - cy; // GL rows run bottom-up
        for (let cx = Math.floor(x0); cx < Math.ceil(x1); cx++) {
          const cov = cov_y * (Math.min(x1, cx + 1) - Math.max(x0, cx));
          if (!(cov > 0)) continue;
          const i = (row * W + cx) * 4, g = cov * r.a * BUBBLE_BG_A, tx = cov * r.a * BUBBLE_TEXT_COVER;
          for (let c = 0; c < 3; c++) { const v = o[i + c] * (1 - g) + BUBBLE_BG[c] * g; o[i + c] = v * (1 - tx) + BUBBLE_TEXT * tx; }
        }
      }
    }
    return o;
  }

  // ================= Dark guard: never sit on a black screen =================
  // Some MilkDrop presets open near-black (their picture builds up from feedback that never takes on some music). If
  // the frame as shown stays below DARK.lum mean relative luminance for DARK.secs while the music has energy, the page
  // moves to the next preset with a normal blend. Measured cold opens (core/rave-presets.js): the dropped dark preset
  // read ~0.001, the darkest kept ones >= ~0.01. One lit frame resets the timer; never during a blend.
  const DARK = Object.freeze({ lum: 0.004, secs: 4, rms: 0.005, maxRun: 3 });
  /** -> { step({ t (s), lum (shown), energetic, blending }) -> true when this preset has been black long enough, reset() } */
  function createDarkGuard(opts) {
    const o = Object.assign({}, DARK, opts || {});
    let since = null;
    return {
      step(s) {
        if (!s || s.blending || !s.energetic || !(s.lum < o.lum)) { since = null; return false; }
        if (since === null) since = s.t;
        if (s.t - since < o.secs) return false;
        since = null;
        return true;
      },
      reset() { since = null; },
    };
  }

  function sanitize(s, ids) {
    const src = s && typeof s === "object" ? s : {};
    return { preset: typeof src.preset === "string" && ids.indexOf(src.preset) >= 0 ? src.preset : ids[0] || "", auto: src.auto !== false, liked: cleanLiked(src.liked, ids) };
  }
  // Liked presets (K): ids still in the catalogue, each once, in the order they were liked, at most LIKED_MAX.
  // Idea from BetterSoundCloud 0.9.x (MIT), commit 74c144b; our code.
  const LIKED_MAX = 200;
  function cleanLiked(v, ids) {
    const out = [];
    if (!Array.isArray(v)) return out;
    for (const id of v) if (typeof id === "string" && ids.indexOf(id) >= 0 && out.indexOf(id) < 0 && out.length < LIKED_MAX) out.push(id);
    return out;
  }
  /** "liked" only when the shell says so (Settings -> Rave plays); anything else plays every preset */
  function readPlays() { let v = ""; try { v = window.__tunelyRavePlays; } catch (_) { v = ""; } return v === "liked" ? "liked" : "all"; }
  /** previous pool entry before cur in list order (cyclic); cur outside the pool -> the last pool entry before it */
  function prevInPool(pool, cur) {
    if (!pool || !pool.length) return cur - 1;
    for (let k = pool.length - 1; k >= 0; k--) if (pool[k] < cur) return pool[k];
    return pool[pool.length - 1];
  }
  const SNDCDN = /^https:\/\/([a-z0-9-]+\.)+sndcdn\.com\/[^\s"'<>\\]{0,400}$/i;

  // ================= preset catalogue =================
  function catalogue() {
    const out = [];
    const L = window.__tunelyRaveLooks;
    if (L && Array.isArray(L.looks)) for (const l of L.looks) out.push({ id: l.id, name: l.name, engine: "look" });
    const B = window.__tunelyButterchurn;
    if (B && Array.isArray(B.names)) for (const n of B.names) out.push({ id: "md:" + n, name: n, engine: "milk" });
    return out;
  }
  function readSaved() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) { return null; } }
  function persist(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* storage full: keep going */ } }

  // ================= engines =================
  // Each engine draws into its own canvas: { canvas, set(id, blendSec), render(frame), resize(w, h, pr), destroy() }.
  function makeLooks(canvas) {
    const L = window.__tunelyRaveLooks;
    const gl = L && canvas.getContext && canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) return null;
    const vsrc = "#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}";
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const progs = {};
    function compile(id) {
      if (progs[id] !== undefined) return progs[id];
      const look = L.looks.find((x) => x.id === id);
      progs[id] = null;
      if (!look) return null;
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn("[rave] " + id + ": " + gl.getShaderInfoLog(s)); return null; } return s; };
      const v = sh(gl.VERTEX_SHADER, vsrc), f = sh(gl.FRAGMENT_SHADER, L.common + look.body);
      if (!v || !f) return null;
      const p = gl.createProgram();
      gl.attachShader(p, v); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, "a"); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn("[rave] link " + id); return null; }
      const u = {};
      for (const n of ["uRes", "uTime", "uBass", "uMid", "uKick", "uBeat", "uBclk", "uHue", "uVar", "uPal", "uEnergy"]) u[n] = gl.getUniformLocation(p, n);
      progs[id] = { p, u, varSeed: Math.random(), pal: Math.floor(Math.random() * 7) };
      return progs[id];
    }
    let cur = null, next = null, blendT0 = 0, blendDur = 0, now = 0;
    function draw(pr, f, alpha) {
      gl.useProgram(pr.p);
      const u = pr.u;
      gl.uniform2f(u.uRes, canvas.width, canvas.height);
      gl.uniform1f(u.uTime, f.time); gl.uniform1f(u.uBass, f.bass); gl.uniform1f(u.uMid, f.mid); gl.uniform1f(u.uKick, f.kick);
      gl.uniform1f(u.uBeat, f.beat); gl.uniform1f(u.uBclk, f.bclk); gl.uniform1f(u.uHue, f.time * 0.04 + Math.floor(f.beatIdx / 16) * 0.13);
      gl.uniform1f(u.uVar, pr.varSeed); gl.uniform1f(u.uPal, pr.pal); gl.uniform1f(u.uEnergy, f.energy);
      if (alpha < 1) { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, alpha); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); }
      else gl.disable(gl.BLEND);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    return {
      canvas,
      gl,
      set(id, blendSec) {
        const p = compile(id);
        if (!p) return false;
        if (!cur || !(blendSec > 0)) { cur = p; next = null; return true; }
        next = p; blendT0 = now; blendDur = blendSec;
        return true;
      },
      blending: () => !!next,
      render(f) {
        now = f.t;
        if (!cur) return;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        draw(cur, f, 1);
        if (next) {
          const a = Math.min(1, (now - blendT0) / blendDur);
          draw(next, f, a * a * (3 - 2 * a));
          if (a >= 1) { cur = next; next = null; }
        }
      },
      resize(w, h, pr) { const [bw, bh] = bufferSize(w, h, pr); canvas.width = bw; canvas.height = bh; }, // render() re-reads both
      destroy() { const x = gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); },
    };
  }

  // Drawing-buffer size for a css box at a pixel ratio. Every engine sizes its canvas with this and renders into exactly it.
  function bufferSize(w, h, pr) { return [Math.max(1, Math.round(w * pr)), Math.max(1, Math.round(h * pr))]; }
  function makeMilk(canvas, w, h, pr) {
    const B = window.__tunelyButterchurn;
    if (!B || !B.butterchurn || typeof window.OfflineAudioContext !== "function") return null;
    let viz;
    // Butterchurn's width/height are DRAWING-BUFFER pixels: its last pass draws into viewport(0, 0, width, height) and
    // pixelRatio only scales the internal textures. So hand it the canvas buffer size with pixelRatio 1 (textures stay
    // at buffer size). Passing the css size with pixelRatio pr drew into the bottom-left 1/pr of the canvas.
    const [bw, bh] = bufferSize(w, h, pr);
    canvas.width = bw; canvas.height = bh;
    try {
      // Audio comes in per frame through render({ audioLevels }); Butterchurn's own analysers sit in a context that
      // never runs, so it never touches SoundCloud's graph.
      viz = B.butterchurn.createVisualizer(new window.OfflineAudioContext(2, 1024, 44100), canvas, { width: bw, height: bh, pixelRatio: 1, textureRatio: 1 });
    } catch (e) { console.warn("[rave] butterchurn: " + (e && e.message)); return null; }
    // Butterchurn's own blend clock is time += 1/fps per render with ITS fps estimate (smoothed over ~120 frames), so
    // under load or on a 120 Hz display its blend finishes early or late in wall time. A blend should end when it says it ends:
    // pin its progress to the wall clock (t0 = the first frame drawn after the change) each frame.
    let pend = 0, t0 = null;
    function pin(t) {
      if (!(pend > 0)) return;
      if (t0 == null) t0 = t;
      const p = (t - t0) / pend;
      const r = viz.renderer;
      if (r && r.blending && typeof r.time === "number" && r.blendDuration > 0) {
        // calcTimeAndFPS adds 1/fps to time before it computes the progress: start = (time + 1/fps) - p * duration
        const fps = r.fps > 0 ? r.fps : 30;
        r.blendStartTime = r.time + 1 / fps - Math.min(p >= 1 ? 1.001 : p, 1.001) * r.blendDuration;
      }
      if (p >= 1) pend = 0;
    }
    return {
      canvas,
      gl: canvas.getContext("webgl2"), // the context Butterchurn created on this canvas
      set(id, blendSec) {
        const p = B.presets[id.replace(/^md:/, "")];
        if (!p) return false;
        try { viz.loadPreset(p, blendSec > 0 ? blendSec : 0); } catch (e) { console.warn("[rave] preset failed: " + id); return false; }
        pend = blendSec > 0 ? blendSec : 0; t0 = null;
        return true;
      },
      blending: () => pend > 0,
      render(f) { pin(f.t); viz.render({ audioLevels: f.levels, elapsedTime: f.dt }); },
      resize(w2, h2, pr2) { const [bw2, bh2] = bufferSize(w2, h2, pr2); canvas.width = bw2; canvas.height = bh2; viz.setRendererSize(bw2, bh2, { pixelRatio: 1 }); },
      destroy() { try { const gl = canvas.getContext("webgl2"); const x = gl && gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } catch (_) { /* gone */ } },
    };
  }

  // ================= audio tap =================
  // Three analysers on the Audio FX chain output (post-EQ, pre-speakers). Created on open, disconnected on close.
  function openTap() {
    const fx = window.__tunelyAudioFx;
    const tap = fx && typeof fx.tap === "function" ? fx.tap() : null;
    if (!tap || !tap.context || !tap.node) return null;
    const c = tap.context;
    try {
      const split = c.createChannelSplitter(2);
      const aL = c.createAnalyser(), aR = c.createAnalyser(), aM = c.createAnalyser();
      for (const a of [aL, aR, aM]) { a.fftSize = 1024; a.smoothingTimeConstant = 0; }
      aM.smoothingTimeConstant = 0.3;
      tap.node.connect(split);
      tap.node.connect(aM);
      split.connect(aL, 0);
      split.connect(aR, 1);
      const tL = new Uint8Array(1024), tR = new Uint8Array(1024), tM = new Uint8Array(1024), fM = new Uint8Array(512);
      const binHz = (c.sampleRate || 48000) / 1024;
      const band = (lo, hi) => [Math.max(1, Math.floor(lo / binHz)), Math.max(2, Math.ceil(hi / binHz))];
      const BASS = band(40, 180), MID = band(500, 2500);
      const avg = (a, r) => { let s = 0; for (let i = r[0]; i < r[1]; i++) s += a[i]; return s / Math.max(1, r[1] - r[0]) / 255; };
      // byte -> linear power (the analyser maps minDecibels..maxDecibels onto 0..255): beat detection needs ratios
      const dbLo = typeof aM.minDecibels === "number" ? aM.minDecibels : -100, dbHi = typeof aM.maxDecibels === "number" ? aM.maxDecibels : -30;
      const POW = new Float32Array(256);
      for (let v = 0; v < 256; v++) POW[v] = v ? Math.pow(10, (dbLo + (v / 255) * (dbHi - dbLo)) / 10) : 0;
      const pow = (a, r) => { let s = 0; for (let i = r[0]; i < r[1]; i++) s += POW[a[i]]; return s / Math.max(1, r[1] - r[0]); };
      return {
        context: c,
        read() {
          aL.getByteTimeDomainData(tL); aR.getByteTimeDomainData(tR); aM.getByteTimeDomainData(tM); aM.getByteFrequencyData(fM);
          let ss = 0;
          for (let i = 0; i < 1024; i++) { const v = (tM[i] - 128) / 128; ss += v * v; }
          return { levels: { timeByteArray: tM, timeByteArrayL: tL, timeByteArrayR: tR }, rms: Math.sqrt(ss / 1024), bass: avg(fM, BASS), mid: avg(fM, MID), bassPow: pow(fM, BASS) };
        },
        close() {
          for (const [from, to] of [[tap.node, split], [tap.node, aM], [split, aL], [split, aR]]) { try { from.disconnect(to); } catch (_) { /* already gone */ } }
        },
      };
    } catch (_) { return null; }
  }
  const SILENT_LEVELS = (() => { const z = new Uint8Array(1024).fill(128); return { timeByteArray: z, timeByteArrayL: z, timeByteArrayR: z }; })();

  // ================= state =================
  let root = null, stage = null, infoEl = null, noteEl = null, presetEl = null, raveLiveBtn = null, hintEl = null;
  let open = false, rafId = 0, statusTimer = 0, tap = null, engines = {}, active = null, prevActive = null, xfade = null;
  let list = [], idx = 0, settings = null, reduced = false, limiter = null, clock = null, lastSwitchT = 0;
  let lastFrameT = null, startT = 0, silentSince = null, idleForced = false, playing = false, encrypted = false, raveLiveOk = false;
  let small = null, sctx = null, hideCursorTimer = 0, curBeat = -1, lastRms = 0, lastBpm = 0, lastLocked = false, lastPeriod = 0.5;
  // Playing position anchor from Player+ (comment bubbles are planned from it)
  let anchor = null;
  let after = null, afterPool = null; // Afterparty: the page flag this frame (null = off) and the calm pool for `list`
  // Rave window: page side (popout) and window side (REMOTE)
  let popout = false, popBuf = null, popSeq = 0, syncSeq = 0, pumpTimer = false, pumpDue = 0, logicalBlendUntil = 0, lastTrack = null;
  let popBtn = null, remoteCmd = null, remoteRun = false, feedLast = null, showText = false, remoteText = null, hintTimer = 0;
  let likeEl = null, likeTimer = 0;
  // Comment bubbles. Page: the setting flag, the playing track's texts (comment collector), the planner, spawn times (for the
  // on-screen cap, the same for the window). Both: the live bubbles and their layer (created on the first bubble only).
  let bubbleOn = false, bubbleData = null, bubblePlanner = null, bubbleTimes = [], bubbleSeq = Math.floor(Math.random() * 1e6) * 1000;
  let bubbles = [], bubbleLayer = null, bubbleNoteEl = null, bubbleMix = null, pulseUsed = 0;
  const bubbleSeen = [];
  // Dark guard (page only): the timer, how many presets in a row came up black, and whether it gave up this session
  let darkGuard = null, darkRun = 0, darkGaveUp = false;
  const bstats = { spawned: 0, sent: 0, shown: 0, held: 0, dropped: 0, maxOnScreen: 0 };
  const stats = { frames: 0, intervals: [], renderMs: [], series: [], flashMax: 0, events: [], latency: [], transit: [], fed: 0, rejected: 0, sent: 0 };
  const raf = (fn) => (typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame(fn) : 0);
  const caf = (id) => { if (id && typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(id); };
  const nowS = () => (window.performance && typeof performance.now === "function" ? performance.now() : Date.now()) / 1000;
  // epoch ms, sub-ms: the page and the window are different processes, performance.now() alone can't be compared
  const epochMs = () => (window.performance && typeof performance.timeOrigin === "number" ? performance.timeOrigin + performance.now() : Date.now());
  const push = (arr, v, max) => { arr.push(v); if (arr.length > (max || 6000)) arr.shift(); };

  function el(tag, css, text) { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; }

  // A theme can give the page a CLASSIC scrollbar (SCI.css: body::-webkit-scrollbar 2px; SoundCloud's body is
  // overflow-y: scroll). position:fixed; inset:0 stops at it, so the page's scrollbar (thumb + track) showed as a strip
  // down the right edge of the overlay. Hide the page's scrollbars while the overlay is up. No overflow change, so the
  // page keeps its scroll position.
  const NOSCROLL_ID = "tunely-rave-noscroll", OPEN_CLASS = "tunely-rave-open";
  const NOSCROLL_CSS = "html." + OPEN_CLASS + ", html." + OPEN_CLASS + " body { scrollbar-width: none !important; }\n" +
    "html." + OPEN_CLASS + "::-webkit-scrollbar, html." + OPEN_CLASS + " body::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }";
  function pageScrollbars(hide) {
    const de = document.documentElement;
    if (!de || !de.classList) return;
    if (hide && !document.getElementById(NOSCROLL_ID)) { const s = el("style", null, NOSCROLL_CSS); s.id = NOSCROLL_ID; (document.head || de).appendChild(s); }
    if (hide) de.classList.add(OPEN_CLASS); else de.classList.remove(OPEN_CLASS);
  }

  function buildUi() {
    if (root) return;
    root = el("div", "position:fixed;inset:0;z-index:2147483600;background:#000;display:none;overflow:hidden;outline:none;cursor:default");
    root.id = ROOT_ID;
    root.tabIndex = -1;
    stage = el("div", "position:absolute;inset:0;transition:opacity .4s");
    root.appendChild(stage);
    const ui = "font:12px/1.4 system-ui,-apple-system,sans-serif;color:#eaecf6;text-shadow:0 1px 3px rgba(0,0,0,.8)";
    // corner info: cover, title, artist, preset
    infoEl = el("div", "position:absolute;left:18px;bottom:16px;display:flex;gap:10px;align-items:center;max-width:46vw;" + ui);
    const cover = el("img", "width:44px;height:44px;border-radius:6px;object-fit:cover;flex:none;background:#222;box-shadow:0 2px 10px rgba(0,0,0,.5)");
    cover.alt = "";
    cover.className = "tunely-rave-cover";
    const txt = el("div", "min-width:0");
    const t1 = el("div", "font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
    t1.className = "tunely-rave-title";
    const t2 = el("div", "opacity:.8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
    t2.className = "tunely-rave-artist";
    presetEl = el("div", "opacity:.55;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis");
    txt.appendChild(t1); txt.appendChild(t2); txt.appendChild(presetEl);
    infoEl.appendChild(cover); infoEl.appendChild(txt);
    root.appendChild(infoEl);
    noteEl = el("div", "position:absolute;left:50%;bottom:18px;transform:translateX(-50%);padding:6px 12px;border-radius:999px;background:rgba(10,10,16,.55);display:none;" + ui);
    noteEl.id = "tunely-rave-note";
    root.appendChild(noteEl);
    const bar = el("div", "position:absolute;top:14px;right:14px;display:flex;gap:8px;transition:opacity .4s");
    bar.className = "tunely-rave-bar";
    const btnCss = "all:unset;cursor:pointer;padding:6px 10px;border-radius:7px;background:rgba(18,20,30,.6);border:1px solid rgba(255,255,255,.14);" + ui;
    // label + tooltip are set on every open (installed or not); not installed = the RAVE LIVE download page
    raveLiveBtn = el("button", btnCss, "Get RAVE LIVE");
    raveLiveBtn.type = "button";
    raveLiveBtn.id = "tunely-rave-ravelive";
    raveLiveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const bus = window.__tunelyBus;
      if (bus && typeof bus.send === "function" && bus.send("RaveLive", "open")) close("ravelive");
    });
    const x = el("button", btnCss + ";font-size:15px;padding:3px 10px", "\u00D7");
    x.type = "button";
    x.id = "tunely-rave-close";
    x.title = "Exit Rave mode (Esc)";
    x.setAttribute("aria-label", "Exit Rave mode");
    x.addEventListener("click", (e) => { e.stopPropagation(); close("x"); });
    // Rave window: the shell opens the pop-out window; the page keeps feeding it once the window is up
    popBtn = el("button", btnCss, "Pop out");
    popBtn.type = "button";
    popBtn.id = "tunely-rave-popout";
    popBtn.title = "Open the visuals in their own window (capture it in OBS as a Window Capture source)";
    popBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const bus = window.__tunelyBus;
      if (bus && typeof bus.send === "function") bus.send("RaveMode", "popout");
    });
    bar.appendChild(raveLiveBtn); bar.appendChild(popBtn); bar.appendChild(x);
    root.appendChild(bar);
    hintEl = el("div", "position:absolute;right:18px;bottom:16px;opacity:.55;transition:opacity .4s;" + ui, HINT_TEXT("[ ] preset \u00B7 A auto"));
    // K: "Liked: <preset>" for a moment, top centre, still (no animation: it sits over flash-limited visuals)
    likeEl = el("div", "position:absolute;left:50%;top:18px;transform:translateX(-50%);padding:7px 14px;border-radius:999px;background:rgba(10,10,16,.72);border:1px solid rgba(255,255,255,.14);display:none;max-width:70vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;" + ui);
    likeEl.id = "tunely-rave-like";
    likeEl.setAttribute("role", "status");
    root.appendChild(likeEl);
    hintEl.id = "tunely-rave-hint";
    root.appendChild(hintEl);
    // Comment bubbles are off by default: say so (and where to turn them on) when this track has comments to show
    bubbleNoteEl = el("div", "position:absolute;left:18px;top:16px;opacity:.55;transition:opacity .4s;display:none;" + ui);
    bubbleNoteEl.id = "tunely-rave-bubbles-note";
    root.appendChild(bubbleNoteEl);
    if (REMOTE) {
      // the window shows ONLY the visuals: no buttons, no notes; track text + countdown only with the T toggle
      bar.style.display = "none";
      noteEl.style.visibility = "hidden";
      cover.style.display = "none";
      infoEl.style.display = "none";
      root.style.cursor = "none";
      hintEl.textContent = "";
      hintEl.style.cssText = "position:absolute;left:50%;bottom:20px;transform:translateX(-50%);padding:10px 16px;border-radius:10px;background:rgba(10,10,16,.72);text-align:center;display:none;" + ui;
      hintEl.appendChild(el("div", "font-weight:600", "BetterMusicMac Rave \u00B7 [ ] preset \u00B7 T track text \u00B7 F full screen \u00B7 Esc close"));
      hintEl.appendChild(el("div", "opacity:.8;margin-top:3px", "Visuals only. The stream's audio is your responsibility."));
    } else root.addEventListener("mousemove", wake);
    (document.documentElement || document.body).appendChild(root);
  }
  function wake() {
    if (!root || REMOTE) return;
    root.style.cursor = "default";
    for (const n of [infoEl, hintEl, bubbleNoteEl, root.querySelector && root.querySelector(".tunely-rave-bar")]) if (n) n.style.opacity = "";
    clearTimeout(hideCursorTimer);
    hideCursorTimer = setTimeout(() => {
      if (!open) return;
      root.style.cursor = "none";
      if (hintEl) hintEl.style.opacity = "0";
      if (bubbleNoteEl) bubbleNoteEl.style.opacity = "0";
      const b = root.querySelector && root.querySelector(".tunely-rave-bar"); if (b) b.style.opacity = "0";
    }, 2500);
  }
  function setNote(text) { if (!noteEl) return; noteEl.textContent = text || ""; noteEl.style.display = text ? "block" : "none"; }

  function trackInfo() {
    const q = (s) => (document.querySelector ? document.querySelector(s) : null);
    const titleEl = q(".playbackSoundBadge__titleLink span[aria-hidden]") || q(".playbackSoundBadge__titleLink");
    const artistEl = q(".playbackSoundBadge__lightLink");
    let cover = "";
    const span = q(".playControls__soundBadge .image__lightOutline span") || q(".playControls__soundBadge .sc-artwork span");
    if (span) {
      const m = /url\(["']?([^"')]+)["']?\)/.exec((span.getAttribute && span.getAttribute("style")) || (span.style && span.style.backgroundImage) || "");
      if (m && SNDCDN.test(m[1])) cover = m[1].replace(/-t\d+x\d+\./, "-t200x200.");
    }
    const play = q(".playControls__play");
    return {
      title: String((titleEl && (titleEl.textContent || titleEl.getAttribute && titleEl.getAttribute("title"))) || "").trim().slice(0, 200),
      artist: String((artistEl && artistEl.textContent) || "").trim().slice(0, 200),
      cover,
      playing: !!(play && play.classList && play.classList.contains("playing")),
    };
  }

  function updateInfo() {
    const t = trackInfo();
    playing = t.playing;
    const fx = window.__tunelyAudioFx;
    encrypted = !!(fx && typeof fx.playingEncrypted === "function" && fx.playingEncrypted());
    if (root && root.querySelector) {
      const tt = root.querySelector(".tunely-rave-title"), ta = root.querySelector(".tunely-rave-artist"), img = root.querySelector(".tunely-rave-cover");
      if (tt) tt.textContent = t.title;
      if (ta) ta.textContent = t.artist;
      if (img && img.getAttribute && img.getAttribute("src") !== (t.cover || null)) { if (t.cover) img.setAttribute("src", t.cover); else if (img.removeAttribute) img.removeAttribute("src"); }
    }
    return t;
  }

  // ================= presets =================
  function engineFor(p) {
    if (!p) return null;
    if (engines[p.engine]) return engines[p.engine];
    const test = window.__tunelyRaveTestEngines;
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;opacity:0";
    canvas.className = "tunely-rave-" + p.engine;
    const w = window.innerWidth || 1280, h = window.innerHeight || 800;
    const pr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    [canvas.width, canvas.height] = bufferSize(w, h, pr);
    const e = test && test[p.engine] ? test[p.engine](canvas) : p.engine === "milk" ? makeMilk(canvas, w, h, pr) : makeLooks(canvas);
    if (!e) return null;
    stage.appendChild(canvas);
    engines[p.engine] = e;
    return e;
  }

  function select(i, blendSec, why, dir) {
    if (!list.length) return false;
    const n = list.length;
    if (!open) {
      // pop-out only (no overlay in the page): the page still decides, the Rave window draws. Same bookkeeping, no engine.
      const p = list[((i % n) + n) % n];
      idx = list.indexOf(p);
      lastSwitchT = lastFrameT == null ? nowS() : lastFrameT;
      logicalBlendUntil = lastSwitchT + (blendSec > 0 ? blendSec : 0);
      if (presetEl) presetEl.textContent = presetLabel(p);
      stats.events.push({ t: +(lastSwitchT - startT).toFixed(3), preset: p.id, why: why || "", beat: curBeat });
      if (stats.events.length > 200) stats.events.shift();
      sendSync(blendSec);
      return true;
    }
    for (let tries = 0; tries < n; tries++) {
      const p = list[((i % n) + n) % n];
      const e = engineFor(p);
      if (e && e.set(p.id, e === active ? blendSec : 0)) {
        idx = list.indexOf(p);
        if (active && e !== active) {
          // cross-engine change: fade the new canvas in over the old one
          prevActive = active;
          xfade = { t0: lastFrameT == null ? nowS() : lastFrameT, dur: blendSec > 0 ? blendSec : 0.001 };
          stage.appendChild(e.canvas); // on top
          e.canvas.style.opacity = "0";
        } else if (!active) e.canvas.style.opacity = "1";
        active = e;
        lastSwitchT = lastFrameT == null ? nowS() : lastFrameT;
        logicalBlendUntil = lastSwitchT + (blendSec > 0 ? blendSec : 0);
        if (presetEl) presetEl.textContent = presetLabel(p);
        stats.events.push({ t: +(lastSwitchT - startT).toFixed(3), preset: p.id, why: why || "", beat: curBeat });
        if (stats.events.length > 200) stats.events.shift();
        sendSync(blendSec);
        return true;
      }
      i += dir === -1 ? -1 : 1; // that preset failed to load: try its neighbour
    }
    return false;
  }
  // the engine knows when its blend ends; with no engine (pop-out only) the planned blend time stands in for it
  const engineBlending = (t) => (active ? !!active.blending() : t < logicalBlendUntil);
  function choose(id) { const i = list.findIndex((p) => p.id === id); return i >= 0 ? i : 0; }
  /** Rave plays: liked only, and something is liked -> the liked presets' places in the list (sorted); else null */
  function likedPool() {
    if (REMOTE || !settings || readPlays() !== "liked" || !settings.liked || !settings.liked.length) return null;
    const pool = [];
    list.forEach((p, i) => { if (settings.liked.indexOf(p.id) >= 0) pool.push(i); });
    return pool.length ? pool : null;
  }
  function userStep(d) {
    idleForced = false;
    const pool = likedPool();
    const to = pool ? (d < 0 ? prevInPool(pool, idx) : nextInPool(pool, idx)) : idx + d;
    if (to === idx && pool) return; // one liked preset: it stays
    if (select(to, reduced ? 3 : 1.5, "key", d < 0 ? -1 : 1)) { settings.preset = list[idx].id; persist(settings); }
  }
  function presetLabel(p) { return (settings && settings.liked && settings.liked.indexOf(p.id) >= 0 ? "\u2665 " : "") + p.name; }
  function showLike(text) {
    if (!likeEl) return;
    likeEl.textContent = text;
    likeEl.style.display = "block";
    clearTimeout(likeTimer);
    likeTimer = setTimeout(() => { likeTimer = 0; if (likeEl) likeEl.style.display = "none"; }, LIKE_MS);
  }
  function toggleLike() {
    const p = list[idx];
    if (!p || !settings) return;
    const liked = settings.liked || (settings.liked = []);
    const at = liked.indexOf(p.id);
    if (at >= 0) liked.splice(at, 1);
    else { if (liked.length >= LIKED_MAX) liked.shift(); liked.push(p.id); }
    persist(settings);
    if (presetEl) presetEl.textContent = presetLabel(p);
    showLike((at >= 0 ? "Unliked: " : "\u2665 Liked: ") + p.name);
    wake();
  }

  // ================= Playing position (comment bubbles) =================
  /** How many of the playing track's comments the page has loaded (0 = none / collector off): drives the bubbles note. */
  function readUsed() {
    let n = 0;
    try { const P = window.__tunelyPulse; n = P && typeof P.used === "function" ? P.used() : 0; } catch (_) { n = 0; }
    pulseUsed = typeof n === "number" && n > 0 ? n : 0;
  }
  // Player+ owns the media element; its position is read on the 500 ms status poll, every 250 ms while frames run,
  // then extrapolated per frame (playback rate included).
  function readPos(t) {
    anchor = null;
    try {
      const pl = window.__tunelyPlayer;
      const s = pl && typeof pl.state === "function" ? pl.state() : null;
      if (s && typeof s.t === "number" && Number.isFinite(s.t)) anchor = { posMs: s.t * 1000, t, rate: s.rate > 0 ? s.rate : 1, paused: !!s.paused };
    } catch (_) { /* player mid-update */ }
  }
  const posAt = (t) => (anchor ? anchor.posMs + (anchor.paused ? 0 : (t - anchor.t) * 1000 * anchor.rate) : null);
  // ================= Comment bubbles wiring =================
  // Off (setting off, collector off, no texts, Reduce Motion): no planner, no layer, no per-frame work.
  function readBubbles() {
    if (REMOTE) return;
    bubbleOn = window.__tunelyBubblesOn === true;
    let d = null;
    if (bubbleOn) { try { const P = window.__tunelyPulse; d = P && typeof P.comments === "function" ? P.comments() : null; } catch (_) { d = null; } }
    bubbleData = d && Array.isArray(d.list) && d.list.length ? { path: String(d.path || "").slice(0, 300), list: d.list } : null;
    if (!bubbleOn || reduced) { if (bubbles.length || bubbleLayer) killBubbles(!!rafId); bubblePlanner = null; bubbleTimes = []; }
    updateBubbleNote();
  }
  const bubblesPlanned = () => !REMOTE && bubbleOn && !reduced && !!bubbleData;
  function bubbleNoteText() {
    if (REMOTE || !pulseUsed) return "";
    if (!bubbleOn) return "Comment bubbles: off \u2014 turn on in Settings";
    if (reduced) return "Comment bubbles: off with Reduce Motion";
    if (!bubbleData) return "Comment bubbles: on from the next track you open";
    return "";
  }
  function updateBubbleNote() {
    if (!bubbleNoteEl) return;
    const t = bubbleNoteText();
    if (bubbleNoteEl.textContent !== t) bubbleNoteEl.textContent = t;
    const d = t ? "block" : "none";
    if (bubbleNoteEl.style.display !== d) bubbleNoteEl.style.display = d;
  }
  function ensureBubbleLayer() {
    if (bubbleLayer || !stage) return bubbleLayer;
    // inside the stage (so the limiter's brightness applies to it), above the engine canvases
    bubbleLayer = el("div", "position:absolute;inset:0;z-index:1;pointer-events:none;overflow:hidden");
    bubbleLayer.className = "tunely-rave-bubbles";
    stage.appendChild(bubbleLayer);
    return bubbleLayer;
  }
  function spawnBubble(text, t, id) {
    const s = String(text == null ? "" : text).slice(0, BUBBLE.textMax);
    if (!s || !ensureBubbleLayer()) return false;
    const live = bubbles.filter((b) => !b.dying);
    if (live.length >= BUBBLE.max) { bstats.dropped++; return false; }
    const slot = pickSlot(new Set(bubbles.map((b) => b.slot)), id >>> 0);
    if (slot < 0) { bstats.dropped++; return false; }
    const [sx, sy] = BUBBLE_SLOTS[slot];
    const n = el("div", "position:absolute;left:" + (sx * 100).toFixed(2) + "%;top:" + (sy * 100).toFixed(2) + "%;max-width:min(34vw,420px);padding:7px 13px;border-radius:16px;" +
      "background:rgba(12,14,24,.5);color:#f1f3fa;font:500 15px/1.35 system-ui,-apple-system,sans-serif;text-shadow:0 1px 2px rgba(0,0,0,.6);" +
      "white-space:normal;overflow-wrap:anywhere;opacity:0;will-change:opacity,transform", s); // textContent only
    n.className = "tunely-rave-bubble";
    bubbleLayer.appendChild(n);
    // measured once (one layout per bubble, <= 2/s); the limiter accounts for this box every frame
    const w = n.offsetWidth > 0 ? n.offsetWidth : Math.min(420, s.length * 8 + 26), h = n.offsetHeight > 0 ? n.offsetHeight : 34;
    bubbles.push({ el: n, born: t, slot, sx, sy, w, h, a: 0, dying: false, dieT: 0, dieFrom: 0 });
    if (bubbles.length > bstats.maxOnScreen) bstats.maxOnScreen = bubbles.length;
    bstats.shown++;
    return true;
  }
  function updateBubbles(t) {
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i], age = t - b.born;
      const a = b.dying ? bubbleAlpha(age, t - b.dieT, b.dieFrom) : bubbleAlpha(age);
      if ((b.dying && t - b.dieT >= BUBBLE.dieSec) || (!b.dying && age >= BUBBLE_LIFE)) { b.el.remove(); bubbles.splice(i, 1); continue; }
      b.a = a;
      b.dy = -BUBBLE.drift * Math.max(0, age);
      b.el.style.opacity = a.toFixed(3);
      b.el.style.transform = "translateY(" + b.dy.toFixed(1) + "px)";
    }
    if (!bubbles.length && bubbleLayer && (REMOTE ? !showText : !bubblesPlanned())) { bubbleLayer.remove(); bubbleLayer = null; }
  }
  /** fade = let them fade out (frames are running); otherwise remove them at once (nothing is animating anyway). */
  function killBubbles(fade) {
    if (fade) { const t = lastFrameT == null ? nowS() : lastFrameT; for (const b of bubbles) if (!b.dying) { b.dying = true; b.dieT = t; b.dieFrom = b.a; } return; }
    for (const b of bubbles) b.el.remove();
    bubbles = [];
    if (bubbleLayer) { bubbleLayer.remove(); bubbleLayer = null; }
  }
  function bubbleRects() {
    const W = window.innerWidth || 1280, H = window.innerHeight || 800;
    return bubbles.map((b) => { const y0 = b.sy + (b.dy || 0) / H; return { x0: b.sx, y0, x1: b.sx + b.w / W, y1: y0 + b.h / H, a: b.a }; });
  }
  // the page's half: plan from the playing position; draw here if the overlay is up, send to the Rave window if it is on
  function bubbleFrame(t) {
    if (!bubblePlanner) bubblePlanner = createBubblePlanner();
    if (!anchor || t - anchor.t >= 0.25) readPos(t);
    const pos = posAt(t);
    if (pos == null) return;
    while (bubbleTimes.length && t - bubbleTimes[0] >= BUBBLE_LIFE) bubbleTimes.shift();
    const it = bubblePlanner.step({ t, posMs: pos, list: bubbleData.list, key: bubbleData.path, onScreen: bubbleTimes.length });
    if (!it) return;
    const id = ++bubbleSeq;
    bubbleTimes.push(t);
    bstats.spawned++;
    if (open && !docHidden()) spawnBubble(it.text, t, id);
    if (popout) { sendSync(undefined, { i: id, x: it.text }); bstats.sent++; }
  }
  // the Rave window's half: a bubble the page planned, shown only with the track-text toggle on (streaming privacy)
  function remoteBubble(b, t) {
    if (!b || !open) return;
    if (!showText || reduced) { bstats.held++; return; }
    if (bubbleSeen.indexOf(b.i) >= 0) return; // a replayed sync
    bubbleSeen.push(b.i); if (bubbleSeen.length > 64) bubbleSeen.shift();
    if (spawnBubble(b.x, t, b.i)) bstats.spawned++;
  }

  // ================= frame loop =================
  // The frame as it will be shown, shrunk to 32x18 RGBA. On the GPU when the engine exposes its WebGL context: a blit of
  // the just-rendered back buffer into a tiny framebuffer + a 2 KB readPixels (drawing a full WebGL canvas into a 2D
  // canvas instead reads the whole frame back to the CPU, ~6 MB per frame). During a cross-engine fade the two canvases
  // are mixed by their opacity, the way the compositor blends them.
  const SW = 32, SH = 18;
  const mix = new Uint8ClampedArray(SW * SH * 4);
  function readSmall(e) {
    const gl = e.gl;
    if (!gl || typeof gl.blitFramebuffer !== "function") return null;
    try {
      if (!e.small) {
        const fb = gl.createFramebuffer(), rb = gl.createRenderbuffer();
        const prevRb = gl.getParameter(gl.RENDERBUFFER_BINDING), prevDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, SW, SH);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
        gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
        gl.bindRenderbuffer(gl.RENDERBUFFER, prevRb);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDraw);
        e.small = { fb, buf: new Uint8Array(SW * SH * 4) };
      }
      const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      const pack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING), scissor = gl.isEnabled(gl.SCISSOR_TEST);
      if (scissor) gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, e.small.fb);
      gl.blitFramebuffer(0, 0, e.canvas.width, e.canvas.height, 0, 0, SW, SH, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, e.small.fb);
      if (pack) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.readPixels(0, 0, SW, SH, gl.RGBA, gl.UNSIGNED_BYTE, e.small.buf);
      if (pack) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
      if (scissor) gl.enable(gl.SCISSOR_TEST);
      return e.small.buf;
    } catch (_) { return null; }
  }
  function grabPixels() {
    const layers = [];
    for (const e of [prevActive, active]) {
      if (!e) continue;
      const a = Number(e.canvas.style.opacity === "" ? 1 : e.canvas.style.opacity);
      if (a > 0) layers.push([e, a]);
    }
    const fast = layers.map(([e, a]) => [readSmall(e), a]);
    if (fast.length && fast.every((x) => x[0])) {
      mix.fill(0);
      for (const [px, a] of fast) for (let i = 0; i < mix.length; i++) mix[i] = mix[i] * (1 - a) + px[i] * a;
      return mix;
    }
    // fallback (no WebGL2 handle): via a small 2D canvas
    if (!small) {
      small = document.createElement("canvas"); small.width = SW; small.height = SH;
      sctx = small.getContext && small.getContext("2d", { willReadFrequently: true });
    }
    if (!sctx) return null;
    sctx.globalAlpha = 1;
    sctx.fillStyle = "#000"; sctx.fillRect(0, 0, SW, SH);
    for (const [e, a] of layers) { sctx.globalAlpha = a; sctx.drawImage(e.canvas, 0, 0, SW, SH); }
    return sctx.getImageData(0, 0, SW, SH).data;
  }

  function frame() {
    rafId = 0; pumpTimer = false;
    if (!shouldRun()) return;
    const t = nowS();
    if (REMOTE && lastFrameT != null && t - lastFrameT < REMOTE_MIN_DT) { rafId = raf(frame); return; }
    const dt = lastFrameT == null ? 1 / 60 : Math.max(0.001, Math.min(0.1, t - lastFrameT));
    if (lastFrameT != null) { stats.intervals.push((t - lastFrameT) * 1000); if (stats.intervals.length > 6000) stats.intervals.shift(); }
    lastFrameT = t;
    const f = REMOTE ? remoteFrame(t, dt) : pageFrame(t, dt);
    const r0 = nowS();
    if (open && !docHidden()) {
      try {
        if (xfade && prevActive) {
          const k = Math.min(1, (t - xfade.t0) / xfade.dur);
          prevActive.render(f);
          active.render(f);
          active.canvas.style.opacity = String(k * k * (3 - 2 * k));
          if (k >= 1) { prevActive.canvas.style.opacity = "0"; prevActive = null; xfade = null; }
        } else if (active) active.render(f);
      } catch (e) { console.warn("[rave] render: " + (e && e.message)); }
      if (bubbles.length) updateBubbles(t);
      let px = grabPixels();
      // the limiter sees the frame as shown: the visuals with the bubbles over them (both under its brightness)
      if (px && bubbles.length) px = bubbleMix = compositeBubbles(px, SW, SH, bubbleRects(), bubbleMix);
      if (px) {
        const L = limiter.step(t, px, 1);
        stage.style.filter = Math.abs(L.brightness - 1) < 0.01 ? "" : "brightness(" + L.brightness.toFixed(3) + ")";
        if (!REMOTE) darkFrame(t, L.shown);
        stats.series.push([Math.round((t - startT) * 1000), +L.raw.toFixed(4), +L.shown.toFixed(4)]);
        if (stats.series.length > 6000) stats.series.shift();
      }
    }
    stats.renderMs.push((nowS() - r0) * 1000); if (stats.renderMs.length > 6000) stats.renderMs.shift();
    stats.frames++;
    schedule(t);
  }

  // The page's half of a frame: read the analysers, run the beat clock, idle look and auto-advance; with the
  // pop-out on, pack the result for the Rave window right away (before any drawing, so the window gets it first).
  function pageFrame(t, dt) {
    const a = tap ? tap.read() : null;
    const sampleT = epochMs();
    const silentNow = !a || a.rms < 0.0015;
    if (silentNow) { if (silentSince == null) silentSince = t; } else silentSince = null;
    const silent = silentSince != null && t - silentSince >= SILENT_SECS;
    const c = clock.update(t, silent || !a ? 0 : a.bassPow);
    curBeat = c.locked ? c.beatIdx : -1;
    lastRms = a ? a.rms : 0; lastBpm = c.bpm; lastLocked = c.locked; lastPeriod = c.period;
    afterFrame();
    // Can't hear the track (protected stream, or no audio graph yet): a calm idle look and a note, never a black screen.
    if (silent && !idleForced) {
      idleForced = true;
      select(choose(IDLE_LOOK), 4, "silent");
      // a quiet passage gets the idle look without a note; a protected stream or a missing audio graph says why
      setNote(encrypted ? "Visuals can't hear protected tracks" : tap ? "" : "Waiting for audio\u2026");
    } else if (!silent && idleForced && silentSince == null) {
      idleForced = false;
      setNote("");
      select(choose(settings.preset), 3, "audio back");
    }
    const f = {
      t, dt, time: (t - startT) * (reduced ? 0.6 : 1), levels: a && !silent ? a.levels : SILENT_LEVELS,
      bass: a && !silent ? Math.min(1, a.bass * 1.6) : 0.15, mid: a && !silent ? Math.min(1, a.mid * 2) : 0.2,
      kick: c.kick, beat: silent ? 0.3 + 0.2 * Math.sin(t * 0.8) : c.beat, bclk: c.bclk, beatIdx: c.beatIdx, energy: a ? Math.min(after ? after.energyCap : 1, a.rms * 3) : 0,
      rms: a ? a.rms : 0, silent: silent || !a,
    };
    if (popout) sendFrame(f, sampleT);
    if (!idleForced && shouldAdvance({ auto: settings.auto && !reduced, blending: !!xfade || engineBlending(t), locked: c.locked, newBeat: c.newBeat, beatIdx: c.beatIdx, sinceSwitch: t - lastSwitchT, minDwell: after ? after.minDwell : 0 })) {
      const liked = after ? null : likedPool();
      const to = after ? nextInPool(afterPool, idx) : liked ? nextInPool(liked, idx) : idx + 1, blend = blendSeconds(c.locked, c.period, reduced);
      if (select(to, after ? Math.max(blend, after.blend) : blend, "auto")) { settings.preset = list[idx].id; persist(settings); }
    }
    if (bubblesPlanned()) bubbleFrame(t);
    return f;
  }

  // Afterparty on/off edge: switching on moves an energetic look to the calm pool with a slow blend (not while the idle look
  // is forced; the next auto change does it then). Switching off changes nothing on screen.
  function afterFrame() {
    const was = !!after;
    after = REMOTE ? null : readAfterparty();
    if (!after) { afterPool = null; return; }
    if (!afterPool || afterPool.n !== list.length) { afterPool = calmPool(list, IDLE_LOOK); afterPool.n = list.length; }
    if (!was && !idleForced && afterPool.indexOf(idx) < 0) {
      if (select(nextInPool(afterPool, idx), after.blend, "afterparty")) { settings.preset = list[idx].id; persist(settings); }
    }
  }

  // A preset that stays black while the music plays: next preset, normal blend. After DARK.maxRun black presets in a
  // row, Northern Lights (the RAVE LIVE look) and the guard rests until Rave mode is opened again: never a skip loop.
  function darkFrame(t, lum) {
    if (!darkGuard || darkGaveUp || idleForced) return;
    if (lum >= DARK.lum && !xfade && !engineBlending(t)) darkRun = 0; // this preset shows a picture
    const hit = darkGuard.step({ t, lum, energetic: lastRms >= DARK.rms, blending: !!xfade || engineBlending(t) });
    if (!hit) return;
    darkRun++;
    const blend = blendSeconds(lastLocked, lastPeriod, reduced);
    const giveUp = darkRun >= DARK.maxRun;
    if (giveUp) darkGaveUp = true;
    const liked = likedPool();
    const to = giveUp ? choose(IDLE_LOOK) : liked && liked.length > 1 ? nextInPool(liked, idx) : idx + 1;
    if (giveUp && list[to] && list[to].id === (list[idx] && list[idx].id)) return; // already on it: just stop
    if (select(to, blend, "dark")) { settings.preset = list[idx].id; persist(settings); }
  }

  // ================= Rave window: page side =================
  function sendFrame(f, sampleT) {
    const FR = window.__tunelyRaveFrame, bus = window.__tunelyBus;
    if (!FR || !bus || typeof bus.raveFrame !== "function") return;
    popBuf = FR.packFrame(f, ++popSeq, sampleT, popBuf); // the bridge copies it, so one buffer is reused
    if (bus.raveFrame(popBuf)) stats.sent++;
  }
  /** The preset to show (+ blend), playing / idle, and the track text for the window's optional text toggle. Sent on
   *  every change and as a heartbeat from the 500 ms status poll (a freshly opened window catches up within 0.5 s). */
  function sendSync(blendSec, bubble) {
    if (!popout || REMOTE || !list[idx]) return;
    const FR = window.__tunelyRaveFrame, bus = window.__tunelyBus;
    if (!FR || !bus || typeof bus.raveSync !== "function") return;
    const tr = lastTrack || {};
    bus.raveSync(FR.makeSync({ preset: list[idx].id, blend: blendSec > 0 ? blendSec : 0, seq: blendSec === undefined ? syncSeq : ++syncSeq, run: shouldRun(), idle: idleForced, title: tr.title, artist: tr.artist, bubble: bubble || null }));
  }
  function setPopout(on) {
    if (REMOTE) return false;
    on = on === true;
    if (on === popout) { if (on) sendSync(); return popout; }
    if (on) {
      const FR = window.__tunelyRaveFrame, bus = window.__tunelyBus;
      if (!FR || !bus || typeof bus.raveFrame !== "function" || typeof bus.raveSync !== "function") return false;
      if (!open && !begin()) return false;
      popout = true; popSeq = 0;
      updateInfo();
      sendSync(0);
    } else {
      popout = false;
      if (!open) { end(); return false; }
    }
    updateLoop();
    return popout;
  }

  // ================= Rave window: window side =================
  // The frame the window draws: the page's analysed values (newest feed), or calm silence when the feed went stale.
  function remoteFrame(t, dt) {
    const x = feedLast, e = epochMs();
    if (x && !x.drawn) { x.drawn = true; push(stats.latency, e - x.sampleT); }
    if (!x || e - x.recvT > STALE_MS) {
      lastRms = 0;
      return { t, dt, time: (t - startT) * (reduced ? 0.6 : 1), levels: SILENT_LEVELS, bass: 0.15, mid: 0.2, kick: 0, beat: 0.3 + 0.2 * Math.sin(t * 0.8), bclk: 0, beatIdx: 0, energy: 0 };
    }
    lastRms = x.rms;
    return { t, dt, time: x.time, levels: x.levels, bass: x.bass, mid: x.mid, kick: x.kick, beat: x.beat, bclk: x.bclk, beatIdx: x.beatIdx, energy: x.energy };
  }
  function feed(b) {
    if (!REMOTE || !open) return false;
    const FR = window.__tunelyRaveFrame;
    const x = FR ? FR.readFrame(b) : null;
    if (!x) { stats.rejected++; return false; }
    x.recvT = epochMs(); x.drawn = false;
    push(stats.transit, x.recvT - x.sampleT);
    feedLast = x;
    stats.fed++;
    return true;
  }
  function sync(msg) {
    if (!REMOTE || !open) return false;
    const FR = window.__tunelyRaveFrame;
    const m = FR ? FR.parseSync(msg) : null;
    if (!m) { stats.rejected++; return false; }
    const i = list.findIndex((p) => p.id === m.preset);
    if (i >= 0 && i !== idx) select(i, m.blend, m.idle ? "silent" : "sync");
    remoteRun = m.run; idleForced = m.idle; remoteText = m;
    applyText();
    if (m.bubble) remoteBubble(m.bubble, lastFrameT == null ? nowS() : Math.max(lastFrameT, nowS()));
    updateLoop();
    return true;
  }
  function applyText() {
    if (!REMOTE || !root || !root.querySelector) return;
    if (!showText && bubbles.length) killBubbles(!!rafId); // track text off = comment bubbles off too (streaming privacy)
    infoEl.style.display = showText ? "flex" : "none";
    const tt = root.querySelector(".tunely-rave-title"), ta = root.querySelector(".tunely-rave-artist");
    if (tt) tt.textContent = showText && remoteText ? remoteText.title : "";
    if (ta) ta.textContent = showText && remoteText ? remoteText.artist : "";
  }
  function showHint() {
    if (!REMOTE || !hintEl) return;
    hintEl.style.display = "block";
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { hintTimer = 0; if (hintEl) hintEl.style.display = "none"; }, HINT_MS);
  }

  // ================= loop =================
  const docHidden = () => document.visibilityState === "hidden" || document.hidden === true;
  function shouldRun() {
    if (REMOTE) return open && remoteRun;
    // the pop-out keeps running while the main window is hidden or minimised (OBS is capturing the other window)
    return (open || popout) && playing && (popout || !docHidden());
  }
  // rAF for the in-app overlay; a timer at POP_FPS while the pop-out is on (rAF stops in a hidden page)
  const wantTimer = () => popout && !REMOTE;
  function schedule(t) {
    if (wantTimer()) {
      const nowMs = (t == null ? nowS() : t) * 1000;
      pumpDue = pumpDue && pumpDue > nowMs - 50 ? pumpDue + 1000 / POP_FPS : nowMs + 1000 / POP_FPS;
      pumpTimer = true;
      rafId = setTimeout(frame, Math.max(0, pumpDue - nowS() * 1000));
    } else rafId = raf(frame);
  }
  function stopPump() {
    if (rafId) { if (pumpTimer) clearTimeout(rafId); else caf(rafId); }
    rafId = 0; pumpTimer = false; pumpDue = 0;
  }
  function updateLoop() {
    if (shouldRun()) {
      if (stage) stage.style.opacity = "1";
      if (rafId && pumpTimer !== wantTimer()) stopPump(); // pop-out switched on/off while running
      if (!rafId) { lastFrameT = null; pumpDue = 0; if (wantTimer()) { pumpTimer = true; rafId = setTimeout(frame, 0); } else rafId = raf(frame); }
      if (noteEl && noteEl.textContent === "Paused") setNote("");
    } else {
      stopPump();
      if (open && stage && (REMOTE ? !remoteRun : !playing)) { stage.style.opacity = "0.45"; if (!idleForced && !REMOTE) setNote("Paused"); }
    }
  }

  function status() {
    if (REMOTE || (!open && !popout)) return;
    lastTrack = updateInfo();
    if (!tap) tap = openTap(); // the FX chain appears once SoundCloud first plays
    readUsed(); // track changes: how many comments are loaded (bubbles note)
    readBubbles(); // bubbles setting toggled / new comments: new texts or none
    updateLoop();
    if (popout) sendSync(); // heartbeat: playing/paused, track text
  }
  function onVisibility() { if (open || popout) updateLoop(); }
  // the Rave window's keys go to the main process as fixed commands; the page stays the one that changes presets
  const REMOTE_KEYS = { Escape: "close", "]": "next", "[": "prev", t: "text", T: "text", f: "fullscreen", F: "fullscreen" };
  function onKey(e) {
    if (!open || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (REMOTE) {
      if (k === "h" || k === "H" || k === "?") { e.preventDefault(); showHint(); return; }
      const c = Object.prototype.hasOwnProperty.call(REMOTE_KEYS, k) ? REMOTE_KEYS[k] : "";
      if (c && !e.repeat) { e.preventDefault(); e.stopPropagation(); if (remoteCmd) remoteCmd(c); }
      return;
    }
    if (k === "Escape") { e.preventDefault(); e.stopPropagation(); close("esc"); }
    else if (k === "]") { e.preventDefault(); e.stopPropagation(); userStep(1); }
    else if (k === "[") { e.preventDefault(); e.stopPropagation(); userStep(-1); }
    else if (k === "k" || k === "K") {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) toggleLike();
    }
    else if (k === "a" || k === "A") {
      e.preventDefault(); e.stopPropagation();
      settings.auto = !settings.auto; persist(settings);
      if (hintEl) hintEl.textContent = HINT_TEXT((settings.auto ? "Auto on" : "Auto off") + " \u00B7 [ ] preset");
      wake();
    }
  }
  function onResize() {
    if (!open) return;
    const w = window.innerWidth || 1280, h = window.innerHeight || 800, pr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    for (const k of Object.keys(engines)) try { engines[k].resize(w, h, pr); } catch (_) { /* engine gone */ }
  }

  // ================= open / close =================
  // begin()/end(): the audio side (catalogue, analysers, beat clock, status poll). It runs while the overlay
  // OR the pop-out is on; the overlay adds the engines, keys and UI on top.
  function begin() {
    list = catalogue();
    if (!list.length) return false;
    buildUi();
    reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    settings = REMOTE ? { preset: list[0].id, auto: false } : sanitize(readSaved(), list.map((p) => p.id));
    limiter = createFlashLimiter(reduced ? { slew: 0.6, guardAt: 3 } : {});
    clock = createBeatClock();
    startT = nowS(); lastFrameT = null; silentSince = null; idleForced = false; curBeat = -1; lastRms = 0;
    anchor = null; logicalBlendUntil = 0;
    after = null; afterPool = null;
    stats.frames = 0; stats.intervals.length = 0; stats.renderMs.length = 0; stats.series.length = 0; stats.events.length = 0;
    stats.latency.length = 0; stats.transit.length = 0; stats.fed = 0; stats.rejected = 0; stats.sent = 0;
    bubblePlanner = null; bubbleTimes = []; bubbleData = null; pulseUsed = 0;
    for (const k of Object.keys(bstats)) bstats[k] = 0;
    idx = choose(!REMOTE && reduced && !readSaved() ? IDLE_LOOK : settings.preset);
    { const pool = likedPool(); if (pool && pool.indexOf(idx) < 0) idx = pool[0]; } // Rave plays: liked only
    // a saved preset that is gone (removed from the list): open the fallback and stop pointing at the missing one
    const was = !REMOTE ? readSaved() : null;
    if (was && typeof was.preset === "string" && was.preset !== settings.preset) persist(settings);
    darkGuard = REMOTE ? null : createDarkGuard(); darkRun = 0; darkGaveUp = false;
    if (!REMOTE) { tap = openTap(); readUsed(); readBubbles(); }
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibility);
    if (!REMOTE) statusTimer = setInterval(status, 500);
    return true;
  }
  function end() {
    stopPump();
    clearInterval(statusTimer); statusTimer = 0;
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVisibility);
    if (tap) { tap.close(); tap = null; }
    anchor = null; feedLast = null; remoteRun = false;
    bubblePlanner = null; bubbleTimes = []; bubbleData = null;
  }
  function openRave(opts) {
    if (open) return true;
    if (!popout && !begin()) return false;
    raveLiveOk = !REMOTE && !!(opts && opts.raveLive === true);
    raveLiveBtn.textContent = raveLiveOk ? "Open in RAVE LIVE" : "Get RAVE LIVE";
    raveLiveBtn.title = raveLiveOk ? "Open the RAVE LIVE app (it listens to your Mac's audio itself)" : "RAVE LIVE isn't installed: opens its download page (GitHub) in your browser";
    raveLiveBtn.style.display = REMOTE ? "none" : "";
    if (REMOTE) { remoteCmd = opts && typeof opts.cmd === "function" ? opts.cmd : null; showText = !!(opts && opts.showText); remoteText = null; }
    open = true;
    root.style.display = "block";
    pageScrollbars(true);
    if (!select(idx, 0, "open")) { setNote("Visuals need WebGL 2, which isn't available here"); }
    if (!REMOTE && readPlays() === "liked" && !likedPool()) showLike("No liked presets yet: K likes the one on screen");
    window.addEventListener("keydown", onKey, true);
    if (REMOTE) applyText(); else lastTrack = updateInfo();
    updateLoop();
    wake();
    try { root.focus({ preventScroll: true }); } catch (_) { /* old engine */ }
    return true;
  }
  let closedBy = "";
  function close(why) {
    if (!open) return false;
    open = false;
    closedBy = typeof why === "string" ? why : "api";
    stopPump();
    clearTimeout(hideCursorTimer);
    clearTimeout(hintTimer); hintTimer = 0;
    window.removeEventListener("keydown", onKey, true);
    for (const k of Object.keys(engines)) { try { engines[k].destroy(); } catch (_) { /* gone */ } if (engines[k].canvas.remove) engines[k].canvas.remove(); }
    engines = {}; active = null; prevActive = null; xfade = null;
    killBubbles(false); // the overlay is gone: so are its bubbles (the pop-out, if on, keeps getting new ones)
    if (stats.series.length) stats.flashMax = maxFlashesPerSecond(limiter.transitions());
    root.style.display = "none";
    pageScrollbars(false);
    if (stage) stage.style.filter = "";
    setNote("");
    if (popout) { updateLoop(); return true; } // the Rave window is still up: keep feeding it
    end();
    return true;
  }

  // ================= player-bar chip (not in the Rave window) =================
  if (!REMOTE) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.id = CHIP_ID;
    chip.textContent = "\u25C9 Rave";
    chip.title = "Rave mode: visuals for what's playing (Cmd/Ctrl+Shift+V)";
    chip.style.cssText = "cursor:pointer;font:600 11px/1 system-ui;color:#0B1417;background:rgba(134,197,224,.92);border:0;" +
      "border-radius:6px;padding:6px 9px;margin:0 6px 0 0;align-self:center;flex:none";
    chip.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (open) { close("chip"); return; }
      // The shell loads the visual engines on first use, then calls open(); a click is the user gesture the bus needs.
      const bus = window.__tunelyBus;
      if (bus && typeof bus.send === "function") bus.send("RaveMode", "toggle");
    });
    function mountChip() {
      const bar = document.querySelector && document.querySelector(".playControls__elements");
      if (!bar || (bar.contains && bar.contains(chip))) return;
      const fx = document.getElementById && document.getElementById("tunely-fx-chip");
      if (fx && fx.parentNode === bar && typeof bar.insertBefore === "function") bar.insertBefore(chip, fx.nextSibling || null);
      else bar.appendChild(chip);
    }
    mountChip();
    // SoundCloud re-renders its player bar: re-mount after each page change (plugins/page-watch.js), no timer.
    // Injected before the watcher? Queue up: it subscribes us when it loads.
    if (window.__tunelyPage) window.__tunelyPage.onChange(mountChip);
    else (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push((page) => page.onChange(mountChip));
  }

  window.__tunelyRave = {
    open: openRave,
    close: () => close("api"),
    toggle: (opts) => (open ? (close("api"), false) : openRave(opts)),
    isOpen: () => open,
    next: () => (REMOTE || !(open || popout) ? false : (userStep(1), true)),
    show: (id) => { const i = list.findIndex((p) => p.id === id); if (i < 0 || !open || REMOTE) return false; idleForced = false; return select(i, 1.5, "api"); },
    // Rave window. Page: popout(on) starts/stops feeding it. Window: feed(frame bytes) / sync(message) / setText / hint.
    popout: (on) => setPopout(on === true),
    feed,
    sync,
    setText: (on) => { showText = on === true; applyText(); return showText; },
    hint: () => { showHint(); return true; },
    presetIds: () => list.map((p) => p.id),
    prev: () => (REMOTE || !(open || popout) ? false : (userStep(-1), true)),
    state: () => ({ liked: settings && settings.liked ? settings.liked.slice() : [], plays: readPlays(), open, popout, remote: REMOTE, showText, running: !!rafId, preset: list[idx] ? list[idx].id : "", afterparty: !!after, calm: afterPool ? afterPool.indexOf(idx) >= 0 : null, auto: settings ? settings.auto : true, reduced, idle: idleForced, playing, tap: !!tap, presets: list.length, note: noteEl ? noteEl.textContent : "", rms: lastRms, bpm: lastBpm, locked: lastLocked, closedBy,
      bubbles: { on: REMOTE ? showText : bubbleOn, planned: bubblesPlanned(), texts: bubbleData ? bubbleData.list.length : 0, onScreen: bubbles.length, layer: !!bubbleLayer, note: bubbleNoteEl ? bubbleNoteEl.textContent : "" } }),
    resetStats: () => { for (const k of ["intervals", "renderMs", "latency", "transit"]) stats[k].length = 0; return true; }, // proof hook: steady-state numbers
    stats: (withSeries) => {
      const q = (arr, p) => { const s = arr.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
      return {
        frames: stats.frames, intervalP50: q(stats.intervals, 0.5), intervalP95: q(stats.intervals, 0.95), intervalP99: q(stats.intervals, 0.99),
        renderP50: q(stats.renderMs, 0.5), renderP95: q(stats.renderMs, 0.95),
        flashMaxPerSec: limiter ? maxFlashesPerSecond(limiter.transitions()) : stats.flashMax,
        latencyP50: q(stats.latency, 0.5), latencyP95: q(stats.latency, 0.95), transitP50: q(stats.transit, 0.5), transitP95: q(stats.transit, 0.95),
        fed: stats.fed, rejected: stats.rejected, sent: stats.sent,
        bubbles: Object.assign({}, bstats, bubblePlanner ? { planner: bubblePlanner.stats() } : {}),
        events: stats.events.slice(), series: withSeries ? stats.series.slice() : undefined,
      };
    },
    util: { cleanLiked, prevInPool, calmPool, nextInPool, readAfterparty, meanLuminance, createTransitionCounter, maxFlashesPerSecond, createFlashLimiter, createBeatClock, shouldAdvance, blendSeconds, sanitize, catalogue,
      BUBBLE, createBubblePlanner, bubbleAlpha, compositeBubbles, pickSlot, BUBBLE_SLOTS, DARK, createDarkGuard },
  };
})();
