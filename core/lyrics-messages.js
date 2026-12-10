// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// The "Messages" lyrics style, the pure half: the style setting, a synced text turned into a message thread (one
// bubble per sung line, sides alternating), when each word lights up, what is on screen at a given time and how the
// renderer gets from one frame to the next. No DOM, no network, no storage, no timers: app/lib/js/lyrics-messages.js
// draws it.
//
// Word timing: LRCLIB (the app's only lyrics source) times LINES, not words. Unless a line carries enhanced-LRC word
// stamps ("<mm:ss.xx>word"), the word times here are ESTIMATED: the line's window (until the next line, capped) is
// spread over its words by their letter count. Every estimated word carries `estimated: true` and the UI copy never
// calls this "word-synced".

const STYLES = Object.freeze(["classic", "messages"]);
const DEFAULT_STYLE = "classic";
const SETTING_KEY = "lyricsstyle"; // app/lib/js/settings.js: settings.lyricsstyle, stored as "settings.lyricsstyle"

const VISIBLE = 5;          // bubbles kept on screen; older ones scroll away
const MAX_WORDS = 120;      // per bubble
const MAX_TEXT = 500;       // characters per bubble (core/lyrics.js viewOf caps lines at 500 too)
const MAX_LINE_SEC = 8;     // ESTIMATED window cap: a line never takes longer than this to light up
const BASE_SEC = 1.5;       // ESTIMATED window cap = BASE_SEC + PER_WORD_SEC per word (then MAX_LINE_SEC)
const PER_WORD_SEC = 0.6;
const FILL = 0.85;          // ESTIMATED: the words fill this share of the window, the rest is the line's tail
const INTRO_MIN_SEC = 1.5;  // an intro shorter than this gets no typing indicator
const GAP_MIN_SEC = 6;      // silence between a bubble's end and the next line that counts as an instrumental pause
const TYPING_AFTER_SEC = 1; // the typing indicator appears this long after the singing stopped...
const TYPING_BEFORE_SEC = 0.6; // ...and goes this long before the next bubble arrives

const fin = (v) => typeof v === "number" && Number.isFinite(v);

// ---- the setting ---------------------------------------------------------------------------------------------------
function sanitiseStyle(v) { return typeof v === "string" && STYLES.includes(v) ? v : DEFAULT_STYLE; }
/** The shell's flat settings object (app/lib/js/settings.js keys) -> "classic" | "messages". */
function styleFromSettings(s) { return sanitiseStyle(s && typeof s === "object" ? s[SETTING_KEY] : undefined); }

// ---- words ---------------------------------------------------------------------------------------------------------
function splitWords(text) {
  if (typeof text !== "string") return [];
  return text.slice(0, MAX_TEXT).split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
}
/** How long a word is sung, roughly: its letters and digits (punctuation is silent) plus one for the gap after it. */
const weightOf = (w) => (String(w).match(/[\p{L}\p{N}]/gu) || []).length + 1;

/**
 * ESTIMATED word timing: spread [start, end] over the words, weighted by letter count.
 * -> [{ w, start, end, estimated: true }], contiguous, never past `end`.
 */
function estimateWordTimes(words, start, end) {
  const list = Array.isArray(words) ? words : [];
  if (!list.length) return [];
  const s = fin(start) ? start : 0;
  const span = Math.max(0, fin(end) ? end - s : 0);
  const weights = list.map(weightOf);
  const total = weights.reduce((a, b) => a + b, 0);
  let at = s;
  return list.map((w, i) => {
    const d = span * (weights[i] / total);
    const out = { w, start: at, end: i === list.length - 1 ? s + span : at + d, estimated: true };
    at += d;
    return out;
  });
}

const STAMP = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
/**
 * Enhanced-LRC word stamps ("<00:12.50>gonna") are REAL word timings. -> { text, words: [{ w, t }] } with t in seconds
 * (null for a word before the first stamp), or null when the line has no stamps.
 */
function parseWordStamps(text) {
  if (typeof text !== "string" || !text) return null;
  const src = text.slice(0, MAX_TEXT * 4);
  STAMP.lastIndex = 0;
  if (!STAMP.test(src)) return null;
  STAMP.lastIndex = 0;
  const words = [];
  let last = 0, t = null, m;
  const take = (seg, time) => { splitWords(seg).forEach((w, i) => words.push({ w, t: i === 0 ? time : null })); };
  while ((m = STAMP.exec(src))) {
    take(src.slice(last, m.index), t);
    t = Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number("0." + m[3]) : 0);
    last = m.index + m[0].length;
  }
  take(src.slice(last), t);
  const capped = words.slice(0, MAX_WORDS);
  return { text: capped.map((x) => x.w).join(" "), words: capped };
}

/** Real stamps where a word has one; the words in between share their neighbours' span (ESTIMATED). */
function stampedWordTimes(words, start, end) {
  const out = new Array(words.length);
  let i = 0;
  while (i < words.length) {
    if (fin(words[i].t)) { out[i] = { w: words[i].w, start: words[i].t, end: 0, estimated: false }; i++; continue; }
    let j = i;
    while (j < words.length && !fin(words[j].t)) j++;
    const from = i === 0 ? start : out[i - 1].start; // an unstamped run shares the stamped word before it
    const to = j < words.length ? words[j].t : end;
    const run = estimateWordTimes(words.slice(i, j).map((x) => x.w), i === 0 ? from : Math.min(to, from + (to - from) / 2), Math.max(from, to));
    for (let k = 0; k < run.length; k++) out[i + k] = run[k];
    i = j;
  }
  for (let k = 0; k < out.length; k++) {
    if (out[k].estimated) continue;
    const next = k + 1 < out.length ? out[k + 1].start : end;
    out[k].end = Math.max(out[k].start, next);
  }
  return out;
}

