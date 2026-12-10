// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Player+ (injected into the SoundCloud page). A thin actuator: it reports the player state and executes
// plain commands; every decision (resume points, speed steps, loop points, the command allow-list) is made by
// the shell with core/player-plus.js. Its own small panel in the play bar only *asks* for commands through the
// message bus (__bsc("PlayerPlus", "<command>")), which the shell validates.
// Also fills the gaps in SoundCloud's Media Session (macOS Now Playing / Control Center): SoundCloud sets the
// metadata and play / pause / seek +-, but not next / previous / seek-to or the position.
// DOM changes are expected: every lookup is optional, every tick is try/catch'd, and the feature just does nothing.
(function () {
  if (window.__tunelyPlayer) return; // injected twice into one page context
  window.__bsc = window.__bsc || function (type, value) { try { if (window.__tunelyBus) window.__tunelyBus.send(type, value); } catch (_) { /* bus unavailable */ } };
  const CHIP_ID = "tunely-pp-chip", POP_ID = "tunely-pp-pop", TOAST_ID = "tunely-pp-toast";
  const fin = (v) => typeof v === "number" && Number.isFinite(v);

  let media = null;            // the element SoundCloud is (or last was) playing through
  let want = { rate: 1, pitch: true };
  let loop = { a: null, b: null };
  const scActions = new Set(); // media-session actions SoundCloud registered itself
  const ourActions = new Set();

  const isMedia = (el) => !!el && typeof el.play === "function" && "currentTime" in el;

  // SoundCloud plays through DETACHED media elements, so hook play() (main world) to learn which one sounds.
  const MP = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
  if (MP && typeof MP.play === "function" && !MP.play.__tunelyPP) {
    const origPlay = MP.play;
    const hooked = function play() {
      try { if (isMedia(this) && !(this.muted && media && this !== media)) { media = this; applyWanted(); } } catch (_) { /* never break playback */ }
      return origPlay.apply(this, arguments);
    };
    hooked.__tunelyPP = true;
    if (origPlay.__tunelyFx) hooked.__tunelyFx = true; // keep Audio FX's "already hooked" marker visible
    MP.play = hooked;
  }
  function el() {
    if (media) return media;
    const list = document.querySelectorAll("audio,video");
    for (let i = 0; i < list.length; i++) if (!list[i].paused) return (media = list[i]);
    return null;
  }

  // Record which Media Session actions SoundCloud sets, so we only fill gaps and never replace its handlers.
  const ms = navigator.mediaSession;
  if (ms && typeof ms.setActionHandler === "function" && !ms.setActionHandler.__tunelyPP) {
    const orig = ms.setActionHandler.bind(ms);
    const wrapped = function (action, handler) {
      if (!wrapped.__ours) { if (handler) scActions.add(action); else scActions.delete(action); }
      return orig(action, handler);
    };
    wrapped.__tunelyPP = true;
    ms.setActionHandler = wrapped;
  }
  function setOurs(action, fn) {
    try { ms.setActionHandler.__ours = true; ms.setActionHandler(action, fn); ourActions.add(action); }
    catch (_) { /* action not supported here */ } finally { try { ms.setActionHandler.__ours = false; } catch (_) { /* */ } }
  }
  function click(sel) { const b = document.querySelector(sel); if (b) { b.click(); return true; } return false; }
  const BTN = {
    play: ".playControls__elements .playControls__play",
    next: ".playControls__elements .playControls__next",
    prev: ".playControls__elements .playControls__prev",
    like: ".playbackSoundBadge__actions .playbackSoundBadge__like, .playControls .sc-button-like",
  };

  function fillMediaSession(e) {
    if (!ms) return;
    const handlers = {
      nexttrack: () => click(BTN.next),
      previoustrack: () => click(BTN.prev),
      seekto: (d) => { const m = el(); if (m && d && fin(d.seekTime)) { if (d.fastSeek && typeof m.fastSeek === "function") m.fastSeek(d.seekTime); else m.currentTime = d.seekTime; } },
      seekbackward: (d) => { const m = el(); if (m) m.currentTime = Math.max(0, m.currentTime - ((d && d.seekOffset) || 10)); },
      seekforward: (d) => { const m = el(); if (m) m.currentTime = Math.min((m.duration || Infinity) - 1, m.currentTime + ((d && d.seekOffset) || 10)); },
      play: () => { if (document.querySelector(BTN.play + ":not(.playing)")) click(BTN.play); },
      pause: () => { if (document.querySelector(BTN.play + ".playing")) click(BTN.play); },
    };
    for (const a of Object.keys(handlers)) if (!scActions.has(a) && !ourActions.has(a)) setOurs(a, handlers[a]);
    // metadata: SoundCloud sets it; only fill in when it is missing
    if (!ms.metadata && typeof window.MediaMetadata === "function") {
      const info = badge();
      if (info.title) {
        const art = info.cover ? [{ src: info.cover, sizes: "500x500", type: "image/jpeg" }] : [];
        try { ms.metadata = new window.MediaMetadata({ title: info.title, artist: info.artist, artwork: art }); } catch (_) { /* */ }
      }
    }
    if (e && fin(e.duration) && e.duration > 0 && typeof ms.setPositionState === "function") {
      try { ms.setPositionState({ duration: e.duration, position: Math.min(e.currentTime, e.duration), playbackRate: e.playbackRate || 1 }); } catch (_) { /* */ }
    }
  }

  function clockToSec(s) {
    const p = String(s || "").trim().split(":").map(Number);
    if (!p.length || p.some((n) => !Number.isFinite(n))) return 0;
    return p.reduce((acc, n) => acc * 60 + n, 0);
  }
  // The clock at the right of the seek bar is the length ("3:49") or, once clicked, the time left ("-3:21"; SoundCloud
  // keeps that choice). Time left + time passed is the length; anything unreadable is 0 (unknown), never negative.
  function pageLength(s) {
    const v = String(s || "").trim();
    if (!/^[-\u2212]?\d{1,2}(?::\d{2}){1,2}$/.test(v)) return 0;
    if (!/^[-\u2212]/.test(v)) return clockToSec(v);
    const passed = document.querySelectorAll(".playbackTimeline__timePassed span")[1];
    const left = clockToSec(v.slice(1));
    const cur = passed ? clockToSec(passed.textContent) : 0;
    return left > 0 && cur >= 0 ? cur + left : 0;
  }
  function badge() {
    const link = document.querySelector(".playbackSoundBadge__titleLink");
    const titleEl = document.querySelector(".playbackSoundBadge__titleLink span[aria-hidden]") || link;
    const artistEl = document.querySelector(".playbackSoundBadge__lightLink");
    const durEl = document.querySelectorAll(".playbackTimeline__duration span")[1];
    let cover = "";
    const span = document.querySelector(".playControls__soundBadge .image__lightOutline span");
    const m = span && /url\("?([^")]+)"?\)/.exec(span.getAttribute("style") || "");
    if (m && /^https:\/\/[\w.-]+\.sndcdn\.com\//.test(m[1])) cover = m[1].replace(/-t\d+x\d+\./, "-t500x500.");
    return {
      url: link ? link.getAttribute("href") || "" : "",
      title: titleEl ? (titleEl.getAttribute("title") || titleEl.textContent || "").trim() : "",
      artist: artistEl ? (artistEl.getAttribute("title") || artistEl.textContent || "").trim() : "",
      domD: durEl ? pageLength(durEl.textContent) : 0,
      cover,
    };
  }

  function audioFx() { const fx = window.__tunelyAudioFx; return fx && typeof fx.set === "function" ? fx : null; }
  function applyWanted() {
    const m = media;
    if (!m) return;
    try { if (m.preservesPitch !== want.pitch) m.preservesPitch = want.pitch; } catch (_) { /* */ }
    // Audio FX (when installed) owns playbackRate; it was told the rate when the speed changed.
    if (!audioFx()) { try { if (Math.abs(m.playbackRate - want.rate) > 0.001) m.playbackRate = want.rate; } catch (_) { /* */ } }
  }

  // ---- in-page UI ---------------------------------------------------------------------------------------------
  const CSS = `
#${CHIP_ID}{display:flex;align-items:center;justify-content:center;min-width:38px;height:24px;margin:0 6px;padding:0 6px;border-radius:12px;border:1px solid rgba(127,127,127,.5);font:600 11px/1 system-ui,sans-serif;cursor:pointer;background:transparent;color:inherit;align-self:center}
#${CHIP_ID}.pp-active{border-color:var(--tunely-accent,#86C5E0);color:var(--tunely-accent,#86C5E0)}
#${POP_ID}{position:fixed;bottom:56px;right:16px;z-index:2147483000;width:260px;padding:12px;border-radius:12px;background:#17142b;color:#eee;box-shadow:0 8px 30px rgba(0,0,0,.5);font:12px/1.4 system-ui,sans-serif}
#${POP_ID}[hidden]{display:none}
#${POP_ID} .pp-row{display:flex;align-items:center;gap:6px;margin:6px 0}
#${POP_ID} .pp-row b{flex:1;font-weight:600}
#${POP_ID} button{flex:0 0 auto;padding:4px 8px;border-radius:8px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.06);color:#eee;font:12px system-ui,sans-serif;cursor:pointer}
#${POP_ID} button:hover{background:rgba(255,255,255,.14)}
#${POP_ID} .pp-val{min-width:44px;text-align:center;font-variant-numeric:tabular-nums}
#${POP_ID} .pp-on{border-color:#86C5E0;background:rgba(134,197,224,.3)}
#${POP_ID} .pp-title{font-weight:700;margin-bottom:4px}
#${TOAST_ID}{position:fixed;bottom:64px;left:50%;transform:translateX(-50%);z-index:2147483001;display:flex;gap:10px;align-items:center;padding:8px 12px;border-radius:10px;background:#17142b;color:#eee;box-shadow:0 6px 24px rgba(0,0,0,.45);font:12px system-ui,sans-serif}
#${TOAST_ID} button{padding:3px 8px;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:transparent;color:#eee;cursor:pointer}`;
  function ensureStyle() {
    if (document.getElementById(CHIP_ID + "-css")) return;
    const s = document.createElement("style");
    s.id = CHIP_ID + "-css";
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }
  const ask = (cmd) => () => window.__bsc("PlayerPlus", cmd);
  function btn(label, cmd, title) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener("click", ask(cmd));
    return b;
  }
  function row(name, ...kids) {
    const r = document.createElement("div");
    r.className = "pp-row";
    const n = document.createElement("b");
    n.textContent = name;
    r.appendChild(n);
    for (const k of kids) r.appendChild(k);
    return r;
  }
  let ui = null;
  function buildPop() {
    const pop = document.createElement("div");
    pop.id = POP_ID;
    pop.hidden = true;
    const title = document.createElement("div");
    title.className = "pp-title";
    title.textContent = "Player+";
    const rate = document.createElement("span");
    rate.className = "pp-val";
    const pitch = btn("Keep pitch", "pitch-toggle", "Keep the original pitch when the speed changes");
    const loopLbl = document.createElement("span");
    loopLbl.className = "pp-val";
    pop.append(
      title,
      row("Speed", btn("\u2212", "speed-down", "Slower"), rate, btn("+", "speed-up", "Faster"), btn("1\u00D7", "speed-reset", "Normal speed")),
      row("Pitch", pitch),
      row("Seek", btn("\u221210 s", "seek-back"), btn("+10 s", "seek-forward")),
      row("A\u2013B loop", btn("A", "loop-a", "Loop start = now"), btn("B", "loop-b", "Loop end = now"), btn("\u2715", "loop-clear", "Clear the loop")),
      loopLbl,
    );
    return { pop, rate, pitch, loopLbl };
  }
  function ensureUi() {
    const bar = document.querySelector(".playControls__elements");
    if (!bar) return;
    ensureStyle();
    let chip = document.getElementById(CHIP_ID);
    if (!chip) {
      chip = document.createElement("button");
      chip.id = CHIP_ID;
      chip.type = "button";
      chip.title = "Player+: speed, pitch, A\u2013B loop";
      chip.addEventListener("click", () => togglePanel());
    }
    if (!bar.contains(chip)) bar.appendChild(chip);
    if (!ui) { ui = buildPop(); }
    if (!document.body.contains(ui.pop)) document.body.appendChild(ui.pop);
    renderUi();
  }
  function curRate() { const m = media; return m && fin(m.playbackRate) ? m.playbackRate : want.rate; }
  function fmt(t) { const s = Math.max(0, Math.floor(t)); const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`; }
  function renderUi() {
    const chip = document.getElementById(CHIP_ID);
    const r = curRate();
    const rs = (Math.round(r * 100) / 100) + "\u00D7";
    const looping = fin(loop.a) && fin(loop.b);
    if (chip) {
      const label = rs + (looping ? " \u21BB" : fin(loop.a) ? " A" : "");
      if (chip.textContent !== label) chip.textContent = label;
      chip.classList.toggle("pp-active", Math.abs(r - 1) > 0.001 || fin(loop.a));
    }
    if (!ui) return;
    // write only what changed: this runs after every page change, and a same-value write is still a DOM mutation
    setText(ui.rate, rs);
    ui.pitch.classList.toggle("pp-on", want.pitch);
    setText(ui.pitch, want.pitch ? "Keep pitch: on" : "Keep pitch: off");
    setText(ui.loopLbl, looping ? `Looping ${fmt(loop.a)} \u2013 ${fmt(loop.b)}` : fin(loop.a) ? `A at ${fmt(loop.a)} \u2014 press B` : "No loop");
  }
  function setText(node, v) { if (node.textContent !== v) node.textContent = v; }
  function togglePanel(force) {
    ensureUi();
    if (!ui) return;
    ui.pop.hidden = typeof force === "boolean" ? !force : !ui.pop.hidden;
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && ui && !ui.pop.hidden) ui.pop.hidden = true; }, true);

  let toastTimer = null;
  function toast(text, action) {
    let t = document.getElementById(TOAST_ID);
    if (!t) { t = document.createElement("div"); t.id = TOAST_ID; }
    t.replaceChildren();
    const span = document.createElement("span");
    span.textContent = String(text || "").slice(0, 200);
    t.appendChild(span);
    if (action && action.label && action.cmd) t.appendChild(btn(String(action.label).slice(0, 40), String(action.cmd)));
    const x = document.createElement("button");
    x.type = "button";
    x.textContent = "\u2715";
    x.addEventListener("click", () => t.remove());
    t.appendChild(x);
    if (!document.body.contains(t)) document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), action ? 9000 : 2500);
  }

  // ---- driven by the page, not by timers (plugins/page-watch.js) ---------------------------------------------
  // The A-B loop needs a fine clock (150 ms) only while a loop is set AND the track plays; nothing runs otherwise.
  function loopTick() {
    const m = media;
    if (!m || !fin(loop.a) || !fin(loop.b) || !(loop.b > loop.a)) return;
    const t = m.currentTime;
    if (t >= loop.b || t < loop.a - 2) m.currentTime = loop.a;
  }
  let loopTimer = null;
  function updateLoopTimer() {
    const need = !!media && !media.paused && fin(loop.a) && fin(loop.b) && loop.b > loop.a;
    if (need && !loopTimer) loopTimer = setInterval(() => { try { loopTick(); } catch (_) { /* */ } }, 150);
    else if (!need && loopTimer) { clearInterval(loopTimer); loopTimer = null; }
  }

  // State push to the shell (bus type "PlayerState", validated by core/bus.js + core/player-plus.js sanitizeState):
  // on play / pause / seek / speed / new metadata, on a new track in the player bar, and about once a second while
  // playing (the resume point). Nothing while paused. The guest preload cuts values at 600 chars: keep it short.
  const STATE_MAX = 590;
  let lastPushed = "", lastPushAt = -Infinity, lastUrl = null;
  const clockNow = () => (window.performance && typeof window.performance.now === "function" ? window.performance.now() : Date.now());
  function packState() {
    const s = window.__tunelyPlayer.state();
    const o = { url: String(s.url || "").slice(0, 300), title: String(s.title || "").slice(0, 120), artist: String(s.artist || "").slice(0, 80),
      domD: s.domD, t: Math.round(s.t * 1000) / 1000, d: s.d, paused: s.paused, rate: s.rate, pitch: s.pitch, loop: s.loop, hasMedia: s.hasMedia, fx: s.fx };
    let j = JSON.stringify(o);
    if (j.length > STATE_MAX) { o.title = o.title.slice(0, 40); o.artist = o.artist.slice(0, 30); j = JSON.stringify(o); }
    if (j.length > STATE_MAX) { o.title = ""; o.artist = ""; j = JSON.stringify(o); }
    return j.length > STATE_MAX ? null : j;
  }
  function pushState() {
    const j = packState();
    lastPushAt = clockNow();
    if (!j || j === lastPushed) return;
    lastPushed = j;
    window.__bsc("PlayerState", j);
  }
  const MEDIA_PUSH = new Set(["play", "pause", "ended", "seeked", "ratechange", "loadedmetadata", "durationchange", "emptied"]);
  function wire() { // after window.__tunelyPlayer exists: onChange runs once right away
    // injected before the watcher (it is normally first)? Queue up: the watcher wires us when it loads
    if (window.__tunelyPage) wirePage(window.__tunelyPage);
    else (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push(wirePage);
  }
  function wirePage(page) {
    page.onMedia((type, m) => {
      if (!media && !m.muted && !m.paused) { media = m; applyWanted(); } // an element in the DOM that played before we were injected
      if (m !== media) return; // ads / muted visuals: not the track
      if (type === "play" || type === "playing" || type === "loadedmetadata" || type === "ratechange") applyWanted();
      if (type === "play" || type === "pause" || type === "ended" || type === "emptied") updateLoopTimer();
      const due = MEDIA_PUSH.has(type) || (type === "timeupdate" && clockNow() - lastPushAt >= 1000);
      if (!due) return;
      if (!m.paused) fillMediaSession(m);
      pushState();
    });
    page.onChange(() => {
      ensureUi();
      const url = badge().url;
      if (url !== lastUrl) { lastUrl = url; pushState(); } // a new track in the player bar, even before it plays
    });
  }

  // ---- API for the shell (called with executeJavaScript; arguments are JSON data built by the shell) ---------
  window.__tunelyPlayer = Object.freeze({
    state() {
      const m = el();
      const b = badge();
      return {
        url: b.url, title: b.title, artist: b.artist, domD: b.domD,
        t: m ? m.currentTime : 0, d: m && fin(m.duration) ? m.duration : 0, paused: m ? m.paused : true,
        rate: curRate(), pitch: want.pitch, loop: { a: loop.a, b: loop.b }, hasMedia: !!m, fx: !!audioFx(),
      };
    },
    exec(cmd) {
      try {
        if (!cmd || typeof cmd !== "object") return false;
        const m = el();
        switch (cmd.op) {
          case "seek": if (m && fin(cmd.t) && cmd.t >= 0) { m.currentTime = cmd.t; return true; } return false;
          case "config":
            if (fin(cmd.rate)) {
              want.rate = cmd.rate;
              const fx = audioFx();
              if (fx && cmd.toFx) { try { fx.set({ rate: cmd.rate }); } catch (_) { /* */ } }
            }
            if (typeof cmd.pitch === "boolean") want.pitch = cmd.pitch;
            applyWanted(); renderUi();
            return true;
          case "loop":
            loop = { a: fin(cmd.a) ? cmd.a : null, b: fin(cmd.b) ? cmd.b : null };
            renderUi(); updateLoopTimer();
            return true;
          case "click": return BTN[cmd.what] ? click(BTN[cmd.what]) : false;
          case "toast": toast(cmd.text, cmd.action); return true;
          case "panel": togglePanel(); return true;
        }
      } catch (_) { /* fail silent */ }
      return false;
    },
  });
  wire();
})();
