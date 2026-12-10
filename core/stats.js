// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Local listening statistics. Pure functions over a plain JSON-able state object.
// Nothing here touches disk or network; the renderer persists the state in localStorage.

const MAX_TICK_SECONDS = 5; // a gap longer than this (sleep, pause) is not counted
const PLAY_THRESHOLD_SECONDS = 30; // a "play" counts after 30s of one track
const MAX_TRACKS = 500; // bound storage

function createStats() {
  return { v: 1, totalSeconds: 0, tracks: {}, artists: {}, days: {}, hours: Array(24).fill(0), cursor: null };
}

function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function trackKey(t) {
  return `${(t.artist || "").trim().toLowerCase()}|${(t.title || "").trim().toLowerCase()}`;
}

/**
 * Feed one observation. Call about once per second.
 * @param {object} s state (mutated and returned)
 * @param {{title:string,artist:string,url?:string}|null} track
 * @param {boolean} playing
 * @param {number} nowMs
 */
function tick(s, track, playing, nowMs) {
  const prev = s.cursor;
  s.cursor = { t: nowMs, key: playing && track && track.title ? trackKey(track) : null };
  if (!playing || !track || !track.title || !prev || !prev.key) return s;
  const dt = (nowMs - prev.t) / 1000;
  if (dt <= 0 || dt > MAX_TICK_SECONDS) return s;

  s.totalSeconds += dt;
  const key = trackKey(track);
  const rec = (s.tracks[key] ||= { title: track.title, artist: track.artist || "", url: track.url || "", seconds: 0, plays: 0, run: 0, last: nowMs });
  rec.seconds += dt;
  rec.last = nowMs;
  if (prev.key === key) {
    rec.run += dt;
    if (rec.run >= PLAY_THRESHOLD_SECONDS && !rec.counted) { rec.plays += 1; rec.counted = true; }
  } else {
    rec.run = 0; rec.counted = false;
  }
  const a = (track.artist || "Unknown").trim() || "Unknown";
  s.artists[a] = (s.artists[a] || 0) + dt;
  const dk = dayKey(nowMs);
  s.days[dk] = (s.days[dk] || 0) + dt;
  s.hours[new Date(nowMs).getHours()] += dt;
  prune(s);
  return s;
}

function prune(s) {
  const keys = Object.keys(s.tracks);
  if (keys.length > MAX_TRACKS) {
    keys.sort((a, b) => s.tracks[a].seconds - s.tracks[b].seconds);
    for (const k of keys.slice(0, keys.length - MAX_TRACKS)) delete s.tracks[k];
  }
  const dayKeys = Object.keys(s.days).sort();
  if (dayKeys.length > 400) for (const k of dayKeys.slice(0, dayKeys.length - 400)) delete s.days[k];
}

/** Consecutive days with listening, ending today (or yesterday, so a streak survives until midnight). */
function streak(s, nowMs) {
  let n = 0;
  let d = new Date(nowMs);
  if (!(s.days[dayKey(d.getTime())] > 0)) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
  while (s.days[dayKey(d.getTime())] > 0) {
    n++;
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
  }
  return n;
}

function summary(s, nowMs, topN = 5) {
  let week = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(nowMs);
    d.setDate(d.getDate() - i);
    week += s.days[dayKey(d.getTime())] || 0;
  }
  const topTracks = Object.values(s.tracks).sort((a, b) => b.seconds - a.seconds).slice(0, topN)
    .map(({ title, artist, url, seconds, plays }) => ({ title, artist, url, seconds, plays }));
  const topArtists = Object.entries(s.artists).sort((a, b) => b[1] - a[1]).slice(0, topN).map(([name, seconds]) => ({ name, seconds }));
  const peak = s.hours.indexOf(Math.max(...s.hours));
  return {
    totalSeconds: s.totalSeconds,
    todaySeconds: s.days[dayKey(nowMs)] || 0,
    weekSeconds: week,
    streakDays: streak(s, nowMs),
    totalPlays: Object.values(s.tracks).reduce((n, t) => n + t.plays, 0),
    uniqueTracks: Object.keys(s.tracks).length,
    peakHour: s.totalSeconds > 0 ? peak : null,
    topTracks,
    topArtists,
  };
}

/** Defensive load: anything malformed becomes a fresh state. */
function revive(raw) {
  try {
    const o = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (o && o.v === 1 && o.tracks && o.artists && o.days && Array.isArray(o.hours) && o.hours.length === 24) { o.cursor = null; return o; }
  } catch (_) { /* fall through */ }
  return createStats();
}

module.exports = { createStats, tick, summary, streak, revive, dayKey, trackKey, MAX_TICK_SECONDS, PLAY_THRESHOLD_SECONDS };
})();
