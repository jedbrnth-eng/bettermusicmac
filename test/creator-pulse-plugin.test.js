// Crowd Pulse for creators, page side: loads the REAL plugins/crowd-pulse.js with the REAL core libraries injected the
// way the shell does (crowd-pulse + creator-pulse page scripts), a tiny fake DOM, fake Player+ and fake Cleaner records.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const P = require("../core/crowd-pulse");
const C = require("../core/creator-pulse");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "crowd-pulse.js"), "utf8");
const MIN = 60000;
const TRACK_ID = 2002;
const ME = 4242;
const DUR = 30 * MIN;

function fakeEl(tag) {
  const own = {};
  return {
    tagName: String(tag).toUpperCase(), style: {}, children: [], attrs: {}, parentNode: null, className: "", type: "", id: "",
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
}
const all = (n, out = []) => { out.push(n); for (const c of n.children) all(c, out); return out; };

function makeEnv({ page = "/jed/my-mix", playing = "/jed/my-mix", uploader = ME, me = ME, creatorLib = true, creatorOn = undefined } = {}) {
  const timers = [];
  let tid = 0;
  const html = fakeEl("html");
  const bar = fakeEl("div");
  const controls = fakeEl("div");
  controls.getBoundingClientRect = () => ({ top: 852, width: 1200, height: 48 });
  const badge = fakeEl("a"); badge.setAttribute("href", playing);
  const document = {
    documentElement: html,
    body: { classList: { contains: () => false } },
    activeElement: null,
    createElement: (t) => fakeEl(t),
    querySelector: (s) => (s === ".playbackSoundBadge__titleLink" ? (playing ? badge : null)
      : s === ".playControls .playbackTimeline__progressWrapper" ? bar
      : s === ".playControls" ? controls : null),
  };
  const seeks = [];
  let pos = 0;
  const player = { state: () => ({ t: pos / 1000, d: DUR / 1000 }), exec: (c) => { if (c.op === "seek") { seeks.push(c.t); pos = c.t * 1000; return true; } return true; } };
  const tracks = new Map([
    ["/jed/my-mix", { id: TRACK_ID, durationMs: DUR, policy: "ALLOW", commentCount: 140, userId: uploader }],
    ["/someone/else", { id: 3003, durationMs: DUR, policy: "ALLOW", commentCount: 50, userId: 999 }],
  ]);
  const ctx = {
    document, location: { pathname: page }, innerHeight: 900,
    setInterval: (fn, ms) => { timers.push({ id: ++tid, fn, ms }); return tid; },
    clearInterval: (id) => { for (const t of timers) if (t.id === id) t.dead = true; },
    setTimeout: (fn) => { fn(); return 0; },
    getComputedStyle: () => ({ position: "static" }),
    addEventListener: () => {},
    __tunelyPlayer: player, __tunelyCleanerDb: { tracks },
    JSON, Math, Number, String, Array, Map, Set, Object, Date, Error,
  };
  if (creatorOn !== undefined) ctx.__tunelyCreatorOn = creatorOn;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(P.pageLibScript(), ctx);
  if (creatorLib) vm.runInContext(C.pageLibScript(), ctx);
  const db = ctx.__tunelyPulseDb;
  if (me) db.meId = me;
  let id = 1;
  const add = (tid2, list) => P.collectComments({ collection: list.map((c) => ({ kind: "comment", id: id++, track_id: tid2, timestamp: c.t, body: c.body })) }, db);
  const many = (t, n, body) => Array.from({ length: n }, (_, i) => ({ t: t + i * 20, body }));
  add(TRACK_ID, [...many(12 * MIN + 34000, 40, "TUNE 🔥 <b>@fan</b> https://spam.example"), ...many(20 * MIN, 23, "ID? <img src=x onerror=alert(1)>"),
    ...many(25 * MIN, 4, "track id pls"), ...many(5 * MIN, 10, "nice")]);
  add(3003, [...many(3 * MIN, 30, "ID?")]);
  return {
    ctx, html, db, seeks, tracks, add,
    run: () => vm.runInContext(PLUGIN, ctx),
    tick: () => timers.filter((t) => !t.dead).forEach((t) => t.fn()),
    setPage: (p) => { ctx.location.pathname = p; },
    card: () => html.children.find((c) => c.id === "tunely-creator-pulse") || null,
  };
}

const find = (root, attr) => all(root).find((n) => attr in n.attrs);

test("own upload: summary card fixed on <html>, above the player bar, with the one-line summary", () => {
  const env = makeEnv();
  env.run();
  const card = env.card();
  assert.ok(card, "card drawn");
  assert.equal(card.parentNode, env.html, "on document.documentElement (the signed-in iframe can't cover it)");
  assert.equal(card.style.position, "fixed");
  assert.ok(Number(card.style.zIndex) >= 2147483000);
  assert.equal(card.style.bottom, "58px", "900 - 852 + 10: just above the player bar");
  assert.equal(find(card, "data-tunely-creator-summary").textContent, "Most reactions at 12:34 \u00b7 27 ID requests");
  const v = env.ctx.__tunelyPulse.creator();
  assert.equal(v.idRequests, 27);
  assert.equal(v.dropOff, null);
});

test("details: reaction peaks + ID? clusters with counts, drop-off honestly unavailable; click seeks (playing)", () => {
  const env = makeEnv();
  env.run();
  find(env.card(), "data-tunely-creator-more").fire("click");
  const card = env.card();
  const ids = find(card, "data-tunely-creator-ids").children;
  assert.deepEqual(ids.map((b) => b.textContent), ["20:00 \u00d723", "25:00 \u00d74"]);
  const reacts = find(card, "data-tunely-creator-reactions").children;
  assert.ok(reacts.length >= 2);
  assert.ok(reacts.some((b) => /^Peak 12:3\d/.test(b.textContent)), reacts.map((b) => b.textContent).join("|"));
  // the listener drop feature is gone: an uploader sees the neutral word "Peak" (or "ID? xN"), never DROP / HYPE
  for (const b of reacts) { assert.doesNotMatch(b.textContent, /DROP|HYPE/); assert.doesNotMatch(b.getAttribute("title") || "", /DROP|HYPE/); }
  assert.match(card.textContent, /Drop-off: not available/);
  assert.match(card.textContent, /From 77 of 140 comments SoundCloud loaded/);
  ids[0].fire("click");
  assert.equal(env.seeks.length, 1);
  assert.ok(Math.abs(env.seeks[0] - 20 * 60) < 2);
});

test("comment text never reaches the card (only counts, clocks, fixed words)", () => {
  const env = makeEnv();
  env.run();
  find(env.card(), "data-tunely-creator-more").fire("click");
  const dump = all(env.html).map((n) => n.textContent + JSON.stringify(n.attrs)).join("|");
  for (const bad of ["<img", "onerror", "@fan", "spam.example", "TUNE", "nice", "pls", "<b>"]) assert.ok(!dump.includes(bad), bad);
});

test("someone else's track (uploader != me): nothing new", () => {
  const env = makeEnv({ page: "/someone/else", playing: "/someone/else" });
  env.run();
  assert.equal(env.card(), null);
  assert.equal(env.ctx.__tunelyPulse.creator(), null);
  assert.ok(env.ctx.__tunelyPulse.used() > 0, "the comment collector still runs");
});

test("missing data = off: signed out (no me id), unknown uploader, no creator lib, setting off", () => {
  for (const opts of [{ me: 0 }, { uploader: 0 }, { creatorLib: false }, { creatorOn: false }, { uploader: ME + 1 }]) {
    const env = makeEnv(opts);
    env.run();
    assert.equal(env.card(), null, JSON.stringify(opts));
  }
});

test("navigating away removes it; setting toggles live; Crowd Pulse off removes it; dismiss hides for this track", () => {
  const env = makeEnv();
  env.run();
  assert.ok(env.card());
  env.setPage("/someone/else"); env.tick();
  assert.equal(env.card(), null);
  env.setPage("/jed/my-mix"); env.tick();
  assert.ok(env.card());
  env.ctx.__tunelyPulse.setCreator(false);
  assert.equal(env.card(), null);
  env.ctx.__tunelyPulse.setCreator(true);
  assert.ok(env.card());
  env.ctx.__tunelyPulse.setEnabled(false);
  assert.equal(env.card(), null);
  env.ctx.__tunelyPulse.setEnabled(true);
  find(env.card(), "data-tunely-creator-close").fire("click");
  assert.equal(env.card(), null);
  env.tick();
  assert.equal(env.card(), null, "stays hidden for this track");
});

test("not playing this track: times shown but not seekable", () => {
  const env = makeEnv({ playing: "/someone/else" });
  env.run();
  find(env.card(), "data-tunely-creator-more").fire("click");
  const b = find(env.card(), "data-tunely-creator-ids").children[0];
  b.fire("click");
  assert.equal(env.seeks.length, 0);
  assert.match(b.getAttribute("title"), /Play this track to jump/);
});

test("me id arriving later (the page's /me response) turns the card on at the next tick", () => {
  const env = makeEnv({ me: 0 });
  env.run();
  assert.equal(env.card(), null);
  env.db.meId = ME; env.db.version++;
  env.tick();
  assert.ok(env.card());
});
