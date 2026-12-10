"use strict";
// Shared fake SoundCloud page for the "push, don't poll" plugin tests. A small DOM (elements, classList, a tiny selector
// engine), a fake MutationObserver fed by every DOM write, a virtual clock with timers, and fake DETACHED media elements
// that fire play/pause/timeupdate like Chromium (timeupdate every 250 ms while playing). Loads the REAL
// plugins/page-watch.js plus whichever real plugin files a test asks for. Every setInterval / setTimeout a plugin makes
// is recorded, so a test can prove that nothing keeps running while the page is idle and paused.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const readPlugin = (f) => fs.readFileSync(path.join(ROOT, "plugins", f), "utf8");

// ---- selectors: tag, #id, .class, [attr], [attr=v], [attr*=v], :not(.x), descendant " ", child ">", "," ----
function parseCompound(s) {
  const c = { tag: null, id: null, classes: [], attrs: [], not: [] };
  const re = /([a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:(\*?=)([^\]]*))?\]|:not\(([^)]*)\)/y;
  let m, pos = 0;
  while (pos < s.length && (m = re.exec(s))) {
    if (m[1]) c.tag = m[1].toLowerCase();
    else if (m[2]) c.id = m[2];
    else if (m[3]) c.classes.push(m[3]);
    else if (m[4]) c.attrs.push({ name: m[4], op: m[5], val: m[6] && m[6].replace(/^["']|["']$/g, "") });
    else if (m[7]) c.not.push(parseCompound(m[7]));
    pos = re.lastIndex;
  }
  if (pos !== s.length) throw new Error("unsupported selector: " + s);
  return c;
}
function matchCompound(el, c) {
  if (!el.tagName) return false;
  if (c.tag && el.tagName.toLowerCase() !== c.tag) return false;
  if (c.id && el.getAttribute("id") !== c.id) return false;
  for (const k of c.classes) if (!el.classList.contains(k)) return false;
  for (const a of c.attrs) {
    const v = el.getAttribute(a.name);
    if (v == null) return false;
    if (a.op === "=" && v !== a.val) return false;
    if (a.op === "*=" && !v.includes(a.val)) return false;
  }
  for (const n of c.not) if (matchCompound(el, n)) return false;
  return true;
}
function parseComplex(sel) {
  const toks = sel.trim().replace(/\s*>\s*/g, " > ").split(/\s+/);
  const parts = [];
  let comb = " ";
  for (const t of toks) {
    if (t === ">") { comb = ">"; continue; }
    parts.push({ comb, c: parseCompound(t) });
    comb = " ";
  }
  return parts;
}
function matchComplex(el, parts, i) {
  if (!matchCompound(el, parts[i].c)) return false;
  if (i === 0) return true;
  if (parts[i].comb === ">") return !!el.parentElement && matchComplex(el.parentElement, parts, i - 1);
  for (let a = el.parentElement; a; a = a.parentElement) if (matchComplex(a, parts, i - 1)) return true;
  return false;
}
const matches = (el, sel) => sel.split(",").some((s) => { const p = parseComplex(s); return matchComplex(el, p, p.length - 1); });

function makePage() {
  // ---- virtual clock + timers (every timer a plugin makes is recorded) ----
  let now = 0, tid = 0;
  const timers = [];
  const log = { intervals: [], timeouts: [], fired: 0 };
  const setInterval = (fn, ms) => { const t = { id: ++tid, fn, ms: Math.max(1, ms | 0), next: now + Math.max(1, ms | 0), kind: "interval" }; timers.push(t); log.intervals.push(t); return t.id; };
  const setTimeout = (fn, ms) => { const t = { id: ++tid, fn, ms: ms | 0, next: now + Math.max(0, ms | 0), once: true, kind: "timeout" }; timers.push(t); log.timeouts.push(t); return t.id; };
  const clearTimer = (id) => { for (const t of timers) if (t.id === id) t.dead = true; };
  const liveTimers = () => timers.filter((t) => !t.dead);

  // ---- mutation records -> fake MutationObserver (delivered at the next "microtask checkpoint") ----
  const observers = [];
  let muting = 0;
  function record(type, target, attributeName) {
    if (muting) return;
    for (const o of observers) {
      if (!o.target) continue;
      if (type === "attributes" && o.opts.attributeFilter && !o.opts.attributeFilter.includes(attributeName)) continue;
      if (type === "attributes" && !o.opts.attributes) continue;
      o.records.push({ type, target, attributeName });
    }
  }
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.records = []; this.target = null; this.opts = null; observers.push(this); }
    observe(target, opts) { this.target = target; this.opts = opts || {}; }
    disconnect() { this.target = null; this.records = []; }
    takeRecords() { const r = this.records; this.records = []; return r; }
  }
  function deliver() {
    for (let guard = 0; guard < 50; guard++) {
      const due = observers.filter((o) => o.records.length);
      if (!due.length) return;
      for (const o of due) { const r = o.takeRecords(); if (r.length) o.cb(r, o); }
    }
    throw new Error("mutation loop: observers kept re-triggering themselves");
  }

  class El {
    constructor(tag, attrs = {}) {
      this.tagName = String(tag).toUpperCase();
      this.attrs = {};
      this.children = [];
      this.parentElement = null;
      this.style = {};
      this.dataset = {};
      this.listeners = {};
      this._text = "";
      this._html = "";
      const self = this;
      this.classList = {
        add: (...k) => { const s = new Set(self.cls()); const before = s.size; k.forEach((x) => s.add(x)); if (s.size !== before) self.setAttribute("class", [...s].join(" ")); },
        remove: (...k) => { const c = self.cls(); const n = c.filter((x) => !k.includes(x)); if (n.length !== c.length) self.setAttribute("class", n.join(" ")); },
        contains: (k) => self.cls().includes(k),
        toggle: (k, force) => { const has = self.cls().includes(k); const want = force === undefined ? !has : !!force; if (want && !has) self.classList.add(k); else if (!want && has) self.classList.remove(k); return want; },
      };
      for (const [k, v] of Object.entries(attrs)) this.attrs[k] = String(v);
    }
    cls() { return (this.attrs.class || "").split(/\s+/).filter(Boolean); }
    get className() { return this.attrs.class || ""; }
    set className(v) { this.setAttribute("class", v); }
    get id() { return this.attrs.id || ""; }
    set id(v) { this.setAttribute("id", v); }
    get title() { return this.attrs.title || ""; }
    set title(v) { this.setAttribute("title", v); }
    set href(v) { this.setAttribute("href", v); }
    set type(v) { this.attrs.type = v; }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() { const p = this.parentElement; return p ? p.children[p.children.indexOf(this) + 1] || null : null; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    set textContent(v) { for (const c of this.children) c.parentElement = null; this.children = []; this._text = String(v); this._html = ""; record("childList", this); }
    get innerText() { return this.textContent; }
    set innerText(v) { this.textContent = v; }
    get innerHTML() { return this._html || this._text; }
    set innerHTML(v) {
      for (const c of this.children) c.parentElement = null;
      this.children = []; this._text = ""; this._html = String(v);
      if (/<svg/i.test(this._html)) { const s = new El("svg"); s.parentElement = this; this.children.push(s); }
      record("childList", this);
    }
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
    hasAttribute(n) { return n in this.attrs; }
    setAttribute(n, v) { this.attrs[n] = String(v); record("attributes", this, n); }
    removeAttribute(n) { if (n in this.attrs) { delete this.attrs[n]; record("attributes", this, n); } }
    appendChild(c) { if (c.parentElement) c.remove(); c.parentElement = this; this.children.push(c); record("childList", this); return c; }
    append(...cs) { for (const c of cs) this.appendChild(c); }
    prepend(c) { if (c.parentElement) c.remove(); c.parentElement = this; this.children.unshift(c); record("childList", this); }
    insertBefore(c, ref) { if (c.parentElement) c.remove(); c.parentElement = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); record("childList", this); return c; }
    replaceChildren(...cs) { for (const c of this.children) c.parentElement = null; this.children = []; this._text = ""; for (const c of cs) this.appendChild(c); record("childList", this); }
    remove() { const p = this.parentElement; if (p) { p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; record("childList", p); } }
    contains(o) { for (let x = o; x; x = x.parentElement) if (x === this) return true; return false; }
    *descendants() { for (const c of this.children) { yield c; yield* c.descendants(); } }
    querySelectorAll(sel) { return [...this.descendants()].filter((e) => matches(e, sel)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) { for (let x = this; x; x = x.parentElement) if (matches(x, sel)) return x; return null; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
    click() { this.clicked = (this.clicked || 0) + 1; for (const f of this.listeners.click || []) f({ type: "click", target: this, preventDefault() {}, stopPropagation() {} }); }
    getBoundingClientRect() { return this.rect || { left: 0, top: 0, width: 0, height: 0 }; }
  }
  const h = (tag, attrs, ...kids) => { const e = new El(tag, attrs || {}); for (const k of kids.flat()) { if (typeof k === "string") e._text += k; else e.appendChild(k); } return e; };

  const html = new El("html");
  const head = new El("head");
  const body = new El("body");
  html.appendChild(head); html.appendChild(body);
  const docListeners = {};
  const document = {
    documentElement: html, head, body,
    createElement: (t) => new El(t),
    getElementById: (id) => html.querySelector("#" + id),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener: (t, f, capture) => { (docListeners[t] = docListeners[t] || []).push({ f, capture: !!capture }); },
    removeEventListener: () => {},
  };

  // ---- media: SoundCloud-style detached elements on the virtual clock ----
  const media = [];
  class HTMLMediaElement {
    constructor() {
      this.tagName = "AUDIO"; this.paused = true; this.ended = false; this.muted = false; this.playbackRate = 1;
      this.preservesPitch = true; this.duration = NaN; this.listeners = {}; this._t = 0; this._since = 0; this.parentElement = null;
      media.push(this);
    }
    get currentTime() { return this.paused ? this._t : this._t + ((now - this._since) / 1000) * this.playbackRate; }
    set currentTime(v) { this._t = Number(v); this._since = now; this.dispatch("seeked"); }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
    play() { if (this.paused) { this._since = now; this.paused = false; this.dispatch("play"); this.dispatch("playing"); } return Promise.resolve(); }
    pause() { if (!this.paused) { this._t = this.currentTime; this.paused = true; this.dispatch("pause"); } }
    dispatch(type) {
      const ev = { type, target: this };
      if (this.parentElement && html.contains(this.parentElement)) for (const l of docListeners[type] || []) if (l.capture) l.f(ev);
      for (const f of (this.listeners[type] || []).slice()) f(ev);
      deliver();
    }
  }
  class HTMLAudioElement extends HTMLMediaElement {}

  const sent = [];
  const storage = {};
  const win = {
    document, navigator: {}, location: { pathname: "/", search: "", href: "https://soundcloud.com/" },
    localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; } },
    setInterval, setTimeout, clearInterval: clearTimer, clearTimeout: clearTimer,
    performance: { now: () => now }, Date: { now: () => now },
    MutationObserver, HTMLMediaElement, HTMLAudioElement, URL, URLSearchParams, console,
    Element: El, innerWidth: 1280, innerHeight: 800,
    getComputedStyle: () => ({ position: "static" }),
    addEventListener: () => {}, removeEventListener: () => {},
    __tunelyBus: { send: (t, v) => { sent.push([t, v]); return true; } },
  };
  win.window = win;
  const ctx = vm.createContext(win);

  function load(file) { vm.runInContext(readPlugin(file), ctx, { filename: "plugins/" + file }); deliver(); }

  // advance virtual time: timers fire in order, playing media fire timeupdate every 250 ms, mutations deliver after each task
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      let t = null;
      for (const x of timers) if (!x.dead && x.next <= end && (!t || x.next < t.next)) t = x;
      const nextTu = media.some((m) => !m.paused) ? (Math.floor(now / 250) + 1) * 250 : Infinity;
      if (nextTu <= end && (!t || nextTu < t.next)) { now = nextTu; for (const m of media) if (!m.paused) m.dispatch("timeupdate"); continue; }
      if (!t) break;
      now = t.next;
      if (t.once) t.dead = true; else t.next += t.ms;
      log.fired++;
      t.fn();
      deliver();
    }
    now = end;
    deliver();
  }
  const quiet = (fn) => { muting++; try { return fn(); } finally { muting--; } };

  return {
    win, ctx, document, html, head, body, h, El, load, advance, deliver, quiet, sent, storage, log, liveTimers,
    newAudio: () => new HTMLAudioElement(),
    get now() { return now; },
    page: () => win.__tunelyPage,
  };
}

