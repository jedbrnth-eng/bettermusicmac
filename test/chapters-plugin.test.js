// Loads the REAL plugins/chapters.js (with the real core library, injected the way the shell does) in a vm with a
// tiny fake DOM, a fake Player+ (window.__tunelyPlayer), fake Cleaner track records (window.__tunelyCleanerDb) and a
// fake bus (window.__tunelyBus).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../core/chapters");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "chapters.js"), "utf8");
const PATH = "/expertsonly/experts-only-radio-061";
const DESC = [
  "Experts Only Radio 061",
  "1. Shirley Bassey - Diamonds Are Forever (John Summit Edit) 00:00:07",
  "2. Dom Dolla - Saving Up 00:03:41",
  "3. ID - ID 00:07:58",
  "4. Evil @handle - Free DL https://evil.example/x 00:11:20",
  "https://instagram.com/expertsonly #house",
].join("\r\n");

function fakeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(), style: {}, children: [], attrs: {}, parentNode: null, className: "",
    set innerHTML(_v) { throw new Error("innerHTML must never be used"); },
    set textContent(_v) { throw new Error("chapter text must not become element text in the page"); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
    contains(c) { for (let n = c; n; n = n.parentNode) if (n === this) return true; return false; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
  };
  return el;
}

function makeEnv({ on = true, desc = DESC, durationMs = 3600000, policy = "ALLOW", href = PATH, player = true, clock = "" } = {}) {
  const timers = [];
  let tid = 0;
  const bar = fakeEl("div");
  const badge = fakeEl("a"); badge.setAttribute("href", href);
  const passed = { textContent: clock };
  const document = {
    createElement: (t) => fakeEl(t),
    querySelector: (s) => (s === ".playbackSoundBadge__titleLink" ? badge : s === ".playControls .playbackTimeline__progressWrapper" ? bar : null),
    querySelectorAll: (s) => (s === ".playbackTimeline__timePassed span" ? [{}, passed] : []),
    addEventListener() {},
  };
  let pos = 0;
  const seeks = [], toasts = [], bus = [];
  const tracks = new Map([[PATH, { id: 1, durationMs, policy, description: desc }]]);
  const ctx = {
    document,
    setInterval: (fn, ms) => { timers.push({ id: ++tid, fn, ms }); return tid; },
    clearInterval: (id) => { for (const t of timers) if (t.id === id) t.dead = true; },
    setTimeout: (fn) => { fn(); return 0; },
    getComputedStyle: () => ({ position: "static" }),
    addEventListener() {}, location: { pathname: "/" },
    Date, JSON, Math, Number, String, Map, Array, Object, RegExp,
  };
  ctx.window = ctx;
  ctx.__tunelyCleanerDb = { tracks };
  ctx.__tunelyBus = { send: (type, v) => { bus.push([type, v]); return true; } };
  if (player) ctx.__tunelyPlayer = { state: () => ({ t: pos }), exec: (c) => { if (c.op === "seek") { seeks.push(c.t); pos = c.t; return true; } if (c.op === "toast") { toasts.push(c.text); return true; } return false; } };
  vm.createContext(ctx);
  vm.runInContext(C.pageLibScript(), ctx);
  ctx.__tunelyChaptersOn = on;
  vm.runInContext(PLUGIN, ctx);
  const tick = () => { for (const t of timers) if (!t.dead) t.fn(); };
  return { ctx, bar, bus, seeks, toasts, tick, tracks, setPos: (s) => { pos = s; }, api: ctx.__tunelyChapters };
}

const plain = (o) => JSON.parse(JSON.stringify(o)); // vm-realm objects
const ticksOf = (bar) => (bar.children[0] ? bar.children[0].children : []);

test("ticks: one per chapter after 0:00, placed by start/duration, plain-text tooltip, never HTML", () => {
  const env = makeEnv();
  const root = env.bar.children[0];
  assert.ok(root, "drawn into the player-bar progress host");
  assert.equal(root.className, "tunely-chapters tunely-chapters--bar");
  assert.equal(root.style.pointerEvents, "none");
  assert.equal(env.bar.style.position, "relative", "a static host is positioned for the absolute ticks");
  const ticks = ticksOf(env.bar);
  assert.equal(ticks.length, 4, "7 s is > 0, so all 4 chapters get a tick");
  assert.equal(ticks[1].style.left, ((221 / 3600) * 100).toFixed(3) + "%");
  assert.equal(ticks[1].getAttribute("title"), "2/4  3:41  Dom Dolla - Saving Up");
  assert.equal(ticks[3].getAttribute("title"), "4/4  11:20  Evil - Free DL", "URLs and @handles stripped");
  assert.ok(!("transition" in ticks[0].style) && !("animation" in ticks[0].style), "static: no motion, no flashing");
  env.tick(); env.tick();
  assert.equal(env.bar.children.length, 1, "not redrawn every tick");
});

