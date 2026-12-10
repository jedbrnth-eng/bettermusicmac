// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Afterparty mode: late at night Rave mode and Audio FX calm down. Setting "afterparty" (OFF by default) with a start
// time (local "HH:MM", default 01:00) and a length in minutes (default 60). Pure: the shell asks windowAt(now, cfg)
// every few seconds and writes one plain-data flag into the page (pageScript). plugins/rave.js reads it per frame (calm
// pool, slow changes, no drop ramp, lower energy cap); plugins/audiofx.js per tick (a warm EQ tilt added on top of the
// user's own EQ, ramped in and out). Nothing here touches system volume, the network or the user's EQ.
//
// Time maths uses LOCAL calendar fields through `new Date(y, m, d, hh, mm)`, so a DST change moves the wall clock,
// not the window: the window always starts at the local start time (if that time doesn't exist on a spring-forward
// night, JS rolls it forward by the skipped hour) and lasts `minutes` of real elapsed time.

const DEFAULTS = Object.freeze({ on: false, start: "01:00", minutes: 60 });
const LIMITS = Object.freeze({ minMinutes: 0, maxMinutes: 12 * 60 });
// Warm tilt over core/audiofx.js BANDS (31.5 Hz .. 16 kHz): a small low-mid lift, -2..-3 dB on the highs. Added to the
// user's EQ (clamped like any band), never written into their saved settings.
const TILT = Object.freeze([0, 0, 0.5, 1.5, 1, 0, -0.5, -1.5, -2.5, -3]);
const RAMP_SEC = 30;     // the tilt eases in (and back out) over this long
const RAVE = Object.freeze({ minDwell: 120, energyCap: 0.6, blend: 8 }); // >= 2 min per look, softer energy, slow blends

/** "HH:MM" (or "H:MM") -> minutes after local midnight, or null for junk. */
function parseClock(s) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(s == null ? "" : s));
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}
const pad = (n) => String(n).padStart(2, "0");
/** minutes after midnight -> "HH:MM" */
function formatClock(min) { const v = ((Math.round(min) % 1440) + 1440) % 1440; return pad(Math.floor(v / 60)) + ":" + pad(v % 60); }

/** Anything from storage -> { on, start "HH:MM", minutes 0..720 (integer) }. */
function sanitize(src) {
  const s = src && typeof src === "object" ? src : {};
  const start = parseClock(s.start);
  const n = Number(s.minutes);
  const minutes = s.minutes === "" || s.minutes == null || !Number.isFinite(n) ? DEFAULTS.minutes : Math.round(Math.min(LIMITS.maxMinutes, Math.max(LIMITS.minMinutes, n)));
  return { on: s.on === true, start: start == null ? DEFAULTS.start : formatClock(start), minutes };
}

/** Local start of the window on the calendar day of `d` with the given day offset. */
function startOn(d, dayOffset, startMin) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, Math.floor(startMin / 60), startMin % 60, 0, 0).getTime();
}

/** now (Date | ms), cfg -> { active, startMs, endMs, remainingMs, nextStartMs }. Ignores cfg.on (the caller gates).
 *  A window that started yesterday evening and runs past midnight counts (01:00 + 60 is the common case, 23:30 + 90
 *  crosses). Length 0 = never active. */
function windowAt(now, cfg) {
  const c = sanitize(cfg);
  const t = now instanceof Date ? now.getTime() : Number(now);
  const d = new Date(t);
  const startMin = parseClock(c.start);
  const len = c.minutes * 60000;
  let active = false, startMs = 0, endMs = 0;
  if (len > 0) {
    for (const off of [-1, 0]) { // a window is at most 12 h, so only yesterday's or today's can cover now
      const s = startOn(d, off, startMin);
      if (t >= s && t < s + len) { active = true; startMs = s; endMs = s + len; }
    }
  }
  let nextStartMs = startOn(d, 0, startMin);
  if (nextStartMs <= t) nextStartMs = startOn(d, 1, startMin);
  return { active, startMs, endMs, remainingMs: active ? endMs - t : 0, nextStartMs: len > 0 ? nextStartMs : 0 };
}

/** The setting + an optional test/manual override (true/false forces, null follows the clock) -> active? */
function isActive(now, cfg, force) {
  if (force === true || force === false) return force;
  const c = sanitize(cfg);
  return c.on && windowAt(now, c).active;
}

/** Page flag the shell writes into SoundCloud's page (read by plugins/rave.js per frame and plugins/audiofx.js per
 *  tick). Plain data only. */
function pageFlag(active, opts) {
  const o = opts || {};
  return {
    on: active === true,
    tilt: TILT.slice(),
    rampSec: Number.isFinite(o.rampSec) && o.rampSec >= 0 ? o.rampSec : RAMP_SEC,
    minDwell: RAVE.minDwell, energyCap: RAVE.energyCap, blend: RAVE.blend,
  };
}
function pageScript(active, opts) {
  return "window.__tunelyAfterparty = " + JSON.stringify(pageFlag(active, opts)) + "; true;";
}

module.exports = { DEFAULTS, LIMITS, TILT, RAMP_SEC, RAVE, parseClock, formatClock, sanitize, windowAt, isActive, pageFlag, pageScript };
})();
