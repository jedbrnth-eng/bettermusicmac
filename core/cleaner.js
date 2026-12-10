// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Cleaner: hide SoundCloud's upsells, promoted slots, Go+ previews and anything on the user's mute list.
// Everything the SoundCloud page needs lives inside factory(): it uses nothing from outside its own body, so the
// shell can hand the page `(${factory})()` (the same bundled source the tests run) plus a plain-data spec().
// Nothing here unlocks anything: a Go+ preview is only marked, dimmed, hidden or skipped, never fetched in full.

function factory() {
  const PREVIEW_MODES = ["show", "dim", "hide"];
  const DEFAULTS = Object.freeze({
    upsells: true, // Go+/Artist Pro/Next Pro banners, header upgrade buttons, upsell modals, "get the app"
    promoted: true, // promoted/sponsored tracks and ad slots
    previews: "dim", // Go+ 30 s previews in lists: show | dim | hide
    skipPreviews: true, // a preview that starts playing from the queue is skipped
    hideReposts: false, // Stream feed only
    minSeconds: 0, // 0 = off
    maxMinutes: 0, // 0 = off
    clutter: false, // "Who to follow", artist tools, sidebar promos
    mute: "", // one artist / @username / keyword per line
  });
  const MAX_RULES = 500;
  const MAX_RULE_LEN = 100;
  const MAX_MUTE_TEXT = 20000;

  // First path segments that are SoundCloud pages, not users; second segments that are user sub-pages, not tracks.
  const NOT_USERS = new Set(["discover", "search", "feed", "stream", "you", "settings", "charts", "tags", "pages",
    "upload", "people", "terms-of-use", "go", "gopro", "pro", "jobs", "imprint", "mobile", "popular", "stations",
    "messages", "notifications", "logout", "signin", "signup", "login", "connect", "artists", "creators", "for-artists",
    "premium", "checkout", "legal", "community-guidelines", "home", "explore", "music", "trending", "embed", "player"]);
  const NOT_TRACKS = new Set(["sets", "tracks", "likes", "reposts", "albums", "popular-tracks", "followers",
    "following", "comments", "toptracks", "spotlight", "playlists", "stations", "info", "insights"]);

  const clampInt = (v, lo, hi, dflt) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };

  /** Any stored/typed settings -> a complete, safe config (unknown keys dropped, numbers clamped). */
  function sanitize(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const bool = (k) => (typeof r[k] === "boolean" ? r[k] : r[k] === "true" ? true : r[k] === "false" ? false : DEFAULTS[k]);
    return {
      upsells: bool("upsells"),
      promoted: bool("promoted"),
      previews: PREVIEW_MODES.includes(r.previews) ? r.previews : DEFAULTS.previews,
      skipPreviews: bool("skipPreviews"),
      hideReposts: bool("hideReposts"),
      minSeconds: clampInt(r.minSeconds, 0, 3600, 0),
      maxMinutes: clampInt(r.maxMinutes, 0, 1440, 0),
      clutter: bool("clutter"),
      mute: typeof r.mute === "string" || typeof r.mute === "number" ? String(r.mute).slice(0, MAX_MUTE_TEXT) : "",
    };
  }

  /** Lower case, accents folded, punctuation other than letters/digits/@/+ turned into single spaces. */
  function normalise(s) {
    return String(s == null ? "" : s)
      .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}@+]+/gu, " ")
      .trim();
  }

  /** A SoundCloud username slug ("octobersveryown") from "@name", "soundcloud.com/name" or a profile URL. */
  function slugOf(s) {
    const t = String(s || "").trim().toLowerCase();
    const m = /^(?:https?:\/\/)?(?:www\.|m\.)?soundcloud\.com\/([a-z0-9_-]{1,64})(?:[/?#].*)?$/.exec(t);
    if (m) return NOT_USERS.has(m[1]) ? "" : m[1];
    const a = /^@([a-z0-9_-]{1,64})$/.exec(t);
    return a ? a[1] : "";
  }

  /**
   * Mute list text -> rules. One entry per line (commas also split). Blank lines and lines starting with # are
   * ignored. "@name" or a soundcloud.com profile URL mutes that exact account; anything else is a phrase that
   * matches whole words in the artist name, the account name or the track title. Duplicates are dropped.
   */
  function parseMuteList(text) {
    const out = [];
    const seen = new Set();
    for (const rawLine of String(text == null ? "" : text).slice(0, MAX_MUTE_TEXT).split(/[\r\n,]+/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const slug = slugOf(line);
      const rule = slug ? { kind: "user", value: slug } : { kind: "phrase", value: normalise(line).slice(0, MAX_RULE_LEN) };
      if (!/[\p{L}\p{N}]/u.test(rule.value)) continue; // nothing to match ("!!!", a lone "@")
      const key = rule.kind + ":" + rule.value;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(rule);
      if (out.length >= MAX_RULES) break;
    }
    return out;
  }

  function hasPhrase(hay, phrase) {
    if (!hay || !phrase) return false;
    return (" " + hay + " ").includes(" " + phrase + " ");
  }

  /** The first rule that matches the track ({ user, artist, title }), or null. */
  function matchMute(track, rules) {
    if (!track || !Array.isArray(rules) || !rules.length) return null;
    const user = String(track.user || "").toLowerCase();
    const userWords = normalise(user.replace(/[-_]+/g, " "));
    const artist = normalise(track.artist);
    const title = normalise(track.title);
    for (const r of rules) {
      if (!r || typeof r.value !== "string") continue;
      if (r.kind === "user") { if (user && user === r.value) return r; continue; }
      if (hasPhrase(artist, r.value) || hasPhrase(title, r.value) || hasPhrase(userWords, r.value) || user === r.value) return r;
    }
    return null;
  }

  /** "/user/track" (lower case) for a track link, or "" for anything else (users, sets, SoundCloud pages). */
  function trackPath(href) {
    let p = String(href || "");
    const m = /^(?:https?:\/\/(?:www\.|m\.)?soundcloud\.com)?(\/[^?#]*)/i.exec(p);
    if (!m) return "";
    p = m[1].replace(/\/+$/, "");
    const segs = p.split("/").filter(Boolean);
    if (segs.length !== 2) return "";
    const [u, t] = segs.map((s) => s.toLowerCase());
    if (!/^[a-z0-9_-]{1,64}$/.test(u) || NOT_USERS.has(u) || NOT_TRACKS.has(t) || !/^[\w.%~-]{1,200}$/.test(t)) return "";
    return "/" + u + "/" + t;
  }

  /** api-v2 track object -> the few fields the cleaner uses. null if it is not a track with a permalink. */
  function trackFromApi(o) {
    if (!o || typeof o !== "object" || o.kind !== "track") return null;
    const path = trackPath(o.permalink_url);
    if (!path) return null;
    const pm = o.publisher_metadata && typeof o.publisher_metadata === "object" ? o.publisher_metadata : {};
    const u = o.user && typeof o.user === "object" ? o.user : {};
    const t = {
      path,
      user: path.split("/")[1],
      artist: String(pm.artist || u.username || "").slice(0, 200),
      title: String(o.title || "").slice(0, 300),
      policy: typeof o.policy === "string" ? o.policy.toUpperCase() : "",
      durationMs: Number(o.full_duration) > 0 ? Number(o.full_duration) : Number(o.duration) > 0 ? Number(o.duration) : 0,
      // the comment collector (core/crowd-pulse.js) keys the page's comments by track id
      id: Number.isSafeInteger(o.id) && o.id > 0 ? o.id : 0,
      commentCount: Number.isSafeInteger(o.comment_count) && o.comment_count > 0 ? o.comment_count : 0,
      // Crowd Pulse for creators (core/creator-pulse.js): the uploader's id, compared with the signed-in user's
      userId: Number.isSafeInteger(o.user_id) && o.user_id > 0 ? o.user_id : Number.isSafeInteger(u.id) && u.id > 0 ? u.id : 0,
    };
    // Mix chapters (core/chapters.js) parse a timestamped tracklist out of the description. Untrusted text: kept
    // only when it has a clock in it (no tracklist otherwise), capped, never shown as HTML.
    if (typeof o.description === "string" && /\d:[0-5]\d/.test(o.description)) t.description = o.description.slice(0, 20000);
    return t;
  }

  const isPromotedItem = (x) => !!x && typeof x === "object" && (
    /promot|sponsor/i.test(String(x.type || "")) || "promoted_by" in x || "promoter" in x || "promoted_id" in x ||
    /:promoted:|:ads?:/i.test(String(x.urn || "")));
  const isRepostItem = (x) => !!x && typeof x === "object" && /repost/i.test(String(x.type || ""));

  /**
   * Walk an api-v2 JSON response (bounded) and record what it says about tracks:
   * tracks: Map path -> trackFromApi(...) ; promoted / reposted: Set of paths.
   */
  function collectFromApi(json, into) {
    const db = into || { tracks: new Map(), promoted: new Set(), reposted: new Set() };
    let budget = 20000;
    const visit = (x, depth, flag) => {
      if (!x || typeof x !== "object" || depth > 8 || --budget < 0) return;
      if (Array.isArray(x)) { for (const v of x) visit(v, depth + 1, flag); return; }
      let f = flag;
      if (isPromotedItem(x)) f = "promoted";
      else if (isRepostItem(x)) f = "reposted";
      const t = trackFromApi(x);
      if (t) {
        const had = db.tracks.get(t.path);
        if (had && had.description && !("description" in x)) t.description = had.description; // a slimmer copy of the track
        db.tracks.delete(t.path); // keep insertion order = recency, for the size cap
        db.tracks.set(t.path, t);
        if (f === "promoted") db.promoted.add(t.path);
        if (f === "reposted") db.reposted.add(t.path);
      }
      for (const k in x) if (k !== "user" && k !== "publisher_metadata" && k !== "media") visit(x[k], depth + 1, t ? undefined : f);
    };
    try { visit(json, 0, undefined); } catch (_) { /* malformed data: keep what we have */ }
    while (db.tracks.size > 6000) db.tracks.delete(db.tracks.keys().next().value);
    for (const s of [db.promoted, db.reposted]) while (s.size > 2000) s.delete(s.values().next().value);
    return db;
  }

  const isPreview = (t) => !!t && t.policy === "SNIP";

  /**
   * What to do with one track in a list. track: { path, user, artist, title, policy, durationMs, promoted, repost }
   * ctx: { stream: true on the Stream feed }. -> { action: "hide" | "dim" | null, reason }
   */
  function classify(track, cfg, rules, ctx) {
    const c = cfg || DEFAULTS;
    if (!track) return { action: null, reason: "" };
    if (c.promoted && track.promoted) return { action: "hide", reason: "promoted" };
    if (matchMute(track, rules)) return { action: "hide", reason: "muted" };
    if (c.hideReposts && track.repost && ctx && ctx.stream) return { action: "hide", reason: "repost" };
    const sec = Number(track.durationMs) > 0 ? Number(track.durationMs) / 1000 : 0;
    if (sec && c.minSeconds > 0 && sec < c.minSeconds) return { action: "hide", reason: "short" };
    if (sec && c.maxMinutes > 0 && sec > c.maxMinutes * 60) return { action: "hide", reason: "long" };
    if (isPreview(track)) {
      if (c.previews === "hide") return { action: "hide", reason: "preview" };
      if (c.previews === "dim") return { action: "dim", reason: "preview" };
    }
    return { action: null, reason: "" };
  }

  /** Why the now-playing track should be skipped ("preview" | "muted"), or "" to let it play. */
  function skipReason(track, cfg, rules) {
    const c = cfg || DEFAULTS;
    if (!track || !track.path) return "";
    if (matchMute(track, rules)) return "muted";
    if (c.skipPreviews && isPreview(track)) return "preview";
    return "";
  }

  /**
   * Limits automatic skipping: never skip a track the user just picked themselves, and stop after `max` skips in
   * `windowMs` (a queue made only of previews would otherwise spin through everything).
   */
  function createSkipGuard(opts) {
    const max = (opts && opts.max) || 6;
    const windowMs = (opts && opts.windowMs) || 30000;
    const pickMs = (opts && opts.pickMs) || 4000;
    let picked = { path: "", at: -Infinity };
    const times = [];
    return {
      userPicked(path, now) { picked = { path: String(path || ""), at: now }; },
      allow(path, now) {
        if (picked.path && picked.path === path && now - picked.at <= pickMs) return false;
        while (times.length && now - times[0] > windowMs) times.shift();
        if (times.length >= max) return false;
        times.push(now);
        return true;
      },
    };
  }

  // Elements hidden as SoundCloud upsells / promos / clutter. Kept narrow on purpose: SoundCloud reuses words like
  // "upsell" for modifiers on ordinary panels (.playControls__panel.m-upsell-styling), so the broad patterns are
  // scoped to the header, sidebars and modals.
  const SELECTORS = {
    upsells: [
      ".l-product-banners .banner.m-get_heard", ".l-product-banners .banner[class*='romotion']",
      ".firstFansPromotionBanner", "[class*='header__goUpsell']", ".header__upsellWrapper", ".creatorSubscriptionsButton",
      ".header [class*='psell']:not(.m-upsell-styling)", ".header [class*='GoPlus']", ".header [class*='goPlus']",
      ".l-sidebar-right [class*='psell']", ".l-sidebar-left [class*='psell']", ".modal [class*='psell']",
      "[class*='upsellBanner']", "[class*='UpsellBanner']", "[class*='upsellModal']", "[class*='UpsellModal']",
      "[class*='goPlusUpsell']", "[class*='GoPlusUpsell']", "[class*='smartNudge']", "[class*='SmartNudge']",
      ".sidebarModule.mobileApps", ".mobileApps", "[class*='appBanner']", "[class*='AppBanner']", ".smartbanner",
      "[class*='getTheApp']", "[class*='downloadApp']",
    ],
    promoted: [
      ".adBanner", "[class*='adSlot']", "[class*='AdSlot']", "[id^='div-gpt-ad']",
      "iframe[id^='google_ads']", ".sidebarModule.ad", ".sidebarModule[class*='romoted']", "[class*='displayAd']",
    ],
    clutter: [
      ".sidebarModule.whoToFollow", "[class*='whoToFollow']", "[class*='WhoToFollow']", ".sidebarModule.suggestedArtists",
      "[class*='artistTools']", "[class*='ArtistTools']", "[class*='creatorTools']", "[class*='artistShortcuts']",
      ".sidebarModule.promo", ".sidebarModule[class*='romo']", ".sidebarModule.creatorsLink",
    ],
  };
  // Track rows SoundCloud renders in feeds, search, charts, related lists and carousels.
  const ITEM_SELECTOR = [".soundList__item", ".searchList__item", ".trackList__item", ".systemPlaylistTrackList__item",
    ".soundBadgeList__item", ".badgeList__item", ".compactTrackList__item", ".playableTile", ".chartTracks__item"].join(",");
  // The row's own title/artwork link (never a nested row's: a playlist row contains track rows).
  const ITEM_LINK = ["a.soundTitle__title", "a.sound__coverArt", "a.playableTile__mainHeading", ".playableTile__mainHeading a",
    "a.playableTile__artworkLink", "a.trackItem__trackTitle", "a.soundBadge__title", "a.compactTrackListItem__content"].join(",");
  const UPSELL_TEXT = /^(?:(?:try|get|start|unlock|upgrade to|join)\s+(?:go\s*\+|go plus|soundcloud go|next pro|artist pro|artist|pro unlimited)(?:\s+(?:free|now|for free))?|upgrade(?: now)?|go\s*\+|artist pro|next pro|try it free|start free trial|get the app|open in app|download the app)$/i;
  const UPSELL_HREF = /^(?:https?:\/\/(?:checkout\.|www\.)?soundcloud\.com)?\/(?:go|gopro|pro|go-plus|artist-pro|next-pro|artists\/(?:pro|next-pro|artist-pro)|checkout)(?:[/?#]|$)|^https?:\/\/checkout\.soundcloud\.com/i;

  /** Does this header/sidebar link or button look like an upgrade nag? (text and/or href) */
  function isUpsellControl(text, href) {
    const t = String(text || "").replace(/\s+/g, " ").trim();
    if (t && t.length <= 40 && UPSELL_TEXT.test(t)) return true;
    return !!href && UPSELL_HREF.test(String(href));
  }

  /**
   * Record what SoundCloud's own api-v2 responses say about tracks (Go+ preview policy, duration, artist, promoted /
   * reposted) by watching the page's XHR/fetch responses and its server-rendered hydration data. Read-only: requests
   * and responses pass through untouched. Installed once per document, as early as possible (dom-ready).
   */
  function installHook(win) {
    if (!win) return null;
    if (win.__tunelyCleanerDb) return win.__tunelyCleanerDb;
    const db = { tracks: new Map(), promoted: new Set(), reposted: new Set(), version: 0 };
    win.__tunelyCleanerDb = db;
    const API = /^https:\/\/api-v2\.soundcloud\.com\//;
    // db.onUpdate (set by plugins/cleaner.js): new track data arrived, sweep again. Pushed, so the plugin needs no timer.
    const take = (j) => {
      if (!j || typeof j !== "object") return;
      collectFromApi(j, db);
      db.version++;
      if (typeof db.onUpdate === "function") { try { db.onUpdate(); } catch (_) { /* never break the page's request */ } }
    };
    try {
      const proto = win.XMLHttpRequest && win.XMLHttpRequest.prototype;
      const open = proto && proto.open;
      if (typeof open === "function") {
        proto.open = function (method, url) {
          try {
            if (API.test(String(url))) {
              this.addEventListener("load", function () {
                try {
                  const rt = this.responseType;
                  take(rt === "json" ? this.response : rt === "" || rt === "text" ? JSON.parse(this.responseText) : null);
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
            if (API.test(String(u)) && p && typeof p.then === "function") {
              p.then((r) => r.clone().json()).then(take, () => {});
            }
          } catch (_) { /* never break the page's request */ }
          return p;
        };
      }
    } catch (_) { /* no fetch */ }
    try { for (const h of win.__sc_hydration || []) take(h && h.data); } catch (_) { /* no hydration data */ }
    return db;
  }

  return { DEFAULTS, PREVIEW_MODES, SELECTORS, ITEM_SELECTOR, ITEM_LINK, installHook, sanitize, normalise, slugOf, parseMuteList, matchMute,
    trackPath, trackFromApi, collectFromApi, isPreview, classify, skipReason, createSkipGuard, isUpsellControl };
}

const lib = factory();

/** Plain data for the page plugin: sanitized config + parsed mute rules. */
function spec(settings) {
  const cfg = lib.sanitize(settings);
  return { cfg, rules: lib.parseMuteList(cfg.mute) };
}

/** Script the shell runs in the SoundCloud page at dom-ready: the library, then the api-v2 response hook. */
function pageLibScript() {
  return "window.__tunelyCleanerLib = window.__tunelyCleanerLib || (" + factory.toString() + ")();\n" +
    "window.__tunelyCleanerLib.installHook(window); true;";
}

module.exports = Object.assign({}, lib, { factory, spec, pageLibScript });
})();
