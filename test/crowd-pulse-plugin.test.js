// Loads the REAL plugins/crowd-pulse.js (and the real core library, injected the way the shell does) in a vm with a
// tiny fake DOM, a fake Player+ (window.__tunelyPlayer) and fake Cleaner track records (window.__tunelyCleanerDb).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const P = require("../core/crowd-pulse");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "crowd-pulse.js"), "utf8");
const MIN = 60000;
const TRACK_ID = 118680721;
const DUR = 46 * MIN;

function fakeEl(tag) {
  const own = {};
  const el = {
    tagName: String(tag).toUpperCase(), style: {}, children: [], attrs: {}, parentNode: null, className: "", type: "",
    _text: "",
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this._text = String(v); this.children = []; },
    set innerHTML(_v) { throw new Error("innerHTML must never be used"); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
    contains(c) { for (let n = c; n; n = n.parentNode) if (n === this) return true; return false; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(t, fn) { (own[t] = own[t] || []).push(fn); },
    fire(t, e = {}) { const ev = Object.assign({ preventDefault() { ev.prevented = true; }, stopPropagation() { ev.stopped = true; } }, e); for (const f of own[t] || []) f(ev); return ev; },
    closest() { return null; },
  };
  return el;
}
const all = (n, out = []) => { out.push(n); for (const c of n.children) all(c, out); return out; };

function makeEnv({ playingHref = "/bonobo/boiler-room-mix", page = "/bonobo/boiler-room-mix", policy = "ALLOW", iframe = false, comments = null, barWidth = 0 } = {}) {
  const timers = [];
  let tid = 0;
  const bar = fakeEl("div"); bar.className = "playbackTimeline__progressWrapper";
  if (barWidth) bar.getBoundingClientRect = () => ({ width: barWidth, height: 24 });
  const hero = fakeEl("div"); hero.className = "fullHero__waveform";
  const badge = fakeEl("a"); badge.setAttribute("href", playingHref);
  const winL = {};
  let iframeEl = iframe ? fakeEl("iframe") : null;
  const document = {
    body: { classList: { contains: () => false } },
    activeElement: null,
    createElement: (t) => fakeEl(t),
    querySelector: (s) => (s === ".playbackSoundBadge__titleLink" ? (playingHref ? badge : null)
      : s === ".playControls .playbackTimeline__progressWrapper" ? bar
      : s === ".fullHero__waveform" ? hero
      : s === "iframe.webiIframe" ? iframeEl : null),
  };
  const seeks = [], toasts = [];
  let pos = 0;
  const player = { state: () => ({ t: pos / 1000, d: DUR / 1000 }), exec: (c) => { if (c.op === "seek") { seeks.push(c.t); pos = c.t * 1000; return true; } if (c.op === "toast") { toasts.push(c.text); return true; } return false; } };
  const cleanerTracks = new Map([["/bonobo/boiler-room-mix", { id: TRACK_ID, durationMs: DUR, policy, commentCount: 1687 }]]);
  const ctx = {
    document, location: { pathname: page },
    setInterval: (fn, ms) => { timers.push({ id: ++tid, fn, ms }); return tid; },
    clearInterval: (id) => { for (const t of timers) if (t.id === id) t.dead = true; },
    setTimeout: (fn) => { fn(); return 0; },
    getComputedStyle: () => ({ position: "static" }),
    addEventListener: (t, fn, cap) => { (winL[t] = winL[t] || []).push({ fn, cap }); },
    __tunelyPlayer: player, __tunelyCleanerDb: { tracks: cleanerTracks },
    JSON, Math, Number, String, Array, Map, Set, Object, Date, Error,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(P.pageLibScript(), ctx); // what the shell runs at dom-ready
  const db = ctx.__tunelyPulseDb;
  const add = (list) => P.collectComments({ collection: list.map((c, i) => ({ kind: "comment", id: c.id || i + 1, track_id: TRACK_ID, timestamp: c.t, body: c.body })) }, db);
  let id = 1;
  const cluster = (t, n, body) => Array.from({ length: n }, (_, i) => ({ id: id++, t: t + i * 400, body }));
  add(comments || [...cluster(5 * MIN, 30, "TUNE 🔥"), ...cluster(20 * MIN, 25, "ID? <img src=x onerror=alert(1)> @evil https://evil.example"), ...cluster(35 * MIN, 20, "wow"), { id: 9999, t: 41 * MIN, body: "lonely" }]);
  const key = (k, extra = {}) => {
    const ev = Object.assign({ key: k, target: extra.target || null, preventDefault() { ev.prevented = true; }, stopPropagation() { ev.stopped = true; } }, extra);
    for (const l of winL.keydown || []) l.fn(ev);
    return ev;
  };
  return {
    ctx, bar, hero, badge, seeks, toasts, timers, cleanerTracks, winL, key, add,
    setPos: (ms) => { pos = ms; }, getPos: () => pos,
    setIframe: (on) => { iframeEl = on ? fakeEl("iframe") : null; },
    run: () => vm.runInContext(PLUGIN, ctx),
    tick: () => timers.filter((t) => !t.dead).forEach((t) => t.fn()),
    live: () => timers.filter((t) => !t.dead).length,
  };
}

const pulseNode = (host) => host.children.find((c) => c.attrs["data-tunely-pulse"]);
const markers = (node) => node.children.filter((c) => c.tagName === "BUTTON");

test("untrusted comment text never reaches the DOM (textContent only, no bodies, no handles/URLs)", () => {
  const env = makeEnv();
  env.run();
  const dump = all(env.bar).map((n) => n.textContent + JSON.stringify(n.attrs)).join("|");
  for (const bad of ["<img", "@evil", "evil.example", "onerror", "TUNE", "wow"]) assert.ok(!dump.includes(bad), bad);
});

test("nothing is drawn on the player bar or the waveform, no key is taken, and the API has no peaks / next / hint", () => {
  const env = makeEnv();
  env.run();
  env.tick();
  assert.equal(env.bar.children.length, 0, "player bar untouched (no ribbon, no DROP / HYPE badges, no countdown)");
  assert.equal(env.hero.children.length, 0, "track page waveform untouched");
  assert.equal((env.winL.keydown || []).length, 0, "no D key listener");
  assert.equal(env.key("d").prevented, undefined);
  assert.equal(env.seeks.length, 0);
  const api = env.ctx.__tunelyPulse;
  for (const gone of ["next", "peaks", "setHint"]) assert.equal(gone in api, false, gone);
  assert.equal(api.used(), 76, "how many comments are loaded for the playing track (Rave's bubbles note)");
  env.ctx.__tunelyPulse.setEnabled(false);
  assert.equal(api.used(), 0);
  assert.equal(env.live(), 0, "off: timer stopped");
});

test("turned off before injection: the plugin installs but does no work", () => {
  const env = makeEnv();
  env.ctx.__tunelyPulseOn = false;
  env.run();
  assert.equal(pulseNode(env.bar), undefined);
  assert.equal(env.live(), 0);
});

test("Go+ preview (SNIP), unknown track, nothing playing: nothing drawn, no throw", () => {
  for (const opts of [{ policy: "SNIP" }, { playingHref: "/x/unknown", page: "/discover" }, { playingHref: "", page: "/discover" }]) {
    const env = makeEnv(opts);
    assert.doesNotThrow(() => env.run());
    assert.equal(pulseNode(env.bar), undefined, JSON.stringify(opts));
  }
});

test("comments() for Rave's bubbles: null unless the bubbles flag is on; cleaned texts in time order; cached per version", () => {
  const env = makeEnv();
  env.run();
  env.tick();
  assert.equal(env.ctx.__tunelyPulse.comments(), null, "flag off: null (and the collector kept no text anyway)");
  // the shell turns bubbles on: cleaner + flag, then the page fetches comments again (new track page)
  vm.runInContext(require("../core/comment-clean").pageScript(true), env.ctx);
  env.ctx.__tunelyPulseDb.byTrack.clear();
  P.collectComments({ collection: [
    { kind: "comment", id: 1, track_id: TRACK_ID, timestamp: 9000, body: "@evil: so good https://evil.example" },
    { kind: "comment", id: 2, track_id: TRACK_ID, timestamp: 2000, body: "first 🔥" },
    { kind: "comment", id: 3, track_id: TRACK_ID, timestamp: 4000, body: "!!!" },
  ] }, env.ctx.__tunelyPulseDb, { clean: env.ctx.__tunelyCommentClean.cleanComment });
  env.tick();
  const c = env.ctx.__tunelyPulse.comments();
  assert.equal(JSON.stringify(c.list.map((x) => [x.t, x.text])), JSON.stringify([[2000, "first 🔥"], [9000, "so good"]]));
  assert.equal(env.ctx.__tunelyPulse.comments(), c, "same object until something changes (cheap 500 ms poll)");
  env.ctx.__tunelyPulse.setEnabled(false);
  assert.equal(env.ctx.__tunelyPulse.comments(), null, "Crowd Pulse off: nothing");
});

// ================= player-bar "Drop in 0:08" hint (Rave mode closed) =================
const hintNode = (env) => all(env.bar).find((n) => n.className === "tunely-pulse__hint") || null;
const hintText = (env) => { const h = hintNode(env); return h && h.style.display !== "none" ? h.textContent : ""; };
const firstPeak = (env) => env.ctx.__tunelyPulse.peaks().peaks.map((p) => p.t).sort((a, b) => a - b)[0];
