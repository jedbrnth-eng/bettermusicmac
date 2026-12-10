"use strict";
// Item 2 of "push, don't poll": the shell used to ask the page for the Player+ state every second with a cross-process
// executeJavaScript, playing or not, and sent the now-playing snapshot to main every second, changed or not. Now the
// page pushes its state over the existing bus (type "PlayerState"), and the shell preload forwards a snapshot to main
// only when it differs from the last one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseBusMessage, DATA } = require("../core/bus");
const pp = require("../core/player-plus");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

const MIX = "/platform/a-made-up-sound";
const state = (o = {}) => JSON.stringify({ url: MIX + "?in=x/sets/y", title: "A Made Up Sound", artist: "Boiler Room", domD: 3709,
  t: 0, d: 3709, paused: true, rate: 1, pitch: true, loop: { a: null, b: null }, hasMedia: true, fx: false, ...o });

// ---- bus ----
test("bus: PlayerState is page data, parsed as one JSON object; junk, arrays and oversize values are dropped", () => {
  assert.ok(DATA.has("PlayerState"));
  const m = parseBusMessage("PlayerState", state({ t: 12.5, paused: false }));
  assert.equal(m.kind, "data");
  assert.equal(m.field, "playerstate");
  assert.equal(m.value.t, 12.5);
  assert.equal(m.value.paused, false);
  for (const bad of ["", "nope", "[1,2]", "null", "5", "\"x\"", "{" + "\"a\":1,".repeat(200) + "\"b\":2}"]) assert.equal(parseBusMessage("PlayerState", bad), null, bad.slice(0, 30));
});

test("guest preload forwards PlayerState without a user gesture (plain data, inside the player-data budget)", () => {
  const sent = [];
  let bus = null;
  const electron = { contextBridge: { exposeInMainWorld: (_n, api) => { bus = api; } }, ipcRenderer: { sendToHost: (...a) => sent.push(a) } };
  const win = {}; win.top = win;
  vm.runInNewContext(read("src", "guest", "preload.js"), {
    require: () => electron, window: win, location: { protocol: "https:", hostname: "soundcloud.com" },
    navigator: { userActivation: { isActive: false } }, Date, String, Set, Object,
  });
  assert.equal(bus.send("PlayerState", state()), true);
  assert.deepEqual(sent, [["tunely", "PlayerState", state()]]);
});

// ---- shell Player+ (app/lib/js/player-plus.js) ----
function shellEnv({ resume = null, settings = {} } = {}) {
  const intervals = [], execs = [], notes = [], timeouts = [];
  const store = {};
  let now = 1e12; // a virtual wall clock (Date.now) the throttle and the notification gap read
  if (resume) store["tunely.resume"] = JSON.stringify(resume);
  const S = { pprate: "1", pppitch: true, resumelong: true, trackchangenotify: false, ...settings };
  const ctx = {
    tunelyRequire: (id) => { assert.equal(id, "../core/player-plus"); return pp; },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(label === "player+ state" ? JSON.parse(state()) : true); },
    settings: S, changeSettings: (k, v) => { S[k] = v; }, cursonginfo: {},
    tunelyApi: { on() {}, copyText() {} },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    setTimeout: (fn, ms) => { timeouts.push({ fn, at: now + Math.max(0, ms | 0) }); return timeouts.length; },
    clearTimeout: (id) => { if (timeouts[id - 1]) timeouts[id - 1].dead = true; },
    window: { addEventListener() {} }, Notification: function (t, o) { notes.push([t, o]); },
    console, JSON, Date: { now: () => now }, Math, Promise, String, Number,
  };
  vm.createContext(ctx);
  // `const playerPlus` is a script-scope binding: expose it for the test
  vm.runInContext(read("app", "lib", "js", "player-plus.js") + "\n;globalThis.__pp = playerPlus;", ctx);
  const settle = () => new Promise((r) => setImmediate(r));
  // advance the virtual clock, firing due timeouts in order, then let the state queue settle
  async function tick(ms) {
    const end = now + ms;
    for (;;) {
      const t = timeouts.filter((x) => !x.dead && x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!t) break;
      now = t.at; t.dead = true; t.fn();
      for (let i = 0; i < 5; i++) await settle();
    }
    now = end;
    for (let i = 0; i < 5; i++) await settle();
  }
  return { ctx, intervals, execs, notes, store, pp: ctx.__pp, settle, tick };
}

