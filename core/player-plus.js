// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Player+ : pure logic for the power-user playback features (resume long tracks, seek / speed / pitch,
// A-B loop, the command allow-list, guest-state validation and the macOS Dock menu). No DOM, no I/O.
// The guest plugin (plugins/player-plus.js) only reports state and executes plain commands; every decision
// is made here, in the shell, so it is unit-tested once.

const RESUME_MIN_SEC = 20 * 60;   // only tracks longer than this get a resume point (mixes, podcasts)
const RESUME_MIN_POS = 30;        // positions this early are not worth resuming
const RESUME_END_MARGIN = 60;     // within the last minute = finished: forget the position
const RESUME_MAX = 500;           // entries kept (least recently used dropped first)
const SEEK_STEP = 10;             // seconds for seek back / forward
const RATE = [0.5, 3];            // same bounds as core/audiofx.js (Audio FX speed slider)
const SPEEDS = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** Commands the menu, Dock, shortcuts and the in-page Player+ panel may ask for. Nothing else is accepted. */
const COMMANDS = Object.freeze([
  "play-pause", "next", "previous",
  "seek-back", "seek-forward", "restart",
  "speed-down", "speed-up", "speed-reset", "pitch-toggle",
  "loop-a", "loop-b", "loop-clear",
  "like", "copy-link", "panel",
]);
const COMMAND_SET = new Set(COMMANDS);
function isCommand(c) { return typeof c === "string" && COMMAND_SET.has(c); }

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** seconds -> "m:ss" / "h:mm:ss" */
function clock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/**
 * Canonical key for a SoundCloud track: "https://soundcloud.com/<user>/<track>" (query, hash, trailing slash,
 * case and the "m." / "www." host dropped). Accepts a full URL or a site path ("/user/track?in=..."). Sets,
 * profile pages and anything not on soundcloud.com -> "".
 */
function trackKey(url) {
  if (typeof url !== "string" || !url || url.length > 2000) return "";
  let u;
  try { u = new URL(url, "https://soundcloud.com"); } catch (_) { return ""; }
  if (u.protocol !== "https:" || !/^(?:(?:www|m)\.)?soundcloud\.com$/i.test(u.hostname)) return "";
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || parts[1] === "sets" || !parts.every((p) => /^[\w.~%-]{1,200}$/.test(p))) return "";
  return ("https://soundcloud.com/" + parts.join("/")).toLowerCase();
}

// ---- Resume store ------------------------------------------------------------------------------------------
// { v:1, e: { key: { t: seconds, d: seconds, at: epoch ms } } }

function emptyStore() { return { v: 1, e: {} }; }

/** Parse a stored JSON string (or object) into a valid store; anything malformed is dropped entry by entry. */
function reviveResume(raw) {
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch (_) { o = null; } }
  const store = emptyStore();
  if (!o || typeof o !== "object" || !o.e || typeof o.e !== "object") return store;
  for (const k of Object.keys(o.e)) {
    const x = o.e[k];
    if (!x || trackKey(k) !== k) continue;
    const t = num(x.t), d = num(x.d), at = num(x.at);
    if (!(t >= 0) || !(d > 0) || !(at >= 0)) continue;
    store.e[k] = { t, d, at };
  }
  prune(store);
  return store;
}

function prune(store, max = RESUME_MAX) {
  const keys = Object.keys(store.e);
  if (keys.length <= max) return 0;
  keys.sort((a, b) => store.e[a].at - store.e[b].at);
  const drop = keys.slice(0, keys.length - max);
  for (const k of drop) delete store.e[k];
  return drop.length;
}

/** Is this a "long" track that gets a resume point? */
function isLong(durationSec) { const d = num(durationSec); return d > RESUME_MIN_SEC; }

/**
 * Remember (or forget) where a long track is. Returns true when the store changed.
 * - short tracks are ignored
 * - near the start nothing is recorded (an existing point is kept: the track may just be starting)
 * - near the end the point is forgotten (finished)
 */
function recordPosition(store, url, t, d, now) {
  const k = trackKey(url);
  t = num(t); d = num(d);
  if (!k || !isLong(d) || !(t >= 0) || t > d + 5) return false;
  if (t >= d - RESUME_END_MARGIN) {
    if (!store.e[k]) return false;
    delete store.e[k];
    return true;
  }
  if (t < RESUME_MIN_POS) return false;
  const prev = store.e[k];
  if (prev && Math.abs(prev.t - t) < 1 && Math.abs(prev.d - d) < 1) return false;
  store.e[k] = { t: Math.floor(t), d: Math.round(d), at: Number(now) || 0 };
  prune(store);
  return true;
}

function forget(store, url) {
  const k = trackKey(url);
  if (!k || !store.e[k]) return false;
  delete store.e[k];
  return true;
}

/**
 * Where to resume `url` (duration `d`, currently at `cur`), or null. Only when the saved point belongs to the
 * same recording (duration within 5 s) and the player is still near the start (it was not already moved).
 */
function resumePoint(store, url, d, cur) {
  const k = trackKey(url);
  const x = k && store.e[k];
  d = num(d); cur = num(cur);
  if (!x || !isLong(d)) return null;
  if (Math.abs(x.d - d) > 5) return null;
  if (!(cur >= 0) || cur > RESUME_MIN_POS) return null;
  if (x.t < RESUME_MIN_POS || x.t >= d - RESUME_END_MARGIN) return null;
  return x.t;
}

// ---- Seek / speed / loop ------------------------------------------------------------------------------------

/** New position after seeking by `delta` seconds, clamped to [0, d - 1]. */
function seekTarget(cur, delta, d) {
  cur = num(cur); delta = num(delta); d = num(d);
  if (!(cur >= 0) || !Number.isFinite(delta)) return null;
  const hi = d > 1 ? d - 1 : Infinity;
  return clamp(cur + delta, 0, hi);
}

