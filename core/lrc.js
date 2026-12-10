// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// LRC (synced lyrics) parsing + HTML escaping. The lyrics view's own rules (query cleaning, active line, offsets)
// are in core/lyrics.js.

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// parseLrc's [offset:], control-character cleaning and leading-stamps-only reading are ported from BetterSoundCloud
// src/shared/lyrics.ts (MIT, upstream commit cc4f029).
const MAX_LRC = 200000; // characters read; the longest real lyrics are ~20k
const MAX_LINE = 500;
/** One leading `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]` or `[mm:ss.xxx]` (and the `:` variant some files use). */
const LEAD = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
/** Stray stamps inside a line, `[01:02.03]`, and enhanced-LRC word stamps, `<01:02.03>`: never shown as words. */
const INLINE = /[[<]\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?[\]>]/g;
const OFFSET = /^\s*\[offset:\s*([+-]?\d{1,7})\s*\]\s*$/i;

/** Control characters out, whitespace collapsed, capped. Lyric text only ever reaches a view as text. */
function cleanLine(text) {
  return String(text).replace(INLINE, " ").replace(/\p{Cc}/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_LINE);
}
/** Leading stamps of a raw line -> { stamps: [seconds], rest } (no stamps: empty list). */
function leadingStamps(raw) {
  const stamps = [];
  let rest = String(raw).trim();
  for (let m = LEAD.exec(rest); m; m = LEAD.exec(rest)) {
    stamps.push(Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number("0." + m[3]) : 0));
    rest = rest.slice(m[0].length);
  }
  return { stamps, rest };
}

/**
 * "[01:23.45] text" lines -> [{ time: seconds, text }], earliest first. A line may carry several stamps (a chorus
 * written once): each becomes a line. Lines without a leading stamp (metadata like [ar:...]) are skipped, and
 * [offset:±ms] is applied (positive = the lyrics come earlier, as the LRC format says). A stamp with no words is
 * kept, with text "", as an instrumental break.
 */
function parseLrc(lrc) {
  const out = [];
  let offset = 0;
  for (const raw of String(lrc || "").slice(0, MAX_LRC).split(/\r?\n/)) {
    const o = OFFSET.exec(raw);
    if (o) { offset = Number(o[1]) / 1000; continue; }
    const { stamps, rest } = leadingStamps(raw);
    if (!stamps.length) continue;
    const text = cleanLine(rest);
    for (const t of stamps) out.push({ time: t, text });
  }
  return out
    .map((l) => ({ time: Math.max(0, Math.round((l.time - offset) * 1000) / 1000), text: l.text }))
    .sort((a, b) => a.time - b.time);
}

/** Timed lyrics read as plain text, in file order (for timing that belongs to another edit of the track). */
function stripTimestamps(lrc) {
  const out = [];
  for (const raw of String(lrc || "").slice(0, MAX_LRC).split(/\r?\n/)) {
    const { stamps, rest } = leadingStamps(raw);
    if (!stamps.length && /^\s*\[[a-z#][^\]]*\]\s*$/i.test(raw)) continue; // [ar:...], [offset:...]: not words
    out.push(cleanLine(rest));
  }
  while (out.length && out[0] === "") out.shift();
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

module.exports = { escapeHtml, parseLrc, stripTimestamps, cleanLine };
})();
