// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Lyrics over Rave mode (the "stage"), the pure half. With the visualizer open the lyrics view is not a sheet with a
// list: it shows the line being sung, large and low on screen, the next line smaller under it, and nothing else, the
// way RAVE LIVE draws lyrics over its visuals. This file decides what is on the stage at a given time and how the
// renderer gets from one frame to the next. No DOM, no network, no storage, no timers: app/lib/js/lyrics-stage.js draws.
//
// Input is the thread core/lyrics-messages.js buildThread() makes from the synced lines: one entry per sung line with
// its words and their times. Word timing is ESTIMATED there unless a line carries word stamps; nothing here changes that.

const PREVIEW_SEC = 5;     // after a break, the coming line is announced this long before it starts
const LINGER_SEC = 3;      // a line with a break after it stays this long after its last word, then the stage is empty
const FOLLOW_GAP_SEC = 6;  // the next line "follows" when it starts within this long of the current line's end
const MAX_ROWS = 2;        // the current line wraps to at most this many rows (app/lib/css/lyrics-stage.css)
const OUT_MS = 140;        // the old line fades out for this long before the new one comes in
// Line height as a share of the window height, per lyrics size setting (core/lyrics.js SIZES). RAVE LIVE uses 4.2%,
// 5.6% and 7.4% for its three sizes with the next line at 0.55 of that; "xl" continues the series.
const SIZE_VH = Object.freeze({ s: 4.2, m: 5.6, l: 7.4, xl: 9 });
const NEXT_SCALE = 0.55;

const fin = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * What the stage shows at `seconds` with the track's offset (positive = lyrics earlier, as core/lyrics.js lineAt).
 * -> { cur, next, lit, now }
 *   cur:  index (in thread.bubbles) of the line on stage, -1 = none (intro, instrumental break, after the last line)
 *   next: index of the line shown under it, -1 = none
 *   lit:  words of `cur` that have started
 *   now:  the word being sung right now, -1 = none (between words, or the line is fully sung)
 */
function stageAt(thread, seconds, offset) {
  const bubbles = thread && Array.isArray(thread.bubbles) ? thread.bubbles : [];
  const out = { cur: -1, next: -1, lit: 0, now: -1 };
  if (!fin(seconds) || !bubbles.length) return out;
  const off = Number(offset);
  const t = seconds + (fin(off) ? off : 0);
  let lo = 0, hi = bubbles.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bubbles[mid].time <= t) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  const coming = bubbles[k + 1] || null;
  let follows = false;
  if (k >= 0) {
    const b = bubbles[k];
    follows = !!coming && coming.time - b.end < FOLLOW_GAP_SEC;
    if (follows || t < b.end + LINGER_SEC) {
      out.cur = k;
      const words = Array.isArray(b.words) ? b.words : [];
      for (let i = 0; i < words.length; i++) {
        if (!(words[i].start <= t)) break;
        out.lit = i + 1;
        if (t < words[i].end) out.now = i;
      }
    }
  }
  if (coming && ((out.cur >= 0 && follows) || coming.time - t <= PREVIEW_SEC)) out.next = k + 1;
  return out;
}

/**
 * From the frame on screen to the next: "swap" (another line: the old one goes out, then the new one comes in),
 * "next" (same line, the one under it changed), "words" (same lines, other words lit), "none".
 */
function planStage(prev, next) {
  if (!prev || !next || prev.cur !== next.cur) return "swap";
  if (prev.next !== next.next) return "next";
  return prev.lit !== next.lit || prev.now !== next.now ? "words" : "none";
}

module.exports = { PREVIEW_SEC, LINGER_SEC, FOLLOW_GAP_SEC, MAX_ROWS, OUT_MS, SIZE_VH, NEXT_SCALE, stageAt, planStage };
})();
