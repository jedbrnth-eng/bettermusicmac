// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Lyrics from LRCLIB, fetched in the main process so the shell needs no network permission.
// This is the only place a lyrics request is made. What leaves the machine: the artist and the title (each capped at
// MAX_FIELD characters, URL-encoded) and, when known, the track's length in whole seconds, to https://lrclib.net, over
// https, without cookies; nothing else. At most MAX_REQUESTS (4) requests per lookup: the exact match (/api/get) for
// the first one or two candidate names, then one search (/api/search) per name while requests are left. A track with
// one name and nothing found costs two requests, as before.
// The shell decides WHEN to ask (core/lyrics.js shouldFetch: never while lyrics are off, by default only while the
// lyrics view is open) and caches results, so a replay does not ask again. When the shell stops wanting a lookup
// (view closed, lyrics turned off, a newer track) it cancels it: the running request is aborted and nothing that
// would follow it is sent.
// The track's length picks the recording (core/lyrics.js bestMatch): timed lyrics only when LRCLIB's length is within
// 5 s, so a different edit's timing is never shown; its words are shown untimed instead (otherEdit).
// The candidate names, the length and the matching rule are ported from BetterSoundCloud src/main/lyrics.ts and
// src/shared/lyrics.ts (MIT, upstream commit cc4f029).
// The text that comes back is untrusted: it is returned as plain strings and shown with textContent only.
const { readLrclibHit, bestMatch } = require("../../core/lyrics");
const { stripTimestamps } = require("../../core/lrc");

const HOST = "https://lrclib.net";
const MAX_FIELD = 200;
const MAX_BYTES = 512 * 1024;
const MAX_TEXT = 200000;
const MAX_HITS = 20;
const MAX_REQUESTS = 4;
const MAX_NAMES = 4;

/** A checked LRCLIB record + whether its timing fits this track -> the result the shell caches and shows. */
function resultOf(record, useTiming) {
  const synced = record.syncedLyrics.slice(0, MAX_TEXT), plain = record.plainLyrics.slice(0, MAX_TEXT);
  if (!synced.trim() && !plain.trim()) return { status: record.instrumental ? "instrumental" : "notfound" };
  const out = useTiming || !synced.trim()
    ? { status: "ok", synced, plain, instrumental: record.instrumental }
    : { status: "ok", synced: "", plain: plain.trim() ? plain : stripTimestamps(synced), instrumental: record.instrumental, otherEdit: true };
  if (record.trackName) out.match = { artist: record.artistName, track: record.trackName };
  return out;
}

/** -> { kind: "json", data } | { kind: "miss" } | { kind: "offline" } | { kind: "error" } | { kind: "cancelled" } */
async function ask(path, q, duration, fetchImpl, cancel) {
  if (cancel && cancel.aborted) return { kind: "cancelled" };
  const timeout = AbortSignal.timeout(8000);
  const url = `${HOST}${path}?artist_name=${encodeURIComponent(q.artist)}&track_name=${encodeURIComponent(q.title)}` + (duration ? `&duration=${duration}` : "");
  let res;
  try {
    res = await fetchImpl(url, { headers: { Accept: "application/json", "Lrclib-Client": "BetterMusicMac" }, redirect: "error", credentials: "omit", signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout });
  } catch (_) { return { kind: cancel && cancel.aborted ? "cancelled" : "offline" }; }
  if (cancel && cancel.aborted) return { kind: "cancelled" };
  if (!res || (res.url && !String(res.url).startsWith(HOST + "/"))) return { kind: "error" };
  const status = typeof res.status === "number" ? res.status : 200;
  if (status === 429 || status >= 500) return { kind: "error" };
  let body = "";
  try { body = await res.text(); } catch (_) { return { kind: cancel && cancel.aborted ? "cancelled" : "offline" }; }
  if (cancel && cancel.aborted) return { kind: "cancelled" };
  if (typeof body !== "string" || body.length > MAX_BYTES) return { kind: "error" };
  if (status === 404) return { kind: "miss" };
  try { return { kind: "json", data: JSON.parse(body) }; } catch (_) { return { kind: "miss" }; } // an HTML error page
}

