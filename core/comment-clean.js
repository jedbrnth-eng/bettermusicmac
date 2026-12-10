// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Comment bubbles: turns one untrusted SoundCloud comment body into a short, safe line of text for Rave mode, or ""
// (drop it). Pure; factory() uses nothing from outside its own body, so the shell can hand the SoundCloud page
// `(${factory})()` (the same source the tests run). The result is only ever set with textContent.
//  - stripped: links (with or without a scheme), e-mail addresses, @handles (people are never named), control and
//    bidi-override characters, zero-width characters (the emoji joiner stays between emoji), stacked combining marks
//    (zalgo), soft hyphens and tag characters
//  - whitespace collapsed, runs of one character (or a short sequence) capped at 3, ~80 characters max
//  - dropped: empty, punctuation-only, a single letter or digit (an emoji alone is a fine reaction and is kept)

function factory() {
  const LIMITS = Object.freeze({ maxChars: 80, maxInput: 2000, maxRepeat: 3 });

  const URL_RE = /(?:\b[a-z][a-z0-9+.-]{1,15}:\/\/|\bwww\.)\S*/giu;
  // bare domains ("evil.example/x", "discord.gg/abc"): a dotted name ending in a known TLD, optional path
  const DOMAIN_RE = /\b(?:[\p{L}\p{N}-]+\.)+(?:com|net|org|io|co|me|ly|gg|tv|be|fm|app|xyz|info|biz|link|to|ru|de|uk|us|example|live|site|online|shop|club|top|page|dev|ai|cc|ws|nl|fr|es|it|pl|br|jp|in|eu)\b(?:\/\S*)?/giu;
  const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
  const HANDLE_RE = /@[\p{L}\p{N}_.-]+:?/gu;
  // C0/C1 controls, bidi embeddings/overrides/isolates/marks, zero-width space/non-joiner, word joiner, BOM, Mongolian
  // vowel separator, soft hyphen, invisible operators, interlinear annotations, tag characters
  const INVISIBLE_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;
  // the zero-width joiner is kept only between emoji (family / profession sequences)
  const LONE_ZWJ_RE = /(?<![\p{Extended_Pictographic}\uFE0F\u{1F3FB}-\u{1F3FF}])\u200D|\u200D(?!\p{Extended_Pictographic})/gu;
  const ZALGO_RE = /(\p{M}{2})\p{M}+/gu;
  const SPACE_RE = /[\s\u2028\u2029\p{Zs}]+/gu;
  const MEANING_RE = /[\p{L}\p{N}]/gu;
  const EMOJI_RE = /\p{Extended_Pictographic}/u;

  const safeStr = (v) => (typeof v === "string" ? v : ""); // api-v2 bodies are strings; anything else is junk

  /** Grapheme clusters when the engine has Intl.Segmenter (Chromium, Node), code points otherwise. */
  function graphemes(s) {
    try {
      if (typeof Intl === "object" && Intl && typeof Intl.Segmenter === "function") {
        const out = [];
        for (const g of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)) out.push(g.segment);
        return out;
      }
    } catch (_) { /* fall through */ }
    return Array.from(s);
  }

  function capRepeats(s) {
    const g = graphemes(s), out = [];
    // one grapheme repeated: keep 3
    for (let i = 0; i < g.length; i++) {
      const n = out.length;
      if (n >= LIMITS.maxRepeat && out.slice(n - LIMITS.maxRepeat).every((x) => x === g[i])) continue;
      out.push(g[i]);
    }
    // a short sequence repeated ("lol lol lol lol", "🔥💯🔥💯🔥💯🔥💯"): keep 3 copies
    let t = out.join("");
    for (let k = 0; k < 3; k++) t = t.replace(/(.{2,12}?)\1{3,}/gsu, "$1$1$1");
    return t;
  }

  /** One comment body -> cleaned text ("" = do not show). */
  function cleanComment(body) {
    let s = safeStr(body);
    if (!s) return "";
    if (s.length > LIMITS.maxInput) s = s.slice(0, LIMITS.maxInput);
    try { s = s.normalize("NFC"); } catch (_) { /* lone surrogates: keep as is, stripped below */ }
    s = s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, ""); // lone surrogates
    s = s.replace(INVISIBLE_RE, "").replace(LONE_ZWJ_RE, "");
    s = s.replace(URL_RE, " ").replace(EMAIL_RE, " ").replace(DOMAIN_RE, " ").replace(HANDLE_RE, " ");
    s = s.replace(ZALGO_RE, "$1");
    s = s.replace(SPACE_RE, " ").trim();
    s = s.replace(/^[\s:,;.\-\u2013\u2014|>]+/u, "").trim(); // what a removed "@name:" reply prefix leaves behind
    if (!s) return "";
    s = capRepeats(s);
    const meaning = (s.match(MEANING_RE) || []).length;
    if (!EMOJI_RE.test(s) && meaning < 2) return ""; // punctuation-only, "a", "1", "."
    const g = graphemes(s);
    if (g.length > LIMITS.maxChars) s = g.slice(0, LIMITS.maxChars - 1).join("").replace(/\s+\S*$/u, (m) => (m.length < 16 ? "" : m)).trimEnd() + "\u2026";
    return s;
  }

  return { LIMITS, cleanComment };
}

const lib = factory();

/** Script for the SoundCloud page: the cleaner + the bubbles flag (the comment collector hook reads both per response). */
function pageScript(on) {
  if (on !== true) {
    // off: stop keeping text, and forget any text already kept
    return "window.__tunelyBubblesOn = false; try { if (window.__tunelyPulseLib && window.__tunelyPulseDb) window.__tunelyPulseLib.dropText(window.__tunelyPulseDb); } catch (_) {} true;";
  }
  return "window.__tunelyCommentClean = window.__tunelyCommentClean || (" + factory.toString() + ")();\n" +
    "window.__tunelyBubblesOn = true; true;";
}

module.exports = Object.assign({}, lib, { factory, pageScript });
})();
