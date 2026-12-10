// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Comment analysis + read-only collector behind "Crowd Pulse for creators" and Rave mode's comment bubbles (the
// listener-facing heat ribbon, DROP / HYPE badges and drop countdown were removed). Bins the timed comments the SoundCloud page ALREADY
// loaded (no requests of our own) over the track's duration, smooths them, and picks the top peaks with a label
// (DROP, "ID? ×N" where people ask what a track is, or HYPE). Pure functions; factory() uses nothing from outside its
// own body, so the shell can hand the page `(${factory})()` (the same source the tests run).
// Comment bodies are untrusted page data: they are matched against keywords as they arrive and only the result (a
// kind: "id" | "drop" | "") is kept. A display text (core/comment-clean.js, for Rave mode's comment bubbles) is kept
// ONLY while the bubbles setting is on (the hook gets a cleaner); with it off, no comment text is kept at all.

function factory() {
  const LIMITS = Object.freeze({
    maxBins: 300, // ribbon resolution cap (a 2 h mix -> 24 s bins)
    minBinMs: 1000,
    maxComments: 5000, // per track
    maxTracks: 30, // tracks whose comments are kept in one document
    maxBodyLen: 200, // read for the keyword match, then dropped
    maxTextLen: 120, // a kept bubble text (core/comment-clean.js caps at ~80 characters)
    peaks: 3,
    minPeakComments: 3, // one or two people are not a crowd
    prominence: 1.5, // a peak must stand this far above the track's average
    labelShare: 0.2, // >= 20% of the comments around a peak must agree for DROP / ID
    // People comment the moment they press play (17 of 202 loaded comments in the first 10 s of a real 46 min mix):
    // the intro is drawn, but never a peak and never what the colour scale is set by.
    introMs: 10000,
  });

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const isId = (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
  const safeStr = (v) => { try { return v == null ? "" : String(v); } catch (_) { return ""; } };

  const KINDS = new Set(["id", "drop", ""]);
  /** A comment's kind: the one recorded at collection time, else classified from a body (tests, old callers). */
  const kindOf = (x) => (typeof x.k === "string" && KINDS.has(x.k) ? x.k : classifyComment(safeStr(x.body).slice(0, LIMITS.maxBodyLen)));
  /** Comment list -> only well-formed { id, t, k } within [0, durationMs]; duplicates (by id) and junk dropped. */
  function sanitizeComments(list, durationMs) {
    const out = [];
    if (!Array.isArray(list) || !isNum(durationMs) || durationMs <= 0) return out;
    const seen = new Set();
    for (const x of list) {
      if (out.length >= LIMITS.maxComments) break;
      try {
        if (!x || typeof x !== "object") continue;
        const t = x.t;
        if (!isNum(t) || t < 0 || t > durationMs) continue;
        const id = x.id;
        if (id != null) { if (seen.has(id)) continue; seen.add(id); }
        out.push({ id, t, k: kindOf(x) });
      } catch (_) { /* hostile object: skip */ }
    }
    return out;
  }

  const binMsFor = (durationMs) => Math.max(LIMITS.minBinMs, Math.ceil(durationMs / LIMITS.maxBins));
  /** Two peaks closer than this are one moment. */
  const minSeparationMs = (durationMs) => Math.max(20000, Math.round((Number(durationMs) || 0) * 0.06));

  /** Comment counts per time bin. */
  function density(comments, durationMs, binMs) {
    const n = Math.max(1, Math.ceil(durationMs / binMs));
    const bins = new Array(n).fill(0);
    for (const c of comments) bins[Math.min(n - 1, Math.floor(c.t / binMs))]++;
    return bins;
  }

  /** Triangular moving average (radius in bins). Pure; same length. */
  function smooth(arr, radius) {
    const r = Math.max(0, Math.floor(radius) || 0);
    const out = new Array(arr.length).fill(0);
    for (let i = 0; i < arr.length; i++) {
      let s = 0, w = 0;
      for (let k = -r; k <= r; k++) {
        const j = i + k;
        if (j < 0 || j >= arr.length) continue;
        const wk = r + 1 - Math.abs(k);
        s += arr[j] * wk; w += wk;
      }
      out[i] = w ? s / w : 0;
    }
    return out;
  }

  /** Scale to 0..1 by the maximum (all zero stays zero). */
  function normalise(arr) {
    let m = 0;
    for (const v of arr) if (v > m) m = v;
    return arr.map((v) => (m > 0 ? v / m : 0));
  }

  const ID_RE = /(?:^|[^\p{L}\p{N}])(?:(?:track|tune|song)\s*id|id\s*\?|id\s*(?:pls|plz|please)|i\.d\.?\s*\?)|^\s*id\s*$|what(?:'|\u2019)?s?\s*(?:is\s*)?(?:this|the)\s*(?:track|song|tune)|(?:track|song)\s*name|anyone\s*know\s*(?:this|the)\s*(?:track|song)/u;
  const DROP_RE = /\u{1F525}|\u{1F4A5}|\u{1F680}|\u{1F92F}|(?:^|[^\p{L}])(?:drop|tu+n+e+|banger|fire|goosebumps|chills)(?![\p{L}])/u;

  /** One comment -> "id" | "drop" | "" (an ID request wins over "tune"). */
  function classifyComment(body) {
    const s = safeStr(body).normalize("NFKC").toLowerCase();
    if (!s) return "";
    if (ID_RE.test(s)) return "id";
    if (DROP_RE.test(s)) return "drop";
    return "";
  }

  /** Bodies around one peak -> { kind, label }. The label is built from fixed words and a number only. */
  function labelPeak(bodies) { return labelKinds((Array.isArray(bodies) ? bodies : []).map(classifyComment)); }
  /** Kinds ("id" | "drop" | "") around one peak -> { kind, label }. */
  function labelKinds(kinds) {
    let id = 0, drop = 0;
    const list = Array.isArray(kinds) ? kinds : [];
    for (const k of list) { if (k === "id") id++; else if (k === "drop") drop++; }
    const need = Math.max(2, list.length * LIMITS.labelShare);
    if (id >= need && id > drop) return { kind: "id", label: "ID? \u00d7" + id };
    if (drop >= need) return { kind: "drop", label: "DROP" };
    if (id >= need) return { kind: "id", label: "ID? \u00d7" + id };
    return { kind: "hype", label: "HYPE" };
  }

  /**
   * comments [{ id, t (ms), body }] + duration (ms) ->
   * { bins: 0..1 heat per bin, binMs, durationMs, peaks: [{ t, score, count, kind, label }] (time order), used, ignored }
   */
  function analyse(list, durationMs) {
    const dur = isNum(durationMs) && durationMs > 0 ? durationMs : 0;
    const total = Array.isArray(list) ? list.length : 0;
    if (!dur) return { bins: [], binMs: 0, durationMs: 0, peaks: [], used: 0, ignored: total };
    const comments = sanitizeComments(list, dur).sort((a, b) => a.t - b.t);
    const binMs = binMsFor(dur);
    const raw = density(comments, dur, binMs);
    const radius = Math.max(1, Math.round(Math.max(4000, dur * 0.004) / binMs));
    const sm = smooth(raw, radius);
    const introMs = dur > LIMITS.introMs * 3 ? LIMITS.introMs : 0;
    const firstBody = Math.min(sm.length - 1, Math.ceil(introMs / binMs));
    let max = 0;
    for (let i = firstBody; i < sm.length; i++) if (sm[i] > max) max = sm[i];
    if (!(max > 0)) for (const v of sm) if (v > max) max = v;
    const scale = (v) => (max > 0 ? Math.min(1, v / max) : 0);
    const bins = sm.map((v) => Math.round(scale(v) * 1000) / 1000);
    const peaks = [];
    if (comments.length >= LIMITS.minPeakComments) {
      let sum = 0;
      for (let i = firstBody; i < sm.length; i++) sum += sm[i];
      const mean = sum / Math.max(1, sm.length - firstBody);
      const cands = [];
      for (let i = firstBody; i < sm.length; i++) {
        const v = sm[i];
        if (v <= 0 || (i > 0 && sm[i - 1] > v) || (i < sm.length - 1 && sm[i + 1] > v)) continue;
        if (i > 0 && sm[i - 1] === v) continue; // plateau: its first bin only
        cands.push(i);
      }
      cands.sort((a, b) => sm[b] - sm[a] || a - b);
      const sep = minSeparationMs(dur);
      for (const i of cands) {
        if (peaks.length >= LIMITS.peaks) break;
        if (sm[i] < mean * LIMITS.prominence) break; // sorted: nothing below stands out either
        // the peak's extent: contiguous bins at >= half its height (bounded by half the separation)
        let lo = i, hi = i;
        const half = sm[i] / 2, span = Math.max(1, Math.floor(sep / 2 / binMs));
        while (lo > 0 && i - lo < span && sm[lo - 1] >= half) lo--;
        while (hi < sm.length - 1 && hi - i < span && sm[hi + 1] >= half) hi++;
        const from = lo * binMs, to = (hi + 1) * binMs;
        const inside = comments.filter((c) => c.t >= from && c.t < to);
        if (inside.length < LIMITS.minPeakComments) continue;
        // people type a few seconds AFTER the moment: land on the early side of the reaction
        const t = inside[Math.floor((inside.length - 1) * 0.25)].t;
        if (t < introMs) continue;
        if (peaks.some((p) => Math.abs(p.t - t) < sep)) continue;
        const lab = labelKinds(inside.map((c) => c.k));
        peaks.push({ t, score: Math.round(scale(sm[i]) * 1000) / 1000, count: inside.length, kind: lab.kind, label: lab.label });
      }
      peaks.sort((a, b) => a.t - b.t);
    }
    return { bins, binMs, durationMs: dur, peaks, used: comments.length, ignored: total - comments.length };
  }

  // ---- collecting what the page already fetched ----------------------------------------------------------------
  const COMMENTS_URL = /^https:\/\/api-v2\.soundcloud\.com\/tracks\/[^/?#]+\/comments(?:[?#]|$)/;
  const isCommentsUrl = (u) => typeof u === "string" && COMMENTS_URL.test(u);

  function createDb() { return { byTrack: new Map(), version: 0, meId: 0 }; }

  // ---- who is signed in (Crowd Pulse for creators, core/creator-pulse.js): only the user id, from the page's own
  // api-v2 /me response or its server-rendered hydration. Nothing else about the account is kept. 0 = unknown.
  const ME_URL = /^https:\/\/api-v2\.soundcloud\.com\/me(?:[?#]|$)/;
  const isMeUrl = (u) => typeof u === "string" && ME_URL.test(u);
  function meIdFrom(json) {
    try { return json && typeof json === "object" && json.kind === "user" && isId(json.id) ? json.id : 0; } catch (_) { return 0; }
  }
  function meIdFromHydration(list) {
    try {
      if (!Array.isArray(list)) return 0;
      for (const h of list.slice(0, 50)) if (h && typeof h.hydratable === "string" && /^me(?:user)?$/i.test(h.hydratable)) { const id = meIdFrom(h.data); if (id) return id; }
    } catch (_) { /* hostile data */ }
    return 0;
  }

  /** Record the comments in one api-v2 response: Map trackId -> Map commentId -> { id, t, k } (+ text, only when
   *  opts.clean is given: the bubbles setting is on). Bounded. */
  function collectComments(json, db, opts) {
    const clean = opts && typeof opts.clean === "function" ? opts.clean : null;
    if (!db || !json || typeof json !== "object") return db;
    const list = Array.isArray(json) ? json : Array.isArray(json.collection) ? json.collection : [];
    let n = 0;
    for (const x of list) {
      if (++n > 1000) break;
      try {
        if (!x || typeof x !== "object" || x.kind !== "comment") continue;
        const tid = x.track_id, id = x.id, t = x.timestamp;
        if (!isId(tid) || !isId(id) || !isNum(t) || t < 0) continue;
        let m = db.byTrack.get(tid);
        if (m) db.byTrack.delete(tid); // re-insert: Map order = recency, for the cap
        else m = new Map();
        db.byTrack.set(tid, m);
        let rec = m.get(id);
        if (!rec && m.size < LIMITS.maxComments) { rec = { id, t, k: classifyComment(safeStr(x.body).slice(0, LIMITS.maxBodyLen)) }; m.set(id, rec); }
        if (rec && clean && rec.text === undefined) {
          let txt = "";
          try { txt = clean(x.body); } catch (_) { txt = ""; }
          if (typeof txt === "string" && txt) rec.text = txt.slice(0, LIMITS.maxTextLen);
        }
      } catch (_) { /* hostile object: skip */ }
    }
    while (db.byTrack.size > LIMITS.maxTracks) db.byTrack.delete(db.byTrack.keys().next().value);
    db.version++;
    return db;
  }

  function commentsFor(db, trackId) {
    const m = db && db.byTrack && db.byTrack.get(trackId);
    return m ? Array.from(m.values()) : [];
  }

  /** Comment bubbles: the kept display texts of one track as [{ t, text }] in time order (empty when none kept). */
  function textsFor(db, trackId) {
    const out = [];
    for (const c of commentsFor(db, trackId)) if (typeof c.text === "string" && c.text && isNum(c.t)) out.push({ t: c.t, text: c.text });
    return out.sort((a, b) => a.t - b.t);
  }

  /** Bubbles turned off: forget every kept text (times and kinds stay for the heat ribbon). */
  function dropText(db) {
    if (!db || !db.byTrack) return 0;
    let n = 0;
    for (const m of db.byTrack.values()) for (const c of m.values()) if ("text" in c) { delete c.text; n++; }
    db.version++;
    return n;
  }

  /**
   * Watch the page's own api-v2 comment responses (and its /me response: the user id only) (XHR + fetch). Read-only: requests and responses pass through
   * untouched; nothing is parsed unless window.__tunelyPulseOn is true and the URL is a track's comments endpoint.
   * Installed once per document.
   */
  function installHook(win) {
    if (!win) return null;
    if (win.__tunelyPulseDb) return win.__tunelyPulseDb;
    const db = createDb();
    win.__tunelyPulseDb = db;
    // the bubbles cleaner is looked up per response: text is kept only while the setting is on at that moment
    const cleaner = () => {
      try {
        const c = win.__tunelyBubblesOn === true ? win.__tunelyCommentClean : null;
        return c && typeof c.cleanComment === "function" ? c.cleanComment : null;
      } catch (_) { return null; }
    };
    const take = (j) => { try { if (j && typeof j === "object") collectComments(j, db, { clean: cleaner() }); } catch (_) { /* keep what we have */ } };
    const takeMe = (j) => { const id = meIdFrom(j); if (id && db.meId !== id) { db.meId = id; db.version++; } };
    try { const id = meIdFromHydration(win.__sc_hydration); if (id) db.meId = id; } catch (_) { /* no hydration data */ }
    try {
      const proto = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
      const open = proto && proto.open;
      if (typeof open === "function") {
        proto.open = function (method, url) {
          try {
            const u = String(url), me = isMeUrl(u);
            if (win.__tunelyPulseOn === true && (me || isCommentsUrl(u))) {
              const into = me ? takeMe : take;
              this.addEventListener("load", function () {
                try {
                  const rt = this.responseType;
                  into(rt === "json" ? this.response : rt === "" || rt === "text" ? JSON.parse(this.responseText) : null);
                } catch (_) { /* not JSON */ }
              });
            }
          } catch (_) { /* never break the page's request */ }
          return open.apply(this, arguments);
        };
      }
    } catch (_) { /* no XHR */ }
    try {
      const f = win.fetch;
      if (typeof f === "function") {
        win.fetch = function (input) {
          const p = f.apply(this, arguments);
          try {
            const u = typeof input === "string" ? input : input && input.url;
            const us = String(u), me = isMeUrl(us);
            if (win.__tunelyPulseOn === true && (me || isCommentsUrl(us)) && p && typeof p.then === "function") {
              p.then((r) => r.clone().json()).then(me ? takeMe : take, () => {});
            }
          } catch (_) { /* never break the page's request */ }
          return p;
        };
      }
    } catch (_) { /* no fetch */ }
    return db;
  }

  return { LIMITS, sanitizeComments, minSeparationMs, density, smooth, normalise, classifyComment, labelPeak, labelKinds, analyse,
    isCommentsUrl, isMeUrl, meIdFrom, meIdFromHydration, createDb, collectComments, commentsFor, textsFor, dropText, installHook };
}

const lib = factory();

/** Script the shell runs in the SoundCloud page at dom-ready: the library, then (if on) the comment hook. */
function pageLibScript() {
  return "window.__tunelyPulseLib = window.__tunelyPulseLib || (" + factory.toString() + ")();\n" +
    "window.__tunelyPulseOn = true; window.__tunelyPulseLib.installHook(window); true;";
}

module.exports = Object.assign({}, lib, { factory, pageLibScript });
})();
