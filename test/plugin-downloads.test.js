"use strict";
// Runs plugins/downloads.js (injected into soundcloud.com) in a vm against a tiny fake DOM shaped
// like SoundCloud's set/track pages, and checks which rows get buttons and what "Download set" queues.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "plugins", "downloads.js"), "utf8");

// ---- minimal DOM: elements, classList/dataset, and a small CSS selector engine -----------------
// Supports: tag, .class, [attr], [attr=v], [attr*=v], descendant " ", child ">", ":scope > ...", ",".
function parseCompound(s) {
  const c = { tag: null, classes: [], attrs: [] };
  const rx = /^([a-zA-Z][\w-]*)|\.([\w-]+)|\[([\w-]+)(?:(\*?=)([^\]]*))?\]/g;
  let m, pos = 0;
  rx.lastIndex = 0;
  const re = new RegExp(rx.source, "y");
  while (pos < s.length && (m = re.exec(s))) {
    if (m[1]) c.tag = m[1].toLowerCase();
    else if (m[2]) c.classes.push(m[2]);
    else c.attrs.push({ name: m[3], op: m[4], val: m[5] && m[5].replace(/^["']|["']$/g, "") });
    pos = re.lastIndex;
  }
  if (pos !== s.length) throw new Error("unsupported selector: " + s);
  return c;
}
function matchCompound(el, c) {
  if (c.tag && el.tagName.toLowerCase() !== c.tag) return false;
  for (const k of c.classes) if (!el.classList.contains(k)) return false;
  for (const a of c.attrs) {
    const v = el.getAttribute(a.name);
    if (v == null) return false;
    if (a.op === "=" && v !== a.val) return false;
    if (a.op === "*=" && !v.includes(a.val)) return false;
  }
  return true;
}
function parseComplex(sel) {
  const toks = sel.trim().replace(/\s*>\s*/g, " > ").split(/\s+/);
  const parts = []; // [{comb, c}] left to right; comb relates to previous part
  let comb = " ";
  for (const t of toks) {
    if (t === ">") { comb = ">"; continue; }
    parts.push({ comb, c: t === ":scope" ? "scope" : parseCompound(t) });
    comb = " ";
  }
  return parts;
}
function matchComplex(el, parts, i, scope) {
  const p = parts[i];
  if (p.c === "scope" ? el !== scope : !matchCompound(el, p.c)) return false;
  if (i === 0) return true;
  if (p.comb === ">") return !!el.parentElement && matchComplex(el.parentElement, parts, i - 1, scope);
  for (let a = el.parentElement; a; a = a.parentElement) if (matchComplex(a, parts, i - 1, scope)) return true;
  return false;
}
const matches = (el, sel, scope) => sel.split(",").some((s) => { const parts = parseComplex(s); return matchComplex(el, parts, parts.length - 1, scope); });

class El {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this.dataset = {};
    this.listeners = {};
    this.textContent = "";
    const self = this;
    this.classList = {
      add: (...k) => { const s = new Set(self.cls()); k.forEach((x) => s.add(x)); self.attrs.class = [...s].join(" "); },
      remove: (...k) => { self.attrs.class = self.cls().filter((x) => !k.includes(x)).join(" "); },
      contains: (k) => self.cls().includes(k),
    };
    for (const [k, v] of Object.entries(attrs)) this.attrs[k] = v;
  }
  cls() { return (this.attrs.class || "").split(/\s+/).filter(Boolean); }
  get className() { return this.attrs.class || ""; }
  set className(v) { this.attrs.class = v; }
  set href(v) { this.attrs.href = v; }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  setAttribute(n, v) { this.attrs[n] = String(v); }
  appendChild(c) { if (c.parentElement) c.remove(); c.parentElement = this; this.children.push(c); return c; }
  insertBefore(c, ref) { if (c.parentElement) c.remove(); c.parentElement = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; }
  get nextSibling() { const p = this.parentElement; return p ? p.children[p.children.indexOf(this) + 1] || null : null; }
  remove() { const p = this.parentElement; if (p) { p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; } }
  contains(o) { for (let x = o; x; x = x.parentElement) if (x === this) return true; return false; }
  *descendants() { for (const c of this.children) { yield c; yield* c.descendants(); } }
  querySelectorAll(sel) { return [...this.descendants()].filter((e) => matches(e, sel, this)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let x = this; x; x = x.parentElement) if (matches(x, sel, null)) return x; return null; }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  click() { for (const f of this.listeners.click || []) f({ preventDefault() {}, stopPropagation() {} }); }
}
const h = (tag, attrs, ...kids) => { const e = new El(tag, attrs || {}); for (const k of kids.flat()) e.appendChild(k); return e; };
const a = (href, cls) => h("a", cls ? { href, class: cls } : { href });

// SoundCloud-shaped page: site header, hero with actions, the set's own track list, profile-tab and
// stats links, a sidebar with other sets/tracks, and the persistent bottom player bar.
function setPage({ tracks = ["t1", "t2", "t3"] } = {}) {
  const hero = h("div", { class: "listenEngagement" }, h("div", { class: "soundActions" }, h("button", { class: "sc-button-like" })));
  const list = h("div", { class: "listenDetails" }, h("div", { class: "trackList" }, h("ul", { class: "trackList__list" },
    tracks.map((t) => h("li", { class: "trackList__item" }, h("div", { class: "trackItem" },
      a(`/artist/${t}?in=artist/sets/myset`, "trackItem__trackTitle"), a("/artist", "trackItem__username")))))));
  const body = h("body", {},
    h("header", { class: "header" }, a("/discover"), a("/you/library"), a("/upload")),
    h("div", { class: "l-container" },
      h("div", { class: "fullHero" }, a("/artist"), a("/tags/house")),
      hero,
      h("ul", { class: "infoStats" },
        h("li", {}, a("/artist/followers")), h("li", {}, a("/artist/following")), h("li", {}, a("/artist/tracks"))),
      h("ul", { class: "profileTabs" }, h("li", {}, a("/artist/likes")), h("li", {}, a("/artist/sets")), h("li", {}, a("/artist/popular-tracks"))),
      list,
      h("div", { class: "l-sidebar-right" }, h("div", { class: "sidebarModule" }, h("ul", {},
        h("li", {}, a("/other/sets/otherset")),
        h("li", {}, a("/other/sets/thirdset")),
        h("li", {}, a("/tags/techno")),
        h("li", {}, a("/pages/cookies")),
        h("li", {}, a("/charts/top"))))),
    ),
    h("div", { class: "playControls" }, h("div", { class: "playControls__elements" },
      h("div", { class: "playbackSoundBadge" }, a("/someone/now-playing")))),
  );
  return { body, hero, list };
}

function run(body, pathname) {
  const queued = [];
  let tick = null;
  const location = { pathname, search: "" };
  const document = { body, createElement: (t) => new El(t), querySelectorAll: (s) => body.querySelectorAll(s), querySelector: (s) => body.querySelector(s) };
  // the shared page watcher (plugins/page-watch.js): runs the subscriber at once, then after every page change (tick)
  const __tunelyPage = { onChange(f) { tick = f; f(); return () => {}; } };
  const window = { __tunelyBus: { send: (type, v) => { if (type === "DlAdd") queued.push(v); return true; } }, addEventListener() {}, __tunelyPage };
  const intervals = [];
  const ctx = {
    window, document, location, URL, URLSearchParams, Set, console,
    getComputedStyle: () => ({ position: "static" }),
    setInterval: (f, ms) => { intervals.push(ms); return 1; }, clearInterval() {}, setTimeout() {},
  };
  vm.runInNewContext(SRC, ctx);
  if (intervals.length) throw new Error("downloads.js started a setInterval: " + intervals.join(","));
  return { queued, location, tick: () => tick() };
}
const rowButtons = (root) => root.querySelectorAll(".tunely-dl-row");
const hostHref = (btn) => btn.parentElement.querySelectorAll("a[href]").map((x) => x.getAttribute("href"));

test("row buttons only on real tracks: no profile tabs, stats, /tags, /pages, /charts, other sets, player bar", () => {
  const { body } = setPage();
  const p = run(body, "/artist/sets/myset");
  p.tick();
  const btns = rowButtons(body);
  for (const b of btns) {
    const hrefs = hostHref(b).join(" ");
    assert.match(hrefs, /\/artist\/t\d\?in=/, "button on a non-track row: " + hrefs);
  }
  assert.strictEqual(btns.length, 3);
});

test("'Download set' queues exactly the set's own tracks, not every link on the page", () => {
  const { body } = setPage();
  const p = run(body, "/artist/sets/myset");
  p.tick();
  const btn = body.querySelector(".tunely-dl-header");
  assert.ok(btn, "header button exists");
  assert.match(btn.textContent, /Download set/);
  btn.click();
  assert.deepStrictEqual(p.queued, ["https://soundcloud.com/artist/t1", "https://soundcloud.com/artist/t2", "https://soundcloud.com/artist/t3"]);
  assert.match(btn.textContent, /3 queued/);
});

test("each set row gets exactly one button (li.trackList__item + inner .trackItem)", () => {
  const { body, list } = setPage();
  const p = run(body, "/artist/sets/myset");
  p.tick();
  p.tick(); // polls repeat; still one each
  for (const li of list.querySelectorAll(".trackList__item")) assert.strictEqual(rowButtons(li).length, 1);
});

test("header button sits in the page hero, not the bottom player bar", () => {
  const { body, hero } = setPage();
  const p = run(body, "/artist/sets/myset");
  p.tick();
  assert.strictEqual(body.querySelector(".playControls").querySelectorAll(".tunely-dl-header").length, 0);
  assert.strictEqual(hero.querySelectorAll(".tunely-dl-header").length, 1);
});

test("header follows in-app navigation: set -> track -> profile tab -> set", () => {
  const { body, hero } = setPage();
  const p = run(body, "/artist/sets/myset");
  p.tick();
  assert.match(body.querySelector(".tunely-dl-header").textContent, /Download set/);

  p.location.pathname = "/artist/t2"; // SPA navigation keeps the DOM (and the player bar)
  p.tick();
  let hdr = body.querySelectorAll(".tunely-dl-header");
  assert.strictEqual(hdr.length, 1);
  assert.doesNotMatch(hdr[0].textContent, /Download set/);
  hdr[0].click();
  assert.deepStrictEqual(p.queued, ["https://soundcloud.com/artist/t2"]);

  p.location.pathname = "/artist/likes";
  p.tick();
  assert.strictEqual(body.querySelectorAll(".tunely-dl-header").length, 0, "no header button on a profile tab");

  p.location.pathname = "/artist/sets/myset";
  p.tick();
  hdr = hero.querySelectorAll(".tunely-dl-header");
  assert.strictEqual(hdr.length, 1);
  assert.match(hdr[0].textContent, /Download set/);
});

test("track header button reads the location at click time", () => {
  const { body } = setPage();
  const p = run(body, "/artist/t1");
  p.tick();
  const btn = body.querySelector(".tunely-dl-header");
  p.location.pathname = "/artist/t3"; // navigated, poll has not run yet
  btn.click();
  assert.deepStrictEqual(p.queued, ["https://soundcloud.com/artist/t3"]);
});

// ---- layout: injected controls sit IN SoundCloud's layout flow, never on top of it (user report: "the download
// button ... is like overlaid over other stuff"). Absolute buttons covered titles, play counts, the waveform
// and the row's hover actions (Copy Link); the search chips landed in the site header.
const overlaid = (el) => /position:\s*(absolute|fixed|sticky)|z-index/.test(el.style.cssText || "") ||
  ["absolute", "fixed", "sticky"].includes(el.style.position) || el.style.zIndex != null && el.style.zIndex !== "";

function compactRow(t) {
  // set / search / spotlight row: image, number, truncating content, then play count + hover actions
  const additional = h("div", { class: "trackItem__additional" }, h("span", { class: "trackItem__playCount" }), h("div", { class: "trackItem__actions" }));
  const content = h("div", { class: "trackItem__content sc-truncate" }, a("/artist", "trackItem__username"), a(`/artist/${t}`, "trackItem__trackTitle"));
  const item = h("div", { class: "trackItem" }, h("div", { class: "trackItem__image" }, h("a", { href: `/artist/${t}` }, h("div", { class: "image sc-artwork" }))), content, additional);
  return { li: h("li", { class: "trackList__item" }, item), item, content, additional };
}
function soundCard(t) {
  // stream / profile / likes / search card: cover-art link, title block, waveform, footer actions
  const title = a(`/artist/${t}`, "sc-link-primary soundTitle__title");
  const titleBox = h("div", { class: "soundTitle__usernameTitleContainer" }, a("/artist", "soundTitle__username"), title);
  const card = h("li", { class: "soundList__item" },
    h("a", { href: `/artist/${t}`, class: "sound__coverArt" }, h("div", { class: "image sc-artwork" })),
    h("div", { class: "sound__header" }, titleBox),
    h("div", { class: "sound__waveform" }, h("canvas", { class: "sceneLayer" })),
    h("div", { class: "sound__footer" }, h("div", { class: "soundActions" }, h("button", { class: "sc-button-copylink" }))));
  return { card, title, titleBox };
}
const page = (...kids) => h("body", {}, h("header", { class: "header" }, h("div", { class: "headerSearch" }, h("input", { class: "headerSearch__input" }))), h("div", { class: "l-container" }, ...kids));

test("compact rows: the button is a flex item before the play count/hover actions, not laid over the row", () => {
  const r1 = compactRow("t1"), r2 = compactRow("t2");
  const body = page(h("ul", { class: "trackList" }, r1.li, r2.li));
  run(body, "/artist/sets/myset").tick();
  for (const r of [r1, r2]) {
    const btns = rowButtons(r.li);
    assert.strictEqual(btns.length, 1);
    const b = btns[0];
    assert.strictEqual(b.parentElement, r.item, "button is a child of the flex row");
    assert.strictEqual(b.nextSibling, r.additional, "button sits just before .trackItem__additional");
    assert.ok(!overlaid(b), "no absolute/fixed positioning or z-index: " + b.style.cssText + " " + JSON.stringify(b.style));
  }
});

test("sound cards: the button follows the track title inline, never over the waveform or footer actions", () => {
  const c = soundCard("t9");
  const body = page(h("ul", { class: "soundList" }, c.card));
  run(body, "/artist").tick();
  const btns = rowButtons(c.card);
  assert.strictEqual(btns.length, 1);
  assert.strictEqual(btns[0].parentElement, c.titleBox, "inside the title block");
  assert.strictEqual(c.title.nextSibling, btns[0], "right after the title link (not the cover-art link)");
  assert.ok(!overlaid(btns[0]));
  assert.strictEqual(c.card.querySelector(".sound__footer").querySelectorAll(".tunely-dl-btn").length, 0);
});

test("a row with no title to sit next to gets no button (rather than one floated over it)", () => {
  const odd = h("li", { class: "soundList__item" }, h("a", { href: "/artist/t5", class: "sound__coverArt" }, h("div", { class: "image" })));
  const body = page(h("ul", {}, odd));
  run(body, "/artist").tick();
  assert.strictEqual(rowButtons(body).length, 0);
});

test("no injected download control is ever positioned over the page (rows, header, chips)", () => {
  const { body } = setPage();
  const p = run(body, "/artist/sets/myset");
  p.tick();
  const all = body.querySelectorAll(".tunely-dl-btn");
  assert.ok(all.length >= 4);
  for (const b of all) assert.ok(!overlaid(b), b.className + " overlaid: " + b.style.cssText);
});

test("search chips go under the result count in the results column, never in the site header", () => {
  const counts = h("div", { class: "resultCounts" }, a("/search/sounds?q=x", "resultCounts__link"));
  const col = h("div", { class: "searchList" }, counts, h("ul", { class: "searchList__list" }));
  const body = page(h("div", { class: "searchTitle" }, h("h1", { class: "searchTitle__text" })), col);
  const p = run(body, "/search");
  p.location.search = "?q=x";
  p.tick();
  const chips = body.querySelectorAll(".tunely-dl-chips");
  assert.strictEqual(chips.length, 1);
  assert.strictEqual(body.querySelector("header").querySelectorAll(".tunely-dl-chips").length, 0, "not in the header");
  assert.strictEqual(counts.nextSibling, chips[0], "right after .resultCounts");
  assert.ok(!overlaid(chips[0]));
});

test("search chips follow SPA navigation: new query rebuilds them, leaving search removes them", () => {
  const counts = h("div", { class: "resultCounts" });
  const body = page(h("div", { class: "searchList" }, counts));
  const p = run(body, "/search");
  p.location.search = "?q=first";
  p.tick();
  const hrefs = () => body.querySelector(".tunely-dl-chips").querySelectorAll("a").map((x) => x.getAttribute("href")).join(" ");
  assert.match(hrefs(), /q=first/);
  p.location.search = "?q=second";
  p.tick();
  assert.strictEqual(body.querySelectorAll(".tunely-dl-chips").length, 1);
  assert.match(hrefs(), /q=second/);
  assert.doesNotMatch(hrefs(), /q=first/);
  p.location.pathname = "/artist";
  p.location.search = "";
  p.tick();
  assert.strictEqual(body.querySelectorAll(".tunely-dl-chips").length, 0);
});
