// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Crowd Pulse for creators: on a track the signed-in user uploaded (uploader id == current user id, both read from
// data the SoundCloud page already has; missing either = off), turn the comments the page already loaded into a
// creator view: where listeners react (Crowd Pulse peaks), where people ask for the track ID ("ID?" clusters with
// counts) and a one-line summary ("Most reactions at 12:34 · 23 ID requests").
// Only times, counts and fixed labels come out of here: comment text is never kept or returned.
// Listener drop-off is NOT computed: it needs SoundCloud's listener stats (official API), which the page does not
// load. The view says so (DROP_OFF_NOTE) instead of guessing it from comments.
// Pure functions; factory() uses nothing from outside its own body, so the shell can hand the page `(${factory})()`.

function factory() {
  const LIMITS = Object.freeze({
    gapMs: 20000, // two ID requests closer than this ask about the same moment
    maxSpanMs: 60000, // a cluster never covers more than a minute (a steady trickle must not chain into one)
    maxClusters: 8,
    maxReactions: 3,
    maxComments: 5000,
    introMs: 10000, // as in core/crowd-pulse.js: "pressed play" comments don't decide where the crowd reacts
  });
  const DROP_OFF_NOTE = "Drop-off: not available. It needs SoundCloud's listener stats (official API), which the page doesn't load.";

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const isId = (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
  const idOrZero = (v) => (isId(v) ? v : 0);

  /** Uploader id of a Cleaner track record ({ userId }) or an api-v2 track ({ user_id } / { user: { id } }). 0 = unknown. */
  function uploaderIdOf(t) {
    if (!t || typeof t !== "object") return 0;
    try {
      if (isId(t.userId)) return t.userId;
      if (isId(t.user_id)) return t.user_id;
      if (t.user && typeof t.user === "object" && isId(t.user.id)) return t.user.id;
    } catch (_) { /* hostile object */ }
    return 0;
  }

  /** The creator view is only for the uploader: both ids known, equal. Missing data = off. */
  const isOwnTrack = (uploaderId, meId) => isId(uploaderId) && isId(meId) && uploaderId === meId;

  const ID_RE = /(?:^|[^\p{L}\p{N}])(?:(?:track|tune|song)\s*id|id\s*\?|id\s*(?:pls|plz|please)|i\.d\.?\s*\?)|^\s*id\s*$|what(?:'|\u2019)?s?\s*(?:is\s*)?(?:this|the)\s*(?:track|song|tune)|(?:track|song)\s*name|anyone\s*know\s*(?:this|the)\s*(?:track|song)/u;
  /** Is this comment an ID request? Uses the kind recorded at collection time (core/crowd-pulse.js), else the body. */
  function isIdRequest(x) {
    if (typeof x.k === "string") return x.k === "id";
    let s = "";
    try { s = x.body == null ? "" : String(x.body).slice(0, 200).normalize("NFKC").toLowerCase(); } catch (_) { s = ""; }
    return !!s && ID_RE.test(s);
  }

  /** Well-formed ID-request times in [0, durationMs], deduped by id, sorted. */
  function idTimes(list, durationMs) {
    const out = [];
    if (!Array.isArray(list)) return out;
    const dur = isNum(durationMs) && durationMs > 0 ? durationMs : Infinity;
    const seen = new Set();
    for (const x of list) {
      if (out.length >= LIMITS.maxComments) break;
      try {
        if (!x || typeof x !== "object" || !isNum(x.t) || x.t < 0 || x.t > dur) continue;
        if (x.id != null) { if (seen.has(x.id)) continue; seen.add(x.id); }
        if (isIdRequest(x)) out.push(x.t);
      } catch (_) { /* hostile object: skip */ }
    }
    return out.sort((a, b) => a - b);
  }

  /** Number of ID requests among the loaded comments. */
  const idTotal = (list, durationMs) => idTimes(list, durationMs).length;

  /**
   * Group ID requests into moments: [{ t, from, to, count }], biggest first (ties: earlier first), capped.
   * t = the early side of the group (people ask a few seconds after the track they mean starts), like Crowd Pulse peaks.
   */
  function idClusters(list, durationMs) {
    const ts = idTimes(list, durationMs);
    const groups = [];
    let cur = null;
    for (const t of ts) {
      if (cur && t - cur.last <= LIMITS.gapMs && t - cur.from <= LIMITS.maxSpanMs) { cur.ts.push(t); cur.last = t; continue; }
      cur = { from: t, last: t, ts: [t] };
      groups.push(cur);
    }
    const out = groups.map((g) => ({ t: g.ts[Math.floor((g.ts.length - 1) * 0.25)], from: g.from, to: g.last, count: g.ts.length }));
    out.sort((a, b) => b.count - a.count || a.t - b.t);
    return out.slice(0, LIMITS.maxClusters);
  }

  const clock = (ms) => {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(r).padStart(2, "0");
  };

  /** Where the most reactions are: the Crowd Pulse peak with the most comments (ties: the denser one), else the busiest
   *  stretch (first comment in it), else null. Peak `score` alone is the sharpest spike, not the most reactions. */
  function topMoment(list, durationMs, analysis) {
    const peaks = analysis && Array.isArray(analysis.peaks) ? analysis.peaks : [];
    let best = null;
    const n = (v) => (isNum(v) ? v : 0);
    for (const p of peaks) if (p && isNum(p.t) && (!best || n(p.count) > n(best.count) || (n(p.count) === n(best.count) && n(p.score) > n(best.score)))) best = p;
    if (best) return best.t;
    const binMs = analysis && analysis.binMs > 0 ? analysis.binMs : Math.max(1000, Math.ceil(durationMs / 300));
    const counts = new Map(), first = new Map();
    const intro = durationMs > LIMITS.introMs * 3 ? LIMITS.introMs : 0;
    let any = false;
    for (const pass of [intro, 0]) {
      for (const x of Array.isArray(list) ? list : []) {
        if (!x || !isNum(x.t) || x.t < pass || x.t > durationMs) continue;
        const b = Math.floor(x.t / binMs);
        counts.set(b, (counts.get(b) || 0) + 1);
        if (!first.has(b) || x.t < first.get(b)) first.set(b, x.t);
        any = true;
      }
      if (any) break;
    }
    let bb = -1, bc = 0;
    for (const [b, n] of counts) if (n > bc || (n === bc && b < bb)) { bb = b; bc = n; }
    return bb >= 0 ? first.get(bb) : null;
  }

  /**
   * The creator view for the page's track, or null when it is not the signed-in user's own upload.
   * info: { id, durationMs, uploaderId }, meId: the signed-in user's id (0/undefined when signed out),
   * comments: [{ id, t, k }] (core/crowd-pulse.js records), analysis: core/crowd-pulse.js analyse() result.
   * -> { trackId, durationMs, summary, topT, idRequests, clusters, reactions, used, dropOff: null }
   */
  function creatorFor(info, meId, comments, analysis) {
    if (!info || typeof info !== "object" || !isNum(info.durationMs) || !(info.durationMs > 0)) return null;
    if (!isOwnTrack(idOrZero(info.uploaderId), idOrZero(meId))) return null;
    const dur = info.durationMs;
    const list = Array.isArray(comments) ? comments : [];
    const ids = idTotal(list, dur);
    const clusters = idClusters(list, dur);
    const a = analysis && typeof analysis === "object" ? analysis : null;
    const used = a && isNum(a.used) ? a.used : list.length;
    const reactions = (a && Array.isArray(a.peaks) ? a.peaks : []).slice(0, LIMITS.maxReactions)
      .filter((p) => p && isNum(p.t)).map((p) => ({ t: p.t, kind: String(p.kind || "hype"), label: p.kind === "id" && p.label ? String(p.label) : "Peak", count: p.count | 0 }));
    const topT = used > 0 ? topMoment(list, dur, a) : null;
    const req = ids + " ID request" + (ids === 1 ? "" : "s");
    const summary = topT == null ? (ids ? req : "No comments loaded yet") : "Most reactions at " + clock(topT) + " \u00b7 " + req;
    return { trackId: info.id, durationMs: dur, summary, topT, idRequests: ids, clusters, reactions, used, dropOff: null };
  }

  return { LIMITS, DROP_OFF_NOTE, uploaderIdOf, isOwnTrack, isIdRequest, idTotal, idClusters, clock, topMoment, creatorFor };
}

const lib = factory();

/** Script the shell runs in the SoundCloud page at dom-ready (before plugins/crowd-pulse.js). */
function pageLibScript() {
  return "window.__tunelyCreatorLib = window.__tunelyCreatorLib || (" + factory.toString() + ")(); true;";
}

module.exports = Object.assign({}, lib, { factory, pageLibScript });
})();
