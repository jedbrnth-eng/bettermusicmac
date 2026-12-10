// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Lyrics from LRCLIB, fetched in the main process so the shell needs no network permission.
// This is the only place a lyrics request is made. What leaves the machine: the artist and the title (each capped at
// MAX_FIELD characters, URL-encoded) to https://lrclib.net, over https, without cookies; nothing else. At most two
// requests per lookup: the exact match (/api/get), then one search (/api/search) when that finds nothing.
// The shell decides WHEN to ask (core/lyrics.js shouldFetch: never while lyrics are off, by default only while the
// lyrics view is open) and caches results, so a replay does not ask again. When the shell stops wanting a lookup
// (view closed, lyrics turned off, a newer track) it cancels it: the running request is aborted and the search that
// would follow a miss is never sent.
// The text that comes back is untrusted: it is returned as plain strings and shown with textContent only.
const HOST = "https://lrclib.net";
const MAX_FIELD = 200;
const MAX_BYTES = 512 * 1024;
const MAX_TEXT = 200000;
const MAX_HITS = 20;

const text = (v) => (typeof v === "string" ? v.slice(0, MAX_TEXT) : "");
/** One LRCLIB record -> { status: "ok", ... } | { status: "instrumental" } | null (no usable lyrics in it). */
function fromRecord(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const synced = text(d.syncedLyrics), plain = text(d.plainLyrics);
  if (synced.trim() || plain.trim()) return { status: "ok", synced, plain, instrumental: d.instrumental === true };
  return d.instrumental === true ? { status: "instrumental" } : null;
}

/** -> { kind: "json", data } | { kind: "miss" } | { kind: "offline" } | { kind: "error" } | { kind: "cancelled" } */
async function ask(path, artist, title, fetchImpl, cancel) {
  if (cancel && cancel.aborted) return { kind: "cancelled" };
  const timeout = AbortSignal.timeout(8000);
  const url = `${HOST}${path}?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(title)}`;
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

const STOP = new Set(["offline", "error", "cancelled"]);
/** opts.signal: an AbortSignal; once it fires nothing more is sent and the result is { status: "cancelled" }. */
async function fetchLyrics(artist, title, fetchImpl = (...a) => globalThis.fetch(...a), opts = {}) {
  const a = String(artist || "").slice(0, MAX_FIELD), t = String(title || "").slice(0, MAX_FIELD);
  const cancel = opts && opts.signal ? opts.signal : null;
  if (!t.trim()) return { status: "empty" };
  const exact = await ask("/api/get", a, t, fetchImpl, cancel);
  if (STOP.has(exact.kind)) return { status: exact.kind };
  const hit = exact.kind === "json" ? fromRecord(exact.data) : null;
  if (hit) return hit;
  // SoundCloud titles rarely match a record exactly: one search with the same two fields, best hit wins
  const search = await ask("/api/search", a, t, fetchImpl, cancel);
  if (STOP.has(search.kind)) return { status: search.kind };
  const list = search.kind === "json" && Array.isArray(search.data) ? search.data.slice(0, MAX_HITS).map(fromRecord).filter(Boolean) : [];
  return list.find((r) => r.status === "ok" && r.synced.trim()) || list.find((r) => r.status === "ok") || list[0] || { status: "notfound" };
}

/** One lookup at a time for the shell: get() replaces (and cancels) the one before it, cancel() stops the running one. */
function createLookups(fetchImpl) {
  let running = null;
  const cancel = () => { if (running) { running.abort(); running = null; } };
  return {
    get(artist, title) {
      cancel();
      const mine = running = new AbortController();
      return fetchLyrics(artist, title, fetchImpl, { signal: mine.signal }).finally(() => { if (running === mine) running = null; });
    },
    cancel,
  };
}

module.exports = { fetchLyrics, createLookups, MAX_FIELD, HOST };
