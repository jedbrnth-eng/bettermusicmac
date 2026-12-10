// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Mix chapters: turn a timestamped tracklist in a SoundCloud track's description ("00:00 Artist - Title",
// "1. Artist - Title 00:04:16", "[12:34] ...") into sorted chapters { start (s), artist, title, label }, and find
// the chapter at a playback position. Pure; factory() uses nothing from outside its own body, so the shell can hand
// the SoundCloud page `(${factory})()` (the same source the tests run).
// The description is UNTRUSTED uploader text: it is only ever turned into short plain strings here (URLs, @handles,
// control and bidi characters removed, lengths capped). Every UI sets them with textContent.

function factory() {
  const LIMITS = Object.freeze({
    input: 20000, // description characters looked at
    lineLen: 400, // a longer line is not a tracklist line
    lines: 1500,
    chapters: 500,
    artist: 100,
    title: 150,
    label: 128, // Discord's text field limit
    maxSec: 48 * 3600,
  });
  const NEXT_STEP = 0.75; // "next" skips a chapter we are standing on (a seek lands a little early)
  const PREV_GRACE = 3; // "previous" within 3 s of a chapter start goes to the chapter before (CD-player rule)

  const safeStr = (v) => { try { return v == null ? "" : String(v); } catch (_) { return ""; } };

  // h:mm:ss (minutes/seconds 00-59) or m:ss / mm:ss / mmm:ss (a 2 h mix written in minutes), not followed by more clock.
  const TS = "(?:(\\d{1,2}):([0-5]\\d):([0-5]\\d)|(\\d{1,3}):([0-5]\\d))(?![\\d:])";
  // "1. ", "01) ", "#7 ", and "04 [10:05]" (a bare number only when a bracketed clock follows)
  const NUM = "(?:#?\\d{1,3}\\s*[.)\\]]\\s*|#\\d{1,3}\\s+|\\d{1,3}\\s+(?=[\\[(]))?";
  const NUMBERED = /^\s*(?:#?\d{1,3}\s*[.)\]]|#\d{1,3}\s|\d{1,3}\s+[[(])/; // an entry number at the start of a line
  // "TRACKLIST:", "Track list -", "Tracklisting", "TL:", "Setlist:", "🎶 TRACKLIST 🎶", "Full tracklist (timestamps):"
  // -> the rest of the line (maybe a first entry) in group 1. A header word followed by more words is not a header.
  const HEADER = /^[^\p{L}\p{N}]*(?:(?:full|complete)\s+)?(?:track\s*-?\s*list(?:ing)?|tl|set\s*-?\s*list)(?:\s*\([^)]{0,40}\))?(?:[^\p{L}\p{N}]*$|\s*[:\-–—|]\s*(.*)$)/iu;
  const HMM_FROM = 3000; // "1:02" after 50 min is h:mm shorthand (1 h 02 min); a list of track lengths never gets there
  const OPEN = "[\\[(]?", CLOSE = "[\\])]?";
  const SEP = "\\s*(?:[-–—|:~•·]\\s*)?"; // after a leading timestamp: "12:34 - ", "12:34 | "
  const LEAD = new RegExp("^\\s*" + NUM + OPEN + TS + CLOSE +
    "(?:\\s*[-–—~]\\s*" + OPEN + "(?:\\d{1,2}:)?\\d{1,3}:[0-5]\\d" + CLOSE + ")?" + SEP + "(.*)$"); // range end ignored
  const TRAIL = new RegExp("^\\s*" + NUM + "(.*?)\\s*(?:[-–—|@]\\s*)?" + OPEN + TS + CLOSE + "\\s*$");

  const toSec = (m, o) => (m[o] != null
    ? Number(m[o]) * 3600 + Number(m[o + 1]) * 60 + Number(m[o + 2])
    : Number(m[o + 3]) * 60 + Number(m[o + 4]));

  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s\])}>"]*/gi;
  const DOMAIN_RE = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|ly|me|fm|uk|de|be|to|gl|gg|tv|app|link|page|info|biz|us|nl|fr|it|es)(?:\/[^\s\])}>"]*)?(?![\w.])/gi;
  const HANDLE_RE = /(^|[^\w@])@[\w][\w.-]*/g;
  const CTRL_RE = /[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
  const EMPTY_WRAP = /[(\[{]\s*[)\]}]/g;

  /** Untrusted text -> short plain text: no URLs/domains, no @handles, no control/bidi chars, single spaces. */
  function cleanText(v, max) {
    let s = safeStr(v);
    try { s = s.normalize("NFC"); } catch (_) { /* lone surrogates: keep as is */ }
    s = s.replace(CTRL_RE, " ").replace(URL_RE, " ").replace(DOMAIN_RE, " ").replace(HANDLE_RE, "$1 ");
    for (let i = 0; i < 3; i++) s = s.replace(EMPTY_WRAP, " ");
    s = s.replace(/\s+/g, " ").trim().replace(/^[-–—|:~•·,;\s]+|[-–—|:~•·,;\s]+$/g, "").trim();
    const n = max || LIMITS.title;
    if (s.length > n) s = s.slice(0, n - 1).trimEnd() + "…";
    return s;
  }

  /** "Artist - Title" (or just the title) for display; capped for Discord. */
  function chapterLabel(c) {
    const a = c && c.artist ? String(c.artist) : "", t = c && c.title ? String(c.title) : "";
    const s = a && t ? a + " - " + t : a || t;
    return s.length > LIMITS.label ? s.slice(0, LIMITS.label - 1).trimEnd() + "…" : s;
  }

  function splitArtistTitle(rest) {
    let m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(rest) || /^(.+?)\s+\|\s+(.+)$/.exec(rest) || /^(.+?)\s*[–—]\s*(.+)$/.exec(rest);
    if (!m) return { artist: "", title: cleanText(rest) };
    const artist = cleanText(m[1], LIMITS.artist), title = cleanText(m[2]);
    return artist && title ? { artist, title } : { artist: "", title: artist || title };
  }

  function lineEntry(raw) {
    const line = raw.trim();
    if (!line || line.length > LIMITS.lineLen) return null;
    let m = LEAD.exec(line), start, rest, short = null;
    if (m) { start = toSec(m, 1); rest = m[6]; if (m[1] == null) short = [Number(m[4]), Number(m[5])]; }
    else { m = TRAIL.exec(line); if (!m) return null; start = toSec(m, 2); rest = m[1]; if (m[2] == null) short = [Number(m[5]), Number(m[6])]; }
    if (!(start >= 0 && start <= LIMITS.maxSec)) return null;
    const pre = cleanText(rest, LIMITS.lineLen);
    if (!pre || /^(?:#[\p{L}\p{N}_]+\s*)+$/u.test(pre)) return null; // only a URL / handles / hashtags: not a track
    if (!/[\p{L}\p{N}]/u.test(pre)) return null;
    const { artist, title } = splitArtistTitle(rest);
    if (!artist && !title) return null;
    return { start, artist, title, short, num: NUMBERED.test(line) };
  }

  /** One description line -> { entry } | { header, entry? } | { untimed: true } (a numbered line with no clock) | null. */
  function classify(raw) {
    const h = HEADER.exec(safeStr(raw).trim());
    if (h) { const e = h[1] ? lineEntry(h[1]) : null; return { header: true, entry: e }; }
    const e = lineEntry(raw);
    if (e) return { entry: e };
    const line = raw.trim();
    return line.length <= LIMITS.lineLen && NUMBERED.test(line) && /\p{L}/u.test(line) ? { untimed: true } : null;
  }

  /**
   * Description text -> chapters [{ start, artist, title, label }] sorted by start, or [] when it is not a tracklist:
   * fewer than 2 usable lines, timestamps that mostly go backwards in the text (a list of track LENGTHS), or (when
   * the duration is known) fewer than 2 starts inside the track.
   */
  function parseChapters(text, opts) {
    try {
      const durationSec = opts && Number(opts.durationSec) > 0 ? Number(opts.durationSec) : 0;
      const src = safeStr(text).slice(0, LIMITS.input);
      if (!/\d:[0-5]\d/.test(src)) return [];
      const lines = src.split(/\r\n|\r|\n/).slice(0, LIMITS.lines);
      let found = [], untimed = [], headerAt = -1; // untimed: found.length at each numbered line without a clock
      for (const l of lines) {
        const r = classify(l);
        if (!r) continue;
        if (r.header && headerAt < 0) headerAt = found.length;
        if (r.untimed) untimed.push(found.length);
        if (r.entry) found.push(r.entry);
      }
      // A "TRACKLIST:" header with a list under it: lines above it (venue, "doors 22:00") are not chapters.
      if (headerAt > 0 && found.length - headerAt >= 2) { found = found.slice(headerAt); untimed = untimed.filter((k) => k >= headerAt); }
      // A numbered tracklist that is mostly WITHOUT clocks: the few clocks are in titles ("Back At 9:30"), not starts.
      const timedNum = found.filter((e) => e.num).length;
      if (untimed.length >= 3 && timedNum < untimed.length) return [];
      // "1:02" after the 50-minute mark that would go backwards: h:mm shorthand for 1 h 02 min (when it fits the track)
      for (let i = 1; i < found.length; i++) {
        const e = found[i], prev = found[i - 1].start;
        if (!e.short || e.start >= prev || prev < HMM_FROM || e.short[0] < 1 || e.short[0] > 9) continue;
        const alt = e.short[0] * 3600 + e.short[1] * 60;
        if (alt >= prev && alt <= (durationSec || LIMITS.maxSec)) e.start = alt;
      }
      if (found.length < 2) return [];
      let descents = 0;
      for (let i = 1; i < found.length; i++) if (found[i].start < found[i - 1].start) descents++;
      if (descents > Math.floor(found.length * 0.1)) return [];
      const sorted = found.map((e, i) => ({ e, i })).sort((a, b) => a.e.start - b.e.start || a.i - b.i).map((x) => x.e);
      const out = [];
      for (const e of sorted) {
        if (durationSec && e.start >= durationSec) continue;
        const prev = out[out.length - 1];
        if (prev && prev.start === e.start) continue; // same start twice: keep the first line
        out.push({ start: e.start, artist: e.artist, title: e.title, label: chapterLabel(e) });
        if (out.length >= LIMITS.chapters) break;
      }
      return out.length >= 2 ? out : [];
    } catch (_) { return []; }
  }

  /** Index of the chapter playing at `sec` (the last one that started), or -1 before the first / no chapters. */
  function chapterAt(chapters, sec) {
    if (!Array.isArray(chapters) || !chapters.length || typeof sec !== "number" || !Number.isFinite(sec)) return -1;
    let lo = 0, hi = chapters.length - 1, ans = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (chapters[mid].start <= sec) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return ans;
  }
  function nextChapter(chapters, sec) {
    if (!Array.isArray(chapters)) return null;
    for (const c of chapters) if (c.start > sec + NEXT_STEP) return c;
    return null;
  }
  function prevChapter(chapters, sec) {
    const i = chapterAt(chapters, sec);
    if (i < 0) return null;
    if (sec - chapters[i].start > PREV_GRACE) return chapters[i];
    return i > 0 ? chapters[i - 1] : null;
  }

  /** The chapter part of the now-playing snapshot ({ i, n, start, artist, title }) re-validated, or null. */
  function sanitiseChapterInfo(c) {
    if (!c || typeof c !== "object") return null;
    const i = c.i, n = c.n, start = c.start;
    if (!Number.isSafeInteger(i) || !Number.isSafeInteger(n) || i < 0 || n < 1 || i >= n || n > LIMITS.chapters) return null;
    if (typeof start !== "number" || !Number.isFinite(start) || start < 0 || start > LIMITS.maxSec) return null;
    const artist = cleanText(c.artist, LIMITS.artist), title = cleanText(c.title, LIMITS.title);
    if (!artist && !title) return null;
    return { i, n, start, artist, title };
  }

  return { LIMITS, cleanText, chapterLabel, parseChapters, chapterAt, nextChapter, prevChapter, sanitiseChapterInfo };
}

const lib = factory();

/** Script the shell runs in the SoundCloud page at dom-ready: just the library (the data comes from the Cleaner's hook). */
function pageLibScript() {
  return "window.__tunelyChaptersLib = window.__tunelyChaptersLib || (" + factory.toString() + ")(); true;";
}

/** Tray tooltip for a validated now-playing snapshot: the sub-track first while a mix chapter is playing. */
function trayTooltip(snap) {
  if (!snap || !snap.title) return "BetterMusicMac";
  const base = snap.title + (snap.artist ? " — " + snap.artist : "");
  const c = lib.sanitiseChapterInfo(snap.chapter);
  return c ? lib.chapterLabel(c) + " (" + (c.i + 1) + "/" + c.n + ")\nin " + base : base;
}

module.exports = Object.assign({}, lib, { factory, pageLibScript, trayTooltip });
})();
