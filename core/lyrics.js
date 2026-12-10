// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Lyrics options, the pure half: cleaning messy SoundCloud titles into an LRCLIB query, the preferences, the rule for
// when a request may leave the machine, per-track timing offsets, a size-capped cache and the view model.
// No DOM, no network, no storage in here: app/lib/js/lyrics.js owns those.
const { parseLrc, cleanLine } = (typeof tunelyRequire === "function" ? tunelyRequire : require)("./lrc");

const MAX_FIELD = 200; // artist / title length sent to LRCLIB (src/main/lyrics.js caps again)
const MAX_LINES = 2000;
const MAX_COPY = 200000;

// ---- query cleaning ------------------------------------------------------------------------------------------------
// Words uploaders add around a title that are not part of the song's name.
const NOISE = "free\\s*(?:download|dl|d\\/l)|premiere|out\\s+now(?:\\s+on\\b[^\\])}|]*)?|official(?:\\s+music)?\\s+(?:video|audio|visuali[sz]er)|official|(?:lyrics?|music)\\s+video|audio|visuali[sz]er" +
  "|hq|hd|4k|full\\s+(?:track|version|stream|song)|preview|clip|snippet|teaser|original\\s+mix|extended(?:\\s+mix)?|radio\\s+edit|buy\\s*=\\s*free(?:\\s*(?:download|dl))?|download|exclusive|new|unreleased";
const NOISE_ONLY = new RegExp("^\\s*(?:" + NOISE + ")[\\s!.:*~-]*$", "i");
const FEAT = "(?:feat(?:uring)?|ft|with|w\\/|prod(?:uced)?(?:\\s+by)?)\\b\\.?";
const FEAT_BRACKET = new RegExp("^\\s*" + FEAT + "\\s+", "i");
const FEAT_TAIL = new RegExp("\\s+(?:feat(?:uring)?|ft|prod(?:uced)?(?:\\s+by)?)\\b\\.?\\s+.*$", "i");
const FEAT_KEEP = /^\s*(?:feat(?:uring)?|ft|with|w\/)\b\.?\s+/i;
const PROD_TAIL = /\s+prod(?:uced)?(?:\s+by)?\b\.?\s+.*$/i;
const PREFIX = new RegExp("^\\s*(?:" + NOISE + ")\\s*[:\\-\\u2013\\u2014|]+\\s*", "i");
const SEP = /\s+[-\u2013\u2014]\s+/; // " - ", " – ", " — "

function tidy(s) {
  let out = "";
  try { out = s == null ? "" : String(s).slice(0, 2000).normalize("NFC"); } catch (_) { out = ""; }
  return out
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, " ") // control / direction / zero-width
    .replace(/\p{Extended_Pictographic}|\ufe0f|\u200d/gu, " ") // emoji
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, " ") // hashtags
    .replace(/\s+/g, " ").trim();
}

/** One side of a title with the uploader noise taken out: "(Free Download)", "[Premiere]", "feat. X", "*OUT NOW*"...
 *  keepFeat: leave a "feat. X" / "(with X)" credit in (LRCLIB files some records with it); "prod. X" still goes. */
function cleanPart(raw, keepFeat) {
  let s = tidy(raw);
  // bracketed groups: drop the ones that are only noise or a feature credit, keep the rest ("(What So Not Remix)")
  s = s.replace(/[([{]([^()[\]{}]{0,80})[)\]}]/g, (all, inner) => (NOISE_ONLY.test(inner) || (FEAT_BRACKET.test(inner) && !(keepFeat && FEAT_KEEP.test(inner))) ? " " : all));
  s = s.replace(/\*+([^*]{0,80})\*+/g, (all, inner) => (NOISE_ONLY.test(inner) ? " " : all));
  // "Title | FREE DL", "Title // OUT NOW ON XL": drop trailing noise segments
  const segs = s.split(/\s*(?:\||\/\/)\s*/).filter((x, i) => i === 0 || !new RegExp("^(?:" + NOISE + ")\\b", "i").test(x));
  s = segs.join(" ");
  for (let i = 0; i < 3 && PREFIX.test(s); i++) s = s.replace(PREFIX, "");
  s = s.replace(keepFeat ? PROD_TAIL : FEAT_TAIL, "");
  return s.replace(/\s+/g, " ").replace(/^[\s\-\u2013\u2014|:]+|[\s\-\u2013\u2014|:]+$/g, "").trim();
}

