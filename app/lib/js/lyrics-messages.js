// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// The "Messages" lyrics style (Preferences > Lyrics > Style, or Cmd+K): a synced text shown as a message thread. Each
// line arrives as a chat bubble (alternating sides), older bubbles move up and fade, and the words of the newest
// bubble light up as they come. An instrumental gap shows a typing indicator.
// The rules (thread, word timing, what shows when) are pure and live in core/lyrics-messages.js; this file only draws.
// app/lib/js/lyrics.js stays the owner of the view: its drawLines() hands a synced view to take() below, and it keeps
// the clock (position), the per-track offset, the mini-player line and every request. No request is made here.
// Word timing is ESTIMATED unless a line carries word stamps (LRCLIB times lines only): the UI never says "word-synced".
// Lyric text is untrusted: it is only ever set with textContent / text nodes.
(function () {
  "use strict";
  const core = tunelyRequire("../core/lyrics-messages");
  const LEAVE_MS = 340, MIN_FRAME_MS = 40;

  let thread = null, box = null, colEl = null, rootEl = null;
  let shown = null, lastT = null, raf = 0, lastFrameAt = 0;
  let nodes = new Map(); // bubble index -> element
  let typingEl = null;

  const style = () => core.styleFromSettings(typeof settings === "object" ? settings : null);
  const lyrics = () => (typeof window.tunelyLyrics === "object" && window.tunelyLyrics ? window.tunelyLyrics : null);
  function reducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (_) { return false; }
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const attached = () => !!(box && colEl && (typeof box.isConnected === "boolean" ? box.isConnected && box.parentNode === colEl : box.parentNode === colEl));

  // ---- drawing ----
  function bubbleEl(k) {
    const b = thread.bubbles[k];
    const d = el("div", "lyrbubble " + (b.side === "out" ? "lyrout" : "lyrin"));
    d.dataset.k = String(k);
    d.dataset.line = String(b.line);
    b.words.forEach((w, i) => {
      if (i) d.appendChild(document.createTextNode(" "));
      d.appendChild(el("span", "lyrword", w.w));
    });
    return d;
  }
  const wordsOf = (node) => (node && node.children ? Array.from(node.children).filter((c) => c.classList && c.classList.contains("lyrword")) : []);
  function lightAll(node) {
    for (const w of wordsOf(node)) { w.classList.add("lyrlit"); w.classList.remove("lyrnow"); }
  }
  function setAges(newest) {
    for (const [k, n] of nodes) n.dataset.age = String(Math.max(0, newest - k));
  }
  function dropTyping() {
    if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
    typingEl = null;
  }
  /** First frame or a seek: draw the window at the right bubble at once (no replay of every bubble). */
  function rebuild(st) {
    dropTyping();
    nodes = new Map();
    const list = [];
    if (st.bubble >= 0) {
      for (let k = st.from; k <= st.bubble; k++) {
        const n = bubbleEl(k);
        if (k < st.bubble) lightAll(n);
        nodes.set(k, n);
        list.push(n);
      }
    }
    box.replaceChildren(...list);
    setAges(st.bubble);
  }
  /** One new bubble: it pops in at the bottom, the others slide up (FLIP), the oldest fades out at the top. */
  function advance(st) {
    const motion = !reducedMotion();
    dropTyping();
    const prev = nodes.get(st.bubble - 1);
    if (prev) lightAll(prev);
    const before = new Map();
    if (motion) for (const [k, n] of nodes) { try { before.set(k, n.getBoundingClientRect().top); } catch (_) { /* no layout */ } }
    const n = bubbleEl(st.bubble);
    if (motion) n.classList.add("lyrenter");
    nodes.set(st.bubble, n);
    box.appendChild(n);
    for (const [k, old] of Array.from(nodes)) {
      if (k >= st.from) continue;
      nodes.delete(k);
      if (!motion) { if (old.parentNode) old.parentNode.removeChild(old); continue; }
      old.classList.add("lyrleave");
      setTimeout(() => { if (old.parentNode) old.parentNode.removeChild(old); }, LEAVE_MS);
    }
    if (motion && before.size) {
      for (const [k, m] of nodes) {
        if (!before.has(k)) continue;
        let dy = 0;
        try { dy = before.get(k) - m.getBoundingClientRect().top; } catch (_) { dy = 0; }
        if (!dy) continue;
        m.style.transition = "none";
        m.style.transform = `translateY(${Math.round(dy)}px)`;
      }
      void box.offsetHeight; // commit the start position before letting it slide
      for (const [, m] of nodes) { if (m.style.transform) { m.style.transition = ""; m.style.transform = ""; } }
    }
    setAges(st.bubble);
  }
  function paintWords(st, t) {
    const node = nodes.get(st.bubble);
    if (!node) return;
    const b = thread.bubbles[st.bubble];
    const singing = t < b.end;
    wordsOf(node).forEach((w, i) => {
      w.classList.toggle("lyrlit", i < st.lit);
      w.classList.toggle("lyrnow", singing && i === st.lit - 1);
    });
  }
  function paintTyping(st) {
    if (!st.typing) { dropTyping(); return; }
    const cls = "lyrbubble lyrtyping " + (st.typing.side === "out" ? "lyrout" : "lyrin");
    if (!typingEl) {
      typingEl = el("div", cls);
      typingEl.setAttribute("aria-label", "Instrumental");
      for (let i = 0; i < 3; i++) typingEl.appendChild(el("span", "lyrdot"));
      if (!reducedMotion()) typingEl.classList.add("lyrenter");
    } else typingEl.className = cls;
    if (typingEl.parentNode !== box || box.lastChild !== typingEl) box.appendChild(typingEl);
  }

  // ---- following the song ----
  function frame() {
    const L = lyrics();
    const raw = L && typeof L.position === "function" ? L.position() : NaN;
    const off = L && typeof L.offset === "function" ? Number(L.offset()) || 0 : 0;
    lastT = core.steadyTime(lastT, raw);
    const st = core.stateAt(thread, lastT, off);
    const plan = core.planUpdate(shown, st);
    if (plan === "rebuild") rebuild(st);
    else if (plan === "advance") advance(st);
    if (plan !== "none") { paintWords(st, lastT + off); paintTyping(st); }
    shown = st;
  }
  // animation frames, with a slow timer behind them: macOS stops frames for a covered window, and a lyrics view on a
  // second screen behind another window should still keep up when it comes back
  function schedule(fn) {
    let done = false;
    const once = (now) => { if (done) return; done = true; fn(now); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(once);
    setTimeout(() => once(), 250);
    return 1;
  }
  function loop() {
    raf = 0;
    if (!attached()) { detach(); return; } // the view drew something else (a message, classic lines)
    const L = lyrics();
    if (L && typeof L.isOpen === "function" && !L.isOpen()) return; // closed: lyrics.js re-renders (and calls take) on open
    const at = Date.now();
    if (at - lastFrameAt >= MIN_FRAME_MS) { lastFrameAt = at; frame(); }
    raf = schedule(loop);
  }
  function start() { if (!raf) raf = schedule(loop); }
  function detach() {
    thread = null; box = null; shown = null; typingEl = null; nodes = new Map();
    if (rootEl && rootEl.dataset) delete rootEl.dataset.lstyle;
  }

  /**
   * Called by app/lib/js/lyrics.js drawLines() for every view it draws. Returns true when the Messages style drew it
   * (then lyrics.js draws no lines of its own), false for the classic lines.
   */
  function take(view, col, root) {
    colEl = col || colEl;
    rootEl = root || rootEl || document.getElementById("lyricshowcase");
    if (style() !== "messages" || !view || view.state !== "synced" || !Array.isArray(view.lines) || !colEl) { detach(); return false; }
    const th = core.buildThread(view.lines);
    if (!th.bubbles.length) { detach(); return false; }
    thread = th;
    box = el("div", "lyrthread");
    box.setAttribute("role", "log");
    box.setAttribute("aria-label", "Lyrics as messages");
    colEl.replaceChildren(box);
    if (rootEl && rootEl.dataset) rootEl.dataset.lstyle = "messages";
    shown = null; lastT = null; typingEl = null; nodes = new Map();
    frame();
    start();
    return true;
  }

  // ---- the setting (Preferences select + Cmd+K) ----
  function setStyle(v) {
    const value = core.sanitiseStyle(v);
    if (typeof changeSettings === "function") changeSettings(core.SETTING_KEY, value);
    try { const inp = document.querySelector(".mainbar .settingitem [name='" + core.SETTING_KEY + "']"); if (inp) inp.value = value; } catch (_) { /* no settings markup */ }
    if (typeof window.lyricsPrefsChanged === "function") window.lyricsPrefsChanged();
    return value;
  }
  const base = window.tunelyLyricsCommands;
  window.tunelyLyricsCommands = () => {
    let list = [];
    try { list = typeof base === "function" ? base() : []; } catch (_) { list = []; }
    const on = style() === "messages";
    list.push({ id: "lyrics-style", label: on ? "Lyrics: show as lines (now Messages)" : "Lyrics: show as messages (now Lines)",
      keywords: "lyrics style messages chat bubbles thread texts conversation lines classic", run: () => setStyle(on ? "classic" : "messages") });
    return list;
  };

  window.tunelyLyricsMessages = {
    take, setStyle, style,
    /** For tests and the proof harness: what is on screen. */
    state: () => ({
      style: style(), active: attached(), estimated: thread ? thread.estimated : null, t: lastT,
      shown: shown ? Object.assign({}, shown, { typing: shown.typing ? Object.assign({}, shown.typing) : null }) : null,
      bubbles: box ? Array.from(box.children).filter((c) => !c.classList.contains("lyrtyping") && !c.classList.contains("lyrleave")).length : 0,
      typing: !!(typingEl && typingEl.parentNode === box),
    }),
  };
})();