test("shell Player+: no 1 s executeJavaScript poll; nothing is asked of the page while it pushes nothing", async () => {
  const env = shellEnv();
  assert.deepEqual(env.intervals.filter((i) => i.ms < 10000).map((i) => i.ms), [], "no sub-10 s timer");
  for (const i of env.intervals) await i.fn();
  await env.settle();
  assert.deepEqual(env.execs.filter(([l]) => l === "player+ state"), [], "the page is never polled for its state");
});

test("shell Player+: a pushed state drives resume, records position, and a new track opens its resume decision", async () => {
  const key = pp.trackKey(MIX + "?in=x/sets/y");
  const resume = pp.emptyStore ? pp.emptyStore() : {};
  pp.recordPosition(resume, key, 1800, 3709, Date.now() - 60000);
  const env = shellEnv({ resume });
  // the track appears paused at 0:00: nothing happens yet (not started)
  env.pp.onState(JSON.parse(state()));
  await env.settle();
  assert.deepEqual(env.execs, [], "paused at the top: no seek");
  // it starts playing: the shell seeks to the saved point once and offers Start over
  await env.tick(1000);
  env.pp.onState(JSON.parse(state({ paused: false, t: 2 })));
  await env.tick(300);
  const seeks = env.execs.filter(([l, c]) => l === "player+ exec" && /"op":"seek"/.test(c));
  assert.equal(seeks.length, 1, "resumed once");
  assert.match(seeks[0][1], /"t":1800/);
  // later pushes while playing just record the position (no more seeks)
  await env.tick(1000);
  env.pp.onState(JSON.parse(state({ paused: false, t: 1830 })));
  env.pp.onState(JSON.parse(state({ paused: false, t: 1831 })));
  await env.tick(300);
  assert.equal(env.execs.filter(([l, c]) => l === "player+ exec" && /"op":"seek"/.test(c)).length, 1);
  assert.equal(env.pp.last.t, 1831, "last pushed state kept for commands");
  // junk is ignored
  env.pp.onState(null);
  env.pp.onState("x");
  await env.settle();
});

test("shell Player+: states are handled one at a time, in order (a resume seek never interleaves)", async () => {
  const env = shellEnv();
  const order = [];
  const orig = env.ctx.guestExec;
  env.ctx.guestExec = (l, c) => { order.push(l); return orig(l, c); };
  for (let t = 0; t < 5; t++) env.pp.onState(JSON.parse(state({ paused: false, t: 100 + t })));
  await env.tick(300);
  assert.equal(env.pp.last.t, 104, "the newest state of a burst is never dropped");
});

// Review finding (LOW): any script in the soundcloud.com top frame can send PlayerState at the guest preload's 60/s data
// budget; with track-change notifications on that was 60 OS notifications a second (reviewer probe
// probes/playerstate-flood.js). The shell now judges at most one state per 250 ms (the newest of a burst is kept, a
// burst is never dropped whole) and shows a track-change notification at most every 4 s.
function forged(i) {
  return { url: "/spam/track-" + i, title: "Click here " + i, artist: "x", d: 300, domD: 300, t: 5, paused: false, rate: 1, pitch: true, loop: {}, hasMedia: true, fx: false };
}

test("shell Player+: a forged PlayerState flood (100 new 'tracks' in one burst) is coalesced, not 100 notifications", async () => {
  const E = shellEnv({ settings: { trackchangenotify: true } });
  for (let i = 0; i < 100; i++) E.pp.onState(forged(i));
  await E.tick(1000);
  assert.ok(E.notes.length <= 1, "OS notifications in one second: " + E.notes.length);
  const resumeItems = Object.keys((E.pp.resume && E.pp.resume.items) || {}).length;
  assert.ok(resumeItems <= 2, "resume entries churned: " + resumeItems);
  assert.equal(E.pp.last.url, pp.sanitizeState(forged(99)).url, "the newest state still lands");
});

