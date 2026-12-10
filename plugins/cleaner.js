// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// BetterMusicMac Cleaner (runs in the SoundCloud page). Hides upsells, promoted slots and muted tracks, dims or hides Go+
// previews, and skips a preview/muted track that starts playing from the queue. The rules live in core/cleaner.js:
// the shell injects that library (window.__tunelyCleanerLib, with its read-only api-v2 hook) at dom-ready and the
// settings as plain data (window.__tunelyCleanerSpec). Every step is wrapped: if SoundCloud's DOM changes, the
// feature quietly does less instead of breaking the page. Nothing here unlocks or fetches anything.
(function () {
  "use strict";
  if (window.__tunelyCleaner) { try { window.__tunelyCleaner.configure(window.__tunelyCleanerSpec); } catch (_) {} return; }
  const lib = window.__tunelyCleanerLib;
  if (!lib) return; // library not injected (old shell): do nothing
  const db = lib.installHook(window) || { tracks: new Map(), promoted: new Set(), reposted: new Set(), version: 0 };

  const HIDE = "data-tunely-hide";
  const DIM = "data-tunely-dim";
  const root = document.documentElement;
  let cfg = lib.sanitize(null);
  let rules = [];
  const guard = lib.createSkipGuard({ max: 6, windowMs: 30000, pickMs: 4000 });

  // ---- counters: unique things hidden per document, carried over reloads in this tab's sessionStorage ----
  const COUNT_KEY = "tunely.cleaner.counts";
  const seen = new Set();
  let counts = { hidden: 0, dimmed: 0, skipped: 0 };
  try { const c = JSON.parse(sessionStorage.getItem(COUNT_KEY) || "null"); if (c) for (const k in counts) counts[k] = Math.max(0, Number(c[k]) || 0); } catch (_) {}
  const bump = (kind, key) => {
    if (key) { if (seen.has(kind + key)) return; seen.add(kind + key); }
    counts[kind]++;
    try { sessionStorage.setItem(COUNT_KEY, JSON.stringify(counts)); } catch (_) {}
  };

  const mark = (el, reason, key) => {
    if (el.getAttribute(HIDE) === reason) return;
    el.removeAttribute(DIM);
    el.setAttribute(HIDE, reason);
    bump("hidden", key || reason + ":" + (el.className || el.tagName));
  };
  const dim = (el, key) => {
    if (el.hasAttribute(DIM)) return;
    el.setAttribute(DIM, "preview");
    el.removeAttribute(HIDE);
    bump("dimmed", key);
  };
  const clear = (el) => { el.removeAttribute(HIDE); el.removeAttribute(DIM); };

  const text = (el) => (el ? String(el.textContent || "").replace(/\s+/g, " ").trim() : "");
  const isStream = () => /^\/(feed|stream)(\/|$)/.test(location.pathname);

  // ---- upsells, ad slots, clutter (selectors from core/cleaner.js) ----
  function sweepSelectors(kind, on) {
    if (!on) return;
    for (const sel of lib.SELECTORS[kind]) {
      let els;
      try { els = document.querySelectorAll(sel); } catch (_) { continue; } // selector the engine rejects: skip it
      for (const el of els) {
        if (el === document.body || el === root || el.closest("[" + HIDE + "]")) continue; // already hidden (or inside)
        if (el.querySelector("video, audio, .playControls")) continue; // never hide the player
        mark(el, kind, kind + ":" + sel);
      }
    }
  }
  function sweepUpsellControls() {
    if (!cfg.upsells) return;
    const scopes = document.querySelectorAll("header, .header, .l-sidebar-right, .l-sidebar-left, .modal, .l-product-banners, [role='dialog']");
    for (const scope of scopes) {
      for (const el of scope.querySelectorAll("a, button")) {
        if (el.hasAttribute(HIDE) || el.closest(".header__app__custombtns, .headerSearch, .header__navMenu")) continue;
        if (lib.isUpsellControl(text(el), el.getAttribute("href"))) {
          // hide the list item / wrapper it sits in when that holds nothing else
          const wrap = el.parentElement && el.parentElement.children.length === 1 && /^(LI|DIV|SPAN)$/.test(el.parentElement.tagName) ? el.parentElement : el;
          mark(wrap, "upsells", "upsell-control:" + text(el) + "|" + (el.getAttribute("href") || ""));
        }
      }
    }
    // product banners that sell a plan (keep any other kind of banner, e.g. account notices)
    for (const b of document.querySelectorAll(".l-product-banners .banner")) {
      if (!b.hasAttribute(HIDE) && /\b(go\+|go plus|artist pro|next pro|upgrade|get heard|free trial|subscribe|% off)\b/i.test(text(b))) mark(b, "upsells", "banner:" + text(b).slice(0, 60));
    }
  }

  // ---- track rows ----
  function rowTrack(row) {
    const nested = row.querySelector(lib.ITEM_SELECTOR);
    let link = row.querySelector(lib.ITEM_LINK);
    if (nested && link && nested.contains(link)) link = null; // that link belongs to a nested row
    let path = link ? lib.trackPath(link.getAttribute("href")) : "";
    if (!path && !link && !nested) {
      for (const a of row.querySelectorAll("a[href]")) { path = lib.trackPath(a.getAttribute("href")); if (path) break; }
    }
    if (!path) return null;
    const known = db.tracks.get(path);
    const t = known ? Object.assign({}, known) : { path, user: path.split("/")[1], artist: "", title: "", policy: "", durationMs: 0 };
    if (!t.artist) t.artist = text(row.querySelector(".soundTitle__usernameText, .soundTitle__username, .playableTile__usernameHeading, .trackItem__username, .soundBadge__username"));
    if (!t.title) t.title = (link && (link.getAttribute("title") || text(link))) || "";
    t.promoted = db.promoted.has(path) || !!row.querySelector("[class*='romoted'], .sc-promoted-icon") ||
      /^(promoted|sponsored)\b/i.test(text(row.querySelector(".soundContext, .soundContext__line")));
    t.repost = (isStream() && db.reposted.has(path)) || !!row.querySelector(".soundContext__repost, .soundContext .sc-ministats-reposts, .soundContext [class*='repost']");
    return t;
  }

  function sweepRows() {
    const ctx = { stream: isStream() };
    for (const row of document.querySelectorAll(lib.ITEM_SELECTOR)) {
      try {
        const t = rowTrack(row);
        const r = t ? lib.classify(t, cfg, rules, ctx) : { action: null };
        if (r.action === "hide") mark(row, r.reason, r.reason + ":" + t.path);
        else if (r.action === "dim") dim(row, "preview:" + t.path);
        else if (row.hasAttribute(HIDE) || row.hasAttribute(DIM)) clear(row);
      } catch (_) { /* odd row: leave it alone */ }
    }
  }

  // ---- now playing: skip previews / muted tracks that start from the queue ----
  let lastPlaying = "";
  function nowPlaying() {
    const a = document.querySelector(".playbackSoundBadge__titleLink");
    const path = a ? lib.trackPath(a.getAttribute("href")) : "";
    if (!path) return null;
    const known = db.tracks.get(path);
    const t = known ? Object.assign({}, known) : { path, user: path.split("/")[1], artist: "", title: "", policy: "" };
    if (!t.artist) t.artist = text(document.querySelector(".playbackSoundBadge__lightLink"));
    if (!t.title) t.title = a.getAttribute("title") || "";
    return t;
  }
  function checkPlayer() {
    const t = nowPlaying();
    if (!t || t.path === lastPlaying) return;
    // a track whose data has not arrived yet is re-checked on the next tick
    if (!db.tracks.has(t.path) && !lib.matchMute(t, rules)) return;
    lastPlaying = t.path;
    const why = lib.skipReason(t, cfg, rules);
    if (!why || !guard.allow(t.path, Date.now())) return;
    const next = document.querySelector(".playControls__next, .skipControl__next");
    if (next && !next.disabled && !next.classList.contains("disabled")) {
      next.click();
      bump("skipped", "");
    }
  }
  // A track the user starts themselves (its own play button, or its page) is theirs to hear: never auto-skip it.
  document.addEventListener("click", (e) => {
    try {
      const btn = e.target instanceof Element && e.target.closest(".sc-button-play, .playButton, .playableTile__playButton, .soundTitle__playButton, .fullHero__playButton, .compactTrackListItem, .trackItem");
      if (!btn) return;
      const row = btn.closest(lib.ITEM_SELECTOR);
      const t = row ? rowTrack(row) : { path: lib.trackPath(location.pathname) };
      if (t && t.path) guard.userPicked(t.path, Date.now());
    } catch (_) {}
  }, true);

  // ---- scheduling: one throttled pass after DOM changes, plus a slow safety tick ----
  function pass() {
    try {
      root.classList.toggle("tunely-clean-upsells", cfg.upsells);
      root.classList.toggle("tunely-clean-promoted", cfg.promoted);
      root.classList.toggle("tunely-clean-clutter", cfg.clutter);
      sweepSelectors("upsells", cfg.upsells);
      sweepSelectors("promoted", cfg.promoted);
      sweepSelectors("clutter", cfg.clutter);
      sweepUpsellControls();
      sweepRows();
    } catch (_) { /* fail silent */ }
  }
  let timer = null;
  let lastRun = 0;
  const schedule = () => {
    if (timer) return;
    const wait = Math.max(0, 400 - (Date.now() - lastRun));
    timer = setTimeout(() => { timer = null; lastRun = Date.now(); pass(); }, wait);
  };
  // Page changes come from the shared watcher (plugins/page-watch.js: one MutationObserver for every plugin), new track
  // data from the api-v2 hook itself (core/cleaner.js calls db.onUpdate); no timer. A track whose data has not arrived
  // yet is re-checked when it does.
  const onChange = () => { schedule(); try { checkPlayer(); } catch (_) {} };
  db.onUpdate = onChange;
  if (window.__tunelyPage) window.__tunelyPage.onChange(onChange);
  else (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push((page) => page.onChange(onChange)); // injected before the watcher: it subscribes us on arrival

  function configure(spec) {
    try {
      cfg = lib.sanitize(spec && spec.cfg);
      rules = Array.isArray(spec && spec.rules) ? spec.rules.filter((r) => r && typeof r.value === "string") : [];
    } catch (_) { return; }
    for (const el of document.querySelectorAll("[" + HIDE + "], [" + DIM + "]")) clear(el);
    lastPlaying = "";
    pass();
  }

  window.__tunelyCleaner = Object.freeze({
    configure,
    stats: () => ({ hidden: counts.hidden, dimmed: counts.dimmed, skipped: counts.skipped, tracksKnown: db.tracks.size }),
  });
  configure(window.__tunelyCleanerSpec);
})();
