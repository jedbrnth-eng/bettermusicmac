// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Vibe search: "dark minimal ~125 BPM 1 hour" -> a ranked list built ONLY from what SoundCloud's own search page
// returns when BetterMusicMac opens it for the user, plus BPM readings the BPM HUD already made on this computer.
// No LLM, no API keys, no requests of our own: the page hook below only READS the search responses the page asked
// for itself (same read-only pattern as core/cleaner.js). BPM is never guessed: a track the HUD has not measured is
// "BPM unknown".
// factory() uses nothing from outside its own body, so the shell can hand the page `(${factory})()`.

function factory() {
  const LIMITS = Object.freeze({
    maxInput: 300, // characters of typed text we look at
    maxTerms: 8, // words sent to SoundCloud's search
    maxQueryLen: 80,
    minBpm: 60, maxBpm: 200,
    bpmTol: 3, // "125 bpm"
    bpmTolFuzzy: 5, // "~125 bpm", "around 125"
    maxDurationSec: 12 * 3600,
    maxSearches: 6, // search responses kept in one document
    maxTracksPerSearch: 80,
    maxBpmCache: 2000,
    maxQueue: 50,
    queueTol: 0.1, // "~1 hour" = within 10%
    wholeFitTol: 0.15, // one track (a mix) within 15% of the target fills it alone
  });

  const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, fortyfive: 45,
    fifty: 50, sixty: 60, ninety: 90 };
  const STOP = new Set(["a", "an", "the", "of", "for", "some", "me", "my", "i", "want", "give", "play", "find", "music",
    "songs", "song", "tracks", "track", "vibe", "vibes", "vibey", "like", "with", "and", "or", "please", "around", "about",
    "approx", "approximately", "roughly", "ish", "bpm", "tempo", "at", "in", "to", "of", "that", "is", "long", "playlist",
    "queue", "something", "stuff", "kinda", "kind", "sort", "really", "very", "just", "plus", "+", "~", "-"]);
  // Words that name a genre (shown as "genre", weighted on SoundCloud's genre field). Anything else is a mood word.
  const GENRES = new Set(["techno", "house", "minimal", "deep", "tech", "trance", "progressive", "dnb", "jungle",
    "dubstep", "garage", "ukg", "breaks", "breakbeat", "electro", "ambient", "downtempo", "lofi", "lo-fi", "hiphop",
    "hip-hop", "rap", "trap", "drill", "grime", "jazz", "soul", "funk", "disco", "nu-disco", "afro", "afrobeat",
    "afrobeats", "amapiano", "dub", "reggae", "dancehall", "edm", "bass", "hardstyle", "hardcore", "gabber", "acid",
    "idm", "industrial", "synthwave", "darkwave", "pop", "rnb", "r&b", "indie", "rock", "metal", "punk", "classical",
    "piano", "folk", "country", "latin", "reggaeton", "kpop", "phonk", "footwork", "juke", "leftfield", "experimental",
    "melodic", "organic", "dub-techno", "psytrance", "psy", "goa", "chillout", "chill", "lounge", "electronica",
    "drum", "liquid", "neurofunk", "breakcore", "hyperpop", "trip-hop", "triphop", "shoegaze", "dream", "detroit",
    "chicago", "minimal-techno", "deep-house", "tech-house", "afro-house"]);

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Lower case, accents folded, everything but letters/digits/&/- turned into single spaces. */
  function normalise(s) {
    return String(s == null ? "" : s)
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}&-]+/gu, " ")
      .replace(/(^|\s)-+|-+(?=\s|$)/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const validBpm = (n) => isNum(n) && n >= LIMITS.minBpm && n <= LIMITS.maxBpm;
  function bpmSpec(lo, hi, tol) {
    const a = Math.min(lo, hi), b = Math.max(lo, hi);
    if (!validBpm(a) || !validBpm(b)) return null;
    if (a === b) return { target: a, min: a - tol, max: a + tol, tol };
    const t = (a + b) / 2;
    return { target: Math.round(t * 10) / 10, min: a, max: b, tol: (b - a) / 2 };
  }

  /**
   * Typed vibe -> { terms, genres, moods, query, bpm: {target,min,max,tol}|null, durationSec: number|null }.
   * BPM forms: "125bpm", "125 BPM", "~125 BPM", "bpm 125", "around 120-128", "120-128 bpm", "125 +/- 4 bpm", "~125".
   * Durations: "1 hour", "an hour", "1.5 hours", "90 min", "45 minutes", "1h", "1h30", "1h 30m", "half an hour".
   * Whatever is left (minus filler words) are the genre/mood words, which become SoundCloud's search query.
   */
  function parseVibe(text) {
    let s = " " + String(text == null ? "" : text).slice(0, LIMITS.maxInput).toLowerCase()
      .replace(/[\u2013\u2014]/g, "-").replace(/\u00b1/g, " +/- ").replace(/(\d),(\d)/g, "$1.$2").replace(/[,;:!?()"]/g, " ") + " ";
    let bpm = null, durationSec = null;
    const cut = (re, fn) => { s = s.replace(re, (...m) => { const keep = fn(m); return keep === false ? m[0] : " "; }); };

    // ---- durations first ("1h" must not read as a number for BPM) ----
    const addDur = (sec) => { if (isNum(sec) && sec > 0) durationSec = Math.min(LIMITS.maxDurationSec, (durationSec || 0) + sec); };
    const num = (x) => { const k = String(x).trim(); return k in NUM_WORDS ? NUM_WORDS[k] : Number(k.replace(",", ".")); };
    const NUMRE = "(\\d+(?:[.,]\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|fifty|sixty|ninety)";
    cut(/\s(half an hour|half hour|30 mins?)\s/g, (m) => { if (/half/.test(m[1])) addDur(1800); else return false; });
    cut(/\s(\d{1,2})\s*h(?:rs?|ours?)?\s*(\d{1,2})\s*m(?:in(?:ute)?s?)?\s/g, (m) => { addDur(Number(m[1]) * 3600 + Number(m[2]) * 60); });
    cut(/\s(\d{1,2})h(\d{2})\s/g, (m) => { addDur(Number(m[1]) * 3600 + Number(m[2]) * 60); });
    cut(new RegExp("\\s" + NUMRE + "(?:\\s*and a half)?\\s*-?\\s*(?:hours?|hrs?|h)\\b(\\s*and a half)?", "g"), (m) => {
      const n = num(m[1]); if (!isNum(n)) return false;
      addDur((n + (/and a half/.test(m[0]) ? 0.5 : 0)) * 3600);
    });
    cut(new RegExp("\\s" + NUMRE + "\\s*-?\\s*(?:minutes?|mins?|m)\\b", "g"), (m) => {
      const n = num(m[1]); if (!isNum(n)) return false; addDur(n * 60);
    });

    // ---- BPM ----
    const take = (spec) => { if (spec && !bpm) { bpm = spec; return true; } return false; };
    // 125 +/- 4 bpm
    cut(/\s~?(\d{2,3})\s*\+\/?-\s*(\d{1,2})\s*(?:bpm)?\b/g, (m) => {
      const t = Number(m[1]), d = Number(m[2]);
      if (!take(validBpm(t) ? { target: t, min: t - d, max: t + d, tol: d } : null)) return false;
    });
    // (around|~|bpm) 120-128 (bpm)?   or  120-128 bpm
    cut(/\s((?:around|about|approx|roughly|~|bpm)\s*)?~?(\d{2,3})\s*(?:-|to)\s*(\d{2,3})(\s*bpm\b)?/g, (m) => {
      if (!m[1] && !m[4]) return false;
      if (!take(bpmSpec(Number(m[2]), Number(m[3]), LIMITS.bpmTol))) return false;
    });
    // ~125 bpm / around 125 bpm / 125bpm / 125 bpm
    cut(/\s((?:around|about|approx|roughly)\s*|~\s*)?(\d{2,3})\s*bpm\b(\s*-?\s*ish)?/g, (m) => {
      const fuzzy = !!m[1] || !!m[3];
      if (!take(bpmSpec(Number(m[2]), Number(m[2]), fuzzy ? LIMITS.bpmTolFuzzy : LIMITS.bpmTol))) return false;
    });
    // bpm 125 / bpm: 125
    cut(/\sbpm\s*(\d{2,3})\b/g, (m) => { if (!take(bpmSpec(Number(m[1]), Number(m[1]), LIMITS.bpmTol))) return false; });
    // ~125 / around 125 (no unit; a duration would already be gone)
    cut(/\s(?:~\s*|(?:around|about|approx|roughly)\s+)(\d{2,3})(?:\s*ish)?(?=\s)/g, (m) => {
      if (!take(bpmSpec(Number(m[1]), Number(m[1]), LIMITS.bpmTolFuzzy))) return false;
    });

    // ---- words ----
    const terms = [];
    for (const w of normalise(s).split(" ")) {
      if (!w || STOP.has(w) || /^\d+$/.test(w) || w.length > 30) continue;
      if (!terms.includes(w)) terms.push(w);
      if (terms.length >= LIMITS.maxTerms) break;
    }
    const genres = terms.filter((w) => GENRES.has(w));
    const moods = terms.filter((w) => !GENRES.has(w));
    let query = terms.join(" ");
    if (query.length > LIMITS.maxQueryLen) query = query.slice(0, LIMITS.maxQueryLen).replace(/\s+\S*$/, "");
    return { terms, genres, moods, query, bpm, durationSec: durationSec ? Math.round(durationSec) : null };
  }

  /** One line describing what was understood: "dark minimal · 120-130 BPM · ~1:00:00". */
  function describe(p) {
    if (!p) return "";
    const out = [];
    if (p.terms && p.terms.length) out.push(p.terms.join(" "));
    if (p.bpm) out.push(p.bpm.min === p.bpm.max ? p.bpm.target + " BPM" : Math.round(p.bpm.min) + "-" + Math.round(p.bpm.max) + " BPM");
    if (p.durationSec) out.push("~" + fmtDur(p.durationSec));
    return out.join(" \u00b7 ");
  }

  /** Seconds -> "6:05" / "1:02:03". */
  function fmtDur(sec) {
    const t = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h ? h + ":" + pad(m) + ":" + pad(s) : m + ":" + pad(s);
  }

  // ---- what SoundCloud returned ----
  const NOT_USERS = new Set(["discover", "search", "feed", "stream", "you", "settings", "charts", "tags", "pages",
    "upload", "people", "go", "pro", "stations", "messages", "notifications", "signin", "signup", "login", "connect"]);
  const NOT_TRACKS = new Set(["sets", "tracks", "likes", "reposts", "albums", "popular-tracks", "followers",
    "following", "comments", "toptracks", "spotlight", "playlists", "stations", "info", "insights"]);
  /** "/user/track" (lower case) for a SoundCloud track URL, else "". */
  function trackPath(href) {
    const m = /^(?:https?:\/\/(?:www\.|m\.)?soundcloud\.com)?(\/[^?#]*)/i.exec(String(href || ""));
    if (!m) return "";
    const segs = m[1].replace(/\/+$/, "").split("/").filter(Boolean);
    if (segs.length !== 2) return "";
    const [u, t] = segs.map((x) => x.toLowerCase());
    if (!/^[a-z0-9_-]{1,64}$/.test(u) || NOT_USERS.has(u) || NOT_TRACKS.has(t) || !/^[\w.%~-]{1,200}$/.test(t)) return "";
    return "/" + u + "/" + t;
  }

  /** SoundCloud's tag_list ('techno "deep techno" dark') -> ["techno", "deep techno", "dark"]. */
  function parseTags(s) {
    const out = [];
    const re = /"([^"]{1,60})"|(\S{1,60})/g;
    let m;
    const str = String(s || "").slice(0, 1000);
    while ((m = re.exec(str)) && out.length < 30) { const t = normalise(m[1] || m[2]); if (t && !out.includes(t)) out.push(t); }
    return out;
  }

  /** api-v2 track object -> a candidate (untrusted strings capped; never HTML). null if not a playable track link. */
  function candidateFromApi(o) {
    if (!o || typeof o !== "object" || o.kind !== "track") return null;
    const path = trackPath(o.permalink_url);
    if (!path) return null;
    const pm = o.publisher_metadata && typeof o.publisher_metadata === "object" ? o.publisher_metadata : {};
    const u = o.user && typeof o.user === "object" ? o.user : {};
    const durationMs = Number(o.full_duration) > 0 ? Number(o.full_duration) : Number(o.duration) > 0 ? Number(o.duration) : 0;
    return {
      path,
      url: "https://soundcloud.com" + path,
      user: path.split("/")[1],
      artist: String(pm.artist || u.username || "").slice(0, 120),
      title: String(o.title || "").slice(0, 200),
      genre: String(o.genre || "").slice(0, 60),
      tags: parseTags(o.tag_list),
      durationSec: Math.round(durationMs / 1000),
      policy: typeof o.policy === "string" ? o.policy.toUpperCase().slice(0, 12) : "",
      plays: Number.isSafeInteger(o.playback_count) && o.playback_count > 0 ? o.playback_count : 0,
      id: Number.isSafeInteger(o.id) && o.id > 0 ? o.id : 0,
    };
  }

  /** An api-v2 search URL -> its q (normalised), or null. /search?q=, /search/tracks?q= (not users/playlists). */
  function searchQueryOf(url) {
    const m = /^https:\/\/api-v2\.soundcloud\.com\/search(\/tracks)?\?(.*)$/.exec(String(url || ""));
    if (!m) return null;
    let q = null;
    for (const part of m[2].split("&")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i) === "q") { try { q = decodeURIComponent(part.slice(i + 1).replace(/\+/g, " ")); } catch (_) { q = null; } }
    }
    return q == null ? null : normalise(q);
  }

  /** Search response JSON -> candidates in SoundCloud's order (collection items only; bounded). */
  function collectSearch(json) {
    const out = [];
    const coll = json && typeof json === "object" && Array.isArray(json.collection) ? json.collection : [];
    for (const item of coll.slice(0, LIMITS.maxTracksPerSearch)) {
      const c = candidateFromApi(item);
      if (c && !out.some((x) => x.path === c.path)) out.push(c);
    }
    return out;
  }

  /** In-page store of the last few search responses: q -> { q, at, seq, tracks } (pages of one q are appended). */
  function createSearchDb() {
    const db = { searches: new Map(), seq: 0 };
    db.add = (q, tracks, at, kind) => {
      if (typeof q !== "string") return;
      const had = db.searches.get(q);
      const merged = had ? had.tracks.slice() : [];
      for (const t of tracks || []) if (!merged.some((x) => x.path === t.path)) merged.push(t);
      const kinds = had ? had.kinds.slice() : [];
      const k = kind === "tracks" ? "tracks" : "all";
      if (!kinds.includes(k)) kinds.push(k);
      db.searches.delete(q);
      db.searches.set(q, { q, at: at || 0, seq: ++db.seq, kinds, tracks: merged.slice(0, LIMITS.maxTracksPerSearch * 2) });
      while (db.searches.size > LIMITS.maxSearches) db.searches.delete(db.searches.keys().next().value);
    };
    /** q's tracks; with no exact q, the newest search after `sinceSeq` (SoundCloud may tidy the query). */
    db.results = (q, sinceSeq) => {
      const nq = normalise(q);
      const hit = db.searches.get(nq);
      if (hit) return { q: hit.q, seq: hit.seq, exact: true, kinds: hit.kinds, tracks: hit.tracks };
      let best = null;
      for (const v of db.searches.values()) if (v.seq > (sinceSeq || 0) && (!best || v.seq > best.seq)) best = v;
      return best ? { q: best.q, seq: best.seq, exact: false, kinds: best.kinds, tracks: best.tracks } : null;
    };
    return db;
  }

  /**
   * Read-only hook on the page's own api-v2 search requests (XHR + fetch). Requests and responses pass through
   * untouched; nothing is requested. Installed once per document (dom-ready).
   */
  function installHook(win) {
    if (!win) return null;
    if (win.__tunelyVibeDb) return win.__tunelyVibeDb;
    const db = createSearchDb();
    win.__tunelyVibeDb = db;
    const now = () => { try { return Date.now(); } catch (_) { return 0; } };
    const take = (q, url) => (j) => { try { db.add(q, collectSearch(j), now(), /\/search\/tracks\?/.test(String(url)) ? "tracks" : "all"); } catch (_) { /* malformed */ } };
    try {
      const proto = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
      const open = proto && proto.open;
      if (typeof open === "function") {
        proto.open = function (method, url) {
          try {
            const q = searchQueryOf(url);
            if (q !== null) {
              this.addEventListener("load", function () {
                try {
                  const rt = this.responseType;
                  take(q, url)(rt === "json" ? this.response : rt === "" || rt === "text" ? JSON.parse(this.responseText) : null);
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
            const q = searchQueryOf(u);
            if (q !== null && p && typeof p.then === "function") p.then((r) => r.clone().json()).then(take(q, u), () => {});
          } catch (_) { /* never break the page's request */ }
          return p;
        };
      }
    } catch (_) { /* no fetch */ }
    return db;
  }

  return { LIMITS, GENRES, normalise, parseVibe, describe, fmtDur, trackPath, parseTags, candidateFromApi, searchQueryOf,
    collectSearch, createSearchDb, installHook };
}

const lib = factory();
const { LIMITS, normalise, fmtDur } = lib;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

// ---------------- shell side: BPM cache, ranking, queue maths ----------------

/** Add one HUD reading to the cache ({ path: bpm }, insertion order = recency, capped). Bad input is ignored. */
function recordBpm(cache, path, bpm) {
  const c = cache && typeof cache === "object" ? cache : {};
  const p = lib.trackPath(path);
  if (!p || !Number.isInteger(bpm) || bpm < LIMITS.minBpm || bpm > LIMITS.maxBpm) return c;
  delete c[p];
  c[p] = bpm;
  const keys = Object.keys(c);
  for (let i = 0; i < keys.length - LIMITS.maxBpmCache; i++) delete c[keys[i]];
  return c;
}

/** Stored cache JSON -> a clean { path: bpm } (anything odd dropped). */
function sanitiseBpmCache(raw) {
  let o = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch (_) { o = null; } }
  const out = {};
  if (!o || typeof o !== "object" || Array.isArray(o)) return out;
  for (const k of Object.keys(o).slice(-LIMITS.maxBpmCache)) recordBpm(out, k, o[k]);
  return out;
}

/** How a known BPM fits the wanted range: 1 inside, 0.8 at half/double tempo (the HUD folds 70-180), fading outside. */
function bpmFit(bpm, want) {
  if (!want || !isNum(bpm)) return null;
  const fit1 = (b) => {
    if (b >= want.min && b <= want.max) return 1;
    const d = b < want.min ? want.min - b : b - want.max;
    return Math.max(0, 1 - d / 10);
  };
  return Math.max(fit1(bpm), 0.8 * fit1(bpm * 2), 0.8 * fit1(bpm / 2));
}

/** How a track's length fits the target total: a mix that fills it alone = 1, a part of it = 0.6, tiny = 0.3, overshoot fades. */
function durationFit(sec, targetSec) {
  if (!targetSec) return null;
  if (!(sec > 0)) return 0.2;
  const r = sec / targetSec;
  if (Math.abs(r - 1) <= LIMITS.wholeFitTol) return 1;
  if (r > 1) return Math.max(0, 0.6 - (r - 1 - LIMITS.wholeFitTol)); // longer than wanted
  if (sec < 90) return 0.3;
  return 0.6;
}

/** Share of the vibe words found in the track (genre field and tags count most, then title, then artist). */
function textMatch(c, terms) {
  if (!terms || !terms.length) return { score: 0, hits: [] };
  const genre = " " + normalise(c.genre) + " ";
  const tags = " " + (c.tags || []).join(" ") + " ";
  const title = " " + normalise(c.title) + " ";
  const artist = " " + normalise(c.artist) + " " + normalise(String(c.user || "").replace(/[-_]+/g, " ")) + " ";
  const has = (hay, w) => hay.includes(" " + w + " ") || hay.includes(" " + w) ; // whole word or word start
  let pts = 0;
  const hits = [];
  for (const w of terms) {
    let p = 0;
    if (has(genre, w)) p = Math.max(p, 3);
    if (has(tags, w)) p = Math.max(p, 2.5);
    if (has(title, w)) p = Math.max(p, 2);
    if (has(artist, w)) p = Math.max(p, 1);
    if (p) hits.push(w);
    pts += p;
  }
  return { score: pts / (terms.length * 3), hits };
}

/**
 * Rank SoundCloud's search results for a parsed vibe. candidates: from collectSearch (SoundCloud's order).
 * bpmCache: { path: bpm } from the HUD. Returns candidates + { score, text, dur, bpm, bpmFit, preview, wholeFit }
 * best first. Blocked tracks are dropped; Go+ previews ("SNIP", 30 s) sink to the bottom.
 */
function rank(candidates, parsed, bpmCache) {
  const p = parsed || {};
  const cache = bpmCache || {};
  const list = (Array.isArray(candidates) ? candidates : []).filter((c) => c && c.path && c.policy !== "BLOCK");
  const n = list.length;
  const out = list.map((c, i) => {
    const t = textMatch(c, p.terms);
    const known = Object.prototype.hasOwnProperty.call(cache, c.path) && Number.isInteger(cache[c.path]) ? cache[c.path] : null;
    const bf = bpmFit(known, p.bpm);
    const df = durationFit(c.durationSec, p.durationSec);
    const parts = [[0.55, t.score]];
    if (p.durationSec) parts.push([0.25, df]);
    if (p.bpm) parts.push([0.2, bf === null ? 0.5 : bf]); // unknown BPM: neutral, never invented
    const wsum = parts.reduce((a, x) => a + x[0], 0);
    let score = parts.reduce((a, x) => a + x[0] * x[1], 0) / wsum;
    score += 0.08 * (n > 1 ? 1 - i / (n - 1) : 1); // SoundCloud's own relevance order breaks ties
    const preview = c.policy === "SNIP";
    if (preview) score -= 1;
    return Object.assign({}, c, { score: Math.round(score * 1000) / 1000, text: t.score, hits: t.hits, bpm: known,
      bpmFit: bf, dur: df, preview, wholeFit: df === 1, scOrder: i });
  });
  out.sort((a, b) => b.score - a.score || a.scOrder - b.scOrder);
  return out;
}

/**
 * Pick tracks, best first, to make ~targetSec (within LIMITS.queueTol). A track that would overshoot the upper bound
 * is skipped, the next one tried. Previews and tracks without a length are never queued. No target: the top
 * LIMITS.maxQueue playable tracks. -> { items, totalSec, targetSec, lo, hi, within, shortSec }
 */
function planQueue(ranked, targetSec, opts) {
  const tol = opts && isNum(opts.tol) ? opts.tol : LIMITS.queueTol;
  const max = opts && Number.isInteger(opts.max) ? opts.max : LIMITS.maxQueue;
  const playable = (Array.isArray(ranked) ? ranked : []).filter((t) => t && !t.preview && t.durationSec > 0);
  const items = [];
  let total = 0;
  if (!(targetSec > 0)) {
    for (const t of playable.slice(0, max)) { items.push(t); total += t.durationSec; }
    return { items, totalSec: total, targetSec: 0, lo: 0, hi: 0, within: items.length > 0, shortSec: 0 };
  }
  const lo = targetSec * (1 - tol), hi = targetSec * (1 + tol);
  for (const t of playable) {
    if (total >= lo || items.length >= max) break;
    if (total + t.durationSec > hi) continue;
    items.push(t);
    total += t.durationSec;
  }
  return { items, totalSec: total, targetSec, lo, hi, within: total >= lo && total <= hi, shortSec: Math.max(0, Math.round(lo - total)) };
}

/** soundcloud.com search URL for a query (the page the user's view opens). */
function searchUrl(query) {
  return "https://soundcloud.com/search/sounds?q=" + encodeURIComponent(String(query || "").slice(0, LIMITS.maxQueryLen));
}

/** Script the shell runs in the SoundCloud page at dom-ready: the library, then the read-only search hook. */
function pageLibScript() {
  return "window.__tunelyVibeLib = window.__tunelyVibeLib || (" + factory.toString() + ")();\n" +
    "window.__tunelyVibeLib.installHook(window); true;";
}

module.exports = Object.assign({}, lib, { factory, recordBpm, sanitiseBpmCache, bpmFit, durationFit, textMatch, rank,
  planQueue, searchUrl, pageLibScript });
})();
