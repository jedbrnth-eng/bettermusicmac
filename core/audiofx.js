// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
(function () {
"use strict";
// Audio FX maths for plugins/audiofx.js (Tier 2: EQ + loudness normalisation). Kept pure so the presets,
// the clamps and the normalisation curve are testable in node; startup.js injects `spec()` into the
// SoundCloud page as plain data, so the plugin's numbers and these tests cannot drift apart.

const BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]; // 10-band, ISO-ish centres
const MAX_DB = 12;      // per-band gain ceiling, either direction
const MAX_MAKEUP = 12;  // master boost ceiling
const RATE = [0.5, 3];  // podcast playback-rate bounds
const TARGET_PEAK = 0.9; // what normalisation aims the loudest sample at

const PRESETS = {
  flat: { label: "Flat", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], makeupDb: 0 },
  bass: { label: "Bass boost", gains: [7, 6, 3, 1, 0, 0, 0, 0, 0, 0], makeupDb: 0 },
  vocal: { label: "Vocal", gains: [-3, -1, 0, 2, 4, 4, 2, 0, 0, -2], makeupDb: 0 },
  night: { label: "Night", gains: [0, 0, 0, 0, -1, -3, -5, -7, -9, -11], makeupDb: 0 },
};

/** clamp(v, lo, hi, fallback) — non-finite input (null, "", NaN) never becomes 0 silently. */
function clamp(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

function clampDb(v) { return clamp(v, -MAX_DB, MAX_DB, 0); }
function clampMakeup(v) { return clamp(v, 0, MAX_MAKEUP, 0); }
function clampRate(v) { return clamp(v, RATE[0], RATE[1], 1); }

/** preset(id) — an unknown id is Flat, never undefined. Gains are a fresh array every call. */
function preset(id) {
  const p = PRESETS[id] || PRESETS.flat;
  return { id: PRESETS[id] ? id : "flat", label: p.label, gains: p.gains.map(clampDb), makeupDb: clampMakeup(p.makeupDb) };
}

/** sanitize(saved) — anything from localStorage (hand-edited, older shape, junk) becomes a valid state. */
function sanitize(saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  const p = preset(s.preset);
  const gains = Array.isArray(s.gains) && s.gains.length === BANDS.length ? s.gains.map(clampDb) : p.gains.map(clampDb);
  return {
    preset: p.id,
    gains,
    makeupDb: clampMakeup(s.makeupDb == null ? p.makeupDb : s.makeupDb),
    rate: clampRate(s.rate),
    normalise: s.normalise === true,
  };
}

/** normaliseDb(peak) — gain that brings a measured peak to TARGET_PEAK. Only ever boosts (0..MAX_MAKEUP):
 *  cutting a quiet-mastered track is the make-up gain's job, and cutting is how you lose detail. */
function normaliseDb(peak) {
  const p = Number(peak);
  if (!Number.isFinite(p) || p <= 0) return 0;
  const db = 20 * Math.log10(TARGET_PEAK / Math.min(p, 1));
  return clampMakeup(Math.round(db * 10) / 10);
}

/** peakOf(buffer) — the loudest absolute sample in a PCM window (an AnalyserNode byte array works too,
 *  0..255 mapped to 0..1 by the caller). Returns 0 for silence or junk. */
function peakOf(samples) {
  if (!samples || typeof samples.length !== "number") return 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(Number(samples[i]));
    if (Number.isFinite(v) && v > peak) peak = v;
  }
  return peak > 1 ? 1 : peak;
}

/** The single source of truth injected into the guest page. Deep-copied: the guest runs untrusted
 *  page code, so a mutated spec must never reach the module's own tables. */
function spec() {
  const presets = {};
  for (const [id, p] of Object.entries(PRESETS)) {
    presets[id] = { label: p.label, gains: p.gains.map(clampDb), makeupDb: clampMakeup(p.makeupDb) };
  }
  return { BANDS: BANDS.slice(), MAX_DB, MAX_MAKEUP, RATE: RATE.slice(), TARGET_PEAK, PRESETS: presets };
}

module.exports = { spec, preset, sanitize, normaliseDb, peakOf, clampDb, clampMakeup, clampRate, BANDS, MAX_DB, MAX_MAKEUP, RATE, TARGET_PEAK, PRESETS };
})();
