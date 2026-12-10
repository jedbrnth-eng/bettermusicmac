const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const pp = require("../core/player-plus");
const { parseBusMessage } = require("../core/bus");

const ROOT = path.join(__dirname, "..");
const MIX = "https://soundcloud.com/platform/a-made-up-sound";
const HOUR = 3709;

// ---- track keys -------------------------------------------------------------------------------------------
test("trackKey: canonical soundcloud track URL; sets, profiles and other hosts are rejected", () => {
  assert.equal(pp.trackKey("/platform/a-made-up-sound?in=x/sets/y"), MIX);
  assert.equal(pp.trackKey("https://m.soundcloud.com/Platform/A-Made-Up-Sound/#t=1"), MIX);
  assert.equal(pp.trackKey("https://www.soundcloud.com/platform/a-made-up-sound"), MIX);
  for (const bad of ["", "/platform", "/platform/sets", "/platform/sets/x", "https://evil.com/platform/x", "http://soundcloud.com/a/b",
    "https://soundcloud.com.evil.io/a/b", "javascript:alert(1)", "/a/b/c", "/a/b@c", "/a/b:c", null, 5, "x".repeat(3000)]) {
    assert.equal(pp.trackKey(bad), "", String(bad).slice(0, 40));
  }
});

// ---- resume -----------------------------------------------------------------------------------------------
test("resume: only tracks over 20 minutes, not before 30 s, forgotten in the last minute", () => {
  const s = pp.emptyStore();
  assert.equal(pp.recordPosition(s, MIX, 600, 19 * 60, 1), false, "short track");
  assert.equal(pp.recordPosition(s, MIX, 10, HOUR, 1), false, "too early");
  assert.equal(pp.recordPosition(s, MIX, 1800.7, HOUR, 1), true);
  assert.deepEqual(s.e[MIX], { t: 1800, d: HOUR, at: 1 });
  assert.equal(pp.recordPosition(s, MIX, 1800.9, HOUR, 2), false, "sub-second change is not a write");
  assert.equal(pp.recordPosition(s, MIX, 5, HOUR, 3), false, "a fresh start does not wipe the saved point");
  assert.ok(s.e[MIX]);
  assert.equal(pp.recordPosition(s, MIX, HOUR - 30, HOUR, 4), true, "finished -> forgotten");
  assert.equal(s.e[MIX], undefined);
  assert.equal(pp.recordPosition(s, "https://evil.com/a/b", 1800, HOUR, 1), false);
  assert.equal(pp.recordPosition(s, MIX, NaN, HOUR, 1), false);
  assert.equal(pp.recordPosition(s, MIX, HOUR + 100, HOUR, 1), false, "past the end is garbage");
});

test("resume: resumePoint only near the start of the same recording", () => {
  const s = pp.emptyStore();
  pp.recordPosition(s, MIX, 2472, HOUR, 1);
  assert.equal(pp.resumePoint(s, MIX + "?in=a/sets/b", HOUR, 0.4), 2472);
  assert.equal(pp.resumePoint(s, MIX, HOUR + 3, 0), 2472, "duration jitter is fine");
  assert.equal(pp.resumePoint(s, MIX, HOUR + 60, 0), null, "different recording (re-upload) under the same URL");
  assert.equal(pp.resumePoint(s, MIX, HOUR, 45), null, "user already moved");
  assert.equal(pp.resumePoint(s, "https://soundcloud.com/x/y", HOUR, 0), null);
  assert.equal(pp.forget(s, MIX), true);
  assert.equal(pp.resumePoint(s, MIX, HOUR, 0), null);
});

test("resume: store is capped at 500, least recently used dropped first", () => {
  const s = pp.emptyStore();
  for (let i = 0; i < 520; i++) pp.recordPosition(s, `https://soundcloud.com/u/t${i}`, 100, HOUR, i);
  const keys = Object.keys(s.e);
  assert.equal(keys.length, pp.RESUME_MAX);
  assert.ok(!s.e["https://soundcloud.com/u/t0"] && !s.e["https://soundcloud.com/u/t19"]);
  assert.ok(s.e["https://soundcloud.com/u/t20"] && s.e["https://soundcloud.com/u/t519"]);
});

