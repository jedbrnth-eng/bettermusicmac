// Mix chapters outside the page: bus validation, guest preload allow-list, shell side (dom-ready inject, toggle,
// palette), the snapshot path (shell preload -> main), Discord fields, tray tooltip, mini-player, settings markup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../core/chapters");
const { parseBusMessage } = require("../core/bus");
const { buildActivity, APP_NAME } = require("../core/discord-activity");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("bus: CurChapter carries a well-formed chapter or an explicit clear; anything else is dropped", () => {
  const ok = parseBusMessage("CurChapter", JSON.stringify({ i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" }));
  assert.deepEqual(ok, { kind: "data", field: "songchapter", value: { i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" } });
  assert.deepEqual(parseBusMessage("CurChapter", ""), { kind: "data", field: "songchapter", value: null });
  for (const bad of ["{", "[1,2]", "null", JSON.stringify({ i: 4, n: 4, start: 1, title: "x" }), JSON.stringify({ i: 0, n: 1, start: -5, title: "x" }),
    JSON.stringify({ i: 0, n: 1, start: 1, title: { toString: 1 } }), JSON.stringify({ i: 0.5, n: 2, start: 1, title: "x" }), "x".repeat(601)]) {
    assert.equal(parseBusMessage("CurChapter", bad), null, bad.slice(0, 40));
  }
  const ctl = parseBusMessage("CurChapter", JSON.stringify({ i: 0, n: 2, start: 1, artist: "A\u0000\u0007", title: "T".repeat(500) }));
  assert.equal(ctl.value.artist, "A");
  assert.equal(ctl.value.title.length, 200);
});

test("guest preload: CurChapter is plain DATA (no user activation needed, never an action)", () => {
  const src = read("src", "guest", "preload.js");
  assert.match(/const DATA_TYPES = new Set\(\[([\s\S]*?)\]\);/.exec(src)[1], /"CurChapter"/);
  assert.doesNotMatch(/const ACTION_TYPES = new Set\(\[([\s\S]*?)\]\);/.exec(src)[1], /"CurChapter"/);
});

test("Discord: details = the chapter 'Artist - Title', state = 'in <mix> by <uploader>'; name, limits and pause rules kept", () => {
  const base = { version: "0.8.0", now: 1_000_000 };
  const track = { playing: true, title: "Experts Only Radio 061", artist: "Experts Only", cur: "4:00", dur: "1:00:00",
    url: "https://soundcloud.com/expertsonly/experts-only-radio-061", chapter: { i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" } };
  const a = buildActivity(track, base);
  assert.equal(a.name, APP_NAME);
  assert.equal(a.name, "BetterMusicMac");
  assert.equal(a.details, "Dom Dolla - Saving Up");
  assert.equal(a.state, "in Experts Only Radio 061 by Experts Only");
  assert.equal(a.startTimestamp, 1_000_000 - 240000, "progress stays the whole mix's");
  assert.equal(buildActivity({ ...track, playing: false }, base), null, "paused: cleared, chapter or not");
  const long = buildActivity({ ...track, title: "M".repeat(300), artist: "U".repeat(200), chapter: { i: 0, n: 2, start: 0, artist: "A".repeat(200), title: "T".repeat(300) } }, base);
  assert.ok(long.details.length <= 128 && long.state.length <= 128, "<= 128 chars");
  assert.match(long.state, /^in M+… by U+$/, "the mix title gives way, the uploader stays");
  const short = buildActivity({ ...track, chapter: { i: 0, n: 2, start: 0, artist: "", title: "X" } }, base);
  assert.ok(short.details.length >= 2, ">= 2 chars");
  const evil = buildActivity({ ...track, chapter: { i: 0, n: 2, start: 0, artist: "@spam", title: "Song https://evil.example \u202Ex" } }, base);
  assert.equal(evil.details, "Song x", "handles, URLs and bidi overrides never reach Discord");
  const none = buildActivity({ ...track, chapter: null }, base);
  assert.equal(none.details, "Experts Only Radio 061");
  assert.equal(none.state, "by Experts Only");
  assert.equal(buildActivity({ ...track, chapter: { i: 9, n: 2, start: 0, title: "x" } }, base).details, "Experts Only Radio 061", "a malformed chapter is ignored");
});

test("tray tooltip: the sub-track first while a chapter plays", () => {
  assert.equal(C.trayTooltip(null), "BetterMusicMac");
  assert.equal(C.trayTooltip({ title: "Mix", artist: "DJ" }), "Mix — DJ");
  assert.equal(C.trayTooltip({ title: "Mix", artist: "DJ", chapter: { i: 2, n: 9, start: 600, artist: "A", title: "T" } }), "A - T (3/9)\nin Mix — DJ");
});

test("snapshot path: shell preload coerces the chapter to plain data, main re-validates it; app.js re-cleans bus data", () => {
  const pre = read("src", "shell", "preload.js");
  assert.match(pre, /chapter: t\.chapter && typeof t\.chapter === "object" \? \{\s*i: Number\(t\.chapter\.i\), n: Number\(t\.chapter\.n\), start: Number\(t\.chapter\.start\), artist: str\(t\.chapter\.artist, 120\), title: str\(t\.chapter\.title, 200\),/);
  const main = read("main.js");
  assert.match(main, /chapter: sanitiseChapterInfo\(t\.chapter\)/);
  assert.match(main, /tray\.setToolTip\(trayTooltip\(snap\)\)/);
  const app = read("app", "lib", "js", "app.js");
  assert.match(app, /cursonginfo\.songchapter = tunelyChaptersCore\.sanitiseChapterInfo\(msg\.value\)/);
  assert.match(app, /chapter: currentChapter\(\),/);
  assert.match(app, /if \(changed\) \{ cursonginfo\.songchapter = null;/, "a new track drops the old chapter");
  assert.match(app, /settings\.mixchapters === false/, "off: never reported");
  assert.match(app, /songshowcasechapterel\.textContent = /, "Now Playing uses textContent");
  const html = read("app", "index.html");
  assert.match(html, /<h4 id="songshowcasechapter" class="songshowcasechapter"><\/h4>/);
  const at = (src) => { const i = html.indexOf('<script src="' + src + '"'); assert.ok(i > 0, src); return i; };
  assert.ok(at("../core/chapters.js") < at("lib/js/app.js"), "app.js tunelyRequire()s core/chapters at load time");
  assert.ok(at("lib/js/app.js") < at("lib/js/chapters.js"), "the shell side needs app.js globals (cursonginfo, guestExec)");
});

test("mini-player: shows the chapter with its number and the mix; textContent only", () => {
  const src = read("src", "mini", "mini.js");
  const els = {};
  const el = (id) => els[id] || (els[id] = { id, textContent: "", title: "", style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, setAttribute() {}, removeAttribute() {}, firstElementChild: { setAttribute() {} },
    set innerHTML(_v) { throw new Error("no innerHTML"); } });
  let onTrack;
  const ctx = { document: { getElementById: el, documentElement: { style: { setProperty() {} } } },
    window: { tunelyMini: { cmd() {}, onTrack: (cb) => { onTrack = cb; } } }, Math, String };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  onTrack({ title: "Experts Only Radio 061", artist: "Experts Only", playing: true, progress: 0.1, cur: "4:00", dur: "1:00:00",
    chapter: { i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" } });
  assert.equal(els.title.textContent, "Dom Dolla - Saving Up");
  assert.equal(els.artist.textContent, "2/4 · in Experts Only Radio 061");
  onTrack({ title: "Experts Only Radio 061", artist: "Experts Only", playing: true, chapter: null });
  assert.equal(els.title.textContent, "Experts Only Radio 061");
  assert.equal(els.artist.textContent, "Experts Only");
});

test("settings: Mix chapters toggle exists, defaults ON, persists, and the change handler applies it", () => {
  assert.match(read("app", "index.html"), /<input name="mixchapters" type="checkbox">/);
  const s = read("app", "lib", "js", "settings.js");
  assert.match(s, /mixchapters: dbResolve\("settings\.mixchapters", true\)/);
  assert.match(s, /dbSetItem\("settings\.mixchapters", settings\.mixchapters\)/);
  assert.match(read("app", "lib", "js", "ui.js"), /this\.name == "mixchapters"[\s\S]{0,120}chaptersApply\(this\.checked\)/);
  assert.match(read("app", "lib", "js", "palette.js"), /tunelyChaptersCommands/);
});

function shellEnv({ on = true, url = "https://soundcloud.com/expertsonly/experts-only-radio-061" } = {}) {
  const wvL = {};
  const execs = [], scripts = [], saved = [];
  const settings = { mixchapters: on };
  let present = false;
  const ctx = {
    webview: { addEventListener: (t, fn) => { (wvL[t] = wvL[t] || []).push(fn); }, getURL: () => url },
    settings, cursonginfo: { songchapter: { i: 0 } },
    tunelyRequire: (id) => { assert.equal(id, "../core/chapters"); return C; },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(label === "chapters present" ? present : true); },
    addscript: (src) => { scripts.push(src); return Promise.resolve(); },
    changeSettings: (k, v) => { settings[k] = v; saved.push([k, v]); },
    document: { querySelector: () => null },
    console, Promise, JSON, String,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "chapters.js"), ctx);
  return { ctx, execs, scripts, saved, setPresent: (v) => { present = v; },
    domReady: async () => { for (const f of wvL["dom-ready"] || []) await f(); await new Promise((r) => setImmediate(r)); } };
}

test("shell: library + plugin on every SoundCloud document while on; nothing when off or off-site", async () => {
  const env = shellEnv();
  await env.domReady();
  assert.equal(env.execs[0][0], "chapters lib");
  assert.ok(env.execs[0][1].includes(C.pageLibScript()) && env.execs[0][1].startsWith("window.__tunelyChaptersOn = true;"));
  assert.deepEqual(env.scripts, ["plugins/chapters.js"]);
  for (const e of [shellEnv({ on: false }), shellEnv({ url: "https://accounts.google.com/x" })]) {
    await e.domReady();
    assert.equal(e.execs.length + e.scripts.length, 0);
  }
});

test("shell: toggle off stops the page and drops the chapter at once; palette next/prev/toggle", async () => {
  const env = shellEnv();
  await env.ctx.chaptersApply(false);
  assert.match(env.execs.at(-1)[1], /__tunelyChaptersOn = false.*setEnabled\(false\)/);
  assert.equal(env.ctx.cursonginfo.songchapter, null);
  env.setPresent(true);
  await env.ctx.chaptersApply(true);
  assert.match(env.execs.at(-1)[1], /setEnabled\(true\)/);
  const ids = [...env.ctx.tunelyChaptersCommands().map((c) => c.id)];
  assert.deepEqual(ids, ["chapters-next", "chapters-prev", "chapters-list", "chapters-toggle"]);
  await env.ctx.tunelyChaptersCommands()[0].run();
  assert.match(env.execs.at(-1)[1], /__tunelyChapters\.next\(\)/);
  await env.ctx.tunelyChaptersCommands()[1].run();
  assert.match(env.execs.at(-1)[1], /__tunelyChapters\.prev\(\)/);
  await env.ctx.tunelyChaptersCommands()[3].run();
  assert.deepEqual(env.saved.at(-1), ["mixchapters", false]);
  assert.deepEqual([...env.ctx.tunelyChaptersCommands().map((c) => c.id)], ["chapters-toggle"]);
});
