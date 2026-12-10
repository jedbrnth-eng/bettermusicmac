// Mix chapters polish (the REAL plugins/chapters.js in a vm with a small fake DOM): ticks on the track page's
// waveform too (classic layout only, like Crowd Pulse), `.` / `,` = next / previous chapter when not typing, and a
// chapter chip in the player bar that opens a compact chapter list (textContent only, capped, Esc closes, click seeks).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../core/chapters");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "chapters.js"), "utf8");
const PATH = "/expertsonly/experts-only-radio-061";
const OTHER = "/someone/other-mix";
const DESC = [
  "TRACKLIST:",
  "1. Shirley Bassey - Diamonds Are Forever (John Summit Edit) 00:00:07",
  "2. Dom Dolla - Saving Up 00:03:41",
  "3. ID - ID 00:07:58",
  "4. " + "Very Long Artist ".repeat(6) + "- " + "Endless Title ".repeat(12) + "<b>x</b> 00:11:20",
].join("\n");

function fakeEl(tag, doc) {
  const el = {
    tagName: String(tag).toUpperCase(), style: {}, children: [], attrs: {}, parentNode: null, className: "", listeners: {},
    _text: "", type: "",
    set innerHTML(_v) { throw new Error("innerHTML must never be used"); },
    get innerHTML() { return ""; },
    set textContent(v) { if (typeof v !== "string") throw new Error("textContent must be a string"); this._text = v; this.children = []; },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
    contains(c) { for (let n = c; n; n = n.parentNode) if (n === this) return true; return false; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((f) => f !== fn); },
    dispatch(t, extra) {
      const e = Object.assign({ type: t, target: this, defaultPrevented: false, stopped: false,
        preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } }, extra || {});
      for (let n = this; n && !e.stopped; n = n.parentNode) for (const f of (n.listeners[t] || []).slice()) f(e);
      return e;
    },
    focus() { if (doc) doc.activeElement = this; },
    closest() { return null; },
    getBoundingClientRect: () => ({ left: 600, top: 740, right: 640, bottom: 756, width: 40, height: 16 }),
  };
  return el;
}

function all(root, pred, out = []) { for (const c of root.children) { if (pred(c)) out.push(c); all(c, pred, out); } return out; }

function makeEnv({ on = true, desc = DESC, page = PATH, playingHref = PATH, iframe = false, rave = false, player = true } = {}) {
  const timers = [];
  let tid = 0;
  const doc = { activeElement: null };
  const html = fakeEl("html", doc), body = fakeEl("body", doc);
  body.classList = { contains: (c) => iframe && c === "crossfade-iframe-active" };
  html.appendChild(body);
  const bar = fakeEl("div", doc), hero = fakeEl("div", doc), timeline = fakeEl("div", doc);
  timeline.appendChild(bar);
  const badge = fakeEl("a", doc); badge.setAttribute("href", playingHref);
  const controls = fakeEl("div", doc); controls.getBoundingClientRect = () => ({ left: 0, top: 720, right: 1280, bottom: 768, width: 1280, height: 48 });
  Object.assign(doc, {
    documentElement: html, body,
    createElement: (t) => fakeEl(t, doc),
    querySelector: (s) => (s === ".playbackSoundBadge__titleLink" ? badge
      : s === ".playControls .playbackTimeline__progressWrapper" ? bar
      : s === ".playControls .playbackTimeline" ? timeline
      : s === ".fullHero__waveform" ? hero
      : s === ".playControls" ? controls
      : s === "iframe.webiIframe" ? (iframe ? {} : null) : null),
    querySelectorAll: () => [],
    addEventListener: (t, fn, cap) => { (doc.l = doc.l || {})[t] = (doc.l[t] || []).concat(fn); },
  });
  let pos = 0;
  const seeks = [], toasts = [], bus = [], winKeys = [];
  const tracks = new Map([[PATH, { id: 1, durationMs: 3600000, policy: "ALLOW", description: desc }],
    [OTHER, { id: 2, durationMs: 1800000, policy: "ALLOW", description: "0:00 X - One\n10:00 Y - Two\n20:00 Z - Three" }]]);
  const ctx = {
    document: doc, location: { pathname: page },
    setInterval: (fn, ms) => { timers.push({ id: ++tid, fn, ms }); return tid; },
    clearInterval: (id) => { for (const t of timers) if (t.id === id) t.dead = true; },
    setTimeout: (fn) => { fn(); return 0; },
    getComputedStyle: () => ({ position: "static" }),
    addEventListener: (t, fn) => { if (t === "keydown") winKeys.push(fn); },
    innerWidth: 1280, innerHeight: 800,
    Date, JSON, Math, Number, String, Map, Array, Object, RegExp,
  };
  ctx.window = ctx;
  ctx.__tunelyCleanerDb = { tracks };
  ctx.__tunelyBus = { send: (type, v) => { bus.push([type, v]); return true; } };
  if (rave) ctx.__tunelyRave = { isOpen: () => true };
  if (player) ctx.__tunelyPlayer = { state: () => ({ t: pos }), exec: (c) => { if (c.op === "seek") { seeks.push(c.t); pos = c.t; return true; } if (c.op === "toast") { toasts.push(c.text); return true; } return false; } };
  vm.createContext(ctx);
  vm.runInContext(C.pageLibScript(), ctx);
  ctx.__tunelyChaptersOn = on;
  vm.runInContext(PLUGIN, ctx);
  const tick = () => { for (const t of timers) if (!t.dead) t.fn(); };
  const press = (key, extra) => {
    const e = Object.assign({ key, target: body, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } }, extra || {});
    for (const f of winKeys) f(e);
    return e;
  };
  return { ctx, doc, html, body, bar, hero, timeline, badge, bus, seeks, toasts, tick, press, setPos: (s) => { pos = s; }, api: ctx.__tunelyChapters };
}

