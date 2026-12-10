// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
(function () {
"use strict";
// Smooth Mix (AutoMix-lite) planner for plugins/audiofx.js. Pure: every decision is a function of the samples it
// is fed ({ t: media time, d: duration, level: pre-makeup peak, now: wall ms, bpm }), so it is testable in node
// with synthetic level series. The plugin only applies the answer: a gain for the Audio FX fade node and,
// rarely, a seek. Fade-only by design: ONE SoundCloud player, never a second hidden one (that would double-stream
// and blur artists' play counts), and SoundCloud's own queue logic decides what plays next.
//
//   intro : a track that starts near-silent jumps (muted) to just before its first audio, at most CAP s in.
//           Only fresh starts (first sample at t <= START_MAX), only 60 s .. 20 min (mixes resume via Player+).
//   outro : the last few seconds fade out (3-6 s; whole bars when the Rave beat clock is locked), and a silent
//           tail (>= TAIL_SILENCE s near the end) jumps to the end so SoundCloud advances by itself.
//   next  : a track that follows a faded one fades in over FADE_IN s.
//
// The factory is self-contained (no closures over module scope): pageLibScript() serialises it into the page.
function factory() {
  const CFG = Object.freeze({
    SILENT_PEAK: 0.005,     // ~ -46 dBFS peak: "near-silent" (room tone / dither, not a quiet ambient intro)
    MIN_D: 60,              // shorter tracks: untouched
    MAX_INTRO_D: 1200,      // > 20 min (mixes, podcasts): no intro skip (Player+ resume owns their start)
    START_MAX: 1.0,         // first sample later than this = resumed / seeked: no intro skip
    START_IGNORE: 0.15,     // SoundCloud's own play fade-in: readings before this are not evidence
    PROBE: 0.6,             // silent this long from the start before the first jump
    STEP: 2.0,              // forward jump while searching
    SETTLE: 0.3,            // media seconds after a jump before a reading counts (seek fade + analyser window)
    WINDOW: 0.17,           // analyser window (8192 samples @ 48 kHz)
    CAP: 15,                // never skip more than this
    RESOLUTION: 0.45,       // stop refining once the onset is bracketed this tightly
    MAX_PROBES: 12,
    INTRO_WALL_MS: 10000,
    NO_DURATION_MS: 3000,   // a new element with no duration this long: no intro logic (a pending fade-in starts)   // give up searching after this much wall time (stalled stream)
    LAND_FADE: 0.3,         // ramp in after landing just before the first audio
    FADE_IN: 1.5,           // next track after a faded one
    FADE_OUT: 4,            // time-based fade-out when no beat clock
    FADE_OUT_MIN: 3,
    FADE_OUT_MAX: 6,
    TAIL_WINDOW: 30,        // the outro logic looks at the last N seconds only
    TAIL_SILENCE: 2.0,      // continuous near-silence this long in the tail = the track is over
    END_LAND: 0.3,          // jump to d - END_LAND so the element ends and SoundCloud advances on its own
  });

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const fin = (v) => typeof v === "number" && Number.isFinite(v);
  // equal-power-ish quarter sine: perceived loudness falls evenly instead of dropping off a cliff at the end
  const curve = (x) => Math.sin((Math.PI / 2) * clamp01(x));
  const isSilent = (level) => !(fin(level) && level > CFG.SILENT_PEAK);

  /** Fade-out length. With a locked beat clock: the whole number of 4/4 bars (1..4) inside [3, 6] s closest to
   *  4.5 s; otherwise CFG.FADE_OUT. */
  function fadeOutSeconds(bpm) {
    if (fin(bpm) && bpm >= 60 && bpm <= 200) {
      const bar = (4 * 60) / bpm;
      let best = null;
      for (let bars = 1; bars <= 4; bars++) {
        const s = bars * bar;
        if (s < CFG.FADE_OUT_MIN - 1e-9 || s > CFG.FADE_OUT_MAX + 1e-9) continue;
        if (!best || Math.abs(s - 4.5) < Math.abs(best.sec - 4.5)) best = { sec: s, bars, beatAware: true, bpm };
      }
      if (best) return best;
    }
    return { sec: CFG.FADE_OUT, bars: 0, beatAware: false, bpm: null };
  }
  /** Gain at media time t for a fade that reaches 0 at `end` and lasts `sec`. 1 before the fade. */
  function fadeOutGain(t, end, sec) { return sec > 0 ? curve((end - t) / sec) : 1; }
  /** Gain at media time t for a fade-in that starts at t0 and lasts `sec`. */
  function fadeInGain(t, t0, sec) { return sec > 0 ? curve((t - t0) / sec) : 1; }

  function introEligible(d, t) {
    if (!fin(d) || d <= 0) return { ok: false, reason: "no-duration" };
    if (d < CFG.MIN_D) return { ok: false, reason: "short" };
    if (d > CFG.MAX_INTRO_D) return { ok: false, reason: "long" };
    if (!fin(t) || t > CFG.START_MAX) return { ok: false, reason: "resumed" };
    return { ok: true, reason: "" };
  }

  /**
   * One controller per track. opts.fadeIn: the previous track ended under our fade (its last gain < 1).
   * step(sample) -> { gain, seek (number | null), phase, reason }
   */
  function createTrack(opts) {
    const o = opts || {};
    let fadeIn = o.fadeIn === true;
    let outKnown = false;
    // intro
    let wait0 = null, probeT0 = null, intro = "wait", introReason = "", lo = 0, hi = null, seekAt = null, probes = 0, wall0 = null, landed = null;
    // fade-in after the intro is settled
    let tIn = null, inSec = 0;
    // outro
    let outEligible = false, fade = null, silentSince = null, tailJump = false;
    // media clock vs wall clock: silence only counts while the stream really flows (a stalled / crawling HLS stream
    // on a loaded Mac reads as silence too, and must never skip a real intro or end a track early)
    let prevT = null, prevNow = null;

    function finishIntro(reason, t) {
      intro = "done";
      introReason = reason;
      seekAt = null;
      // music right at the start: the fade-in that began with the probe just carries on (no restart, no gap)
      if (fadeIn) { tIn = reason === "audio-at-start" && probeT0 != null ? probeT0 : t; inSec = CFG.FADE_IN; } else if (reason === "skipped" || reason === "cap") { tIn = t; inSec = CFG.LAND_FADE; }
    }

    function introStep(s) {
      const t = s.t;
      if (intro === "wait") {
        // metadata not loaded yet (the first ticks of a new element): decide once the duration is known,
        // as long as that is still near the start; give up after NO_DURATION_MS
        if (!fin(s.d) || s.d <= 0) {
          if (wait0 == null) wait0 = fin(s.now) ? s.now : 0;
          if (t > CFG.START_MAX || (fin(s.now) && s.now - wait0 > CFG.NO_DURATION_MS)) finishIntro("no-duration", t);
          return null;
        }
        const e = introEligible(s.d, t);
        if (!e.ok) { finishIntro(e.reason, t); return null; }
        intro = "probe"; wall0 = fin(s.now) ? s.now : 0; lo = t; probeT0 = t;
      }
      if (intro === "probe") {
        if (s.jumped) { finishIntro("user-seek", t); return null; } // Player+ resume, a click on the timeline
        if (fin(s.now) && s.now - wall0 > CFG.INTRO_WALL_MS) { finishIntro("timeout", t); return null; }
        if (t < CFG.START_IGNORE) return null;
        if (!isSilent(s.level)) { finishIntro("audio-at-start", t); return null; }
        if (!s.flowing) return null; // silence from a stalled stream is not evidence
        lo = t;
        if (t < CFG.PROBE) return null;
        intro = "search";
        return jump(Math.min(lo + CFG.STEP, CFG.CAP), t);
      }
      // search: our own jump landed at seekAt; anything else is the user (or Player+) moving the playhead
      if (t < seekAt - 0.25 || t > seekAt + CFG.STEP + 1.0) { finishIntro("user-seek", t); return null; }
      if (fin(s.now) && s.now - wall0 > CFG.INTRO_WALL_MS) return land(t, "timeout");
      if (t < seekAt + CFG.SETTLE) return null;
      if (isSilent(s.level) && !s.flowing) return null;
      if (isSilent(s.level)) {
        lo = Math.max(lo, t);
        if (hi == null) {
          if (lo >= CFG.CAP - 0.05) return land(t, "cap");
          return jump(Math.min(lo + CFG.STEP, CFG.CAP), t);
        }
      } else {
        hi = Math.max(lo, Math.min(hi == null ? Infinity : hi, t - CFG.WINDOW));
      }
      if (hi - lo <= CFG.RESOLUTION || probes >= CFG.MAX_PROBES) return land(t, "skipped");
      // read the middle of the bracket: jump SETTLE before it so the reading lands on it
      return jump(Math.max(lo, (lo + hi) / 2 - CFG.SETTLE), t);
    }
    // a target within 0.1 s of the playhead is already where we are: keep listening instead of a tiny seek
    function jump(to, t) { probes++; if (Math.abs(to - t) < 0.1) { seekAt = Math.min(to, t); return null; } seekAt = to; return to; }
    function land(t, reason) {
      const to = Math.min(lo, CFG.CAP);
      landed = to;
      finishIntro(reason, to);
      return Math.abs(t - to) > 0.05 ? to : null;
    }

    function step(s) {
      const sample = s || {};
      const t = Number(sample.t), d = Number(sample.d);
      if (!fin(t)) return { gain: 1, seek: null, phase: "idle", reason: "no-time" };
      if (!outKnown && fin(d) && d > 0) { outKnown = true; outEligible = d >= CFG.MIN_D; } // first known duration
      const now = Number(sample.now), rate = fin(sample.rate) && sample.rate > 0 ? sample.rate : 1;
      let flowing = sample.stalled !== true && prevT != null && fin(now) && fin(prevNow);
      const jumped = prevT != null && (t < prevT - 0.25 || t > prevT + 1.5 * rate + 1);
      if (flowing) {
        const dw = (now - prevNow) / 1000;
        const r = dw > 0.02 ? (t - prevT) / dw / rate : 1;
        flowing = r > 0.6 && r < 1.6;
      }
      let seek = null;
      if (intro !== "done") seek = introStep({ t, d, level: sample.level, now, flowing, jumped });
      const searching = intro === "search";

      // ---- outro (fade-out + silent tail) ----
      let gOut = 1;
      if (outEligible && intro === "done" && fin(d)) {
        if (jumped) { silentSince = null; if (t < d - CFG.END_LAND - 0.5) tailJump = false; } // the user moved: normal again
        if (t >= d - CFG.TAIL_WINDOW) {
          if (!fade) fade = fadeOutSeconds(sample.bpm); // decided once per track: no jitter mid-fade
          if (!isSilent(sample.level) || !flowing) silentSince = null;
          else if (silentSince == null) silentSince = t;
          if (!tailJump && silentSince != null && t - silentSince >= CFG.TAIL_SILENCE && d - t > CFG.END_LAND + 0.5) {
            tailJump = true;            // the music is over: let the element end so SoundCloud advances by itself
            seek = d - CFG.END_LAND;
          }
          gOut = tailJump ? 0 : fadeOutGain(t, d, fade.sec);
        }
      }

      prevT = seek != null ? seek : t;
      prevNow = now;

      // ---- intro mute / fade-in ----
      let gIn = 1;
      if (searching) gIn = 0;                       // muted probes: a jump into music must never be heard
      else if (intro !== "done") gIn = fadeIn ? (probeT0 != null ? fadeInGain(t, probeT0, CFG.FADE_IN) : 0) : 1; // probing the first 0.6 s
      else if (tIn != null) {
        if (t < tIn - 0.5) { tIn = null; fadeIn = false; } // user went back before the fade-in: just play
        else {
          gIn = fadeInGain(t, tIn, inSec);
          if (gIn >= 1) { tIn = null; fadeIn = false; }
        }
      }
      const gain = Math.round(gIn * gOut * 10000) / 10000;
      const phase = searching ? "intro-search" : intro !== "done" ? "intro-probe" : tIn != null ? "fade-in" : gOut < 1 ? "fade-out" : "play";
      return { gain, seek: fin(seek) ? Math.round(seek * 1000) / 1000 : null, phase, reason: introReason };
    }

    return {
      step,
      state: () => ({ intro, introReason, lo, hi, probes, landed, fade: fade ? Object.assign({}, fade) : null, tailJump, fadeIn }),
    };
  }

  return { CFG, isSilent, fadeOutSeconds, fadeOutGain, fadeInGain, introEligible, createTrack };
}

const lib = factory();

/** Script the shell runs in the SoundCloud page before plugins/audiofx.js: the planner library and the setting. */
function pageLibScript(on) {
  return "window.__tunelySmoothLib = window.__tunelySmoothLib || (" + factory.toString() + ")();\n" +
    "window.__tunelySmoothOn = " + (on === true) + "; true;";
}

module.exports = Object.assign({}, lib, { factory, pageLibScript });
})();