/** A SoundCloud-shaped page: header nav menus + the bottom player bar with a track loaded (paused). */
function soundCloudPage(env, { title = "Night Drive", artist = "Some Artist", href = "/some-artist/night-drive", cur = "0:12", dur = "3:45", cover = "https://i1.sndcdn.com/artworks-abc-t50x50.jpg", liked = false, playing = false } = {}) {
  const { h } = env;
  const navItem = (label) => h("li", {}, h("a", { class: "header__navMenuItem" }, label));
  const leftNav = h("ul", { class: "header__navMenu" }, navItem("Home"), navItem("Feed"), navItem("Library"));
  const rightNav = h("ul", { class: "header__navMenu" });
  const header = h("header", { class: "header" }, h("div", { class: "header__left" }, leftNav), h("div", { class: "header__right" }, rightNav));
  const playBtn = h("button", { class: "playControl playControls__play" + (playing ? " playing" : "") });
  const titleLink = h("a", { class: "playbackSoundBadge__titleLink", href, title }, h("span", { "aria-hidden": "true" }, title));
  const titleBox = h("div", { class: "playbackSoundBadge__title" });
  titleBox._text = "Current track: " + title + "\n" + title;
  titleBox.appendChild(titleLink);
  Object.defineProperty(titleBox, "innerText", { get() { return this._text; }, configurable: true });
  const coverSpan = h("span", { style: `background-image: url("${cover}");` });
  const timePassed = h("div", { class: "playbackTimeline__timePassed" }, h("span", {}, "Current time"), h("span", {}, cur));
  const duration = h("div", { class: "playbackTimeline__duration" }, h("span", {}, "Duration"), h("span", {}, dur));
  const like = h("button", { class: "playbackSoundBadge__like", title: liked ? "Unlike" : "Like" });
  const bar = h("div", { class: "playControls__elements" },
    h("button", { class: "playControls__prev" }), playBtn, h("button", { class: "playControls__next" }),
    h("div", { class: "playbackTimeline" }, timePassed, duration),
    h("div", { class: "playControls__soundBadge" }, h("div", { class: "image__lightOutline" }, coverSpan),
      h("div", { class: "playbackSoundBadge" }, titleBox, h("a", { class: "playbackSoundBadge__lightLink", title: artist }, artist),
        h("div", { class: "playbackSoundBadge__actions" }, like))));
  const playControls = h("div", { class: "playControls" }, bar);
  const app = h("div", { id: "app" }, h("div", { class: "l-content" }));
  env.quiet(() => { env.body.appendChild(header); env.body.appendChild(app); env.body.appendChild(playControls); });
  return {
    header, leftNav, rightNav, bar, playBtn, titleLink, titleBox, timePassed, duration, like, coverSpan, app, playControls,
    setClock(t) { timePassed.children[1].textContent = t; },
    setPlaying(on) { if (on) playBtn.classList.add("playing"); else playBtn.classList.remove("playing"); },
    setTrack({ title: t, href: hr, cover: c }) {
      titleBox._text = "Current track: " + t + "\n" + t;
      titleLink.setAttribute("title", t); titleLink.setAttribute("href", hr);
      if (c) coverSpan.setAttribute("style", `background-image: url("${c}");`);
      titleLink.children[0].textContent = t;
    },
  };
}

module.exports = { makePage, soundCloudPage, readPlugin };