const plain = (o) => JSON.parse(JSON.stringify(o));
const heroTicks = (env) => all(env.hero, (n) => /tunely-chapters__tick/.test(n.className));
const chipOf = (env) => all(env.timeline, (n) => /tunely-chapters__chip/.test(n.className))[0];
const listOf = (env) => all(env.html, (n) => /tunely-chapters__list(?!-)/.test(n.className) && !/__list-/.test(n.className))[0];
const rowsOf = (env) => all(listOf(env), (n) => /tunely-chapters__row(?!-)/.test(n.className) && !/__row-/.test(n.className));

test("waveform: chapter ticks on the track page's waveform (classic layout), full height, seekable when it is the playing track", () => {
  const env = makeEnv();
  const ticks = heroTicks(env);
  assert.equal(ticks.length, 4, "one per chapter after 0:00");
  assert.equal(env.hero.style.position, "relative", "a static waveform host is positioned");
  const root = env.hero.children.find((c) => /tunely-chapters/.test(c.className));
  assert.match(root.className, /tunely-chapters--hero/);
  assert.equal(root.style.top, "0"); assert.equal(root.style.bottom, "0");
  assert.equal(root.style.pointerEvents, "none");
  assert.equal(ticks[1].style.left, ((221 / 3600) * 100).toFixed(3) + "%");
  assert.equal(ticks[1].getAttribute("title"), "2/4  3:41  Dom Dolla - Saving Up. Click to jump");
  const md = ticks[1].dispatch("mousedown");
  assert.equal(md.stopped, true, "SoundCloud's waveform does not also seek on mousedown");
  ticks[1].dispatch("click");
  assert.equal(env.seeks.at(-1), 221, "click = exact chapter seek through Player+");
  env.tick(); env.tick();
  assert.equal(heroTicks(env).length, 4, "not redrawn every tick");
});

test("waveform: another track's page shows ITS chapters but clicks do not seek the playing track", () => {
  const env = makeEnv({ page: OTHER });
  const ticks = heroTicks(env);
  assert.equal(ticks.length, 2, "Other mix: 10:00 and 20:00 (no tick at 0:00)");
  assert.equal(ticks[0].style.left, ((600 / 1800) * 100).toFixed(3) + "%");
  assert.doesNotMatch(ticks[0].getAttribute("title"), /Click/);
  ticks[0].dispatch("click");
  assert.equal(env.seeks.length, 0);
});

test("waveform: OFF in the signed-in iframe layout (the classic hero underneath is not on screen), and when the setting is off", () => {
  for (const env of [makeEnv({ iframe: true }), makeEnv({ on: false })]) assert.equal(heroTicks(env).length, 0);
  const env = makeEnv();
  env.api.setEnabled(false);
  assert.equal(heroTicks(env).length, 0, "turning off clears the waveform ticks too");
});

test("keys: '.' = next chapter, ',' = previous chapter; swallowed only when they did something", () => {
  const env = makeEnv();
  env.setPos(230);
  const e1 = env.press(".");
  assert.equal(env.seeks.at(-1), 478);
  assert.equal(e1.defaultPrevented, true);
  env.setPos(479);
  env.press(",");
  assert.equal(env.seeks.at(-1), 221, "within 3 s of a start -> the chapter before");
  env.setPos(700);
  const edge = env.press(".");
  assert.match(env.toasts.at(-1), /last chapter/);
  assert.equal(edge.defaultPrevented, true, "an edge toast is still our key");
  const none = makeEnv({ desc: "no tracklist here" });
  const e2 = none.press(".");
  assert.equal(e2.defaultPrevented, false, "no chapters: the key goes to the page untouched");
});