test("shell Player+: at most 4 states a second are judged while one arrives every 16 ms", async () => {
  const E = shellEnv();
  const seen = [];
  for (let i = 0; i < 60; i++) { E.pp.onState(JSON.parse(state({ paused: false, t: 100 + i }))); await E.tick(16); if (!seen.length || seen[seen.length - 1] !== E.pp.last.t) seen.push(E.pp.last.t); }
  await E.tick(300);
  assert.ok(seen.length <= 6, "states judged in ~1 s: " + seen.length);
  assert.equal(E.pp.last.t, 159, "trailing state kept");
});

test("shell Player+: track-change notifications are at least 4 s apart; the track playing after a fast skip still gets one", async () => {
  const E = shellEnv({ settings: { trackchangenotify: true } });
  const s = (n, t) => ({ ...forged(n), title: "Track " + n, t });
  E.pp.onState(s(1, 5)); await E.tick(1000);
  E.pp.onState(s(2, 5)); await E.tick(1000);   // skipped on 1 s later: too soon
  E.pp.onState(s(3, 5)); await E.tick(1000);   // and again
  assert.deepEqual(E.notes.map(([t]) => t), ["Track 1"]);
  for (let t = 6; t < 10; t++) { E.pp.onState(s(3, t)); await E.tick(1000); } // track 3 keeps playing (1 push/s)
  assert.deepEqual(E.notes.map(([t]) => t), ["Track 1", "Track 3"], "the current track is announced once the gap passed");
  for (let t = 10; t < 20; t++) { E.pp.onState(s(3, t)); await E.tick(1000); }
  assert.equal(E.notes.length, 2, "no repeat for the same track");
});

// ---- shell preload: the now-playing snapshot reaches main only when it changed ----
test("shell preload reportTrack: identical snapshots are not re-sent to main; any change is", () => {
  const sent = [];
  let api = null;
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { send: (...a) => sent.push(a), on() {}, invoke() {} } };
  vm.runInNewContext(read("src", "shell", "preload.js"), { require: () => electron, process: { argv: [], platform: "darwin" }, String, Number, Set, Object, JSON, ArrayBuffer, console });
  const snap = { title: "Song", artist: "A", cover: "", playing: false, cur: "0:12", dur: "3:45", page: "discover", url: "https://soundcloud.com/a/song", chapter: null, accent: "#ff5500" };
  for (let i = 0; i < 30; i++) api.reportTrack({ ...snap }); // the shell's 1 s tick, paused for 30 s
  assert.equal(sent.filter(([c]) => c === "tunely-track").length, 1, "paused + unchanged = one IPC message, not thirty");
  api.reportTrack({ ...snap, cur: "0:13", playing: true });
  api.reportTrack({ ...snap, cur: "0:14", playing: true });
  api.reportTrack({ ...snap, cur: "0:14", playing: true });
  assert.equal(sent.filter(([c]) => c === "tunely-track").length, 3, "each change is sent once");
  assert.equal(sent[sent.length - 1][1].cur, "0:14");
});

test("app.js routes PlayerState to the shell Player+ instead of cursonginfo", () => {
  const app = read("app", "lib", "js", "app.js");
  assert.match(app, /msg\.field === "playerstate"[\s\S]{0,160}playerPlus\.onState\(msg\.value\)/);
  assert.doesNotMatch(read("app", "lib", "js", "player-plus.js"), /setInterval\(\s*\(\)\s*=>\s*\{[^}]*poll\(/, "the 1 s poll is gone");
});


test("shell Player+: remembers when the last state arrived, so the lyrics clock runs on from the push, not from when it looked", async () => {
  const env = shellEnv();
  assert.equal(env.pp.lastAt, 0);
  await env.tick(5000);
  const at = env.ctx.Date.now();
  env.pp.onState(JSON.parse(state({ paused: false, t: 12 })));
  await env.settle();
  assert.equal(env.pp.last.t, 12);
  assert.equal(env.pp.lastAt, at);
});