/** The names to ask for, checked again here: (artist, title) first, then up to 3 more { artist, title } string pairs. */
function namesOf(artist, title, alts) {
  const out = [];
  const add = (a, t) => {
    if (typeof a !== "string" || typeof t !== "string" || out.length >= MAX_NAMES) return;
    const q = { artist: a.slice(0, MAX_FIELD), title: t.slice(0, MAX_FIELD) };
    if (!q.title.trim()) return;
    const k = (q.artist + "|" + q.title).toLowerCase();
    if (!out.some((x) => (x.artist + "|" + x.title).toLowerCase() === k)) out.push(q);
  };
  add(String(artist == null ? "" : artist), String(title == null ? "" : title));
  if (Array.isArray(alts)) for (const x of alts.slice(0, 8)) if (x && typeof x === "object") add(x.artist, x.title);
  return out;
}
/** The track's length in whole seconds for LRCLIB; 0 = unknown, and then it is not sent. */
const lengthOf = (d) => (typeof d === "number" && Number.isFinite(d) && d > 0 && d < 48 * 3600 ? Math.round(d) : 0);

const STOP = new Set(["offline", "error", "cancelled"]);
/**
 * opts.signal: an AbortSignal; once it fires nothing more is sent and the result is { status: "cancelled" }.
 * opts.duration: the track's length in seconds (0 / absent = unknown). opts.alts: more names to try, [{ artist, title }].
 * opts.loose: a search the listener typed; when no record fits the length, the closest one is shown untimed.
 */
async function fetchLyrics(artist, title, fetchImpl = (...a) => globalThis.fetch(...a), opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const cancel = o.signal || null;
  const names = namesOf(artist, title, o.alts);
  if (!names.length || names[0].title !== String(title == null ? "" : title).slice(0, MAX_FIELD)) return { status: "empty" };
  const duration = lengthOf(o.duration);
  let requests = 0;
  // exact lookups for the two most likely names (LRCLIB's /get matches the length within a couple of seconds)
  for (const q of names.slice(0, 2)) {
    requests++;
    const exact = await ask("/api/get", q, duration, fetchImpl, cancel);
    if (STOP.has(exact.kind)) return { status: exact.kind };
    const rec = exact.kind === "json" ? readLrclibHit(exact.data) : null;
    // LRCLIB matched /get on the length we sent; an answer that states its own length is checked against ours too
    const best = rec ? bestMatch([rec], rec.duration > 0 ? duration : 0) : null;
    if (best) return resultOf(best.record, best.synced);
  }
  // then one search per name while requests are left, choosing among the hits by length
  for (const q of names) {
    if (requests >= MAX_REQUESTS) break;
    requests++;
    const search = await ask("/api/search", q, duration, fetchImpl, cancel);
    if (STOP.has(search.kind)) return { status: search.kind };
    const list = search.kind === "json" && Array.isArray(search.data) ? search.data.slice(0, MAX_HITS).map(readLrclibHit).filter(Boolean) : [];
    const best = bestMatch(list, duration, { loose: o.loose === true });
    if (best) return resultOf(best.record, best.synced);
  }
  return { status: "notfound" };
}

/** One lookup at a time for the shell: get() replaces (and cancels) the one before it, cancel() stops the running one. */
function createLookups(fetchImpl) {
  let running = null;
  const cancel = () => { if (running) { running.abort(); running = null; } };
  return {
    /** more: { duration, alts, loose } from the shell (checked again in fetchLyrics); anything else is ignored. */
    get(artist, title, more) {
      cancel();
      const mine = running = new AbortController();
      const m = more && typeof more === "object" ? more : {};
      return fetchLyrics(artist, title, fetchImpl, { signal: mine.signal, duration: m.duration, alts: m.alts, loose: m.loose === true }).finally(() => { if (running === mine) running = null; });
    },
    cancel,
  };
}

module.exports = { fetchLyrics, createLookups, MAX_FIELD, MAX_REQUESTS, HOST };
