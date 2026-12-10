// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Preferences shows one summary sentence per setting; the rest of its description sits behind a "Details" disclosure
// (app/lib/js/ui.js foldDescriptions). This is the text part: where the summary ends. No DOM.

const collapse = (text) => String(text === null || text === undefined ? "" : text).replace(/\s+/g, " ").trim();
// A state, not a summary: when a description opens with it, the sentence after it is shown too.
const STATE = /^(Off|On) by default\.$/;

/** Index just past the end of the first sentence that starts at `from`, or -1 when no sentence ends before the text does. */
function sentenceEnd(s, from) {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === "." || c === "!" || c === "?")) {
      // a sentence ends at a stop that is followed by a space and then a capital, a digit or an opening quote / bracket;
      // "e.g. a", "1.5", "soundcloud.com" and a stop inside brackets do not end one
      if (s[i + 1] === " " && /[A-Z0-9"“‘(]/.test(s[i + 2] || "")) return i + 1;
    }
  }
  return -1;
}

/**
 * { summary, at }: the summary sentence of a description, and the index (in the whitespace-collapsed text) where the
 * rest begins; at = -1 when there is nothing after the summary, so no disclosure is needed.
 */
function splitSummary(text) {
  const s = collapse(text);
  let end = sentenceEnd(s, 0);
  if (end !== -1 && STATE.test(s.slice(0, end))) end = sentenceEnd(s, end + 1);
  if (end === -1) return { summary: s, at: -1 };
  return { summary: s.slice(0, end), at: end };
}

/**
 * Where index `at` of the collapsed text falls in the raw text it was collapsed from, given as the list of text
 * chunks in document order: { chunk, offset }, or null when it is past the end. Whitespace is counted the way
 * collapse() counts it (runs are one space, leading whitespace is nothing), across chunk borders.
 */
function locate(chunks, at) {
  let count = 0, pendingSpace = false, started = false;
  for (let c = 0; c < chunks.length; c++) {
    const raw = String(chunks[c]);
    for (let i = 0; i < raw.length; i++) {
      if (/\s/.test(raw[i])) { if (started) pendingSpace = true; continue; }
      if (pendingSpace) { count++; pendingSpace = false; }
      if (count >= at) return { chunk: c, offset: i };
      started = true;
      count++;
    }
  }
  return null;
}

module.exports = { splitSummary, locate, collapse };
})();
