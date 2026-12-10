// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Shared page-change watcher for every BetterMusicMac plugin in the SoundCloud page (guest). Push, not poll: the plugins used
// to run ~10 timers (0.15-1.8 s) that re-scraped the page and re-mounted their chips forever, even while paused.
// Now ONE MutationObserver plus the media elements' own events drive them, so nothing runs while nothing changes.
//
//   __tunelyPage.onChange(fn)  fn() after the page changed (DOM mutations, a media element started / stopped / loaded /
//                              seeked, window resize). Coalesced: at most one run per GAP_MS, the trailing change is
//                              never dropped. Also runs once right after subscribing (a plugin's first mount).
//   __tunelyPage.onMedia(fn)   fn(type, el) on every media event of every element we know (timeupdate included), raw.
//   __tunelyPage.playing()     true while a known media element is playing.
//   __tunelyPage.stats()       proof hook: { flushes, media, timers, observing }.
//
// SoundCloud plays through DETACHED <audio> elements (createElement, never appended), so their events never reach
// document. The play() hook below learns every element the page plays and listens on it directly; elements that ARE in
// the DOM are also caught by capture listeners on document. Mutations our own subscribers make during a flush are
// dropped (takeRecords), so re-mounting a chip cannot wake the watcher again. Injected once per document, normally
// first; a plugin that arrives earlier pushes fn(page) onto window.__tunelyPageQueue and is subscribed when we load.
(function () {
  if (window.__tunelyPage) return;
  const GAP_MS = 300;
  const MEDIA_EVENTS = ["play", "playing", "pause", "ended", "timeupdate", "seeked", "ratechange", "loadedmetadata", "durationchange", "emptied"];
  // events that change what the page shows (timeupdate does not: the clock text is a DOM mutation of its own)
  const STATE_EVENTS = new Set(["play", "pause", "ended", "seeked", "loadedmetadata", "emptied"]);
  const now = () => (window.performance && typeof window.performance.now === "function" ? window.performance.now() : Date.now());

  const changeSubs = [], mediaSubs = [];
  const known = new Set();        // media elements we listen on (a few per page: SoundCloud swaps between two)
  const listened = new WeakSet();
  const stats = { flushes: 0, media: 0, timers: 0, observing: false };
  let mo = null, lastFlush = -Infinity, trailing = null, flushing = false;
  const warned = new Set();
  function warnOnce(kind, e) {
    if (warned.has(kind)) return;
    warned.add(kind);
    try { console.warn("[tunely page-watch] " + kind + ": " + (e && e.message ? e.message : e)); } catch (_) { /* no console */ }
  }

  function flush() {
    trailing = null;
    lastFlush = now();
    stats.flushes++;
    flushing = true;
    try {
      for (const fn of changeSubs.slice()) { try { fn(); } catch (e) { warnOnce("subscriber", e); } }
    } finally {
      flushing = false;
      // our own subscribers' DOM writes (chip re-mounts, labels) are not page changes
      if (mo && typeof mo.takeRecords === "function") { try { mo.takeRecords(); } catch (_) { /* */ } }
    }
  }
  function changed() {
    if (flushing || trailing) return;
    const wait = GAP_MS - (now() - lastFlush);
    if (wait <= 0) { flush(); return; }
    stats.timers++;
    trailing = setTimeout(flush, wait);
  }

  const seenEvents = new WeakSet(); // an in-DOM element's first event reaches us twice (capture, then its new listener)
  function onMediaEvent(e) {
    const el = e && e.target;
    if (!el) return;
    if (typeof e === "object") { if (seenEvents.has(e)) return; seenEvents.add(e); }
    if (!listened.has(el)) listen(el); // an in-DOM element caught by the capture listener
    stats.media++;
    for (const fn of mediaSubs.slice()) { try { fn(e.type, el); } catch (err) { warnOnce("media subscriber", err); } }
    if (STATE_EVENTS.has(e.type)) changed();
  }
  function listen(el) {
    if (!el || listened.has(el) || typeof el.addEventListener !== "function") return;
    listened.add(el);
    known.add(el);
    // keep the list short if the page makes a new element per track: forget old paused ones (their listeners stay)
    if (known.size > 8) for (const k of known) { if (known.size <= 8) break; try { if (k !== el && k.paused) known.delete(k); } catch (_) { known.delete(k); } }
    for (const t of MEDIA_EVENTS) el.addEventListener(t, onMediaEvent);
  }

  const MP = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
  if (MP && typeof MP.play === "function" && !MP.play.__tunelyPage) {
    const origPlay = MP.play;
    const hooked = function play() {
      try { listen(this); } catch (_) { /* never break playback */ }
      return origPlay.apply(this, arguments);
    };
    hooked.__tunelyPage = true;
    for (const k of ["__tunelyFx", "__tunelyPP"]) if (origPlay[k]) hooked[k] = true; // keep other hooks' markers visible
    MP.play = hooked;
  }
  try {
    if (document.addEventListener) for (const t of MEDIA_EVENTS) document.addEventListener(t, (e) => { if (e && e.target && !listened.has(e.target)) onMediaEvent(e); }, true);
  } catch (_) { /* */ }
  try { if (window.addEventListener) window.addEventListener("resize", changed); } catch (_) { /* */ }

  try {
    if (typeof window.MutationObserver === "function" && document.documentElement) {
      mo = new window.MutationObserver(() => changed());
      // class: SoundCloud's play button state and the signed-in iframe layout; title: the like button. style, our own
      // marker attributes and the progress bar are left out on purpose.
      mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "title"] });
      stats.observing = true;
    } else warnOnce("no MutationObserver", "plugins will only update on media events");
  } catch (e) { warnOnce("observe failed", e); }

  window.__tunelyPage = Object.freeze({
    onChange(fn) {
      if (typeof fn !== "function") return () => {};
      changeSubs.push(fn);
      try { fn(); } catch (e) { warnOnce("subscriber", e); }
      if (mo && typeof mo.takeRecords === "function") { try { mo.takeRecords(); } catch (_) { /* */ } }
      return () => { const i = changeSubs.indexOf(fn); if (i >= 0) changeSubs.splice(i, 1); };
    },
    onMedia(fn) {
      if (typeof fn !== "function") return () => {};
      mediaSubs.push(fn);
      return () => { const i = mediaSubs.indexOf(fn); if (i >= 0) mediaSubs.splice(i, 1); };
    },
    playing() { for (const el of known) { try { if (!el.paused && !el.ended) return true; } catch (_) { /* gone */ } } return false; },
    stats: () => Object.assign({}, stats, { subscribers: changeSubs.length, mediaSubscribers: mediaSubs.length, elements: known.size }),
  });

  // Plugins that were injected before us (the shell's dom-ready SCI poller, a slow dom-ready chain on a busy page)
  // queued their subscription in window.__tunelyPageQueue instead of giving up: subscribe them now, in order.
  const waiting = window.__tunelyPageQueue;
  try { delete window.__tunelyPageQueue; } catch (_) { window.__tunelyPageQueue = undefined; }
  if (Array.isArray(waiting)) for (const fn of waiting) { try { if (typeof fn === "function") fn(window.__tunelyPage); } catch (e) { warnOnce("queued subscriber", e); } }
})();