test("keys: never while typing, with modifiers, on key repeat, while Rave mode is open, or when off", () => {
  const env = makeEnv();
  env.setPos(230);
  const input = { closest: (s) => (/input/.test(s) ? input : null) };
  for (const extra of [{ target: input }, { metaKey: true }, { ctrlKey: true }, { altKey: true }, { repeat: true }]) {
    const e = env.press(".", extra);
    assert.equal(e.defaultPrevented, false, JSON.stringify(Object.keys(extra)));
  }
  env.doc.activeElement = { isContentEditable: true, closest: () => null };
  env.press(",");
  env.doc.activeElement = null;
  assert.equal(env.seeks.length, 0);
  const rave = makeEnv({ rave: true }); rave.setPos(230); rave.press(".");
  const off = makeEnv({ on: false }); off.setPos(230); off.press(".");
  assert.equal(rave.seeks.length + off.seeks.length, 0);
});

test("chip: a small 'n/N' chip next to the progress bar shows the current chapter; '–/N' in the intro", () => {
  const env = makeEnv();
  const chip = chipOf(env);
  assert.ok(chip, "chip drawn in the player-bar timeline");
  assert.equal(chip.tagName, "BUTTON");
  assert.equal(chip.style.position, "absolute"); assert.equal(chip.style.bottom, "3px"); assert.equal(chip.style.zIndex, "3");
  assert.equal(chip.style.padding, "1px 5px");
  assert.equal(chip.textContent, "–/4");
  env.setPos(230); env.tick();
  assert.equal(chip.textContent, "2/4");
  assert.match(chip.getAttribute("title"), /^Chapter 2\/4: Dom Dolla - Saving Up/);
  assert.equal(chip.dispatch("mousedown").stopped, true, "the timeline does not seek under the chip");
  const none = makeEnv({ desc: "nothing" });
  assert.equal(chipOf(none), undefined);
});

test("list: chip click opens a compact chapter list (fixed, top layer, on <html>), times + capped labels as TEXT", () => {
  const env = makeEnv();
  env.setPos(230); env.tick();
  chipOf(env).dispatch("click");
  const list = listOf(env);
  assert.ok(list && list.parentNode === env.html, "appended to document.documentElement (above the signed-in iframe)");
  assert.equal(list.style.position, "fixed");
  assert.ok(Number(list.style.zIndex) >= 2147483000);
  assert.equal(list.style.bottom, (800 - 720 + 6) + "px", "above the whole player bar, never over the progress line");
  assert.equal(list.style.left, (640 - 340) + "px", "right edge lines up with the chip");
  assert.equal(list.getAttribute("role"), "dialog");
  const rows = rowsOf(env);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].textContent, "0:07Shirley Bassey - Diamonds Are Forever (John Summit Edit)");
  assert.equal(rows[1].getAttribute("aria-current"), "true", "the playing chapter is marked");
  assert.equal(env.doc.activeElement, rows[1], "focus lands on the playing chapter");
  const long = rows[3].textContent.slice(5);
  assert.ok(long.length <= 80, "labels capped in the list (" + long.length + ")");
  assert.match(long, /…$/);
  assert.match(rows[3].getAttribute("title"), /<b>x<\/b>|Endless/, "full (still capped) label in the tooltip");
  assert.ok(rows[3].getAttribute("title").length <= 140);
  assert.equal(env.api.listOpen(), true);
});

test("list: click a row = seek + close; Esc closes; the chip toggles; a track change closes it", () => {
  const env = makeEnv();
  env.api.openList();
  rowsOf(env)[2].dispatch("click");
  assert.equal(env.seeks.at(-1), 478);
  assert.equal(listOf(env), undefined, "closed after a pick");
  env.api.openList();
  const esc = env.press("Escape");
  assert.equal(esc.defaultPrevented, true);
  assert.equal(listOf(env), undefined, "Esc closes");
  assert.equal(env.press("Escape").defaultPrevented, false, "Esc with no list open is left alone");
  chipOf(env).dispatch("click"); assert.ok(listOf(env));
  chipOf(env).dispatch("click"); assert.equal(listOf(env), undefined, "second chip click closes");
  env.api.openList();
  env.badge.setAttribute("href", OTHER); env.tick();
  assert.equal(listOf(env), undefined, "the playing track changed: list gone");
});

test("list: arrow keys move between rows; openList without chapters says so and draws nothing", () => {
  const env = makeEnv();
  env.api.openList();
  const rows = rowsOf(env);
  env.doc.activeElement = rows[0];
  listOf(env).dispatch("keydown", { key: "ArrowDown" });
  assert.equal(env.doc.activeElement, rows[1]);
  listOf(env).dispatch("keydown", { key: "ArrowUp" });
  assert.equal(env.doc.activeElement, rows[0]);
  const none = makeEnv({ desc: "nothing" });
  assert.deepEqual(plain(none.api.openList()), { ok: false, reason: "no-chapters" });
  assert.equal(listOf(none), undefined);
});

test("off clears chip + list; no network and no HTML sinks in the plugin", () => {
  const env = makeEnv();
  env.api.openList();
  env.api.setEnabled(false);
  assert.equal(chipOf(env), undefined);
  assert.equal(listOf(env), undefined);
  assert.doesNotMatch(PLUGIN, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|insertAdjacentHTML|outerHTML/);
});
