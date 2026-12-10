// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Lyrics view (shell side). The pure rules live in core/lyrics.js (query cleaning, preferences, when a request may
// leave, offsets, cache, view model); the request itself is made by the main process (src/main/lyrics.js, LRCLIB over
// https only). This file owns the view: its states, the toolbar, the mini-player line and the player-bar button state.
//
// Privacy: artist + title are sent to LRCLIB only when core.shouldFetch() says so: never while lyrics are off, and by
// default only while this view is open. Results are cached locally (size-capped), so a replay does not ask again.
// Lyric text and track titles are untrusted: everything is put on screen with textContent, never parsed as HTML.
(function () {
  "use strict";
  const core = tunelyRequire("../core/lyrics");
  const { toSeconds } = tunelyRequire("../core/time");
  const CACHE_KEY = "tunely.lyrics.cache", OFFSET_KEY = "tunely.lyrics.offsets";
  const TICK_MS = 250, MINI_MAX = 160;
  const $ = (id) => document.getElementById(id);
  const root = $("lyricshowcase"), col = $("lyriccol");
  if (!root || !col) return;

  const read = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* quota: keep in memory */ } };
  const cache = core.reviveCache(read(CACHE_KEY));
  const offsets = core.reviveOffsets(read(OFFSET_KEY));

  let open = false;
  let requestId = 0;
  let timer = null;
  // what the view is about: the playing track, the query used for it, the result and how it is shown
  const cur = { key: "", query: { artist: "", title: "" }, alts: [], manual: false, result: null, view: null, state: "idle", line: -1, note: "", lineEls: [] };

  const prefs = () => core.prefsFromSettings(settings);
  const hasTrack = () => !!String(cursonginfo.songtitle || "").trim();
  const offset = () => core.getOffset(offsets, cur.key);
  const label = (q) => (q.artist && q.title ? q.artist + " \u2014 " + q.title : q.title || q.artist || "");

  // ---- position: the page's clock text (1 s steps), refined by Player+'s pushed state when the two agree ----
  // -> { t, running }: running = the position moves smoothly (Player+ playing), so a timer can aim at a line's start
  let ppSeen = null, ppAt = 0;
  function clock() {
    const base = toSeconds(cursonginfo.songcurrentdur);
    try {
      const last = typeof playerPlus !== "undefined" && playerPlus ? playerPlus.last : null;
      if (last !== ppSeen) { ppSeen = last; ppAt = Date.now(); }
      // run on from when the state arrived (Player+ records it); else from when it was first seen here
      const at = typeof playerPlus.lastAt === "number" && playerPlus.lastAt > 0 && playerPlus.lastAt <= Date.now() ? playerPlus.lastAt : ppAt;
      if (last && last.hasMedia && typeof last.t === "number") {
        const age = (Date.now() - at) / 1000;
        const t = last.t + (last.paused ? 0 : age * (last.rate > 0 ? last.rate : 1));
        if (age < 2.5 && Math.abs(t - base) <= 2) return { t, running: !last.paused };
      }
    } catch (_) { /* Player+ not loaded */ }
    return { t: base, running: false };
  }
  const position = () => clock().t;

  // ---- drawing (textContent only) ----
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(text, action, title) {
    const b = el("button", "lyricbtn", text);
    b.type = "button";
    b.dataset.lyrics = action;
    if (title) b.setAttribute("title", title);
    return b;
  }
  function message(title, hint, actions) {
    cur.lineEls = [];
    const box = el("div", "lyricmsg");
    box.setAttribute("role", "status");
    box.appendChild(el("div", "lyricmsgtitle", title));
    if (hint) box.appendChild(el("div", "lyricmsghint", hint));
    if (actions && actions.length) {
      const row = el("div", "lyricmsgactions");
      for (const a of actions) row.appendChild(a);
      box.appendChild(row);
    }
    col.replaceChildren(box);
  }
  function seekTo(i) {
    const line = cur.view && cur.view.state === "synced" ? cur.view.lines[i] : null;
    const t = core.seekTarget(line, offset());
    if (t == null) return;
    guestExec("lyrics seek", "window.__tunelyPlayer ? window.__tunelyPlayer.exec(" + JSON.stringify({ op: "seek", t: Math.round(t * 100) / 100 }) + ") : false");
  }
  function drawLines(view) {
    if (typeof window.tunelyLyricsStage === "object" && window.tunelyLyricsStage && window.tunelyLyricsStage.take(view, col, root)) { cur.lineEls = []; cur.line = -1; return; } // over Rave mode: app/lib/js/lyrics-stage.js
    if (typeof window.tunelyLyricsMessages === "object" && window.tunelyLyricsMessages && window.tunelyLyricsMessages.take(view, col, root)) { cur.lineEls = []; cur.line = -1; return; } // Messages style: app/lib/js/lyrics-messages.js
    const synced = view.state === "synced";
    const nodes = view.lines.map((l, i) => {
      // a timed line without words is an instrumental break (as BetterSoundCloud 0.9 draws it), not a blank row
      const gap = synced && !l.text;
      const d = el("div", gap ? "lyricline lyricgap" : "lyricline", gap ? "\u266a" : l.text || "\u00a0");
      if (gap) d.setAttribute("aria-label", "Instrumental break");
      if (synced) {
        d.setAttribute("role", "button");
        d.setAttribute("tabindex", "0");
        d.setAttribute("title", "Jump to this line");
        d.addEventListener("click", () => seekTo(i));
        d.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); seekTo(i); } });
      }
      return d;
    });
    cur.lineEls = nodes;
    cur.line = -1;
    col.replaceChildren(...nodes);
  }

  const STATE_TEXT = { synced: "Synced", plain: "Plain text" }; // the other states say what they are in the body
  function drawChrome() {
    const p = prefs();
    root.dataset.size = p.size;
    root.dataset.align = p.align;
    root.dataset.state = cur.state;
    root.style.setProperty("--lyric-size", core.SIZE_PX[p.size] + "px");
    const track = $("lyrictrack"), state = $("lyricstate");
    if (track) track.textContent = cur.state === "off" || cur.state === "idle" ? "" : label(cur.query);
    let s = STATE_TEXT[cur.state] || "";
    if (cur.state === "plain" && cur.view && cur.view.fellBack) {
      s = cur.view.why === "length" ? "Plain text (the timed lyrics are for a different length of this track)" : "Plain text (no synced lyrics for this track)";
    }
    // which LRCLIB record this is, so a wrong match is easy to spot (and fix with "search again")
    const credit = (cur.state === "synced" || cur.state === "plain") && cur.view ? core.creditLabel(cur.view.match) : "";
    if (credit) s += " \u00b7 " + credit;
    if (state) state.textContent = cur.note ? (s ? s + " \u00b7 " : "") + cur.note : s;
    const off = core.offsetLabel(offset());
    for (const id of ["lyricoffset", "lyricsprefoffset"]) { const n = $(id); if (n) n.textContent = off; }
    const pt = $("lyricspreftrack");
    if (pt) pt.textContent = hasTrack() ? label(core.cleanQuery(cursonginfo.songtitle, cursonginfo.songartist)) || String(cursonginfo.songtitle || "").slice(0, 200) : "Nothing playing";
  }
  function showSearch(on) {
    const box = $("lyricsearch");
    if (!box) return;
    box.hidden = !on;
    if (on) { const a = $("lyricsearchartist"), t = $("lyricsearchtitle"); if (a) a.value = cur.query.artist; if (t) t.value = cur.query.title; }
  }

  function render() {
    const s = cur.state;
    if (s === "synced" || s === "plain") drawLines(cur.view);
    else if (s === "off") message("Lyrics are off.", "Nothing is looked up while lyrics are off.", [button("Turn lyrics on", "turn-on")]);
    else if (s === "idle") message("Nothing playing.", "Start a track to see its lyrics.");
    else if (s === "loading") message("Looking for lyrics\u2026", label(cur.query));
    else if (s === "notfound") message("No lyrics found.", "LRCLIB has nothing for \u201c" + label(cur.query) + "\u201d. SoundCloud titles are often tagged loosely: correct the artist or title above and search again.");
    else if (s === "instrumental") message("Instrumental.", "LRCLIB lists this track as instrumental: there are no words to show.");
    else if (s === "offline") message("Could not reach LRCLIB.", "Check your internet connection.", [button("Try again", "retry")]);
    else if (s === "error") message("LRCLIB is not answering properly right now.", "It may be busy. Nothing is wrong with this track.", [button("Try again", "retry")]);
    else message("Lyrics load when this view is open.", "");
    drawChrome();
    schedule();
    pushLine();
  }
  function setState(state, view) {
    cur.state = state;
    cur.view = view || null;
    cur.line = -1;
    stopLineTimer();
    render();
  }

  // ---- following the song ----
  // A 250 ms check follows seeks and pauses. When the next line starts before the next check, one timer aims at its
  // start, so a line lights when it is sung instead of up to 250 ms later (idea from BetterSoundCloud 0.9's
  // lyric-clock.ts, MIT; measured in test/lyrics-ui.test.js "line clock").
  let lineTimer = null, inLineTimer = false;
  function stopLineTimer() { if (lineTimer) { clearTimeout(lineTimer); lineTimer = null; } }
  function armLine() {
    if (lineTimer || inLineTimer || !timer || !cur.view || cur.view.state !== "synced") return;
    const c = clock();
    const next = c.running ? cur.view.lines[Math.max(-1, cur.line) + 1] : null;
    if (!next) return;
    const wait = (next.time - offset() - c.t) * 1000;
    if (!(wait >= 0 && wait < TICK_MS)) return;
    lineTimer = setTimeout(() => { lineTimer = null; inLineTimer = true; try { follow(); } finally { inLineTimer = false; } }, Math.ceil(wait) + 5);
  }
  function follow() {
    if (!cur.view || cur.view.state !== "synced") return;
    const idx = core.lineAt(cur.view.lines, position(), offset());
    if (idx === cur.line) { armLine(); return; }
    cur.line = idx;
    cur.lineEls.forEach((n, i) => {
      n.classList.toggle("lyricpassed", i < idx);
      n.classList.toggle("lyricactive", i === idx);
      if (i === idx) n.setAttribute("aria-current", "true"); else n.removeAttribute("aria-current");
    });
    if (open && idx >= 0 && prefs().autoscroll && cur.lineEls[idx]) {
      try { cur.lineEls[idx].scrollIntoView({ block: "center", behavior: "smooth" }); } catch (_) { /* old engine */ }
    }
    pushLine();
    armLine();
  }
  /** The ticker runs only while a synced text is on screen, or loaded with the mini-player line on. */
  function schedule() {
    const p = prefs();
    const need = p.on && cur.state === "synced" && (open || p.mini);
    if (need && !timer) timer = setInterval(follow, TICK_MS);
    else if (!need && timer) { clearInterval(timer); timer = null; stopLineTimer(); }
    if (need) follow();
  }
  /** The line for the mini-player ("" unless that option is on and a synced line is showing). */
  function currentLine() {
    const p = prefs();
    if (!p.on || !p.mini || cur.state !== "synced" || !cur.view || cur.line < 0) return "";
    const l = cur.view.lines[cur.line];
    return l && l.text ? String(l.text).slice(0, MINI_MAX) : "";
  }
  let lastPushed = "";
  function pushLine() {
    const line = currentLine();
    if (line === lastPushed) return;
    lastPushed = line;
    try { if (typeof reportTrackNow === "function") reportTrackNow(); } catch (_) { /* the 1 s report carries it */ }
  }

  // ---- loading ----
  function show(result) {
    cur.result = result;
    const view = core.viewOf(result, prefs().mode);
    setState(view.state, view);
    showSearch(view.state === "notfound");
  }
  /** Stop a lookup nobody may wait for any more: its answer is dropped here and the main process sends nothing further. */
  let inFlight = 0; // the requestId of the lookup the main process is working on, 0 = none
  function cancelPending() {
    requestId++;
    if (!inFlight) return;
    inFlight = 0;
    try { if (typeof tunelyApi.lyricsCancel === "function") tunelyApi.lyricsCancel(); } catch (_) { /* older shell */ }
  }
  /** Look the current query up: cache first, then (only if a request may leave) LRCLIB through the main process. */
  function load(force) {
    cancelPending(); // whatever was being looked up is replaced now, even if this load needs no request (cache, no track)
    const myId = requestId;
    const p = prefs();
    cur.note = "";
    if (!p.on) { cur.result = null; setState("off"); showSearch(false); return; }
    if (!hasTrack()) { cur.result = null; setState("idle"); showSearch(false); return; }
    if (!cur.query.title) { show({ status: "notfound" }); return; }
    const ck = core.cacheKey(cur.query.artist, cur.query.title);
    const hit = force ? null : core.cacheGet(cache, ck, Date.now());
    if (hit) { show(hit); return; }
    if (!core.shouldFetch(p, open)) { cur.result = null; setState("closed"); return; } // closed + "only when open": nothing leaves
    setState("loading");
    showSearch(false);
    let asked;
    inFlight = myId;
    // with the track's length (so another edit's timing is never shown) and up to 3 more names to try (src/main/lyrics.js)
    const more = { duration: toSeconds(cursonginfo.songduration), alts: cur.alts.slice(0, 3), loose: cur.manual };
    try { asked = Promise.resolve(tunelyApi.lyrics(cur.query.artist, cur.query.title, more)); } catch (err) { asked = Promise.reject(err); }
    asked.then((r) => { if (inFlight === myId) inFlight = 0; return r; }, (err) => { if (inFlight === myId) inFlight = 0; throw err; }).then((r) => {
      if (myId !== requestId) return; // a newer track, a new search or "lyrics off" replaced this request
      if (r && r.status === "cancelled") return; // stopped on purpose: not an answer, never cached
      if (core.cachePut(cache, ck, r, Date.now())) write(CACHE_KEY, core.serialiseCache(cache));
      show(r);
    }, () => { if (myId === requestId) show({ status: "error" }); });
  }

  /** A new track started playing (app.js). */
  function trackChanged() {
    cur.query = core.cleanQuery(cursonginfo.songtitle, cursonginfo.songartist);
    const same = (q) => q.artist === cur.query.artist && q.title === cur.query.title;
    cur.alts = core.lyricsQueries(cursonginfo.songtitle, cursonginfo.songartist).filter((q) => !same(q)).slice(0, 3);
    cur.manual = false;
    cur.key = hasTrack() ? core.trackKey(cursonginfo.songurl, cur.query.artist, cur.query.title) : "";
    cur.result = null;
    load(false);
  }
  /** A lyrics preference changed (Preferences, palette, toolbar). */
  function prefsChanged() {
    const p = prefs();
    if (!p.on) { cancelPending(); cur.result = null; setState("off"); showSearch(false); pushButton(); return; }
    if (inFlight && !core.shouldFetch(p, open)) { cancelPending(); cur.result = null; setState("closed"); pushButton(); return; }
    if (cur.result && cur.state !== "off") { const view = core.viewOf(cur.result, p.mode); cur.state = view.state; cur.view = view; render(); } // restyle / re-pick: no request
    else load(false);
    pushButton();
  }
  function search(artist, title) {
    const cap = (v) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, core.MAX_FIELD).trim();
    const q = { artist: cap(artist), title: cap(title) };
    if (!prefs().on || !q.title) return false;
    cur.query = q;
    cur.alts = core.manualQueries(q.artist, q.title).filter((x) => !(x.artist === q.artist && x.title === q.title)).slice(0, 3);
    cur.manual = true;
    load(false);
    return true;
  }

  // ---- open / close ----
  function pushButton() {
    const st = JSON.stringify({ open, on: prefs().on });
    return guestExec("lyrics button", "window.__tunelyLyricsState = " + st + "; window.__tunelyLyricsBtn ? window.__tunelyLyricsBtn(window.__tunelyLyricsState) : false");
  }
  // SoundCloud's player bar must stay visible and clickable while the view is open (its Lyrics button closes it), and
  // the page around a floating bar should not peek through. So: ask the page where the bar is, cover the whole window
  // and cut the bar's rounded box out of the sheet (clip-path; a cut-out area also lets clicks through). The bar
  // differs per preset (flush or floating); no answer = the stylesheet's default (the sheet stops above the bar).
  const BAR_BOX = "(() => { const b = document.querySelector('.playControls__inner, .playControls > section'); if (!b) return null; const r = b.getBoundingClientRect(); if (!(r.height > 0)) return null; return { l: r.left, t: r.top, r: r.right, b: r.bottom, rad: parseFloat(getComputedStyle(b).borderTopLeftRadius) || 0, vw: innerWidth, vh: innerHeight }; })()";
  const fin = (v) => typeof v === "number" && Number.isFinite(v);
  function fitAroundBar() {
    let asked;
    try { asked = Promise.resolve(guestExec("lyrics bar", BAR_BOX)); } catch (_) { return; }
    asked.then((box) => {
      if (!box || typeof box !== "object" || ![box.l, box.t, box.r, box.b, box.vw, box.vh].every(fin) || !(box.vw > 0) || !(box.vh > 0)) return;
      let wv = null;
      try { wv = document.querySelector("webview").getBoundingClientRect(); } catch (_) { wv = null; }
      if (!wv || !(wv.width > 0) || !(wv.height > 0)) return;
      const sx = wv.width / box.vw, sy = wv.height / box.vh; // page px -> shell px (the zoom setting)
      const W = window.innerWidth, H = window.innerHeight, pad = 0;
      const x0 = Math.max(0, wv.left + box.l * sx - pad), y0 = Math.max(0, wv.top + box.t * sy - pad);
      const x1 = Math.min(W, wv.left + box.r * sx + pad), y1 = Math.min(H, wv.top + box.b * sy + pad);
      if (!(x1 - x0 > 40) || !(y1 - y0 > 16) || y0 < H * 0.4) return; // not a bar at the bottom: leave the default
      const r = Math.max(0, Math.min((fin(box.rad) ? box.rad * sx : 0) + pad, (x1 - x0) / 2, (y1 - y0) / 2));
      const n = (v) => Math.round(v * 10) / 10;
      const hole = `M${n(x0 + r)} ${n(y0)} H${n(x1 - r)} A${n(r)} ${n(r)} 0 0 1 ${n(x1)} ${n(y0 + r)} V${n(y1 - r)} A${n(r)} ${n(r)} 0 0 1 ${n(x1 - r)} ${n(y1)} H${n(x0 + r)} A${n(r)} ${n(r)} 0 0 1 ${n(x0)} ${n(y1 - r)} V${n(y0 + r)} A${n(r)} ${n(r)} 0 0 1 ${n(x0 + r)} ${n(y0)} Z`;
      root.style.setProperty("--lyric-bottom", Math.round(H - y0 + 6) + "px");
      root.style.clipPath = `path(evenodd, "M0 0 H${W} V${H} H0 Z ${hole}")`;
      root.dataset.cut = "1";
    }, () => {});
  }
  /** The window was laid out again (sidebar switched, preset changed): the open view measures the player bar again,
   *  now and once the page has laid out. Layout only. */
  function layoutChanged() {
    if (!open) return;
    fitAroundBar();
    setTimeout(() => { if (open) fitAroundBar(); }, 400);
  }
  function openView() {
    if (open) return;
    open = true;
    fitAroundBar();
    if (typeof window.tunelyLyricsStage === "object" && window.tunelyLyricsStage) window.tunelyLyricsStage.check(true); // is Rave mode open under the view?
    root.classList.remove("fadelyricshowcase");
    root.setAttribute("aria-hidden", "false");
    if (!cur.key && hasTrack()) trackChanged(); // first open: nothing was prepared while closed
    else if (cur.result && prefs().on) render();
    else load(false);
    pushButton();
    try { col.focus(); } catch (_) { /* not focusable */ }
  }
  function closeView() {
    if (!open) return;
    open = false;
    // "only while open": a lookup still in flight stops with the view, so no fallback search leaves afterwards
    if (inFlight && !core.shouldFetch(prefs(), false)) { cancelPending(); cur.result = null; setState("closed"); }
    root.classList.add("fadelyricshowcase");
    root.setAttribute("aria-hidden", "true");
    if (typeof window.tunelyLyricsStage === "object" && window.tunelyLyricsStage) window.tunelyLyricsStage.stop(); // no Rave poll, no stage frames while closed
    schedule();
    pushButton();
  }
  const toggle = () => (open ? closeView() : openView());

  // ---- actions (toolbar buttons, palette, Preferences) ----
  function setSetting(name, value) {
    changeSettings(name, value);
    try {
      const inp = document.querySelector(".mainbar .settingitem [name='" + name + "']");
      if (inp) { if (typeof value === "boolean") inp.checked = value; else inp.value = value; }
    } catch (_) { /* settings markup not there */ }
    prefsChanged();
  }
  function nudge(dir) {
    if (!cur.key) return;
    if (dir === 0) core.resetOffset(offsets, cur.key); else core.nudgeOffset(offsets, cur.key, dir, Date.now());
    write(OFFSET_KEY, JSON.stringify(offsets));
    cur.line = -2; // re-evaluate the active line with the new offset
    drawChrome();
    follow();
  }
  const ACTIONS = {
    close: closeView,
    retry: () => { if (prefs().on && hasTrack()) load(true); },
    copy: () => {
      const text = cur.view ? core.copyText(cur.view) : "";
      if (!text) return;
      tunelyApi.copyText(text);
      cur.note = "Copied";
      drawChrome();
    },
    search: () => { const box = $("lyricsearch"); if (box) showSearch(box.hidden); },
    "search-go": () => { const a = $("lyricsearchartist"), t = $("lyricsearchtitle"); search(a ? a.value : "", t ? t.value : ""); },
    "size-up": () => setSetting("lyricssize", core.stepSize(prefs().size, 1)),
    "size-down": () => setSetting("lyricssize", core.stepSize(prefs().size, -1)),
    "offset-up": () => nudge(1),
    "offset-down": () => nudge(-1),
    "offset-reset": () => nudge(0),
    "turn-on": () => setSetting("lyricson", true),
  };
  function act(name) {
    if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(ACTIONS, name)) return false;
    ACTIONS[name]();
    return true;
  }
  root.addEventListener("click", (e) => {
    const t = e.target && typeof e.target.closest === "function" ? e.target.closest("[data-lyrics]") : null;
    if (t) act(t.dataset.lyrics);
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeView(); return; }
    const id = e.target && e.target.id;
    if (e.key === "Enter" && (id === "lyricsearchartist" || id === "lyricsearchtitle")) { e.preventDefault(); act("search-go"); }
  });
  // the offset buttons in Preferences > Lyrics sit outside the view
  for (const n of document.querySelectorAll ? document.querySelectorAll(".mainbar [data-lyrics]") : []) n.addEventListener("click", () => act(n.dataset.lyrics));
  if (typeof window.addEventListener === "function") window.addEventListener("resize", () => { if (!open) return; fitAroundBar(); setTimeout(() => { if (open) fitAroundBar(); }, 400); }); // again once the page has laid out
  // a new SoundCloud document: tell its Lyrics button the state again (plugins/SCI.js reads the flag when it loads)
  webview.addEventListener("dom-ready", () => { pushButton(); });

  // ---- Cmd+K palette (read by app/lib/js/palette.js each time it opens, so labels show the current state) ----
  window.tunelyLyricsCommands = () => {
    const p = prefs(), off = core.offsetLabel(offset());
    return [
      { id: "lyrics-toggle", label: open ? "Hide lyrics" : "Show lyrics", keywords: "lyrics words karaoke toggle open close", run: () => toggle() },
      { id: "lyrics-size-up", label: `Lyrics: bigger text (now ${p.size.toUpperCase()})`, keywords: "lyrics size bigger larger text font up", run: () => act("size-up") },
      { id: "lyrics-size-down", label: `Lyrics: smaller text (now ${p.size.toUpperCase()})`, keywords: "lyrics size smaller text font down", run: () => act("size-down") },
      { id: "lyrics-offset-up", label: `Lyrics: show earlier, +0.5 s (now ${off})`, keywords: "lyrics offset timing sync nudge earlier", run: () => act("offset-up") },
      { id: "lyrics-offset-down", label: `Lyrics: show later, \u22120.5 s (now ${off})`, keywords: "lyrics offset timing sync nudge later", run: () => act("offset-down") },
      { id: "lyrics-offset-reset", label: `Lyrics: reset timing for this track (now ${off})`, keywords: "lyrics offset timing sync reset", run: () => act("offset-reset") },
      { id: "lyrics-copy", label: "Lyrics: copy to clipboard", keywords: "lyrics copy clipboard text", run: () => act("copy") },
      { id: "settings-lyrics", label: "Settings: Lyrics", keywords: "lyrics preferences options lrclib", run: () => { if (typeof gotoSection === "function") gotoSection("lyrics"); } },
    ];
  };

  window.tunelyLyrics = {
    open: openView, close: closeView, toggle, isOpen: () => open,
    trackChanged, prefsChanged, search, act, currentLine, pushButton,
    state: () => ({ state: cur.state, open, query: Object.assign({}, cur.query), offset: offset(), size: prefs().size, line: cur.line }),
  };
  window.tunelyLyrics.position = position; window.tunelyLyrics.offset = offset; // the clock + offset the Messages style follows
  Object.assign(window.tunelyLyrics, { redraw: () => { if (open) render(); } }); // the stage (lyrics over Rave mode) asks for this when Rave opens or closes
  // names the menu, the bus and index.html's data-click already use
  window.lyricshowcaseopen = openView;
  if (typeof window.lyricshowcasecls !== "function") window.lyricshowcasecls = closeView; // app.js declares it for data-click
  window.lyricsToggle = toggle;
  window.lyricsPrefsChanged = prefsChanged;
  window.lyricsLayoutChanged = layoutChanged;
  drawChrome();
})();
