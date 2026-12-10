// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Lyrics over Rave mode (the "stage"). While the visualizer is open, the lyrics view is not a sheet over it: the sheet,
// its toolbar and the scrolling list are gone, and the line being sung stands large and low on screen with the next
// line smaller under it, the words lighting up as they come (modelled on RAVE LIVE). Close Rave mode and the full
// lyrics view is back, toolbar and all.
// The rules (what is on stage when) are pure and live in core/lyrics-stage.js; this file only draws.
// app/lib/js/lyrics.js stays the owner of the view: its drawLines() hands every view to take() below first, and it
// keeps the clock, the per-track offset and every request. Nothing is asked of LRCLIB here.
// The page is asked one fixed question, once a second and only while the lyrics view is open: "is Rave mode open?".
// The stage takes no clicks and no keys (pointer-events: none; focus goes back to the page), so Rave mode's own keys
// (] [ A Esc) and its mouse controls keep working under it.
// Lyric text is untrusted: it is only ever set with textContent.
(function () {
  "use strict";
  const core = tunelyRequire("../core/lyrics-stage");
  const threads = tunelyRequire("../core/lyrics-messages"); // buildThread (lines -> words with times), steadyTime
  const RAVE_OPEN = "!!(window.__tunelyRave && window.__tunelyRave.isOpen())";
  const POLL_MS = 1000, FRAME_MS = 50;
  const NO_TIMING = "These lyrics have no timing. Close Rave mode to read them.";

  let on = false, askedAt = 0, pollTimer = null, frameTimer = null;
  let thread = null, box = null, curEl = null, nextEl = null, wordEls = [];
  let colEl = null, rootEl = document.getElementById("lyricshowcase");
  let shown = null, lastT = null, swapping = false;

  const lyrics = () => (typeof window.tunelyLyrics === "object" && window.tunelyLyrics ? window.tunelyLyrics : null);
  const isOpen = () => { const L = lyrics(); return !!(L && typeof L.isOpen === "function" && L.isOpen()); };
  function reducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (_) { return false; }
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const attached = () => !!(box && colEl && box.parentNode === colEl);

  // ---- drawing ----
  function stateNow() {
    const L = lyrics();
    const raw = L && typeof L.position === "function" ? L.position() : NaN;
    const off = L && typeof L.offset === "function" ? Number(L.offset()) || 0 : 0;
    lastT = threads.steadyTime(lastT, raw);
    const st = core.stageAt(thread, lastT, off);
    if (st.cur >= 0 && reducedMotion()) { st.lit = thread.bubbles[st.cur].words.length; st.now = -1; } // the whole line at once
    return st;
  }
  function paint(st) {
    wordEls.forEach((n, i) => { n.classList.toggle("lyrwlit", i < st.lit); n.classList.toggle("lyrwnow", i === st.now); });
  }
  function drawNext(st) { nextEl.textContent = st.next >= 0 ? thread.bubbles[st.next].text : ""; }
  function draw(st) {
    wordEls = st.cur >= 0 ? thread.bubbles[st.cur].words.map((w) => el("span", "lyrw", w.w)) : [];
    curEl.replaceChildren(...wordEls);
    drawNext(st);
    paint(st);
    shown = st;
  }
  function frame() {
    if (!attached() || swapping) return;
    const st = stateNow();
    const plan = core.planStage(shown, st);
    if (plan === "none") return;
    if (plan === "swap") {
      const empty = !shown || (shown.cur < 0 && shown.next < 0);
      if (empty || reducedMotion()) { draw(st); return; }
      // the old line leaves first, then the new one comes in: never two lines in one spot
      const mine = box;
      swapping = true;
      mine.classList.add("lyrstageout");
      setTimeout(() => {
        if (box !== mine) return; // another view was drawn meanwhile
        swapping = false;
        mine.classList.remove("lyrstageout");
        if (attached()) draw(stateNow());
      }, core.OUT_MS);
      return;
    }
    if (plan === "next") drawNext(st);
    paint(st);
    shown = st;
  }
  // the frames run only while a line is on stage: they stop when the view closes or something else (a note) took its place
  function startFrames() {
    if (!frameTimer) frameTimer = setInterval(() => { if (!isOpen()) stop(); else if (!attached()) stopFrames(); else frame(); }, FRAME_MS);
  }
  function stopFrames() { if (frameTimer) { clearInterval(frameTimer); frameTimer = null; } }
  function detach() {
    stopFrames();
    thread = null; box = null; curEl = null; nextEl = null; wordEls = []; shown = null; swapping = false;
  }

  /**
   * Called by app/lib/js/lyrics.js drawLines() for every view it draws, before the Messages style. Returns true when
   * the stage drew it (Rave mode is open), false for the normal view.
   */
  function take(view, col, root) {
    colEl = col || colEl;
    rootEl = root || rootEl;
    detach();
    if (!on || !view || !colEl) return false;
    if (view.state !== "synced" || !Array.isArray(view.lines)) {
      colEl.replaceChildren(el("div", "lyrstagenote", NO_TIMING)); // plain text: there is no line to follow
      return true;
    }
    thread = threads.buildThread(view.lines);
    box = el("div", "lyrstage");
    curEl = el("div", "lyrstagecur");
    curEl.setAttribute("aria-live", "polite");
    nextEl = el("div", "lyrstagenext");
    nextEl.setAttribute("aria-hidden", "true");
    box.appendChild(curEl);
    box.appendChild(nextEl);
    colEl.replaceChildren(box);
    lastT = null;
    draw(stateNow());
    startFrames();
    return true;
  }

  // ---- is Rave mode open? ----
  function set(value, forced) {
    const changed = value !== on;
    on = value;
    if (rootEl && rootEl.dataset) { if (on) rootEl.dataset.stage = "1"; else delete rootEl.dataset.stage; }
    // opening the lyrics view focuses it; over Rave the keys belong to the page (] [ A Esc)
    if (on && (changed || forced)) { try { webview.focus(); } catch (_) { /* no guest yet */ } }
    if (changed) { const L = lyrics(); if (L && typeof L.redraw === "function") L.redraw(); }
    // Rave closed and the full view is back: it has the keyboard again, as when it opens (Esc closes it)
    if (!on && changed && colEl) { try { colEl.focus(); } catch (_) { /* not focusable */ } }
  }
  function stop() {
    stopFrames();
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }
  /** Ask the page (at most once per POLL_MS unless forced). app/lib/js/lyrics.js calls check(true) when the view opens. */
  function check(force) {
    if (!isOpen()) { stop(); return; }
    if (!pollTimer) pollTimer = setInterval(() => check(false), POLL_MS);
    const at = Date.now();
    if (force !== true && at - askedAt < POLL_MS) return;
    askedAt = at;
    let asked;
    try { asked = Promise.resolve(guestExec("lyrics rave", RAVE_OPEN)); } catch (_) { return; }
    asked.then((v) => { if (isOpen()) set(v === true, force === true); }, () => {});
  }

  window.tunelyLyricsStage = {
    take, check, frame, stop, // stop: app/lib/js/lyrics.js calls it when the view closes
    /** For tests and the proof harness: what is on screen. */
    state: () => ({ on, active: attached(), t: lastT, shown: shown ? Object.assign({}, shown) : null }),
  };
})();