function clampRate(v) { const n = num(Number(v)); return Number.isFinite(n) ? clamp(n, RATE[0], RATE[1]) : 1; }

/** Next speed step up (dir > 0) or down (dir < 0) from the current rate. */
function nextSpeed(cur, dir) {
  const c = clampRate(cur);
  if (dir > 0) { for (const s of SPEEDS) if (s > c + 1e-6) return s; return SPEEDS[SPEEDS.length - 1]; }
  for (let i = SPEEDS.length - 1; i >= 0; i--) if (SPEEDS[i] < c - 1e-6) return SPEEDS[i];
  return SPEEDS[0];
}

/**
 * Set one end of an A-B loop at time t. Setting A clears a B that is no longer after it; setting B before A
 * swaps them. A B with no A loops from the start. Returns a new { a, b } (null = unset).
 */
function setLoopPoint(loop, which, t, d) {
  t = num(t); d = num(d);
  const cur = { a: loop && Number.isFinite(loop.a) ? loop.a : null, b: loop && Number.isFinite(loop.b) ? loop.b : null };
  if (!(t >= 0)) return cur;
  if (d > 0) t = Math.min(t, d);
  if (which === "a") {
    return { a: t, b: cur.b != null && cur.b > t + 0.5 ? cur.b : null };
  }
  if (which === "b") {
    const a = cur.a == null ? 0 : cur.a;
    if (Math.abs(t - a) < 0.5) return cur;
    return t > a ? { a, b: t } : { a: t, b: a };
  }
  return cur;
}

/** While an A-B loop is active: the time to jump back to, or null. */
function loopJump(loop, t) {
  if (!loop || !Number.isFinite(loop.a) || !Number.isFinite(loop.b) || !(loop.b > loop.a)) return null;
  t = num(t);
  if (!Number.isFinite(t)) return null;
  return t >= loop.b || t < loop.a - 2 ? loop.a : null;
}

function loopLabel(loop) {
  if (!loop || loop.a == null) return "Loop off";
  if (loop.b == null) return `A ${clock(loop.a)} \u2192 set B`;
  return `Loop ${clock(loop.a)}\u2013${clock(loop.b)}`;
}

// ---- Guest state (untrusted page data) ----------------------------------------------------------------------

/**
 * Validate the object the SoundCloud page returns from window.__tunelyPlayer.state(). The page is untrusted:
 * anything malformed becomes a safe default, and strings are bounded.
 */
function sanitizeState(s) {
  if (!s || typeof s !== "object") return null;
  const text = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, n);
  const t = num(s.t), d = num(s.d);
  const loop = s.loop && typeof s.loop === "object" ? s.loop : {};
  const a = num(loop.a), b = num(loop.b);
  return {
    url: trackKey(typeof s.url === "string" ? s.url : ""),
    t: t >= 0 && t < 1e6 ? t : 0,
    d: d > 0 && d < 1e6 ? d : 0,
    domD: num(s.domD) > 0 && num(s.domD) < 1e6 ? num(s.domD) : 0,
    paused: s.paused !== false,
    rate: clampRate(s.rate),
    pitch: s.pitch !== false,
    loop: { a: a >= 0 ? a : null, b: b >= 0 ? b : null },
    title: text(s.title, 300),
    artist: text(s.artist, 300),
    hasMedia: s.hasMedia === true,
    fx: s.fx === true,
  };
}

/** The element's duration and the page's displayed duration must agree before we trust a sample for resume. */
function sampleConsistent(st) {
  if (!st || !st.url || !(st.d > 0)) return false;
  if (!(st.domD > 0)) return true; // no DOM clock: element is the only source
  return Math.abs(st.d - st.domD) <= 3;
}

// ---- Dock menu (macOS) --------------------------------------------------------------------------------------

/** Plain description of the Dock menu for a now-playing snapshot: [{label, cmd?, enabled}] or {type:"separator"}. */
function dockItems(snap) {
  const title = snap && typeof snap.title === "string" ? snap.title.replace(/[\u0000-\u001f]/g, "").trim() : "";
  const artist = snap && typeof snap.artist === "string" ? snap.artist.replace(/[\u0000-\u001f]/g, "").trim() : "";
  const playing = !!(snap && snap.playing);
  const items = [];
  const label = title ? (artist ? `${title} \u2014 ${artist}` : title) : "Nothing playing";
  items.push({ label: label.length > 60 ? label.slice(0, 59) + "\u2026" : label, enabled: false });
  items.push({ type: "separator" });
  items.push({ label: playing ? "Pause" : "Play", cmd: "play-pause", enabled: true });
  items.push({ label: "Next", cmd: "next", enabled: true });
  items.push({ label: "Previous", cmd: "previous", enabled: true });
  return items;
}

/** Track-change notification text, or null when it should not fire. */
function trackNotification(prevKey, st) {
  if (!st || !st.title || st.paused) return null;
  const key = st.url || st.title;
  if (!key || key === prevKey) return null;
  return { key, title: st.title, body: st.artist || "" };
}

module.exports = {
  RESUME_MIN_SEC, RESUME_MIN_POS, RESUME_END_MARGIN, RESUME_MAX, SEEK_STEP, RATE, SPEEDS, COMMANDS,
  isCommand, clock, trackKey, emptyStore, reviveResume, prune, isLong, recordPosition, forget, resumePoint,
  seekTarget, clampRate, nextSpeed, setLoopPoint, loopJump, loopLabel, sanitizeState, sampleConsistent,
  dockItems, trackNotification,
};
})();