test("current chapter from the Player+ position -> bus CurChapter (on change, plus a slow resend)", () => {
  const env = makeEnv();
  assert.equal(env.api.current(), null, "0:00 is before the first chapter (7 s)");
  assert.equal(env.bus.length, 0, "nothing to say yet: quiet");
  env.setPos(230); env.tick();
  assert.deepEqual(env.bus.at(-1), ["CurChapter", JSON.stringify({ i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" })]);
  const n = env.bus.length;
  env.tick();
  assert.equal(env.bus.length, n, "same chapter: not re-sent every second");
  env.setPos(500); env.tick();
  assert.equal(JSON.parse(env.bus.at(-1)[1]).title, "ID");
  env.setPos(1); env.tick();
  assert.deepEqual(env.bus.at(-1), ["CurChapter", ""], "back in the intro: cleared");
});

test("next / previous chapter seek through Player+; edges toast", () => {
  const env = makeEnv();
  env.setPos(230);
  assert.deepEqual(plain(env.api.next()), { ok: true, start: 478, label: "ID - ID" });
  assert.equal(env.seeks.at(-1), 478);
  assert.equal(env.api.prev().start, 221, "right at a start: previous goes to the chapter before");
  env.setPos(600);
  assert.equal(env.api.next().start, 680);
  assert.deepEqual(plain(env.api.next()), { ok: false, reason: "edge" });
  assert.match(env.toasts.at(-1), /last chapter/);
});

test("no tracklist, a Go+ preview, an unknown track or OFF: nothing drawn, nothing reported", () => {
  for (const env of [makeEnv({ desc: "Just a mix. 22:00 doors." }), makeEnv({ policy: "SNIP" }), makeEnv({ href: "/someone/else" }), makeEnv({ on: false })]) {
    env.setPos(300); env.tick();
    assert.equal(env.bar.children.length, 0);
    assert.equal(env.bus.length, 0);
    assert.equal(env.api.list(), null);
  }
  const off = makeEnv({ on: false });
  assert.deepEqual(plain(off.api.next()), { ok: false, reason: "off" });
});

test("turning off clears the ticks and tells the shell; a second inject only re-applies the flag", () => {
  const env = makeEnv();
  env.setPos(230); env.tick();
  env.api.setEnabled(false);
  assert.equal(env.bar.children.length, 0);
  assert.deepEqual(env.bus.at(-1), ["CurChapter", ""]);
  env.ctx.__tunelyChaptersOn = true;
  vm.runInContext(PLUGIN, env.ctx);
  assert.equal(env.api.isEnabled(), true);
  assert.equal(env.bar.children.length, 1);
});

test("unknown duration: no ticks (no scale), the current chapter still works; page clock fallback without Player+", () => {
  const env = makeEnv({ durationMs: 0 });
  assert.equal(env.bar.children.length, 0);
  env.setPos(230); env.tick();
  assert.equal(JSON.parse(env.bus.at(-1)[1]).i, 1);
  const noPlayer = makeEnv({ player: false, clock: "8:05" });
  noPlayer.tick();
  assert.equal(noPlayer.api.current().title, "ID");
});

test("timestamps past the track's duration are not ticked or reported", () => {
  const env = makeEnv({ durationMs: 600000 });
  assert.equal(env.api.list().chapters.length, 3);
  assert.equal(ticksOf(env.bar).length, 3);
});

test("no network of its own: the page plugin and the parser never fetch (the description comes from the Cleaner's read-only hook)", () => {
  const core = fs.readFileSync(path.join(__dirname, "..", "core", "chapters.js"), "utf8");
  for (const [name, src] of [["plugins/chapters.js", PLUGIN], ["core/chapters.js", core]]) {
    assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|new Image|\.src\s*=|innerHTML|insertAdjacentHTML/, name);
  }
});
