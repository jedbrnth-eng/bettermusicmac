// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// BetterMusicMac comment collector + Crowd Pulse for creators (runs in the SoundCloud page).
// The listener-facing Crowd Pulse (heat ribbon, DROP/HYPE markers, "Drop in 0:08", the D key) was removed; what is
// left here serves two features and draws nothing in the player bar:
//  - Crowd Pulse for creators (setting `creatorpulse`, window.__tunelyCreatorOn, default on; maths in
//    core/creator-pulse.js injected as window.__tunelyCreatorLib): ONLY on a track page whose uploader id equals the
//    signed-in user's id (both from data the page already has; either missing = nothing shown), a small card above the
//    player bar: "Most reactions at 12:34 · 23 ID requests", expandable to the reaction peaks, the "ID?" request
//    clusters (times + counts) and an honest "drop-off not available" note. Counts and fixed words only.
//  - Comment bubbles (Rave mode, setting off by default) read cleaned texts through comments(); only kept while on.
// The shell injects core/crowd-pulse.js (window.__tunelyPulseLib, with its read-only api-v2 comment hook) at dom-ready,
// only while one of those two settings is on. It only reads comments the page already fetched for itself.
// Track ids and durations come from the Cleaner's read-only track records (window.__tunelyCleanerDb).
// Off (window.__tunelyPulseOn !== true): no ticking, no parsing, nothing drawn.
(function () {
  "use strict";
  if (window.__tunelyPulse) {
    try { window.__tunelyPulse.setEnabled(window.__tunelyPulseOn === true); } catch (_) {}
    try { if (window.__tunelyPulse.setCreator) window.__tunelyPulse.setCreator(window.__tunelyCreatorOn !== false); } catch (_) {}
    return;
  }
  const lib = window.__tunelyPulseLib;
  if (!lib) return; // library not injected (old shell): do nothing
  const db = lib.installHook(window) || lib.createDb();

  const BADGE = ".playbackSoundBadge__titleLink";
  const TICK_MS = 1000;
  const fin = (v) => typeof v === "number" && Number.isFinite(v);

  let enabled = window.__tunelyPulseOn === true;
  let creatorOn = window.__tunelyCreatorOn !== false;
  let timer = null;
  let playing = null; // { path, id, durationMs, commentCount, a: analyse() result }

  // ---- what is playing / what page is this (paths only; ids + durations from the Cleaner's track records) ----
  function trackPath(href) {
    const m = /^(?:https?:\/\/(?:www\.|m\.)?soundcloud\.com)?(\/[^?#]*)/i.exec(String(href || ""));
    if (!m) return "";
    const segs = m[1].split("/").filter(Boolean);
    if (segs.length !== 2 || !/^[\w-]{1,64}$/.test(segs[0]) || !/^[\w.%~-]{1,200}$/.test(segs[1])) return "";
    return ("/" + segs[0] + "/" + segs[1]).toLowerCase();
  }
  function trackInfo(path) {
    if (!path) return null;
    const cdb = window.__tunelyCleanerDb;
    const t = cdb && cdb.tracks && typeof cdb.tracks.get === "function" ? cdb.tracks.get(path) : null;
    if (!t || !(t.id > 0) || !(t.durationMs > 0) || t.policy === "SNIP") return null; // Go+ previews: no map
    return { path, id: t.id, durationMs: t.durationMs, commentCount: t.commentCount > 0 ? t.commentCount : 0,
      uploaderId: Number.isSafeInteger(t.userId) && t.userId > 0 ? t.userId : 0 };
  }
  function playingPath() {
    const a = document.querySelector(BADGE);
    return a ? trackPath(a.getAttribute("href")) : "";
  }
  // signed-in SoundCloud renders pages in a full-page iframe; the classic hero underneath is not what is on screen
  const iframeLayout = () => !!document.querySelector("iframe.webiIframe") ||
    !!(document.body && document.body.classList && document.body.classList.contains("crossfade-iframe-active"));

  // ---- player (Player+ owns the media element: window.__tunelyPlayer) ----
  function player() { const p = window.__tunelyPlayer; return p && typeof p.state === "function" ? p : null; }
  function seekMs(ms) {
    const p = player();
    try { return !!(p && p.exec({ op: "seek", t: Math.max(0, ms) / 1000 })); } catch (_) { return false; }
  }
  const fmt = (n) => String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  // ---- Crowd Pulse for creators: summary card on the signed-in user's own track page ----
  const CARD_ID = "tunely-creator-pulse";
  const creator = { node: null, key: "", open: false, dismissed: new Set(), view: null };
  const creatorLib = () => { const c = window.__tunelyCreatorLib; return c && typeof c.creatorFor === "function" ? c : null; };
  /** The page's own track path: the top document, or (signed-in iframe layout) the same-origin page iframe. */
  function pagePath() {
    let p = trackPath(location.pathname);
    if (iframeLayout()) {
      try {
        const f = document.querySelector("iframe.webiIframe");
        const l = f && f.contentWindow && f.contentWindow.location;
        const q = l ? trackPath(l.pathname) : "";
        if (q) p = q;
      } catch (_) { /* cross-origin: keep the top path */ }
    }
    return p;
  }
  function clearCreator() { if (creator.node) creator.node.remove(); creator.node = null; creator.key = ""; creator.view = null; }
  function el(tag, text, css) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text; // fixed words, clocks and counts only
    if (css) Object.assign(e.style, css);
    return e;
  }
  function cardBottom() {
    try {
      const b = document.querySelector(".playControls");
      const r = b && b.getBoundingClientRect ? b.getBoundingClientRect() : null;
      const h = window.innerHeight;
      if (r && r.top > 0 && fin(h) && h > r.top) return Math.round(h - r.top + 10);
    } catch (_) { /* */ }
    return 60;
  }
  function timeButton(text, t, canSeek, title) {
    const b = el("button", text, { font: "600 11px/1.3 system-ui, sans-serif", color: "#fff", background: "rgba(255,255,255,0.08)", border: "0",
      borderRadius: "4px", padding: "2px 6px", margin: "2px 4px 2px 0", cursor: canSeek ? "pointer" : "default", fontVariantNumeric: "tabular-nums" });
    b.type = "button";
    b.setAttribute("data-t", String(Math.round(t)));
    b.setAttribute("title", title + (canSeek ? ". Click to jump" : ". Play this track to jump"));
    if (canSeek) b.addEventListener("click", (e) => { try { e.preventDefault(); e.stopPropagation(); } catch (_) { /* */ } seekMs(t); });
    return b;
  }
  const stop2 = (e) => { try { e.preventDefault(); e.stopPropagation(); } catch (_) { /* */ } };
  function buildCard(v, info, canSeek) {
    const C = creatorLib();
    const root = el("div", null, { position: "fixed", left: "16px", bottom: cardBottom() + "px", zIndex: "2147483000", maxWidth: "340px",
      background: "rgba(18,18,24,0.94)", color: "#fff", borderRadius: "8px", padding: "8px 10px", boxShadow: "0 4px 18px rgba(0,0,0,0.45)",
      font: "500 12px/1.35 system-ui, sans-serif", pointerEvents: "auto", border: "1px solid rgba(255,90,140,0.45)" });
    root.id = CARD_ID;
    root.setAttribute("data-tunely-creator", String(info.id));
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "Crowd Pulse for creators");
    const head = el("div", null, { display: "flex", alignItems: "center", gap: "6px" });
    head.appendChild(el("span", "CREATOR PULSE \u00b7 YOUR UPLOAD", { font: "700 9px/1 system-ui, sans-serif", letterSpacing: "0.08em", color: "rgba(255,120,160,0.95)", flex: "1" }));
    const more = el("button", creator.open ? "Less" : "Details", { font: "600 10px/1 system-ui, sans-serif", color: "#fff", background: "rgba(255,255,255,0.12)",
      border: "0", borderRadius: "4px", padding: "3px 6px", cursor: "pointer" });
    more.type = "button";
    more.setAttribute("data-tunely-creator-more", "");
    more.setAttribute("aria-expanded", String(creator.open));
    more.addEventListener("click", (e) => { stop2(e); creator.open = !creator.open; creator.key = ""; tickCreator(); });
    const close = el("button", "\u00d7", { font: "600 13px/1 system-ui, sans-serif", color: "rgba(255,255,255,0.7)", background: "transparent", border: "0", padding: "0 2px", cursor: "pointer" });
    close.type = "button";
    close.setAttribute("data-tunely-creator-close", "");
    close.setAttribute("title", "Hide for this track");
    close.addEventListener("click", (e) => { stop2(e); creator.dismissed.add(info.id); clearCreator(); });
    head.appendChild(more); head.appendChild(close);
    root.appendChild(head);
    const sum = el("div", v.summary, { font: "600 13px/1.35 system-ui, sans-serif", marginTop: "4px", fontVariantNumeric: "tabular-nums" });
    sum.setAttribute("data-tunely-creator-summary", "");
    root.appendChild(sum);
    if (creator.open) {
      const sec = (t) => root.appendChild(el("div", t, { font: "700 9px/1 system-ui, sans-serif", letterSpacing: "0.08em", color: "rgba(255,255,255,0.6)", margin: "8px 0 2px" }));
      sec("WHERE LISTENERS REACT");
      const r1 = el("div"); r1.setAttribute("data-tunely-creator-reactions", "");
      if (v.reactions.length) {
        for (const p of v.reactions) r1.appendChild(timeButton(p.label + " " + C.clock(p.t) + " \u00b7 " + fmt(p.count), p.t, canSeek, p.label + " at " + C.clock(p.t) + " (" + fmt(p.count) + " comments)"));
      } else r1.appendChild(el("span", "No clear peak in the loaded comments yet", { color: "rgba(255,255,255,0.7)" }));
      root.appendChild(r1);
      sec("ID? REQUESTS (PEOPLE ASKING WHAT THE TRACK IS)");
      const r2 = el("div"); r2.setAttribute("data-tunely-creator-ids", "");
      if (v.clusters.length) {
        for (const c of v.clusters) r2.appendChild(timeButton(C.clock(c.t) + " \u00d7" + c.count, c.t, canSeek, c.count + " ID request" + (c.count === 1 ? "" : "s") + " around " + C.clock(c.t)));
      } else r2.appendChild(el("span", "None in the loaded comments", { color: "rgba(255,255,255,0.7)" }));
      root.appendChild(r2);
      root.appendChild(el("div", C.DROP_OFF_NOTE, { marginTop: "8px", color: "rgba(255,255,255,0.6)", font: "500 10px/1.35 system-ui, sans-serif" }));
      root.appendChild(el("div", "From " + fmt(v.used) + (info.commentCount > v.used ? " of " + fmt(info.commentCount) : "") + " comments SoundCloud loaded. Comment text is never shown.",
        { marginTop: "2px", color: "rgba(255,255,255,0.5)", font: "500 10px/1.35 system-ui, sans-serif" }));
    }
    return root;
  }
  function tickCreator() {
    const C = creatorLib();
    if (!enabled || !creatorOn || !C) { clearCreator(); return; }
    const info = trackInfo(pagePath());
    const v = info && !creator.dismissed.has(info.id) ? C.creatorFor(info, db.meId, lib.commentsFor(db, info.id), analysisFor(info)) : null;
    if (!v) { clearCreator(); return; }
    const canSeek = !!playing && playing.id === info.id;
    const key = info.id + ":" + db.version + ":" + canSeek + ":" + creator.open + ":" + v.summary;
    const root = document.documentElement;
    if (creator.node && creator.key === key && root && root.contains(creator.node)) {
      const b = cardBottom() + "px";
      if (creator.node.style.bottom !== b) creator.node.style.bottom = b;
      creator.view = v;
      return;
    }
    clearCreator();
    if (!root) return;
    const node = buildCard(v, info, canSeek);
    root.appendChild(node);
    creator.node = node; creator.key = key; creator.view = v;
  }
  function setCreator(on) { creatorOn = on === true; window.__tunelyCreatorOn = creatorOn; if (!creatorOn) clearCreator(); else tick(); return creatorOn; }

  const cache = new Map(); // track id -> { version, a }
  function analysisFor(info) {
    const c = cache.get(info.id);
    if (c && c.version === db.version && c.dur === info.durationMs) return c.a;
    const a = lib.analyse(lib.commentsFor(db, info.id), info.durationMs);
    cache.set(info.id, { version: db.version, dur: info.durationMs, a });
    while (cache.size > 8) cache.delete(cache.keys().next().value);
    return a;
  }

  function tick() {
    if (!enabled) return;
    try {
      const pp = playingPath();
      const info = trackInfo(pp);
      playing = info ? Object.assign({}, info, { a: analysisFor(info) }) : null;
    } catch (_) { /* DOM mid-update: the next tick retries */ }
    try { tickCreator(); } catch (_) { /* the next tick retries */ }
  }

  function start() { if (!timer) timer = setInterval(tick, TICK_MS); tick(); }
  function stop() {
    if (timer) clearInterval(timer); timer = null;
    clearCreator(); playing = null; cache.clear();
  }

  function setEnabled(on) {
    enabled = on === true;
    window.__tunelyPulseOn = enabled; // the comment hook parses nothing while off
    if (enabled) start(); else stop();
    return enabled;
  }

  let bubbleCache = null; // { key, data }: the same object until the comments or the track change (cheap to poll)
  window.__tunelyPulse = Object.freeze({
    setEnabled,
    isEnabled: () => enabled,
    /** Crowd Pulse for creators on/off (setting `creatorpulse`). */
    setCreator,
    /** The creator view on screen (plain data: times, counts, fixed labels), or null (not your track / off). */
    creator() {
      const v = enabled && creatorOn ? creator.view : null;
      return v ? JSON.parse(JSON.stringify(v)) : null;
    },
    /** How many comments of the playing track the page has loaded (Rave mode's bubbles note). 0 = none / off. */
    used() { return enabled && playing ? playing.a.used : 0; },
    /** Comment bubbles (Rave mode): the playing track's cleaned texts [{ t, text }] in time order. null unless the
     *  bubbles setting is on (only then does the collector keep any text). */
    comments() {
      if (!enabled || !playing || window.__tunelyBubblesOn !== true) { bubbleCache = null; return null; }
      const key = playing.id + ":" + db.version;
      if (!bubbleCache || bubbleCache.key !== key) {
        const list = typeof lib.textsFor === "function" ? lib.textsFor(db, playing.id) : [];
        bubbleCache = { key, data: Object.freeze({ key, path: playing.path, list: Object.freeze(list.map((c) => Object.freeze({ t: c.t, text: c.text }))) }) };
      }
      return bubbleCache.data;
    },
  });
  setEnabled(enabled);
})();