function splitTitle(rawTitle, keepFeat) {
  const whole = tidy(rawTitle).replace(PREFIX, "").replace(/^\s*[([{]([^()[\]{}]{0,80})[)\]}]\s*/, (all, inner) => (NOISE_ONLY.test(inner) ? "" : all));
  // split first, clean after: a " - Free Download" tail is one more part that cleans down to nothing
  return whole.split(SEP).map((x) => cleanPart(x, keepFeat)).filter((x, i) => x && !(i >= 2 && NOISE_ONLY.test(x)));
}
const cleanUploader = (uploader, keepFeat) => cleanPart(uploader, keepFeat).replace(/\s+(?:official|music|vevo)$/i, "").trim();
const capQ = (artist, title) => ({ artist: String(artist).slice(0, MAX_FIELD).trim(), title: String(title).slice(0, MAX_FIELD).trim() });

/** SoundCloud title + uploader name -> { artist, title } to ask LRCLIB for. Never throws; both capped. */
function cleanQuery(rawTitle, uploader, keepFeat) {
  const parts = splitTitle(rawTitle, keepFeat);
  if (parts.length >= 2) return capQ(parts[0], parts.slice(1).join(" - "));
  return capQ(cleanUploader(uploader, keepFeat), parts[0] || "");
}

const MAX_QUERIES = 4;
function addQuery(list, q) {
  if (!q || !q.title || list.length >= MAX_QUERIES) return;
  const k = (q.artist + "|" + q.title).toLowerCase();
  if (!list.some((x) => (x.artist + "|" + x.title).toLowerCase() === k)) list.push(q);
}
/**
 * The names to try on LRCLIB, most likely first, at most 4, no duplicates (idea ported from BetterSoundCloud
 * src/shared/lyrics.ts lyricsQueries, MIT, upstream commit cc4f029). First the cleaned query the view shows, then the
 * same with its "feat." credit kept (LRCLIB files some records that way), then, when the title had an "Artist - Title"
 * split, the uploader with the whole title (the dash may be part of the name: "Song - Acoustic"), with and without
 * the credit.
 */
function lyricsQueries(rawTitle, uploader) {
  const out = [];
  try {
    addQuery(out, cleanQuery(rawTitle, uploader, false));
    addQuery(out, cleanQuery(rawTitle, uploader, true));
    for (const keep of [false, true]) {
      const parts = splitTitle(rawTitle, keep);
      if (parts.length >= 2) addQuery(out, capQ(cleanUploader(uploader, keep), parts.join(" - ")));
    }
  } catch (_) { /* hostile input: whatever was built so far */ }
  return out;
}
/** A search the listener typed: their words first, then the same without a "feat." credit. */
function manualQueries(artist, title) {
  const out = [];
  const a = tidy(artist).slice(0, MAX_FIELD).trim(), t = tidy(title).slice(0, MAX_FIELD).trim();
  addQuery(out, { artist: a, title: t });
  const strip = (x) => x.replace(/\s*[([]\s*(?:feat(?:uring)?|ft)\b\.?\s[^)\]]*[)\]]/gi, "").replace(/\s+(?:feat(?:uring)?|ft)\b\.?\s.*$/i, "").trim();
  addQuery(out, { artist: strip(a), title: strip(t) });
  return out;
}

