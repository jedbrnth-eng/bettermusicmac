// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Pure time helpers shared by the main process, renderer and tests.

/** "1:02:03" | "2:03" | "45" -> seconds. Garbage -> 0. */
function toSeconds(str) {
  if (!str || typeof str !== "string") return 0;
  const parts = str.trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

/**
 * The track's length in whole seconds, 0 when unknown. o = { end, cur, remaining, media, prev }:
 *   end: the clock at the right of SoundCloud's seek bar; cur: the clock at the left (time passed);
 *   remaining: true when `end` is the time left (SoundCloud shows "-3:21" once that clock is clicked; the bus strips
 *   the sign and says so), false/absent when it is the length; media: the <audio> element's duration (Player+),
 *   preferred over the time-left sum when the two agree within 3 s (a disagreeing one is still the previous track's);
 *   prev: the last answer for this track, kept when the sum only wobbles by a second between the two clocks' ticks.
 * Same class of bug as BetterSoundCloud #132 (upstream cc4f029, MIT): a time-left clock is never the length.
 */
function trackLength(o) {
  if (!o || typeof o !== "object") return 0;
  const end = typeof o.end === "string" ? o.end.replace(/^[-\u2212]/, "") : "";
  if (!o.remaining) return toSeconds(end);
  const left = toSeconds(end), cur = toSeconds(typeof o.cur === "string" ? o.cur : "");
  const sum = cur + left;
  const prev = Number(o.prev) > 0 ? Number(o.prev) : 0;
  if (!(left > 0)) return prev && Math.abs(prev - cur) <= 1 ? prev : 0;
  const media = Number(o.media);
  if (Number.isFinite(media) && media > 0 && Math.abs(media - sum) <= 3) return Math.floor(media + 0.001);
  if (prev && Math.abs(prev - sum) <= 1) return prev;
  return sum;
}

/** seconds -> "m:ss" or "h:mm:ss". */
function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** seconds -> "3h 12m" / "12m" / "45s" for stats screens. */
function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

/** Discord RPC start/end timestamps from "current" and "total" clock strings. */
function calcTimestamps(currentStr, totalStr, now = Date.now()) {
  const cur = toSeconds(currentStr);
  const tot = toSeconds(totalStr);
  if (!Number.isFinite(cur) || cur < 0 || !Number.isFinite(tot) || tot <= 0) return null;
  const start = now - cur * 1000;
  return { start, end: start + tot * 1000 };
}

/** 0..1 progress, clamped. */
function progressFraction(currentStr, totalStr) {
  const tot = toSeconds(totalStr);
  if (tot <= 0) return 0;
  return Math.min(1, Math.max(0, toSeconds(currentStr) / tot));
}

module.exports = { toSeconds, trackLength, formatClock, formatDuration, calcTimestamps, progressFraction };
})();