test("resume: revive survives restarts and drops malformed or hostile entries", () => {
  const s = pp.emptyStore();
  pp.recordPosition(s, MIX, 1234, HOUR, 9);
  const back = pp.reviveResume(JSON.stringify(s));
  assert.deepEqual(back, s);
  for (const raw of [null, "", "{", "[]", "5", JSON.stringify({ e: null })]) assert.deepEqual(pp.reviveResume(raw), pp.emptyStore());
  const evil = pp.reviveResume(JSON.stringify({ v: 1, e: {
    [MIX]: { t: 100, d: HOUR, at: 1 },
    "https://evil.com/a/b": { t: 100, d: HOUR, at: 1 },
    "__proto__": { t: 1, d: 1, at: 1 },
    "https://soundcloud.com/a/b": { t: "100", d: HOUR, at: 1 },
    "https://soundcloud.com/c/d": { t: -1, d: HOUR, at: 1 },
  } }));
  assert.deepEqual(Object.keys(evil.e), [MIX]);
});

// ---- seek / speed / loop ----------------------------------------------------------------------------------
test("seek: clamped to the track", () => {
  assert.equal(pp.seekTarget(100, -10, HOUR), 90);
  assert.equal(pp.seekTarget(4, -10, HOUR), 0);
  assert.equal(pp.seekTarget(HOUR - 3, 10, HOUR), HOUR - 1);
  assert.equal(pp.seekTarget(100, 10, 0), 110, "unknown duration: no upper clamp");
  assert.equal(pp.seekTarget(NaN, 10, HOUR), null);
});

test("speed: steps within the Audio FX bounds 0.5-3, garbage -> 1", () => {
  assert.equal(pp.nextSpeed(1, 1), 1.1);
  assert.equal(pp.nextSpeed(1, -1), 0.9);
  assert.equal(pp.nextSpeed(1.3, 1), 1.5, "off-grid rate snaps to the next step");
  assert.equal(pp.nextSpeed(1.3, -1), 1.25);
  assert.equal(pp.nextSpeed(3, 1), 3);
  assert.equal(pp.nextSpeed(0.5, -1), 0.5);
  assert.equal(pp.clampRate(9), 3);
  assert.equal(pp.clampRate(0.1), 0.5);
  assert.equal(pp.clampRate("abc"), 1);
  assert.equal(pp.clampRate("1.25"), 1.25);
  assert.deepEqual(pp.RATE, [0.5, 3]);
});

test("A-B loop: set A then B, B before A swaps, B alone loops from 0, jump only when active", () => {
  let l = pp.setLoopPoint(null, "a", 60, HOUR);
  assert.deepEqual(l, { a: 60, b: null });
  assert.equal(pp.loopJump(l, 500), null, "A only: no loop yet");
  l = pp.setLoopPoint(l, "b", 92, HOUR);
  assert.deepEqual(l, { a: 60, b: 92 });
  assert.equal(pp.loopJump(l, 80), null);
  assert.equal(pp.loopJump(l, 92.1), 60);
  assert.equal(pp.loopJump(l, 10), 60, "seeked well before A: back into the loop");
  assert.deepEqual(pp.setLoopPoint(l, "a", 100, HOUR), { a: 100, b: null }, "A after B clears B");
  assert.deepEqual(pp.setLoopPoint({ a: 60, b: null }, "b", 30, HOUR), { a: 30, b: 60 }, "B before A swaps");
  assert.deepEqual(pp.setLoopPoint(null, "b", 30, HOUR), { a: 0, b: 30 });
  assert.deepEqual(pp.setLoopPoint({ a: 60, b: null }, "b", 60.2, HOUR), { a: 60, b: null }, "zero-length loop ignored");
  assert.equal(pp.loopLabel(null), "Loop off");
  assert.equal(pp.loopLabel({ a: 3661, b: 3725 }), "Loop 1:01:01\u20131:02:05");
});