// ---- what LRCLIB said (ported from BetterSoundCloud src/shared/lyrics.ts readLrclibHit / bestMatch, MIT) ----------
const MAX_LYRICS = 200000;
const SYNCED_TOLERANCE = 5; // s: timed lyrics only for the same recording
const PLAIN_TOLERANCE = 30; // s: untimed lyrics survive an edit or a longer intro
const name = (v) => (typeof v === "string" ? cleanLine(v.slice(0, 2000).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")).slice(0, MAX_FIELD) : "");
/** One LRCLIB record, checked field by field, or null. */
function readLrclibHit(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  if (v.id !== undefined && v.id !== null && !(Number.isSafeInteger(v.id) && v.id >= 0)) return null;
  const text = (k) => (typeof v[k] === "string" ? v[k].slice(0, MAX_LYRICS) : "");
  const d = v.duration;
  return {
    id: Number.isSafeInteger(v.id) ? v.id : 0,
    trackName: name(v.trackName), artistName: name(v.artistName),
    duration: typeof d === "number" && Number.isFinite(d) && d > 0 && d < 86400 ? d : 0,
    instrumental: v.instrumental === true,
    plainLyrics: text("plainLyrics"), syncedLyrics: text("syncedLyrics"),
  };
}
/**
 * The best record for a track `duration` seconds long -> { record, synced } | null. Timed lyrics only when the lengths
 * agree within 5 s (another edit's timing would put every line in the wrong place); untimed ones within 30 s; with no
 * length to go on, the first timed record. opts.loose (a search the listener typed): when nothing fits, the closest
 * record anyway, untimed.
 */
function bestMatch(records, duration, opts) {
  const usable = (Array.isArray(records) ? records : []).filter((r) => r && (r.instrumental || r.syncedLyrics.trim() || r.plainLyrics.trim()));
  if (!usable.length) return null;
  const d = Number(duration) > 0 ? Number(duration) : 0;
  if (!d) {
    const timed = usable.find((r) => r.syncedLyrics.trim());
    return { record: timed || usable[0], synced: !!timed };
  }
  const dist = (r) => (r.duration > 0 ? Math.abs(r.duration - d) : Infinity);
  const near = usable.slice().sort((a, b) => dist(a) - dist(b));
  const timed = near.find((r) => r.syncedLyrics.trim() && dist(r) <= SYNCED_TOLERANCE);
  if (timed) return { record: timed, synced: true };
  const close = near.find((r) => dist(r) <= PLAIN_TOLERANCE);
  if (close) return { record: close, synced: false };
  return opts && opts.loose ? { record: near[0], synced: false } : null;
}

// ---- preferences ---------------------------------------------------------------------------------------------------
const SIZES = ["s", "m", "l", "xl"];
const SIZE_PX = Object.freeze({ s: 16, m: 20, l: 26, xl: 34 });
const DEFAULT_PREFS = Object.freeze({ on: true, onlyWhenOpen: true, mode: "synced", size: "m", align: "left", autoscroll: true, mini: false });

function sanitisePrefs(p) {
  const o = p && typeof p === "object" ? p : {};
  const bool = (k) => (typeof o[k] === "boolean" ? o[k] : DEFAULT_PREFS[k]);
  return {
    on: bool("on"), onlyWhenOpen: bool("onlyWhenOpen"),
    mode: o.mode === "plain" || o.mode === "synced" ? o.mode : DEFAULT_PREFS.mode,
    size: SIZES.includes(o.size) ? o.size : DEFAULT_PREFS.size,
    align: o.align === "center" || o.align === "left" ? o.align : DEFAULT_PREFS.align,
    autoscroll: bool("autoscroll"), mini: bool("mini"),
  };
}
/** The shell's flat settings object (app/lib/js/settings.js keys) -> prefs. */
function prefsFromSettings(s) {
  const o = s && typeof s === "object" ? s : {};
  return sanitisePrefs({ on: o.lyricson, onlyWhenOpen: o.lyricsonlyopen, mode: o.lyricsmode, size: o.lyricssize, align: o.lyricsalign, autoscroll: o.lyricsautoscroll, mini: o.lyricsmini });
}
function stepSize(size, dir) {
  const i = Math.max(0, SIZES.indexOf(size));
  return SIZES[Math.max(0, Math.min(SIZES.length - 1, i + (dir > 0 ? 1 : -1)))];
}
/** May artist + title be sent to LRCLIB right now? Off = never. "Only when open" (default) = only with the view open. */
function shouldFetch(prefs, viewOpen) {
  const p = sanitisePrefs(prefs);
  if (!p.on) return false;
  return viewOpen === true || !p.onlyWhenOpen;
}

// ---- per-track timing offset ---------------------------------------------------------------------------------------
const OFFSET_STEP = 0.5, OFFSET_MAX = 10, OFFSET_ENTRIES = 300;
const norm = (s) => tidy(s).toLowerCase();
/** A stable key for "this track": the SoundCloud path, else the cleaned artist + title. "" = nothing to key on. */
function trackKey(url, artist, title) {
  const m = /^https:\/\/(?:www\.|m\.)?soundcloud\.com(\/[^?#]*)/i.exec(String(url || ""));
  if (m) {
    const segs = m[1].split("/").filter(Boolean);
    if (segs.length >= 2 && segs.every((x) => /^[\w.%~-]{1,200}$/.test(x))) return ("/" + segs.slice(0, 3).join("/")).toLowerCase();
  }
  const a = norm(artist), t = norm(title);
  return t ? ("q:" + a + "|" + t).slice(0, 420) : "";
}
function reviveOffsets(json) {
  const store = { e: Object.create(null) };
  let o = null;
  try { o = typeof json === "string" ? JSON.parse(json) : json; } catch (_) { o = null; }
  if (!o || typeof o !== "object" || !o.e || typeof o.e !== "object" || Array.isArray(o.e)) return store;
  for (const k of Object.keys(o.e).slice(0, OFFSET_ENTRIES * 2)) {
    const v = o.e[k];
    if (typeof k !== "string" || !k || k.length > 420 || k === "__proto__" || !v || typeof v !== "object") continue;
    if (typeof v.o !== "number" || !Number.isFinite(v.o) || Math.abs(v.o) > OFFSET_MAX || v.o === 0 || (v.o * 2) % 1 !== 0) continue;
    store.e[k] = { o: v.o, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0 };
  }
  trimOffsets(store);
  return store;
}
function trimOffsets(store) {
  const keys = Object.keys(store.e);
  if (keys.length <= OFFSET_ENTRIES) return;
  keys.sort((a, b) => store.e[a].at - store.e[b].at);
  for (const k of keys.slice(0, keys.length - OFFSET_ENTRIES)) delete store.e[k];
}
function getOffset(store, key) {
  const v = store && store.e && key && Object.prototype.hasOwnProperty.call(store.e, key) ? store.e[key] : null;
  return v ? v.o : 0;
}
/** dir: +1 / -1 (one 0.5 s step). Positive = lyrics earlier. -> the new offset in seconds. */
function nudgeOffset(store, key, dir, now) {
  if (!store || !store.e || !key || key === "__proto__") return 0;
  const next = Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, getOffset(store, key) + (dir > 0 ? OFFSET_STEP : -OFFSET_STEP)));
  if (next === 0) delete store.e[key]; else store.e[key] = { o: next, at: typeof now === "number" ? now : 0 };
  trimOffsets(store);
  return next;
}
function resetOffset(store, key) { if (store && store.e && key) delete store.e[key]; return 0; }
function offsetLabel(sec) {
  const v = Number(sec) || 0;
  return (v > 0 ? "+" : v < 0 ? "\u2212" : "") + Math.abs(v).toFixed(1) + " s";
}

// ---- cache ---------------------------------------------------------------------------------------------------------
const CACHE = Object.freeze({ maxEntries: 60, maxEntryBytes: 60000, maxBytes: 1000000, missTtlMs: 24 * 3600 * 1000 });
const cacheKey = (artist, title) => { const t = norm(title); return t ? (norm(artist) + "|" + t).slice(0, 420) : ""; };
const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
/** Only what the view needs is kept: ok (texts), notfound and instrumental. Offline / error are never cached. */
function cacheable(r) {
  if (!r || typeof r !== "object") return null;
  if (r.status === "notfound" || r.status === "instrumental") return { status: r.status };
  if (r.status !== "ok" || (typeof r.synced !== "string" && typeof r.plain !== "string")) return null;
  if ((r.synced != null && typeof r.synced !== "string") || (r.plain != null && typeof r.plain !== "string")) return null;
  const out = { status: "ok", synced: r.synced || "", plain: r.plain || "", instrumental: r.instrumental === true };
  if (r.otherEdit === true) out.otherEdit = true; // the timing belonged to another length of the track
  const m = matchOf(r);
  if (m) out.match = m; // the LRCLIB record, for the credit line
  return out.synced.length + out.plain.length > CACHE.maxEntryBytes ? null : out;
}
/** The LRCLIB record a result came from, { artist, track } (plain capped strings), or null. */
function matchOf(r) {
  const m = r && r.match && typeof r.match === "object" ? r.match : null;
  if (!m) return null;
  const out = { artist: str(m.artist, MAX_FIELD), track: str(m.track, MAX_FIELD) };
  return out.track ? out : null;
}
/** "LRCLIB: “Glue” by Bicep" for the state line, "" for none. */
function creditLabel(m) {
  if (!m || typeof m !== "object" || typeof m.track !== "string" || !m.track) return "";
  return "LRCLIB: \u201c" + m.track.slice(0, MAX_FIELD) + "\u201d" + (typeof m.artist === "string" && m.artist ? " by " + m.artist.slice(0, MAX_FIELD) : "");
}
const entryBytes = (r) => 60 + (r.synced ? r.synced.length : 0) + (r.plain ? r.plain.length : 0);
function trimCache(c) {
  const keys = Object.keys(c.e).sort((a, b) => c.e[a].at - c.e[b].at); // least recently used first
  let bytes = keys.reduce((n, k) => n + k.length + entryBytes(c.e[k].r), 0);
  while (keys.length && (keys.length > CACHE.maxEntries || bytes > CACHE.maxBytes)) {
    const k = keys.shift();
    bytes -= k.length + entryBytes(c.e[k].r);
    delete c.e[k];
  }
}
function reviveCache(json) {
  const c = { e: Object.create(null) };
  let o = null;
  try { o = typeof json === "string" ? JSON.parse(json) : json; } catch (_) { o = null; }
  if (!o || typeof o !== "object" || !o.e || typeof o.e !== "object" || Array.isArray(o.e)) return c;
  for (const k of Object.keys(o.e).slice(0, CACHE.maxEntries * 2)) {
    const v = o.e[k];
    if (!k || k.length > 420 || k === "__proto__" || !v || typeof v !== "object") continue;
    const r = cacheable(v.r);
    if (!r) continue;
    c.e[k] = { r, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0, t: typeof v.t === "number" && Number.isFinite(v.t) ? v.t : 0 };
  }
  trimCache(c);
  return c;
}
function cachePut(c, key, result, now) {
  const r = cacheable(result);
  if (!c || !c.e || !key || key === "__proto__" || !r) return false;
  const t = typeof now === "number" ? now : 0;
  c.e[key] = { r, at: t, t };
  trimCache(c);
  return Object.prototype.hasOwnProperty.call(c.e, key);
}
function cacheGet(c, key, now) {
  const v = c && c.e && key && Object.prototype.hasOwnProperty.call(c.e, key) ? c.e[key] : null;
  if (!v) return null;
  const t = typeof now === "number" ? now : 0;
  if (v.r.status === "notfound" && t - v.t > CACHE.missTtlMs) { delete c.e[key]; return null; }
  v.at = t;
  return Object.assign({}, v.r);
}
const serialiseCache = (c) => JSON.stringify({ e: c && c.e ? c.e : {} });

// ---- view model ----------------------------------------------------------------------------------------------------
const plainLines = (text) => String(text).split(/\r?\n/).slice(0, MAX_LINES).map((t) => ({ text: t.slice(0, 500).trim() }));
/**
 * A fetch result (src/main/lyrics.js) + the synced/plain preference -> what the view shows.
 * -> { state: "synced" | "plain" | "instrumental" | "notfound" | "offline" | "error", lines, fellBack }
 * fellBack: synced was wanted but only plain text exists.
 */
function viewOf(result, mode) {
  const none = (state) => ({ state, lines: [], fellBack: false });
  const r = result && typeof result === "object" ? result : null;
  if (!r) return none("error");
  if (r.status === "instrumental") return none("instrumental");
  if (r.status === "notfound" || r.status === "empty") return none("notfound");
  if (r.status === "offline") return none("offline");
  if (r.status !== "ok") return none("error");
  const synced = str(r.synced, 200000) ? parseLrc(str(r.synced, 200000)).slice(0, MAX_LINES).map((l) => ({ time: l.time, text: l.text.slice(0, 500) })) : [];
  const plain = str(r.plain, 200000).trim() ? plainLines(str(r.plain, 200000).trim()) : [];
  const match = matchOf(r);
  // why synced was wanted but plain is shown: "length" = LRCLIB's timing is for another length of the track
  const why = r.otherEdit === true ? "length" : "none";
  if (mode !== "plain" && synced.length) return { state: "synced", lines: synced, fellBack: false, match };
  if (plain.length) return { state: "plain", lines: plain, fellBack: mode !== "plain", why, match };
  if (synced.length) return { state: "plain", lines: synced.map((l) => ({ text: l.text })), fellBack: false, match };
  return none(r.instrumental === true ? "instrumental" : "notfound");
}
/** Index of the line shown at `seconds` with the track's offset applied (positive offset = earlier), or -1. */
function lineAt(lines, seconds, offset) {
  if (!Array.isArray(lines) || typeof seconds !== "number" || !Number.isFinite(seconds)) return -1;
  const t = seconds + (Number(offset) || 0);
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
/** Where to seek so that `line` is the one showing (null for a line without a time). */
function seekTarget(line, offset) {
  if (!line || typeof line.time !== "number" || !Number.isFinite(line.time)) return null;
  return Math.max(0, line.time - (Number(offset) || 0));
}
function copyText(view) {
  const lines = view && Array.isArray(view.lines) ? view.lines : [];
  let out = "";
  for (const l of lines) {
    const t = l && typeof l.text === "string" ? l.text : "";
    if (out.length + t.length + 1 > MAX_COPY) break;
    out += (out ? "\n" : "") + t;
  }
  return out;
}

module.exports = {
  MAX_FIELD, MAX_LINES, cleanPart, cleanQuery, MAX_QUERIES, lyricsQueries, manualQueries, readLrclibHit, bestMatch, creditLabel,
  SIZES, SIZE_PX, DEFAULT_PREFS, sanitisePrefs, prefsFromSettings, stepSize, shouldFetch,
  OFFSET_STEP, OFFSET_MAX, OFFSET_ENTRIES, trackKey, reviveOffsets, getOffset, nudgeOffset, resetOffset, offsetLabel,
  CACHE, cacheKey, reviveCache, cachePut, cacheGet, serialiseCache,
  viewOf, lineAt, seekTarget, copyText,
};
})();
