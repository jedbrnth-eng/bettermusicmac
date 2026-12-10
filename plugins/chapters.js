// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// BetterMusicMac Mix chapters (runs in the SoundCloud page). When a track's description holds a timestamped tracklist
// ("00:00 Artist - Title", "1. Artist - Title 00:04:16"), draws small chapter ticks on the player-bar progress and on
// the track page's waveform (classic layout only), shows a small "n/N" chip next to the progress bar
// that opens a compact chapter list (click = seek, Esc closes), jumps with `.` (next) and `,` (previous) when not
// typing, and reports the CURRENT sub-track to the shell (bus "CurChapter"), which shows it in Now Playing, the
// mini-player, the tray tooltip and (opt-in) Discord. The parser is core/chapters.js (window.__tunelyChaptersLib,
// injected by the shell at dom-ready); the description comes from the Cleaner's read-only api-v2 track records
// (window.__tunelyCleanerDb). Nothing is fetched. Untrusted text: labels are set with textContent or the `title`
// attribute only (capped), never as HTML. Off (window.__tunelyChaptersOn !== true): nothing drawn, keys left alone.
(function () {
  "use strict";
  if (window.__tunelyChapters) { try { window.__tunelyChapters.setEnabled(window.__tunelyChaptersOn === true); } catch (_) {} return; }
  const lib = window.__tunelyChaptersLib;
  if (!lib) return; // library not injected (old shell): do nothing

  const BAR_HOST = ".playControls .playbackTimeline__progressWrapper";
  const CHIP_HOST = ".playControls .playbackTimeline"; // the chip sits under the duration label, outside the seek area
  const HERO_HOST = ".fullHero__waveform"; // the track page's waveform
  const BADGE = ".playbackSoundBadge__titleLink";
  const NODE_CLASS = "tunely-chapters";
  const TICK_MS = 1000;
  const RESEND_MS = 5000; // the shell drops a chapter it has not heard about for a while
  const ROW_LABEL = 80; // list label cap (chars); the tooltip keeps the full (already 128-capped) label
  const TOP_Z = "2147483000"; // the list paints above everything, incl. the signed-in iframe layout
  const fin = (v) => typeof v === "number" && Number.isFinite(v);

  let enabled = window.__tunelyChaptersOn === true;
  let timer = null;
  const views = { bar: { node: null, key: "" }, hero: { node: null, key: "" } };
  let chip = null; // the player-bar chip <button>
  let pop = null; // { node, path } while the chapter list is open
  let playing = null; // { path, durationSec, chapters }
  let sent = { key: null, at: 0 };

  function trackPath(href) {
    const m = /^(?:https?:\/\/(?:www\.|m\.)?soundcloud\.com)?(\/[^?#]*)/i.exec(String(href || ""));
    if (!m) return "";
    const segs = m[1].split("/").filter(Boolean);
    if (segs.length !== 2 || !/^[\w-]{1,64}$/.test(segs[0]) || !/^[\w.%~-]{1,200}$/.test(segs[1])) return "";
    return ("/" + segs[0] + "/" + segs[1]).toLowerCase();
  }
  function playingPath() {
    const a = document.querySelector(BADGE);
    return a ? trackPath(a.getAttribute("href")) : "";
  }
  // signed-in SoundCloud renders pages in a full-page iframe; the classic hero underneath is not what is on screen
  const iframeLayout = () => !!document.querySelector("iframe.webiIframe") ||
    !!(document.body && document.body.classList && document.body.classList.contains("crossfade-iframe-active"));

  const cache = new Map(); // path -> { sig, chapters }
  function chaptersFor(path) {
    if (!path) return null;
    const cdb = window.__tunelyCleanerDb;
    const t = cdb && cdb.tracks && typeof cdb.tracks.get === "function" ? cdb.tracks.get(path) : null;
    if (!t || typeof t.description !== "string" || t.policy === "SNIP") return null; // Go+ preview: 30 s, no chapters
    const durationSec = t.durationMs > 0 ? t.durationMs / 1000 : 0;
    const sig = t.description.length + ":" + durationSec + ":" + t.description.slice(0, 64);
    const c = cache.get(path);
    if (c && c.sig === sig) return c.chapters.length ? { path, durationSec, chapters: c.chapters } : null;
    const chapters = lib.parseChapters(t.description, { durationSec });
    cache.set(path, { sig, chapters });
    while (cache.size > 16) cache.delete(cache.keys().next().value);
    return chapters.length ? { path, durationSec, chapters } : null;
  }

  // ---- position: Player+ owns the media element (window.__tunelyPlayer); the page's own clock as a fallback ----
  function player() { const p = window.__tunelyPlayer; return p && typeof p.state === "function" ? p : null; }
  function clockSec(s) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s || "").trim());
    if (!m) return NaN;
    return m[3] != null ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
  }
  function positionSec() {
    const p = player();
    try { const s = p && p.state(); if (s && fin(s.t)) return s.t; } catch (_) { /* */ }
    try {
      const el = document.querySelectorAll(".playbackTimeline__timePassed span")[1];
      return el ? clockSec(el.textContent) : NaN;
    } catch (_) { return NaN; }
  }
  function seekSec(sec) {
    const p = player();
    try { return !!(p && p.exec({ op: "seek", t: Math.max(0, sec) })); } catch (_) { return false; }
  }
  function toast(text) { const p = player(); try { if (p) p.exec({ op: "toast", text }); } catch (_) { /* */ } }

  const clock = (sec) => {
    const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(r).padStart(2, "0");
  };
  const cap = (s, n) => { s = String(s || ""); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; };
  const swallow = (e) => { try { e.preventDefault(); e.stopPropagation(); } catch (_) { /* */ } };

  // ---- ticks: thin static marks. Player bar: across the middle of the progress line.
  // Waveform: a faint full-height line with a brighter cap, seekable when it is the playing track. ----
  function ensureHostPositioned(host) {
    try {
      const cs = window.getComputedStyle ? window.getComputedStyle(host) : null;
      if (cs && cs.position === "static") host.style.position = "relative";
    } catch (_) { /* */ }
  }
  function build(kind, info, canSeek) {
    const root = document.createElement("div");
    root.className = NODE_CLASS + " " + NODE_CLASS + "--" + kind;
    root.setAttribute("data-tunely-chapters", String(info.chapters.length));
    const st = root.style;
    st.position = "absolute"; st.left = "0"; st.right = "0"; st.pointerEvents = "none";
    if (kind === "bar") { st.top = "50%"; st.height = "0"; st.zIndex = "1"; } else { st.top = "0"; st.bottom = "0"; st.zIndex = "3"; }
    const n = info.chapters.length;
    info.chapters.forEach((c, i) => {
      if (!(c.start > 0)) return; // no tick at 0:00
      const t = document.createElement("div");
      t.className = NODE_CLASS + "__tick";
      t.setAttribute("data-start", String(c.start));
      // plain-text tooltip (an attribute, never HTML)
      t.setAttribute("title", (i + 1) + "/" + n + "  " + clock(c.start) + "  " + c.label + (kind === "hero" && canSeek ? ". Click to jump" : ""));
      const ts = t.style;
      ts.position = "absolute"; ts.left = ((c.start / info.durationSec) * 100).toFixed(3) + "%"; ts.pointerEvents = "auto";
      if (kind === "bar") {
        // clicks fall through to SoundCloud's own timeline seek
        ts.top = "-5px"; ts.width = "2px"; ts.height = "10px"; ts.marginLeft = "-1px"; ts.borderRadius = "1px";
        ts.background = "rgba(255,255,255,0.75)"; ts.boxShadow = "0 0 0 1px rgba(0,0,0,0.35)";
      } else {
        ts.top = "0"; ts.bottom = "0"; ts.width = "7px"; ts.marginLeft = "-3px"; ts.cursor = canSeek ? "pointer" : "default";
        const line = document.createElement("div"); // the visible part: 1px line + a 3x10 cap at the top
        const ls = line.style;
        ls.position = "absolute"; ls.left = "3px"; ls.top = "0"; ls.bottom = "0"; ls.width = "1px"; ls.pointerEvents = "none";
        ls.background = "rgba(255,255,255,0.45)"; ls.boxShadow = "0 0 0 0.5px rgba(0,0,0,0.25)";
        const capEl = document.createElement("div");
        const cs = capEl.style;
        cs.position = "absolute"; cs.left = "2px"; cs.top = "0"; cs.width = "3px"; cs.height = "10px"; cs.borderRadius = "1px";
        cs.background = "rgba(255,255,255,0.95)"; cs.boxShadow = "0 0 0 1px rgba(0,0,0,0.35)"; cs.pointerEvents = "none";
        t.appendChild(line); t.appendChild(capEl);
        // SoundCloud's waveform seeks on mousedown; ours does the exact chapter seek on click (playing track only)
        t.addEventListener("mousedown", (e) => { try { e.stopPropagation(); } catch (_) { /* */ } });
        t.addEventListener("click", (e) => { swallow(e); if (canSeek && seekSec(c.start)) setTimeout(() => { report(true); updateChip(); }, 300); });
      }
      root.appendChild(t);
    });
    return root;
  }
  function draw(kind, host, info, canSeek) {
    const v = views[kind];
    const key = info.path + ":" + info.durationSec + ":" + info.chapters.length + ":" + canSeek;
    if (v.node && v.key === key && host.contains(v.node)) return;
    clearView(kind);
    if (!(info.durationSec > 0)) return; // ticks need the duration; the current chapter still works without
    ensureHostPositioned(host);
    v.node = build(kind, info, canSeek);
    v.key = key;
    host.appendChild(v.node);
  }
  function clearView(kind) { const v = views[kind]; if (v.node) v.node.remove(); v.node = null; v.key = ""; }

  // ---- chip: "2/16" next to the progress bar; click = the chapter list ----
  function ensureChip(host) {
    if (chip && host.contains(chip)) return chip;
    if (chip) chip.remove();
    ensureHostPositioned(host);
    chip = document.createElement("button");
    chip.type = "button";
    chip.className = NODE_CLASS + "__chip";
    chip.setAttribute("aria-haspopup", "dialog");
    const s = chip.style;
    // under the duration label, inside the 48 px bar (measured: above it would poke into the page)
    s.position = "absolute"; s.right = "0"; s.bottom = "3px"; s.zIndex = "3"; s.margin = "0"; s.padding = "1px 5px";
    s.border = "0"; s.borderRadius = "3px"; s.cursor = "pointer"; s.whiteSpace = "nowrap";
    s.font = "600 9px/1.2 system-ui, sans-serif"; s.letterSpacing = "0.04em"; s.color = "#0B1417"; s.background = "rgba(134,197,224,0.92)";
    // SoundCloud's timeline acts on mousedown: keep it from seeking under the chip
    chip.addEventListener("mousedown", (e) => { try { e.stopPropagation(); } catch (_) { /* */ } });
    chip.addEventListener("click", (e) => { swallow(e); if (pop) closeList(); else openList(); });
    host.appendChild(chip);
    return chip;
  }
  function updateChip() {
    const host = playing ? document.querySelector(CHIP_HOST) : null;
    if (!host) { clearChip(); return; }
    const c = ensureChip(host), cur = current(), n = playing.chapters.length;
    const text = (cur ? String(cur.i + 1) : "–") + "/" + n;
    if (c.textContent !== text) c.textContent = text;
    const label = cur ? "Chapter " + (cur.i + 1) + "/" + n + ": " + lib.chapterLabel(cur) : "Mix chapters: " + n + " chapters";
    c.setAttribute("title", cap(label, 140) + ". Click for the list (. next, , previous)");
  }
  function clearChip() { if (chip) chip.remove(); chip = null; }

  // ---- the chapter list (a small fixed panel on <html>, above the player bar) ----
  function openList() {
    if (!enabled) return { ok: false, reason: "off" };
    tick();
    if (!playing) return { ok: false, reason: "no-chapters" };
    closeList();
    const curI = lib.chapterAt(playing.chapters, positionSec());
    const node = document.createElement("div");
    node.className = NODE_CLASS + "__list";
    node.setAttribute("role", "dialog");
    node.setAttribute("aria-label", "Mix chapters");
    const s = node.style;
    s.position = "fixed"; s.zIndex = TOP_Z; s.width = "340px"; s.maxHeight = "min(420px, 60vh)"; s.overflowY = "auto";
    s.padding = "6px"; s.borderRadius = "8px"; s.background = "rgba(18,18,24,0.97)"; s.color = "#eee";
    s.boxShadow = "0 8px 28px rgba(0,0,0,0.5)"; s.font = "12px/1.35 system-ui, sans-serif"; s.boxSizing = "border-box";
    let r = null, barTop = 0;
    try { r = chip && chip.getBoundingClientRect ? chip.getBoundingClientRect() : null; } catch (_) { r = null; }
    // sit ABOVE the whole player bar (anchored to the chip's top it would cover the progress line)
    try { const b = document.querySelector(".playControls"); const br = b && b.getBoundingClientRect ? b.getBoundingClientRect() : null; barTop = br && br.top > 0 ? br.top : 0; } catch (_) { barTop = 0; }
    const vw = window.innerWidth || 1280, vh = window.innerHeight || 800;
    const right = r && r.right > 0 ? r.right : vw - 20;
    s.left = Math.max(8, Math.min(vw - 348, right - 340)) + "px";
    s.bottom = Math.max(8, vh - (barTop || (r && r.top > 0 ? r.top : vh - 60)) + 6) + "px";
    const head = document.createElement("div");
    head.className = NODE_CLASS + "__list-head";
    head.textContent = "Mix chapters · " + playing.chapters.length + "   (Esc closes)";
    const hs = head.style;
    hs.padding = "2px 6px 6px"; hs.opacity = "0.6"; hs.fontSize = "11px"; hs.letterSpacing = "0.03em";
    node.appendChild(head);
    const rows = [];
    playing.chapters.forEach((c, i) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = NODE_CLASS + "__row";
      row.setAttribute("title", (i + 1) + "/" + playing.chapters.length + "  " + clock(c.start) + "  " + c.label);
      if (i === curI) row.setAttribute("aria-current", "true");
      const rs = row.style;
      rs.display = "flex"; rs.gap = "8px"; rs.width = "100%"; rs.textAlign = "left"; rs.padding = "4px 6px"; rs.margin = "0";
      rs.border = "0"; rs.borderRadius = "4px"; rs.cursor = "pointer"; rs.font = "inherit"; rs.color = "inherit";
      rs.background = i === curI ? "rgba(134,197,224,0.3)" : "transparent";
      const time = document.createElement("span");
      time.className = NODE_CLASS + "__row-time";
      time.textContent = clock(c.start);
      const ts = time.style; ts.flex = "0 0 auto"; ts.minWidth = "44px"; ts.opacity = "0.65"; ts.fontVariantNumeric = "tabular-nums";
      const lab = document.createElement("span");
      lab.className = NODE_CLASS + "__row-label";
      lab.textContent = cap(c.label, ROW_LABEL);
      const ls = lab.style; ls.overflow = "hidden"; ls.textOverflow = "ellipsis"; ls.whiteSpace = "nowrap";
      row.appendChild(time); row.appendChild(lab);
      row.addEventListener("click", (e) => { swallow(e); closeList(); if (seekSec(c.start)) setTimeout(() => { report(true); updateChip(); }, 300); });
      node.appendChild(row);
      rows.push(row);
    });
    node.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const at = rows.indexOf(document.activeElement);
      const to = Math.max(0, Math.min(rows.length - 1, (at < 0 ? Math.max(0, curI) : at) + (e.key === "ArrowDown" ? 1 : -1)));
      swallow(e);
      try { rows[to].focus(); } catch (_) { /* */ }
    });
    node.addEventListener("mousedown", (e) => { try { e.stopPropagation(); } catch (_) { /* */ } });
    document.documentElement.appendChild(node);
    pop = { node, path: playing.path };
    try { (rows[curI] || rows[0]).focus(); } catch (_) { /* */ }
    return { ok: true, n: rows.length };
  }
  function closeList() { if (pop) { try { pop.node.remove(); } catch (_) { /* */ } } pop = null; return true; }
  // a click anywhere else closes the list (its own mousedown and the chip's stop before reaching here)
  try { document.addEventListener("mousedown", () => { if (pop) closeList(); }, false); } catch (_) { /* */ }

  // ---- the current chapter -> shell ----
  function current() {
    if (!enabled || !playing) return null;
    const i = lib.chapterAt(playing.chapters, positionSec());
    if (i < 0) return null;
    const c = playing.chapters[i];
    return { i, n: playing.chapters.length, start: c.start, artist: c.artist, title: c.title };
  }
  function report(force) {
    const c = current();
    const v = c ? JSON.stringify(c) : "";
    const now = Date.now();
    if (!force && v === sent.key && now - sent.at < RESEND_MS) return;
    // nothing to say and never said anything: stay quiet (no chapters is the normal case)
    if (!v && !sent.key) return;
    sent = { key: v, at: now };
    try { if (window.__tunelyBus) window.__tunelyBus.send("CurChapter", v); } catch (_) { /* */ }
  }

  function tick() {
    if (!enabled) return;
    try {
      playing = chaptersFor(playingPath());
      if (pop && (!playing || pop.path !== playing.path)) closeList(); // another track: that list is stale
      const bar = document.querySelector(BAR_HOST);
      if (playing && bar) draw("bar", bar, playing); else clearView("bar");
      updateChip();
      // the track page's own waveform (classic layout only)
      const hero = iframeLayout() ? null : document.querySelector(HERO_HOST);
      const pagePath = hero ? trackPath(location.pathname) : "";
      const pageInfo = pagePath ? chaptersFor(pagePath) : null;
      if (hero && pageInfo) draw("hero", hero, pageInfo, !!playing && playing.path === pageInfo.path); else clearView("hero");
      report(false);
    } catch (_) { /* DOM mid-update: the next tick retries */ }
  }

  function jump(dir) {
    if (!enabled) return { ok: false, reason: "off" };
    tick();
    if (!playing) return { ok: false, reason: "no-chapters" };
    const pos = positionSec();
    const c = dir > 0 ? lib.nextChapter(playing.chapters, fin(pos) ? pos : 0) : lib.prevChapter(playing.chapters, fin(pos) ? pos : 0);
    if (!c) { toast(dir > 0 ? "Mix chapters: this is the last chapter" : "Mix chapters: this is the first chapter"); return { ok: false, reason: "edge" }; }
    if (!seekSec(c.start)) return { ok: false, reason: "no-player" };
    setTimeout(() => { report(true); updateChip(); }, 300);
    return { ok: true, start: c.start, label: c.label };
  }

  // `.` = next chapter, `,` = previous chapter (no modifiers, not while typing, not while Rave mode has the keys).
  // SoundCloud's own shortcuts and Player+/Rave keys do not use them; swallowed only when they acted.
  // Esc closes the chapter list.
  function typing(t) {
    try {
      if (!t || typeof t.closest !== "function") return !!(t && t.isContentEditable === true);
      return !!t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") || t.isContentEditable === true;
    } catch (_) { return false; }
  }
  window.addEventListener("keydown", (e) => {
    try {
      if (!enabled || e.defaultPrevented) return;
      if (e.key === "Escape") { if (pop) { closeList(); swallow(e); } return; }
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "." && e.key !== ",")) return;
      if (typing(e.target) || typing(document.activeElement)) return;
      if (window.__tunelyRave && typeof window.__tunelyRave.isOpen === "function" && window.__tunelyRave.isOpen()) return;
      const r = jump(e.key === "." ? 1 : -1);
      if (r.ok || r.reason === "edge") swallow(e);
    } catch (_) { /* never break the page's keys */ }
  }, true);

  function start() { if (!timer) timer = setInterval(tick, TICK_MS); tick(); }
  function stop() {
    if (timer) clearInterval(timer);
    timer = null; clearView("bar"); clearView("hero"); clearChip(); closeList(); playing = null; cache.clear();
    if (sent.key) { sent = { key: null, at: 0 }; try { if (window.__tunelyBus) window.__tunelyBus.send("CurChapter", ""); } catch (_) { /* */ } }
  }
  function setEnabled(on) {
    enabled = on === true;
    window.__tunelyChaptersOn = enabled;
    if (enabled) start(); else stop();
    return enabled;
  }

  window.__tunelyChapters = Object.freeze({
    setEnabled,
    isEnabled: () => enabled,
    next: () => jump(1),
    prev: () => jump(-1),
    current,
    openList,
    closeList,
    toggleList: () => (pop ? { ok: closeList() } : openList()),
    listOpen: () => !!pop,
    /** Chapters of the playing track as plain data (proof hook / future Rave use). */
    list() {
      if (!enabled || !playing) return null;
      return { path: playing.path, durationSec: playing.durationSec, chapters: playing.chapters.map((c) => ({ start: c.start, artist: c.artist, title: c.title, label: c.label })) };
    },
  });
  setEnabled(enabled);
})();