// ---- untrusted guest state + commands ----------------------------------------------------------------------
test("sanitizeState: page data is bounded and shape-checked", () => {
  assert.equal(pp.sanitizeState(null), null);
  assert.equal(pp.sanitizeState("x"), null);
  const st = pp.sanitizeState({ url: "/platform/a-made-up-sound?in=a", t: 12.5, d: HOUR, domD: 3709, paused: false, rate: 99,
    pitch: false, loop: { a: 1, b: "x" }, title: "A\u0000B" + "x".repeat(400), artist: 5, hasMedia: true, fx: "yes" });
  assert.equal(st.url, MIX);
  assert.equal(st.rate, 3);
  assert.equal(st.pitch, false);
  assert.deepEqual(st.loop, { a: 1, b: null });
  assert.equal(st.title.length, 300);
  assert.ok(!st.title.includes("\u0000"));
  assert.equal(st.artist, "5");
  assert.equal(st.fx, false);
  const evil = pp.sanitizeState({ url: "https://evil.com/a/b", t: -5, d: Infinity, paused: "no" });
  assert.equal(evil.url, "");
  assert.equal(evil.t, 0);
  assert.equal(evil.d, 0);
  assert.equal(evil.paused, true);
});

test("sampleConsistent: element duration must match the page clock (track change in flight)", () => {
  assert.equal(pp.sampleConsistent({ url: MIX, d: HOUR, domD: 3709 }), true);
  assert.equal(pp.sampleConsistent({ url: MIX, d: HOUR, domD: 0 }), true);
  assert.equal(pp.sampleConsistent({ url: MIX, d: 245, domD: 3709 }), false);
  assert.equal(pp.sampleConsistent({ url: "", d: HOUR, domD: HOUR }), false);
});

test("commands: fixed allow-list; bus accepts only command-shaped values for PlayerPlus", () => {
  for (const c of pp.COMMANDS) {
    assert.ok(pp.isCommand(c));
    assert.deepEqual(parseBusMessage("PlayerPlus", c), { kind: "action", name: "PlayerPlus", arg: c }, c);
  }
  for (const bad of ["", "eval", "__proto__", "constructor", "seek-back;x", "SEEK-BACK", "a-b-c-d", "x".repeat(30), "toString"]) {
    assert.equal(pp.isCommand(bad), false, bad);
  }
  for (const bad of ["", "seek-back;x", "SEEK", "../x", "a b", "x".repeat(30), "<img>"]) {
    assert.equal(parseBusMessage("PlayerPlus", bad), null, bad);
  }
  assert.equal(pp.isCommand("eval"), false, "bus shape passes, but the shell rejects non-commands");
});

test("guest preload allow-lists PlayerPlus as a user-activation ACTION (a page script cannot fire it)", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "guest", "preload.js"), "utf8");
  const actions = /const ACTION_TYPES = new Set\(\[([\s\S]*?)\]\);/.exec(src)[1];
  const data = /const DATA_TYPES = new Set\(\[([\s\S]*?)\]\);/.exec(src)[1];
  assert.match(actions, /"PlayerPlus"/);
  assert.doesNotMatch(data, /"PlayerPlus"/);
  const shell = fs.readFileSync(path.join(ROOT, "src", "shell", "preload.js"), "utf8");
  assert.match(/const EVENTS = new Set\(\[([\s\S]*?)\]\);/.exec(shell)[1], /"appReqPlayer"/);
});

// ---- Dock menu / notifications ------------------------------------------------------------------------------
test("dockItems: current track (disabled), Play/Pause label follows state, commands are allow-listed", () => {
  const it = pp.dockItems({ title: "A Made Up Sound Boiler Room ADE DJ Set (Amsterdam Dance Event 2016)", artist: "Boiler Room", playing: true });
  assert.equal(it[0].enabled, false);
  assert.ok(it[0].label.length <= 60 && it[0].label.endsWith("\u2026"));
  assert.equal(it[2].label, "Pause");
  assert.deepEqual(it.filter((x) => x.cmd).map((x) => x.cmd), ["play-pause", "next", "previous"]);
  for (const x of it) if (x.cmd) assert.ok(pp.isCommand(x.cmd));
  assert.equal(pp.dockItems(null)[0].label, "Nothing playing");
  assert.equal(pp.dockItems({ title: "T", playing: false })[2].label, "Play");
});

