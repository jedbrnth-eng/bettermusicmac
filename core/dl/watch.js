// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Watch-folders: poll a subscribed SoundCloud page and download what is new. The diff is pure
// (seen-URLs vs fetched-URLs) and the timer + network live in the main-process engine, so the
// interesting logic — what counts as new, in what order — is testable without any I/O.

/** Diff a fetched track list against the seen set. Oldest-first output so downloads land in release order.
 *  @param seen Set<string> canonical URLs already handled (mutated: new hits are added)
 *  @param tracks [{ url, title }] as returned by the provider
 *  @returns [{ url, title }] new entries, oldest first, already-present ones skipped. */
function diff(seen, tracks) {
  if (!Array.isArray(tracks)) return [];
  const out = [];
  for (const t of tracks) {
    if (!t || typeof t.url !== "string") continue;
    if (seen.has(t.url)) continue;
    seen.add(t.url);
    out.push({ url: t.url, title: String(t.title || "").slice(0, 300) });
  }
  return out.reverse(); // feeds arrive newest-first; reverse = oldest-first
}

/** Bootstrap rule: the first poll of a watch records everything silently (no back-catalogue flood). */
function bootstrap(seen, tracks) {
  const n = diff(seen, tracks).length; // diff mutates seen; we just discard the result
  return n;
}

module.exports = { diff, bootstrap };