// ---- the thread ----------------------------------------------------------------------------------------------------
/**
 * Synced lines ({ time, text }, as core/lyrics.js viewOf gives them) -> the message thread.
 * -> { bubbles: [{ line, time, end, text, side: "in" | "out", words: [{ w, start, end, estimated }] }], estimated }
 * Blank lines are not bubbles; they end the bubble before them (the singing stopped there).
 */
function buildThread(lines) {
  const src = Array.isArray(lines) ? lines : [];
  const timed = [];
  for (let i = 0; i < src.length; i++) {
    const l = src[i];
    if (l && fin(l.time)) timed.push({ line: i, time: l.time, raw: typeof l.text === "string" ? l.text : "" });
  }
  const bubbles = [];
  let estimated = false;
  for (let k = 0; k < timed.length; k++) {
    const cur = timed[k];
    const stamped = parseWordStamps(cur.raw);
    const words = stamped ? stamped.words : splitWords(cur.raw).map((w) => ({ w, t: null }));
    if (!words.length) continue;
    let next = null;
    for (let j = k + 1; j < timed.length; j++) if (timed[j].time > cur.time) { next = timed[j].time; break; }
    const cap = Math.min(MAX_LINE_SEC, BASE_SEC + PER_WORD_SEC * words.length);
    const lastStamp = stamped ? Math.max(cur.time, ...words.filter((x) => fin(x.t)).map((x) => x.t)) : cur.time;
    const end = Math.max(lastStamp, cur.time + Math.min(next == null ? cap : next - cur.time, cap));
    const timesOut = stamped
      ? stampedWordTimes(words, cur.time, end)
      : estimateWordTimes(words.map((x) => x.w), cur.time, cur.time + (end - cur.time) * FILL); // ESTIMATED
    if (timesOut.some((x) => x.estimated)) estimated = true;
    bubbles.push({ line: cur.line, time: cur.time, end, text: words.map((x) => x.w).join(" "), side: bubbles.length % 2 === 0 ? "in" : "out", words: timesOut });
  }
  return { bubbles, estimated };
}

/**
 * What the thread shows at `seconds` with the track's offset (positive = lyrics earlier, as core/lyrics.js lineAt).
 * -> { bubble, line, lit, from, typing: null | { side } }
 *   bubble: index of the newest bubble on screen (-1 = none yet), line: its index in view.lines (-1),
 *   lit: words of that bubble lit so far, from: the oldest bubble still on screen,
 *   typing: an instrumental gap (intro, or a long pause after the singing stopped), shown on the next bubble's side.
 */
function stateAt(thread, seconds, offset) {
  const bubbles = thread && Array.isArray(thread.bubbles) ? thread.bubbles : [];
  const none = { bubble: -1, line: -1, lit: 0, from: 0, typing: null };
  if (!fin(seconds) || !bubbles.length) return none;
  const t = seconds + (fin(Number(offset)) ? Number(offset) : 0);
  let lo = 0, hi = bubbles.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bubbles[mid].time <= t) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const next = bubbles[k + 1] || null;
  if (k < 0) {
    const intro = next.time >= INTRO_MIN_SEC && next.time - t > TYPING_BEFORE_SEC;
    return Object.assign({}, none, { typing: intro ? { side: next.side } : null });
  }
  const b = bubbles[k];
  let lit = 0;
  while (lit < b.words.length && b.words[lit].start <= t) lit++;
  if (lit === 0) lit = 1; // the bubble arrives with its first word
  const pause = !!next && next.time - b.end >= GAP_MIN_SEC && t >= b.end + TYPING_AFTER_SEC && next.time - t > TYPING_BEFORE_SEC;
  return { bubble: k, line: b.line, lit, from: Math.max(0, k - VISIBLE + 1), typing: pause ? { side: next.side } : null };
}

/**
 * From the frame on screen to the next: "advance" (one new bubble: animate it in), "rebuild" (first frame or a seek:
 * redraw the window at once, no replay), "words" (same bubble, other words lit or the typing indicator changed), "none".
 */
function planUpdate(prev, next) {
  if (!prev || !next) return "rebuild";
  if (next.bubble === prev.bubble) {
    const ty = (s) => (s.typing ? s.typing.side : "");
    return next.lit !== prev.lit || ty(next) !== ty(prev) ? "words" : "none";
  }
  return next.bubble === prev.bubble + 1 ? "advance" : "rebuild";
}

/** The playback clock wobbles a little between the page's pushes: ignore a step back under 0.35 s, take a real seek. */
function steadyTime(prevShown, raw) {
  if (!fin(raw)) return fin(prevShown) ? prevShown : 0;
  if (fin(prevShown) && raw < prevShown && prevShown - raw < 0.35) return prevShown;
  return raw;
}

module.exports = {
  STYLES, DEFAULT_STYLE, SETTING_KEY, VISIBLE, MAX_WORDS, MAX_LINE_SEC, GAP_MIN_SEC,
  sanitiseStyle, styleFromSettings, splitWords, estimateWordTimes, parseWordStamps, buildThread, stateAt, planUpdate, steadyTime,
};
})();
