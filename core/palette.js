// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Command palette (Cmd+K): a tiny pure ranker over a fixed action list. The shell owns the registry
// (labels + run fns); this owns the matching so the behaviour is testable.

/** filter(actions, "dn cur") -> actions whose keywords fuzzy-match every word in q, score-sorted.
 *  action: { id, label, keywords? } . Words match at the start of any keyword or label word. */
function filter(actions, q) {
  const words = String(q == null ? "" : q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return (Array.isArray(actions) ? actions : []).slice(0, 12);
  const out = [];
  for (const a of Array.isArray(actions) ? actions : []) {
    if (!a || typeof a.label !== "string") continue;
    const hay = [a.label, a.keywords || ""].join(" ").toLowerCase().split(/\s+/);
    let score = 0;
    let ok = true;
    for (const w of words) {
      const hit = hay.some((h) => h.startsWith(w));
      if (!hit) { ok = false; break; }
      if (a.label.toLowerCase().startsWith(w)) score += 2; else score += 1;
    }
    if (ok) out.push({ a, score });
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, 12).map((x) => x.a);
}

module.exports = { filter };
