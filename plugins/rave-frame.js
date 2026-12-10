// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Rave window (pop-out for OBS): the two messages that leave the SoundCloud page while it is open. Pure, no DOM.
//  - FRAME: what the page's analysers and beat clock saw this frame, as a fixed 3136-byte buffer (~190 KB/s at 60 Hz):
//    a 64-byte header (version, flags, seq, the sample time in epoch ms, nine numbers) + three 1024-byte waveforms.
//    No audio ever leaves the page: these are the same byte waveforms Butterchurn draws from, already analysed.
//  - SYNC: the preset to show (+ blend seconds), playing/idle, and the optional track text, as a short JSON string.
// The page packs; the main process checks before forwarding; the Rave window reads. Both checks treat the bytes as
// untrusted: fixed size, known version, finite numbers, clamped ranges, strict preset id / text shapes.
// One file for all three: injected into the page (window.__tunelyRaveFrame), <script> in the Rave window, require()d
// by the main process and the tests.
(function (root) {
  const VERSION = 1;
  const WAVE = 1024;
  const HEADER = 64;
  const FRAME_BYTES = HEADER + 3 * WAVE; // 3136
  const SYNC_MAX = 1000;
  // header layout (little-endian)
  const O = { version: 0, flags: 1, seq: 4, sampleT: 8, dt: 16, time: 20, bass: 24, mid: 28, kick: 32, beat: 36, bclk: 40, energy: 44, rms: 48 };
  const FLAG_SILENT = 1;

  const isBytes = (b) => !!b && typeof b === "object" && ArrayBuffer.isView(b) && b.BYTES_PER_ELEMENT === 1 && b.byteLength === FRAME_BYTES;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);

  /** f: the page's per-frame values ({ dt, time, bass, mid, kick, beat, bclk, energy, rms, silent, levels }). */
  function packFrame(f, seq, sampleT, out) {
    const buf = out && isBytes(out) ? out : new Uint8Array(FRAME_BYTES);
    const dv = new DataView(buf.buffer, buf.byteOffset, FRAME_BYTES);
    dv.setUint8(O.version, VERSION);
    dv.setUint8(O.flags, f && f.silent ? FLAG_SILENT : 0);
    dv.setUint16(2, 0, true);
    dv.setUint32(O.seq, (seq >>> 0), true);
    dv.setFloat64(O.sampleT, num(sampleT, 0), true);
    for (const k of ["dt", "time", "bass", "mid", "kick", "beat", "bclk", "energy", "rms"]) dv.setFloat32(O[k], num(f && f[k], 0), true);
    for (let i = 52; i < HEADER; i += 4) dv.setUint32(i, 0, true);
    const lv = (f && f.levels) || {};
    const put = (arr, at) => {
      if (arr && arr.length >= WAVE) buf.set(arr.length === WAVE ? arr : arr.subarray(0, WAVE), at);
      else buf.fill(128, at, at + WAVE);
    };
    put(lv.timeByteArray, HEADER);
    put(lv.timeByteArrayL, HEADER + WAVE);
    put(lv.timeByteArrayR, HEADER + 2 * WAVE);
    return buf;
  }

  /** Cheap structural check (the main process runs this on every frame before forwarding it). */
  function checkFrame(b) {
    if (!isBytes(b)) return false;
    const dv = new DataView(b.buffer, b.byteOffset, FRAME_BYTES);
    if (dv.getUint8(O.version) !== VERSION) return false;
    const t = dv.getFloat64(O.sampleT, true);
    if (!Number.isFinite(t) || t < 0) return false;
    for (const k of ["dt", "time", "bass", "mid", "kick", "beat", "bclk", "energy", "rms"]) if (!Number.isFinite(dv.getFloat32(O[k], true))) return false;
    return true;
  }

  /** -> { seq, sampleT, dt, time, bass, mid, kick, beat, bclk, beatIdx, energy, rms, silent, levels } | null.
   *  The waveforms are views into b (no copy); copy b first if it will be reused. */
  function readFrame(b) {
    if (!checkFrame(b)) return null;
    const dv = new DataView(b.buffer, b.byteOffset, FRAME_BYTES);
    const g = (k) => dv.getFloat32(O[k], true);
    const bclk = clamp(g("bclk"), 0, 1e7);
    return {
      seq: dv.getUint32(O.seq, true),
      sampleT: dv.getFloat64(O.sampleT, true),
      dt: clamp(g("dt"), 0, 0.25),
      time: clamp(g("time"), 0, 1e7),
      bass: clamp(g("bass"), 0, 1), mid: clamp(g("mid"), 0, 1), kick: clamp(g("kick"), 0, 1), beat: clamp(g("beat"), 0, 1),
      bclk, beatIdx: Math.floor(bclk),
      energy: clamp(g("energy"), 0, 1), rms: clamp(g("rms"), 0, 2),
      silent: (dv.getUint8(O.flags) & FLAG_SILENT) !== 0,
      levels: {
        timeByteArray: b.subarray(HEADER, HEADER + WAVE),
        timeByteArrayL: b.subarray(HEADER + WAVE, HEADER + 2 * WAVE),
        timeByteArrayR: b.subarray(HEADER + 2 * WAVE, HEADER + 3 * WAVE),
      },
    };
  }

  // ---- SYNC ----
  // Preset ids are the catalogue ids of plugins/rave.js: "rl-<look>" or "md:<MilkDrop preset name>".
  const PRESET = /^(?:rl-[a-z0-9-]{1,40}|md:[^\u0000-\u001f\u007f<>]{1,190})$/;
  const text = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, n);
  // Comment bubble (one per message, optional): { i: id, x: cleaned text (core/comment-clean.js) }. The text may hold
  // no control, bidi-override or zero-width characters (the page cleaned them; anything else is rejected outright).
  const BUBBLE_MAX = 200;
  const BUBBLE_BAD = /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
  function bubbleOut(b) {
    if (!b || typeof b !== "object" || !Number.isSafeInteger(b.i) || b.i < 0 || typeof b.x !== "string") return null;
    const cps = Array.from(b.x.slice(0, BUBBLE_MAX * 2).replace(new RegExp(BUBBLE_BAD.source, "g"), ""));
    while (cps.length && cps.join("").length > BUBBLE_MAX) cps.pop(); // whole code points: never half an emoji
    const x = cps.join("");
    return x ? { i: b.i, x } : null;
  }

  function makeSync(s) {
    const o = s || {};
    const m = {
      v: VERSION, p: String(o.preset || ""), b: Math.round(clamp(num(o.blend, 0), 0, 12) * 1000) / 1000, s: Math.max(0, Math.floor(num(o.seq, 0))) >>> 0,
      run: o.run === true, idle: o.idle === true, title: text(o.title, 120), artist: text(o.artist, 80),
    };
    const bub = bubbleOut(o.bubble);
    if (!bub) return JSON.stringify(m);
    // the bubble is the part that gives way when the message would be too long (JSON escapes can double a string)
    const base = JSON.stringify(m).length;
    let x = bub.x;
    while (x && base + JSON.stringify({ i: bub.i, x }).length + 7 > SYNC_MAX) x = Array.from(x).slice(0, -8).join("");
    if (!x) return JSON.stringify(m);
    m.bub = { i: bub.i, x };
    return JSON.stringify(m);
  }

  /** string (or the parsed object) -> { preset, blend, seq, run, idle, title, artist, bubble? } | null */
  function parseSync(s) {
    let o = s;
    if (typeof s === "string") {
      if (!s || s.length > SYNC_MAX) return null;
      try { o = JSON.parse(s); } catch (_) { return null; }
    }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    if (o.v !== VERSION || typeof o.p !== "string" || !PRESET.test(o.p)) return null;
    if (typeof o.b !== "number" || !Number.isFinite(o.b) || o.b < 0 || o.b > 12) return null;
    if (!Number.isSafeInteger(o.s) || o.s < 0) return null;
    if (typeof o.run !== "boolean" || typeof o.idle !== "boolean") return null;
    for (const k of ["title", "artist"]) if (o[k] != null && typeof o[k] !== "string") return null;
    let bubble = null;
    if (o.bub != null) {
      const b = o.bub;
      if (typeof b !== "object" || Array.isArray(b) || !Number.isSafeInteger(b.i) || b.i < 0 || typeof b.x !== "string") return null;
      if (!b.x || b.x.length > BUBBLE_MAX || BUBBLE_BAD.test(b.x)) return null;
      bubble = { i: b.i, x: b.x };
    }
    const out = { preset: o.p, blend: o.b, seq: o.s, run: o.run, idle: o.idle, title: text(o.title, 120), artist: text(o.artist, 80) };
    if (bubble) out.bubble = bubble;
    return out;
  }

  const api = Object.freeze({ VERSION, FRAME_BYTES, WAVE, SYNC_MAX, BUBBLE_MAX, packFrame, checkFrame, readFrame, makeSync, parseSync });
  // In a page (the SoundCloud view, the Rave window) always the window global, even if the page defines `module`.
  if (root && typeof root.window === "object" && root.window === root) { if (!root.__tunelyRaveFrame) root.__tunelyRaveFrame = api; }
  else if (typeof module === "object" && module) module.exports = api;
})(typeof window !== "undefined" ? window : undefined);
