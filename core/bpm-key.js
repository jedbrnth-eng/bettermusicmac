// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// BPM and key HUD maths. Everything is computed locally from the audio the player is already playing: the page hands
// over dB spectra from its own AnalyserNodes (no requests, no track metadata). Pure functions; factory() uses nothing
// from outside its own body, so the shell can hand the page `(${factory})()` (the same source the tests run).
//
//  - Tempo: spectral-flux onset strength -> resampled onto a 100 Hz grid -> autocorrelation over the last 12 s ->
//    a comb over the beat lag and its multiples, minus the half-beat offsets (so 80 vs 160 resolves to the one whose
//    off-beats are empty). Candidates only in 70-180 BPM. Shown once 5 estimates in a row agree within 1.5%.
//  - Key: note-centred chroma (50-2000 Hz), leaky sum over ~90 s, Pearson correlation with the Krumhansl-Kessler
//    major/minor profiles in all 12 rotations; shown as a Camelot code once the same key wins 4 checks in a row
//    after >= 15 s of music and the chroma stands clear of noise (tonal contrast >= 0.1; noise/drums ~0.02).

function factory() {
  const LIMITS = Object.freeze({
    minBpm: 70, maxBpm: 180,
    fps: 100, // onset-envelope grid
    windowSec: 12, minSec: 6,
    stableN: 5, stableTol: 0.015, minConf: 0.12,
    chromaLoHz: 50, chromaHiHz: 2000, keyTauSec: 90,
    keyMinSec: 15, keyStableN: 4, keyMinContrast: 0.1,
    floorDb: -100,
  });
  const fin = (v) => typeof v === "number" && Number.isFinite(v);

  // ---------------- onset strength ----------------
  /** Spectral flux of consecutive dB spectra (AnalyserNode.getFloatFrequencyData): mean positive dB rise over
   *  loHz..hiHz. A silent frame gives 0 (a skipped frame would smear the envelope); loud() says whether the last
   *  frame had anything above the floor. */
  function createFlux({ sampleRate = 48000, fftSize = 2048, loHz = 30, hiHz = 8000, floorDb = LIMITS.floorDb } = {}) {
    const binHz = sampleRate / fftSize, n = fftSize / 2;
    const lo = Math.max(1, Math.floor(loHz / binHz)), hi = Math.min(n, Math.ceil(hiHz / binHz));
    let prev = null, lastLoud = false;
    return {
      step(db) {
        if (!db || db.length < hi) return null;
        let s = 0, loud = 0;
        if (!prev) prev = new Float32Array(hi).fill(floorDb);
        for (let k = lo; k < hi; k++) {
          let v = db[k];
          if (!(v > floorDb)) v = floorDb; // -Infinity / NaN / quiet
          else loud++;
          const d = v - prev[k];
          if (d > 0) s += d;
          prev[k] = v;
        }
        lastLoud = loud > 0;
        return s / (hi - lo);
      },
      loud: () => lastLoud,
      reset() { prev = null; lastLoud = false; },
    };
  }

  // ---------------- tempo ----------------
  /** env: onset envelope on a uniform grid at `fps`. Returns { bpm, conf } (conf ~0 noise .. ~1 a clean click track)
   *  or null when there is too little signal. */
  function estimateTempo(env, fps = LIMITS.fps, { minBpm = LIMITS.minBpm, maxBpm = LIMITS.maxBpm } = {}) {
    const N = env ? env.length : 0;
    const maxLag = Math.ceil((60 * fps) / minBpm);
    if (N < maxLag * 2 + 2) return null;
    // local-mean removal (1 s), half-wave rectify, then zero-mean
    const half = Math.max(1, Math.round(fps / 2));
    const pre = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + (fin(env[i]) ? env[i] : 0);
    const e = new Float64Array(N);
    let mean = 0;
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - half), b = Math.min(N, i + half + 1);
      const v = (fin(env[i]) ? env[i] : 0) - (pre[b] - pre[a]) / (b - a);
      e[i] = v > 0 ? v : 0;
    }
    // soften each onset to ~30 ms (the analyser reads land on a ~21 ms grid; a needle-sharp autocorrelation peak
    // would make the integer-lag readings decide the tempo)
    const w = [1, 2, 3, 2, 1];
    const sm = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0, ws = 0;
      for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < N) { s += e[j] * w[k + 2]; ws += w[k + 2]; } }
      sm[i] = s / ws;
    }
    for (let i = 0; i < N; i++) { e[i] = sm[i]; mean += e[i]; }
    mean /= N;
    for (let i = 0; i < N; i++) e[i] -= mean;
    const L = Math.min(N - 1, Math.floor(N / 2) + maxLag);
    const acf = new Float64Array(L + 2);
    for (let l = 0; l <= L; l++) {
      let s = 0;
      for (let i = 0; i + l < N; i++) s += e[i] * e[i + l];
      acf[l] = s / (N - l);
    }
    if (!(acf[0] > 1e-12)) return null;
    for (let l = L; l >= 0; l--) acf[l] /= acf[0];
    acf[L + 1] = acf[L];
    const A = (x) => { if (x >= L) return acf[L]; const i = Math.floor(x), f = x - i; return acf[i] * (1 - f) + acf[i + 1] * f; };
    // Half-beat penalty only where double the tempo could be shown instead (80 vs 160); above maxBpm/2 the faster
    // reading is out of range, so 200 BPM folds to 100 instead of scoring zero. A softer third-beat penalty keeps a
    // steady eighth-note pulse (kick + off-beat hats) at 124 rather than its equally periodic 3-pulse cousin 82.7.
    const pos = (x) => (x > 0 ? x : 0);
    const score = (bpm) => {
      const lag = (60 * fps) / bpm, pen = bpm * 2 <= maxBpm;
      let s = 0, m = 0;
      for (let k = 1; k <= 4 && k * lag < L; k++) {
        s += A(k * lag) - (pen ? pos(A((k - 0.5) * lag)) : 0) - 0.5 * pos(A((k - 2 / 3) * lag)); m++;
      }
      return m ? s / m : -Infinity;
    };
    let best = -Infinity, bestBpm = 0;
    for (let b = minBpm; b <= maxBpm + 1e-9; b += 0.25) { const s = score(b); if (s > best) { best = s; bestBpm = b; } }
    for (let b = Math.max(minBpm, bestBpm - 0.3); b <= Math.min(maxBpm, bestBpm + 0.3) + 1e-9; b += 0.02) {
      const s = score(b); if (s > best) { best = s; bestBpm = b; }
    }
    if (!(best > 0)) return null;
    return { bpm: Math.round(bestBpm * 100) / 100, conf: Math.min(1, best) };
  }

  /** Feeds (audio time, flux) pairs, keeps the last window, estimates on demand and gates on agreement.
   *  Gaps (pause, buffering) and backwards time are spliced out so the grid stays continuous. */
  function createTempoTracker(opts = {}) {
    const o = Object.assign({}, LIMITS, opts);
    let ts = [], vs = [], off = 0, lastRaw = null, history = [], shown = null, last = null;
    const keepSec = o.windowSec + 1;
    function push(t, v) {
      if (!fin(t) || !fin(v)) return;
      if (lastRaw !== null) {
        const dt = t - lastRaw;
        if (dt <= 0 && dt > -1e-9) return; // same audio block read twice
        if (dt < 0 || dt > 0.5) off += lastRaw + 1 / o.fps - t; // splice the gap out
      }
      lastRaw = t;
      const te = t + off;
      ts.push(te); vs.push(v);
      if (ts.length > 4096 || te - ts[0] > keepSec + 2) {
        let i = 0;
        while (i < ts.length && te - ts[i] > keepSec) i++;
        ts = ts.slice(i); vs = vs.slice(i);
      }
    }
    function envelope() {
      if (ts.length < 2) return null;
      const end = ts[ts.length - 1];
      const start = Math.max(ts[0], end - o.windowSec);
      if (end - start < o.minSec) return null;
      const n = Math.floor((end - start) * o.fps) + 1;
      const env = new Float64Array(n);
      let j = 0;
      while (j < ts.length - 1 && ts[j + 1] < start) j++;
      for (let i = 0; i < n; i++) {
        const t = start + i / o.fps;
        while (j < ts.length - 2 && ts[j + 1] < t) j++;
        const t0 = ts[j], t1 = ts[j + 1];
        const f = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 0;
        env[i] = vs[j] * (1 - f) + vs[j + 1] * f;
      }
      return env;
    }
    /** Run one estimate (the page calls this about once a second) and return the gated result. */
    function update() {
      const env = envelope();
      last = env ? estimateTempo(env, o.fps, o) : null;
      if (last && last.conf >= o.minConf) history.push(last.bpm);
      else history.push(null);
      if (history.length > o.stableN) history.shift();
      if (history.length === o.stableN && history.every((b) => b !== null)) {
        const sorted = history.slice().sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)];
        if (sorted.every((b) => Math.abs(b - med) <= med * o.stableTol)) shown = Math.round(med);
      }
      return result();
    }
    function result() { return { bpm: shown, raw: last ? last.bpm : null, conf: last ? last.conf : 0, stable: shown !== null }; }
    /** Seek: the old audio no longer joins the new (the shown value stays until the new audio agrees). */
    function resetWindow() { ts = []; vs = []; off = 0; lastRaw = null; history = []; }
    function reset() { resetWindow(); shown = null; last = null; }
    return { push, update, result, resetWindow, reset, envelope, size: () => ts.length };
  }

  // ---------------- key ----------------
  // Krumhansl & Kessler (1982) probe-tone profiles, tonic first.
  const KK_MAJOR = Object.freeze([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]);
  const KK_MINOR = Object.freeze([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]);
  const NOTE = Object.freeze(["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]);

  /** Camelot wheel code: C major = 8B, A minor = 8A; each step clockwise is a fifth up. */
  function camelot(tonic, mode) {
    if (!Number.isInteger(tonic) || tonic < 0 || tonic > 11 || (mode !== "major" && mode !== "minor")) return null;
    const rel = mode === "minor" ? (tonic + 3) % 12 : tonic; // a minor key sits with its relative major
    const n = (((rel * 7) % 12) + 7) % 12 + 1;
    return n + (mode === "minor" ? "A" : "B");
  }
  function keyName(tonic, mode) {
    if (!Number.isInteger(tonic) || tonic < 0 || tonic > 11) return "";
    return NOTE[tonic] + (mode === "minor" ? " minor" : " major");
  }

  function pearson(a, b) {
    let ma = 0, mb = 0;
    for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
    ma /= 12; mb /= 12;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < 12; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
    return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
  }

  /** 12-bin chroma (C = 0) -> best of 24 keys: { tonic, mode, corr, margin, name, camelot } or null. */
  function detectKey(chroma) {
    if (!chroma || chroma.length !== 12) return null;
    let total = 0;
    for (let i = 0; i < 12; i++) { if (!fin(chroma[i]) || chroma[i] < 0) return null; total += chroma[i]; }
    if (!(total > 0)) return null;
    const scores = [];
    for (let t = 0; t < 12; t++) {
      for (const [mode, prof] of [["major", KK_MAJOR], ["minor", KK_MINOR]]) {
        const rot = new Array(12);
        for (let i = 0; i < 12; i++) rot[(i + t) % 12] = prof[i];
        scores.push({ tonic: t, mode, corr: pearson(chroma, rot) });
      }
    }
    scores.sort((a, b) => b.corr - a.corr);
    const b = scores[0];
    return { tonic: b.tonic, mode: b.mode, corr: b.corr, margin: b.corr - scores[1].corr, name: keyName(b.tonic, b.mode), camelot: camelot(b.tonic, b.mode) };
  }

  /** dB spectrum -> 12-bin chroma: each bin within ~1/3 semitone of a note centre (50-2000 Hz, so bass roots count)
   *  adds its magnitude to that pitch class; bins between notes (noise, drums) are ignored. Each frame is normalised
   *  to sum 1; null for a silent frame. */
  function createChroma({ sampleRate = 48000, fftSize = 16384, loHz = LIMITS.chromaLoHz, hiHz = LIMITS.chromaHiHz, floorDb = -90 } = {}) {
    const binHz = sampleRate / fftSize, n = fftSize / 2;
    const lo = Math.max(1, Math.floor(loHz / binHz)), hi = Math.min(n - 1, Math.ceil(hiHz / binHz));
    const pc = new Int8Array(hi + 1).fill(-1);
    const shape = new Array(12).fill(0); // bins per pitch class = what flat noise would look like
    for (let k = lo; k <= hi; k++) {
      const midi = 69 + 12 * Math.log2((k * binHz) / 440);
      if (Math.abs(midi - Math.round(midi)) <= 0.35) { pc[k] = ((Math.round(midi) % 12) + 12) % 12; shape[pc[k]]++; }
    }
    return {
      shape: Object.freeze(shape),
      frame(db) {
        if (!db || db.length <= hi) return null;
        const c = new Float64Array(12);
        let s = 0;
        for (let k = lo; k <= hi; k++) {
          const v = db[k];
          if (pc[k] < 0 || !(v > floorDb)) continue;
          const m = Math.pow(10, v / 20);
          c[pc[k]] += m; s += m;
        }
        if (!(s > 0)) return null;
        for (let i = 0; i < 12; i++) c[i] /= s;
        return c;
      },
    };
  }

  /** Tonal contrast of a chroma sum: coefficient of variation after dividing out the noise shape (bins per pitch
   *  class). Flat noise and drums sit near 0.02; music measured 0.2-0.9 (Apple Loops mixes). */
  function tonalContrast(chroma, shape) {
    if (!chroma || chroma.length !== 12) return 0;
    const v = new Array(12);
    let m = 0;
    for (let i = 0; i < 12; i++) { const w = shape && shape[i] > 0 ? shape[i] : 1; v[i] = (fin(chroma[i]) ? chroma[i] : 0) / w; m += v[i]; }
    m /= 12;
    if (!(m > 0)) return 0;
    let sd = 0;
    for (let i = 0; i < 12; i++) sd += (v[i] - m) * (v[i] - m);
    return Math.sqrt(sd / 12) / m;
  }

  /** Leaky chroma sum (tau ~90 s, so a long mix follows its current track) and a stability gate: >= 15 s of music,
   *  tonal contrast above noise, the same key 4 checks in a row. opts.shape = the chroma's noise shape. */
  function createKeyTracker(opts = {}) {
    const o = Object.assign({}, LIMITS, opts);
    let acc = new Float64Array(12), sec = 0, history = [], shown = null, last = null, contrast = 0;
    function add(frame, dtSec) {
      if (!frame || frame.length !== 12 || !fin(dtSec) || dtSec <= 0) return;
      const dt = Math.min(dtSec, 2);
      const k = Math.exp(-dt / o.keyTauSec);
      for (let i = 0; i < 12; i++) acc[i] = acc[i] * k + (fin(frame[i]) ? frame[i] : 0) * dt;
      sec += dt;
    }
    function update() {
      contrast = tonalContrast(acc, o.shape);
      last = sec >= o.keyMinSec ? detectKey(acc) : null;
      history.push(last && contrast >= o.keyMinContrast ? last.camelot : null);
      if (history.length > o.keyStableN) history.shift();
      if (history.length === o.keyStableN && history[0] && history.every((c) => c === history[0])) shown = { camelot: last.camelot, name: last.name };
      return result();
    }
    function result() { return { camelot: shown ? shown.camelot : null, name: shown ? shown.name : "", raw: last ? last.camelot : null, corr: last ? last.corr : 0, contrast, sec, stable: !!shown }; }
    function reset() { acc = new Float64Array(12); sec = 0; history = []; shown = null; last = null; contrast = 0; }
    return { add, update, result, reset, chroma: () => Array.from(acc) };
  }

  /** The HUD's one line: "BPM 124 · 8A"; an em dash for anything not stable yet. */
  function hudText(bpm, cam) {
    const b = Number.isInteger(bpm) && bpm >= LIMITS.minBpm && bpm <= LIMITS.maxBpm ? String(bpm) : "\u2014";
    const k = typeof cam === "string" && /^(1[0-2]|[1-9])[AB]$/.test(cam) ? cam : "\u2014";
    return "BPM " + b + " \u00b7 " + k;
  }

  return { LIMITS, KK_MAJOR, KK_MINOR, createFlux, estimateTempo, createTempoTracker, camelot, keyName, detectKey,
    createChroma, tonalContrast, createKeyTracker, hudText };
}

const lib = factory();

/** Script the shell runs in the SoundCloud page before plugins/bpm-hud.js: the library, and the on/off flag. */
function pageLibScript(on) {
  return "window.__tunelyBpmLib = window.__tunelyBpmLib || (" + factory.toString() + ")();\n" +
    "window.__tunelyBpmOn = " + (on === true) + "; true;";
}

module.exports = Object.assign({}, lib, { factory, pageLibScript });
})();