test("dock menu (main process): rebuilt only when the content changes; no-op off macOS", () => {
  const { createDockMenu } = require("../src/main/nowplaying");
  const sets = [], sent = [];
  const app = { dock: { setMenu: (m) => sets.push(m) } };
  const Menu = { buildFromTemplate: (t) => t };
  const d = createDockMenu({ app, Menu, send: (...a) => sent.push(a), isMac: true });
  assert.equal(d.update({ title: "T", artist: "A", playing: true }), true);
  assert.equal(d.update({ title: "T", artist: "A", playing: true, cur: "0:02" }), false);
  assert.equal(d.update({ title: "T", artist: "A", playing: false }), true);
  assert.equal(sets.length, 2);
  sets[1].find((x) => x.label === "Next").click();
  assert.deepEqual(sent, [["appReqPlayer", "next"]]);
  assert.equal(sets[1][0].click, undefined, "the title row does nothing");
  const off = createDockMenu({ app, Menu, send: () => {}, isMac: false });
  assert.equal(off.update({ title: "T" }), false);
});

test("trackNotification: once per new playing track", () => {
  const st = { url: MIX, title: "Mix", artist: "BR", paused: false };
  const n = pp.trackNotification("", st);
  assert.deepEqual(n, { key: MIX, title: "Mix", body: "BR" });
  assert.equal(pp.trackNotification(MIX, st), null);
  assert.equal(pp.trackNotification("", { ...st, paused: true }), null);
  assert.equal(pp.trackNotification("", { ...st, title: "" }), null);
});

