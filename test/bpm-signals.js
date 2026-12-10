// Synthetic test signals for the BPM and key HUD (not a test file itself). The spectrum helper mirrors what
// AnalyserNode.getFloatFrequencyData hands the page: Blackman window, |X| / fftSize, in dB (smoothing 0).
"use strict";

function prng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function fftMag(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

const winCache = new Map();
function blackman(n) {
  if (winCache.has(n)) return winCache.get(n);
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / n) + 0.08 * Math.cos((4 * Math.PI * i) / n);
  winCache.set(n, w);
  return w;
}

/** dB spectrum (length fftSize/2) of the fftSize samples ending at `end` (exclusive). */
function spectrumDb(pcm, end, fftSize) {
  const w = blackman(fftSize), re = new Float64Array(fftSize), im = new Float64Array(fftSize);
  const start = end - fftSize;
  for (let i = 0; i < fftSize; i++) { const j = start + i; re[i] = j >= 0 && j < pcm.length ? pcm[j] * w[i] : 0; }
  fftMag(re, im);
  const out = new Float32Array(fftSize / 2);
  for (let k = 0; k < fftSize / 2; k++) out[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / fftSize);
  return out;
}

/** Click track: a 6 ms decaying noise burst on every beat (optionally a quieter one on every off-beat). */
function clickTrack({ bpm, seconds, sr = 48000, offbeat = 0, seed = 7, noise = 0 }) {
  const n = Math.round(seconds * sr), pcm = new Float32Array(n), rnd = prng(seed);
  const period = (60 / bpm) * sr, burst = Math.round(0.006 * sr);
  const hit = (at, amp) => { for (let i = 0; i < burst && at + i < n; i++) pcm[at + i] += amp * (rnd() * 2 - 1) * Math.exp(-i / (burst / 4)); };
  for (let b = 0; b * period < n; b++) {
    hit(Math.round(b * period), 0.8);
    if (offbeat) hit(Math.round((b + 0.5) * period), 0.8 * offbeat);
  }
  if (noise) for (let i = 0; i < n; i++) pcm[i] += noise * (rnd() * 2 - 1);
  return pcm;
}

function whiteNoise({ seconds, sr = 48000, amp = 0.3, seed = 3 }) {
  const n = Math.round(seconds * sr), pcm = new Float32Array(n), rnd = prng(seed);
  for (let i = 0; i < n; i++) pcm[i] = amp * (rnd() * 2 - 1);
  return pcm;
}

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
/** Sine chords (fundamental + two softer harmonics), each `chordSec` long, cycled for `seconds`. */
function chordTrack({ chords, chordSec = 2, seconds, sr = 48000 }) {
  const n = Math.round(seconds * sr), pcm = new Float32Array(n);
  const per = Math.round(chordSec * sr);
  for (let i = 0; i < n; i++) {
    const ch = chords[Math.floor(i / per) % chords.length];
    let s = 0;
    for (const m of ch) { const f = midiHz(m), ph = (2 * Math.PI * f * i) / sr; s += Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph); }
    pcm[i] = (0.25 * s) / ch.length;
  }
  return pcm;
}

module.exports = { prng, spectrumDb, clickTrack, whiteNoise, chordTrack, midiHz };