// ---- shortcuts --------------------------------------------------------------------------------------------
test("Player+ shortcuts: every command allow-listed, no accelerator clashes with the existing menus", () => {
  const { SHORTCUTS } = require("../src/main/nowplaying");
  const mine = SHORTCUTS.filter((s) => s.accelerator).map((s) => s.accelerator);
  for (const s of SHORTCUTS) if (s.cmd) assert.ok(pp.isCommand(s.cmd), s.cmd);
  assert.equal(new Set(mine).size, mine.length, "duplicates inside Player+");
  const menuSrc = fs.readFileSync(path.join(ROOT, "src", "main", "menu.js"), "utf8");
  const existing = new Set([...menuSrc.matchAll(/accelerator: "([^"]+)"/g)].map((m) => m[1]));
  for (let i = 1; i <= 9; i++) existing.add(`CmdOrCtrl+Alt+${i}`); // theme accelerators (template string)
  // Edit / View / Window roles + Hide Others + accelerators used by other open branches (Downloads, palette)
  for (const a of ["CmdOrCtrl+Z", "CmdOrCtrl+Shift+Z", "CmdOrCtrl+X", "CmdOrCtrl+C", "CmdOrCtrl+V", "CmdOrCtrl+A", "CmdOrCtrl+0",
    "CmdOrCtrl+Plus", "CmdOrCtrl+-", "CmdOrCtrl+M", "CmdOrCtrl+W", "CmdOrCtrl+Q", "CmdOrCtrl+H", "CmdOrCtrl+Alt+H",
    "Ctrl+CmdOrCtrl+F", "CmdOrCtrl+Alt+D", "CmdOrCtrl+Alt+Down", "CmdOrCtrl+K"]) existing.add(a);
  for (const a of mine) assert.ok(!existing.has(a), "clash: " + a);
  // documented in README and the in-app Shortcuts table
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  for (const k of ["Cmd+Alt+J", "Cmd+Alt+L", "Cmd+Alt+,", "Cmd+Alt+.", "Cmd+Alt+0", "Cmd+Alt+A", "Cmd+Alt+B", "Cmd+Alt+F", "Cmd+Shift+C", "Cmd+Alt+O"]) {
    assert.ok(readme.includes("`" + k + "`"), "README lists " + k);
  }
});

// ---- shell glue stays inside the shell's rules --------------------------------------------------------------
test("shell Player+ script: no Node, no HTML sinks, only ../core via tunelyRequire", () => {
  const src = fs.readFileSync(path.join(ROOT, "app", "lib", "js", "player-plus.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /(?<![\w.])require\(/);
  assert.doesNotMatch(src, /\b(ipcRenderer|__dirname|process\.|Buffer\.|child_process)\b/);
  assert.doesNotMatch(src, /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML|document\.write/);
  for (const m of src.matchAll(/tunelyRequire\("([^"]+)"\)/g)) assert.match(m[1], /^\.\.\/core\/[\w-]+$/);
  // commands reach the page only as JSON data
  assert.match(src, /exec\(" \+ JSON\.stringify\(cmd\) \+ "\)/);
  const html = fs.readFileSync(path.join(ROOT, "app", "index.html"), "utf8");
  assert.ok(html.indexOf("../core/player-plus.js") < html.indexOf("lib/js/player-plus.js"));
  assert.ok(html.indexOf("lib/js/player-plus.js") < html.indexOf("lib/js/startup.js"));
  assert.match(html, /name="resumelong"/);
  assert.match(html, /name="trackchangenotify"/);
  const settings = fs.readFileSync(path.join(ROOT, "app", "lib", "js", "settings.js"), "utf8");
  assert.match(settings, /resumelong: dbResolve\("settings\.resumelong", true\)/, "resume defaults ON");
  assert.match(settings, /trackchangenotify: dbResolve\("settings\.trackchangenotify", false\)/, "notification defaults OFF");
  assert.match(settings, /dbSetItem\("settings\.resumelong"/);
  const plugin = fs.readFileSync(path.join(ROOT, "plugins", "player-plus.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(plugin, /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML|document\.write|\beval\(|new Function/);
  assert.doesNotMatch(plugin, /\bfetch\(|XMLHttpRequest|WebSocket/, "the plugin does no network I/O");
  assert.ok(require("../src/main/assets").REL.test("plugins/player-plus.js"));
});

// ---- the real plugin in a vm with a fake page -----------------------------------------------------------------
function fakePage() {
  const listeners = {};
  const mkEl = (tag) => {
    const el = { tagName: tag, children: [], attrs: {}, style: {}, hidden: false, textContent: "", id: "",
      classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { on ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
      appendChild(c) { this.children.push(c); c.parent = this; byId[c.id] = c; return c; }, append(...cs) { cs.forEach((c) => this.appendChild(c)); },
      replaceChildren() { this.children = []; }, remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); delete byId[this.id]; },
      contains(c) { for (let n = c; n; n = n.parent) if (n === this) return true; return false; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; },
      addEventListener(t, f) { (this["on_" + t] = this["on_" + t] || []).push(f); }, click() { (this.on_click || []).forEach((f) => f()); this.clicked = (this.clicked || 0) + 1; } };
    return el;
  };
  const byId = {};
  const body = mkEl("body"), head = mkEl("head");
  const bar = mkEl("div"), link = mkEl("a"), artist = mkEl("a"), dur0 = mkEl("span"), dur1 = mkEl("span"), next = mkEl("button"), play = mkEl("button");
  link.attrs.href = "/platform/a-made-up-sound?in=x/sets/y"; link.textContent = "A Made Up Sound Boiler Room ADE DJ Set";
  artist.textContent = "Boiler Room"; dur1.textContent = "1:01:49";
  body.appendChild(bar);
  const sel = {
    ".playControls__elements": bar, ".playbackSoundBadge__titleLink": link, ".playbackSoundBadge__lightLink": artist,
    ".playControls__elements .playControls__next": next, ".playControls__elements .playControls__play": play,
  };
  const document = {
    body, head, documentElement: body,
    createElement: mkEl,
    getElementById: (id) => byId[id] || null,
    querySelector: (s) => sel[s] || null,
    querySelectorAll: (s) => (s === ".playbackTimeline__duration span" ? [dur0, dur1] : []),
    addEventListener: (t, f) => { listeners[t] = f; },
  };
  const handlers = {};
  const mediaSession = { metadata: { title: "SC sets this" }, setActionHandler(a, h) { handlers[a] = h; }, setPositionState(p) { this.pos = p; } };
  class HTMLMediaElement { play() { return "played"; } }
  const audio = new HTMLMediaElement();
  Object.assign(audio, { currentTime: 0, duration: HOUR, paused: false, muted: false, playbackRate: 1, preservesPitch: true });
  const timers = [];
  const sent = [];
  // stand-in for the shared page watcher (plugins/page-watch.js): change() = SoundCloud changed the page,
  // emit(type, el) = a media event of a known element
  const page = { changeSubs: [], mediaSubs: [],
    onChange(f) { this.changeSubs.push(f); f(); return () => {}; }, onMedia(f) { this.mediaSubs.push(f); return () => {}; },
    change() { this.changeSubs.forEach((f) => f()); }, emit(type, el) { this.mediaSubs.forEach((f) => f(type, el)); } };
  const win = { document, navigator: { mediaSession }, HTMLMediaElement, MediaMetadata: function (m) { Object.assign(this, m); },
    setInterval: (f, ms) => { timers.push(f); return timers.length; }, clearInterval: (id) => { timers[id - 1] = () => { throw new Error("cleared timer ran"); }; },
    setTimeout: () => 0, clearTimeout: () => {}, console, __tunelyPage: page,
    __tunelyBus: { send: (t, v) => sent.push([t, v]) } };
  win.window = win;
  return { win, document, audio, handlers, mediaSession, timers, sent, next, bar, byId, page };
}

test("plugin: SoundCloud's time-left clock (-3:21) gives the page duration as time passed + time left, never negative", () => {
  const p = fakePage();
  const passed = { textContent: "0:28" };
  const durs = p.document.querySelectorAll(".playbackTimeline__duration span");
  durs[1].textContent = "-3:21";
  p.document.querySelectorAll = (s) => (s === ".playbackTimeline__duration span" ? durs : s === ".playbackTimeline__timePassed span" ? [{ textContent: "" }, passed] : []);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "player-plus.js"), "utf8"), vm.createContext(p.win));
  assert.equal(p.win.__tunelyPlayer.state().domD, 229);
  durs[1].textContent = "3:49";
  assert.equal(p.win.__tunelyPlayer.state().domD, 229, "the length as shown");
  durs[1].textContent = "-x";
  assert.equal(p.win.__tunelyPlayer.state().domD, 0, "unreadable: unknown, not negative");
});

test("plugin (real file in a vm): finds SoundCloud's detached element, reports state, executes plain commands", () => {
  const p = fakePage();
  const code = fs.readFileSync(path.join(ROOT, "plugins", "player-plus.js"), "utf8");
  const ctx = vm.createContext(p.win);
  vm.runInContext(code, ctx);
  const api = p.win.__tunelyPlayer;
  assert.ok(api && Object.isFrozen(api));
  assert.equal(api.state().hasMedia, false);
  // SoundCloud registers its own handlers (play/pause/seek+-) when playing starts
  p.mediaSession.setActionHandler("play", () => "sc");
  p.mediaSession.setActionHandler("seekforward", () => "sc");
  assert.equal(p.audio.play(), "played", "the play() hook passes through");
  const st = pp.sanitizeState(api.state());
  assert.equal(st.url, MIX);
  assert.equal(st.domD, HOUR);
  assert.equal(st.d, HOUR);
  assert.equal(st.paused, false);
  assert.ok(pp.sampleConsistent(st));
  // seek
  assert.equal(api.exec({ op: "seek", t: 1800 }), true);
  assert.equal(p.audio.currentTime, 1800);
  assert.equal(api.exec({ op: "seek", t: -1 }), false);
  assert.equal(api.exec({ op: "seek", t: "1800" }), false);
  // speed + pitch
  api.exec({ op: "config", rate: 1.25, pitch: false });
  assert.equal(p.audio.playbackRate, 1.25);
  assert.equal(p.audio.preservesPitch, false);
  // A-B loop enforced on the fast tick, which exists only while a loop is set and the track plays
  assert.equal(p.timers.length, 0, "no timer before a loop is set");
  api.exec({ op: "loop", a: 60, b: 90 });
  assert.equal(p.timers.length, 1, "loop clock started");
  p.audio.currentTime = 95;
  p.timers[0]();
  assert.equal(p.audio.currentTime, 60);
  api.exec({ op: "loop", a: null, b: null });
  assert.throws(() => p.timers[0](), /cleared timer ran/, "loop clock stopped with the loop");
  // the play event: fills only the media-session gaps; a page change: adds the play-bar chip
  p.page.emit("play", p.audio);
  p.page.change();
  assert.equal(p.handlers.play(), "sc", "SoundCloud's own play handler is kept");
  assert.equal(p.handlers.seekforward(), "sc");
  assert.equal(typeof p.handlers.nexttrack, "function");
  assert.equal(typeof p.handlers.seekto, "function");
  p.handlers.seekto({ seekTime: 300 });
  assert.equal(p.audio.currentTime, 300);
  p.handlers.nexttrack();
  assert.equal(p.next.clicked, 1);
  assert.equal(p.mediaSession.pos.duration, HOUR);
  assert.equal(p.mediaSession.metadata.title, "SC sets this", "SoundCloud's metadata is not replaced");
  assert.ok(p.byId["tunely-pp-chip"], "chip in the play bar");
  assert.equal(p.byId["tunely-pp-chip"].textContent, "1.25\u00D7");
  // panel buttons only ask the shell (bus), they do not act themselves
  const pop = p.byId["tunely-pp-pop"];
  const findBtn = (n, label) => { if (n.tagName === "button" && n.textContent === label) return n; for (const c of n.children || []) { const f = findBtn(c, label); if (f) return f; } return null; };
  findBtn(pop, "+").click();
  findBtn(pop, "A").click();
  assert.deepEqual(p.sent.filter(([t]) => t === "PlayerPlus"), [["PlayerPlus", "speed-up"], ["PlayerPlus", "loop-a"]]);
  // the state the shell gets pushed (bus "PlayerState") is what state() reports, and sanitizeState accepts it
  const pushed = p.sent.filter(([t]) => t === "PlayerState").map(([, v]) => pp.sanitizeState(JSON.parse(v)));
  assert.ok(pushed.length >= 2, "pushed on the first page change and on play");
  assert.equal(pushed[pushed.length - 1].url, MIX);
  assert.equal(pushed[pushed.length - 1].paused, false);
  assert.equal(pushed[pushed.length - 1].rate, 1.25);
  // unknown ops do nothing
  assert.equal(api.exec({ op: "eval", code: "x" }), false);
  assert.equal(api.exec(null), false);
  assert.equal(api.exec({ op: "click", what: "constructor" }), false);
});

test("plugin defers speed to Audio FX when it is installed", () => {
  const p = fakePage();
  const calls = [];
  p.win.__tunelyAudioFx = { set: (patch) => { calls.push(patch); p.audio.playbackRate = patch.rate; } };
  vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "player-plus.js"), "utf8"), vm.createContext(p.win));
  p.audio.play();
  p.win.__tunelyPlayer.exec({ op: "config", rate: 1.5, pitch: true, toFx: true });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ rate: 1.5 }]);
  p.audio.playbackRate = 2; // Audio FX's own slider
  p.page.emit("ratechange", p.audio);
  p.page.change();
  assert.equal(p.audio.playbackRate, 2, "Player+ does not fight Audio FX over playbackRate");
  assert.equal(p.win.__tunelyPlayer.state().fx, true);
});
