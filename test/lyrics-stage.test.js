// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Lyrics over Rave mode ("stage"): with the visualizer open, the lyrics view stops being a sheet with a toolbar and a
// scrolling list and shows what RAVE LIVE shows: the current line large and low, the next line smaller under it, the
// words lighting up as they come, nothing covering the visuals. Rules: core/lyrics-stage.js. Drawing:
// app/lib/js/lyrics-stage.js, run here for real together with app/lib/js/lyrics.js in a vm with a small fake DOM.
// All lyric text in this file is made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const lyricsCore = require("../core/lyrics");
const lrc = require("../core/lrc");
const time = require("../core/time");
const msgs = require("../core/lyrics-messages");
const core = require("../core/lyrics-stage");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const LYRICS_SRC = read("app", "lib", "js", "lyrics.js");
const STAGE_SRC = read("app", "lib", "js", "lyrics-stage.js");
const IDS = ["lyricshowcase", "lyriccol", "lyrictrack", "lyricstate", "lyricoffset", "lyricsearch", "lyricsearchartist", "lyricsearchtitle", "lyricsprefoffset", "lyricspreftrack"];

const LINES = [
  { time: 5, text: "one two three four" },
  { time: 10, text: "second made up line" },
  { time: 12, text: "" },
  { time: 40, text: "after the long break" },
];
const THREAD = msgs.buildThread(LINES);
const SYNCED = "[00:05.00] one two three four\n[00:10.00] second made up line\n[00:12.00] \n[00:40.00] after the long break";
const OK = { status: "ok", synced: SYNCED, plain: "one two three four\nsecond made up line\nafter the long break", instrumental: false };

// ---------------------------------------------------------------------------------------------------------------------
// the rules
// ---------------------------------------------------------------------------------------------------------------------
test("stage: one current line, the next one under it, words lit up to the clock", () => {
  const a = core.stageAt(THREAD, 6, 0);
  assert.deepEqual(a, { cur: 0, next: 1, lit: 2, now: 1 });
  const b = core.stageAt(THREAD, 9, 0); // every word sung, the line stays until the next one
  assert.deepEqual(b, { cur: 0, next: 1, lit: 4, now: -1 });
  assert.equal(core.stageAt(THREAD, 10.2, 0).cur, 1);
  assert.equal(core.stageAt(THREAD, 5.7, 0.5).lit, core.stageAt(THREAD, 6.2, 0).lit, "the track's offset moves the clock like the classic view");
});

test("stage: nothing is shown in an instrumental stretch; the coming line is announced a few seconds ahead", () => {
  assert.deepEqual(core.stageAt(THREAD, 20, 0), { cur: -1, next: -1, lit: 0, now: -1 }, "long break: empty");
  assert.deepEqual(core.stageAt(THREAD, 36, 0), { cur: -1, next: 2, lit: 0, now: -1 }, "within the preview window: only the coming line");
  assert.deepEqual(core.stageAt(THREAD, 1, 0), { cur: -1, next: 0, lit: 0, now: -1 }, "short intro: the first line is announced");
  const late = msgs.buildThread([{ time: 60, text: "a late first line" }]);
  assert.deepEqual(core.stageAt(late, 10, 0), { cur: -1, next: -1, lit: 0, now: -1 }, "long intro: empty");
  assert.equal(core.stageAt(THREAD, 41, 0).cur, 2);
  assert.equal(core.stageAt(THREAD, 41, 0).next, -1);
  assert.equal(core.stageAt(THREAD, 60, 0).cur, -1, "the last line leaves a few seconds after it ended");
});

test("stage: bad input shows nothing and never throws", () => {
  const none = { cur: -1, next: -1, lit: 0, now: -1 };
  for (const [th, t] of [[null, 5], [{}, 5], [{ bubbles: [] }, 5], [THREAD, NaN], [THREAD, "6"], [THREAD, Infinity]]) assert.deepEqual(core.stageAt(th, t, 0), none);
  assert.deepEqual(core.stageAt(THREAD, 6, "x"), core.stageAt(THREAD, 6, 0));
});

test("stage: a new line is a swap (old out, then new in); the line under it and the words update in place", () => {
  const s = (cur, next, lit, now) => ({ cur, next, lit, now });
  assert.equal(core.planStage(null, s(0, 1, 1, 0)), "swap");
  assert.equal(core.planStage(s(0, 1, 1, 0), s(0, 1, 2, 1)), "words");
  assert.equal(core.planStage(s(0, 1, 2, 1), s(0, 1, 2, -1)), "words");
  assert.equal(core.planStage(s(0, 1, 2, 1), s(0, 1, 2, 1)), "none");
  assert.equal(core.planStage(s(0, 1, 4, -1), s(1, 2, 1, 0)), "swap");
  assert.equal(core.planStage(s(-1, -1, 0, -1), s(-1, 2, 0, -1)), "next", "the coming line is announced: nothing else moves");
  assert.equal(core.planStage(s(1, -1, 4, -1), s(1, 2, 4, -1)), "next");
  assert.equal(core.planStage(s(1, -1, 4, -1), s(-1, -1, 0, -1)), "swap", "the line leaves");
  assert.equal(core.planStage(s(0, 1, 1, 0), null), "swap");
});

test("stage: sizes follow the lyrics size setting and RAVE LIVE's proportions", () => {
  assert.deepEqual(Object.keys(core.SIZE_VH), lyricsCore.SIZES, "one stage size per lyrics size");
  const v = lyricsCore.SIZES.map((k) => core.SIZE_VH[k]);
  assert.deepEqual([...v].sort((a, b) => a - b), v, "bigger setting, bigger line");
  assert.ok(v[0] >= 4 && v[v.length - 1] <= 10, "between 4% and 10% of the window height");
  assert.equal(core.NEXT_SCALE, 0.55, "RAVE LIVE: the next line is 0.55 of the current one");
  assert.equal(core.MAX_ROWS, 2);
  assert.ok(core.OUT_MS > 0 && core.OUT_MS <= 200);
});

// ---------------------------------------------------------------------------------------------------------------------
// the view: lyrics.js + lyrics-stage.js in one page
// ---------------------------------------------------------------------------------------------------------------------
function fakeEl(tag, id) {
  const cls = new Set(), own = {};
  const el = {
    tagName: String(tag).toUpperCase(), id: id || "", children: [], parentNode: null, dataset: {}, attrs: {}, style: { setProperty(k, v) { this[k] = v; } },
    hidden: false, value: "", _text: "", focused: 0,
    classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c), toggle: (c, on) => { const want = on === undefined ? !cls.has(c) : !!on; if (want) cls.add(c); else cls.delete(c); return want; } },
    get className() { return [...cls].join(" "); }, set className(v) { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this._text = String(v); for (const c of this.children) c.parentNode = null; this.children = []; },
    set innerHTML(_v) { throw new Error("innerHTML must never be used for lyrics"); },
    set outerHTML(_v) { throw new Error("outerHTML must never be used for lyrics"); },
    insertAdjacentHTML() { throw new Error("insertAdjacentHTML must never be used for lyrics"); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    replaceChildren(...cs) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ""; for (const c of cs) this.appendChild(c); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, fn) { (own[t] = own[t] || []).push(fn); },
    closest() { return null; }, scrollIntoView() {}, focus() { this.focused++; }, querySelectorAll() { return []; },
  };
  return el;
}
const walk = (n, out = []) => { for (const c of n.children) { out.push(c); walk(c, out); } return out; };

function makeEnv({ settings = { lyricson: true }, reply = OK, rave = false, reduced = false } = {}) {
  const els = Object.fromEntries(IDS.map((id) => [id, fakeEl("div", id)]));
  els.lyricshowcase.classList.add("fadelyricshowcase");
  const calls = [], execs = [], intervals = [], timeouts = [];
  const state = { rave, reply, now: 1e12, pageFocus: 0 };
  const ctx = {
    document: { getElementById: (id) => els[id] || null, createElement: (t) => fakeEl(t), querySelector: () => null },
    settings: Object.assign({}, settings),
    changeSettings: (k, v) => { ctx.settings[k] = v; },
    cursonginfo: { songtitle: "", songartist: "", songurl: "", songcurrentdur: "0:00", songstate: "playing" },
    tunelyApi: { lyrics: (artist, title) => { calls.push({ artist, title }); return Promise.resolve(state.reply); }, copyText() {} },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(label === "lyrics rave" ? state.rave : true); },
    webview: { addEventListener() {}, focus() { state.pageFocus++; } },
    matchMedia: (q) => ({ matches: reduced && /reduce/.test(q) }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    tunelyRequire: (id) => ({ "../core/lyrics": lyricsCore, "../core/lrc": lrc, "../core/time": time, "../core/lyrics-messages": msgs, "../core/lyrics-stage": core })[id] || assert.fail("unexpected module " + id),
    reportTrackNow() {},
    setInterval: (fn, ms) => { intervals.push({ fn, ms, id: intervals.length + 1 }); return intervals.length; },
    clearInterval: (id) => { for (const t of intervals) if (t.id === id) t.dead = true; },
    setTimeout: (fn) => { timeouts.push(fn); return timeouts.length; }, clearTimeout() {},
    Date: { now: () => state.now }, console, Promise, JSON, Math, Number, String, Object, Array, Map, Set,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(LYRICS_SRC, ctx, { filename: "app/lib/js/lyrics.js" });
  vm.runInContext(STAGE_SRC, ctx, { filename: "app/lib/js/lyrics-stage.js" });
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  // one step = 100 ms of wall clock: every interval fires (the 250 ms follow tick, the 1 s Rave poll), then queued timeouts and frames
  const step = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      state.now += 100;
      intervals.filter((t) => !t.dead).forEach((t) => t.fn());
      await flush();
      timeouts.splice(0).forEach((f) => f());
      await flush();
    }
  };
  const play = async (title, artist) => {
    ctx.cursonginfo.songtitle = title; ctx.cursonginfo.songartist = artist || ""; ctx.cursonginfo.songurl = "https://soundcloud.com/a/" + encodeURIComponent(title);
    ctx.cursonginfo.songcurrentdur = "0:00";
    ctx.tunelyLyrics.trackChanged();
    await flush();
  };
  const all = () => walk(els.lyriccol);
  const byClass = (c) => all().filter((n) => n.classList.contains(c));
  return { ctx, els, calls, execs, state, step, flush, play, all, byClass, L: ctx.tunelyLyrics, S: ctx.tunelyLyricsStage,
    live: () => intervals.filter((t) => !t.dead).map((t) => t.ms), // the timers still running
    polls: () => execs.filter(([label]) => label === "lyrics rave").length,
    at: async (clock) => { ctx.cursonginfo.songcurrentdur = clock; await step(3); },
    stage: () => byClass("lyrstage")[0] || null,
    curText: () => { const c = byClass("lyrstagecur")[0]; return c ? c.children.map((w) => w.textContent).join(" ") : null; },
    nextText: () => { const n = byClass("lyrstagenext")[0]; return n ? n.textContent : null; },
    lit: () => byClass("lyrw").filter((w) => w.classList.contains("lyrwlit")).length };
}

test("Rave closed: the lyrics view is the sheet with its list and toolbar, exactly as before", async () => {
  const e = makeEnv({ rave: false });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  assert.equal(e.els.lyricshowcase.dataset.stage, undefined);
  assert.equal(e.byClass("lyricline").length, 4, "the classic lines");
  assert.equal(e.stage(), null);
  const asked = e.execs.filter(([label]) => label === "lyrics rave");
  assert.ok(asked.length >= 1, "the page is asked whether Rave is open");
  for (const [, code] of asked) assert.equal(code, "!!(window.__tunelyRave && window.__tunelyRave.isOpen())", "a fixed question: no track or page text in it");
});

test("Rave open: one large line low on screen, the next under it, no list, no toolbar sheet; words light up", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  assert.equal(e.els.lyricshowcase.dataset.stage, "1");
  assert.equal(e.byClass("lyricline").length, 0, "the scrolling list is gone");
  assert.ok(e.stage(), "the stage is drawn");
  await e.at("0:06");
  assert.equal(e.curText(), "one two three four");
  assert.equal(e.nextText(), "second made up line");
  assert.equal(e.lit(), 2, "two of four words sung so far");
  assert.equal(e.byClass("lyrwnow").length, 1, "the word being sung is marked");
  await e.at("0:09");
  assert.equal(e.lit(), 4);
  await e.at("0:10");
  assert.equal(e.curText(), "second made up line");
  assert.equal(e.nextText(), "", "a long break follows: nothing announced yet");
  await e.at("0:20");
  assert.equal(e.curText(), "", "instrumental stretch: the visuals have the screen");
  await e.at("0:41");
  assert.equal(e.curText(), "after the long break");
  assert.equal(e.calls.length, 1, "one lookup for the track; the stage asks LRCLIB nothing");
});

test("Rave open: keys keep going to the page (preset keys and Esc), the stage never takes focus or clicks", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  assert.ok(e.state.pageFocus >= 1, "focus is handed back to the page after the view opened");
  const before = e.state.pageFocus;
  await e.step(30); // three polls later
  assert.equal(e.state.pageFocus, before, "and not grabbed again on every poll (Preferences stay usable)");
});

test("line change: the old line goes out before the new one comes in, never two lines in one spot", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  await e.at("0:06");
  e.ctx.cursonginfo.songcurrentdur = "0:10";
  // run the intervals and the frame, but stop before the queued fade-out timer fires
  e.state.now += 100;
  e.S.frame();
  assert.ok(e.stage().classList.contains("lyrstageout"), "fading out");
  assert.equal(e.curText(), "one two three four", "still the old words while they fade");
  await e.step(2);
  assert.ok(!e.stage().classList.contains("lyrstageout"));
  assert.equal(e.curText(), "second made up line");
});

test("reduced motion: lines change at once and a line shows fully lit, no word-by-word animation", async () => {
  const e = makeEnv({ rave: true, reduced: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  await e.at("0:05");
  assert.equal(e.lit(), 4);
  assert.equal(e.byClass("lyrwnow").length, 0);
  e.ctx.cursonginfo.songcurrentdur = "0:10";
  e.state.now += 100;
  e.S.frame();
  assert.ok(!e.stage().classList.contains("lyrstageout"));
  assert.equal(e.curText(), "second made up line");
});

test("Rave closes while lyrics are open: back to the full view within a poll, without asking LRCLIB again", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  assert.ok(e.stage());
  e.state.rave = false;
  await e.step(11);
  assert.equal(e.els.lyricshowcase.dataset.stage, undefined);
  assert.equal(e.stage(), null);
  assert.equal(e.byClass("lyricline").length, 4);
  e.state.rave = true; // and Rave opened again later
  await e.step(11);
  assert.equal(e.els.lyricshowcase.dataset.stage, "1");
  assert.ok(e.stage());
  assert.equal(e.calls.length, 1);
});

test("lyrics view closed over Rave: the poll and the frames stop with it, at once", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(12);
  assert.ok(e.live().includes(1000), "the Rave poll runs while the view is open");
  assert.ok(e.live().includes(50), "the stage frames run while a line is on stage");
  e.L.close();
  assert.equal(e.live().includes(1000), false, "no Rave poll once the view is closed");
  assert.equal(e.live().includes(50), false, "no stage frames once the view is closed");
  const asked = e.polls();
  await e.step(25);
  assert.equal(e.polls(), asked, "the page is not asked again while the view is closed");
  assert.equal(e.live().includes(1000), false);
  assert.equal(e.live().includes(50), false);
});

test("a track without lyrics over Rave: the note replaces the stage and its frames stop", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  assert.ok(e.live().includes(50));
  e.state.reply = { status: "notfound" };
  await e.play("Nothing Here", "Nobody");
  await e.step(2);
  assert.equal(e.stage(), null);
  assert.equal(e.S.state().active, false);
  assert.equal(e.live().includes(50), false, "nothing on stage: no frame timer left ticking");
  assert.ok(e.live().includes(1000), "the view is still open: Rave is still watched");
  e.state.reply = OK; // and the next track with lyrics is on stage again
  await e.play("Made Up Song Two", "Nobody");
  await e.step(2);
  assert.ok(e.stage());
  assert.ok(e.live().includes(50));
});

test("Rave closes: the full view has the keyboard again (Esc closes it)", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  const before = e.els.lyriccol.focused;
  e.state.rave = false;
  await e.step(11);
  assert.equal(e.els.lyricshowcase.dataset.stage, undefined);
  assert.equal(e.els.lyriccol.focused, before + 1, "focus is back on the lyrics view, as when it opens with Rave closed");
});

test("closed lyrics view: the page is not polled", async () => {
  const e = makeEnv({ rave: true });
  await e.play("Made Up Song", "Nobody");
  await e.step(25);
  assert.equal(e.execs.filter(([label]) => label === "lyrics rave").length, 0);
  e.S.check(true); // even asked directly: a closed view never questions the page and starts no timer
  await e.step(12);
  assert.equal(e.polls(), 0);
  assert.equal(e.live().includes(1000), false);
});

test("the Messages style steps aside over Rave: the stage is asked first", () => {
  const body = LYRICS_SRC.slice(LYRICS_SRC.indexOf("function drawLines(view)"));
  const stageAt = body.indexOf("window.tunelyLyricsStage.take(view, col, root)"), msgAt = body.indexOf("window.tunelyLyricsMessages.take(view, col, root)");
  assert.ok(stageAt > 0 && msgAt > stageAt);
});

test("plain-text lyrics have no timing: over Rave a short note says so instead of a list", async () => {
  const e = makeEnv({ rave: true, reply: { status: "ok", synced: "", plain: "a made up line\nanother made up line", instrumental: false } });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  assert.equal(e.byClass("lyricline").length, 0);
  assert.equal(e.stage(), null);
  const note = e.byClass("lyrstagenote")[0];
  assert.ok(note && /no timing/i.test(note.textContent) && /close rave/i.test(note.textContent), note && note.textContent);
});

test("untrusted lyric text over Rave: markup stays text", async () => {
  const e = makeEnv({ rave: true, reply: { status: "ok", synced: "[00:05.00] <img src=x onerror=alert(1)> <b>bold</b>", plain: "", instrumental: false } });
  await e.play("Made Up Song", "Nobody");
  e.L.open();
  await e.step(2);
  await e.at("0:06");
  assert.equal(e.curText(), "<img src=x onerror=alert(1)> <b>bold</b>");
  assert.ok(e.all().every((n) => n.tagName === "DIV" || n.tagName === "SPAN"), "only the stage's own elements were created");
});

// ---------------------------------------------------------------------------------------------------------------------
// wiring
// ---------------------------------------------------------------------------------------------------------------------
test("wiring: scripts and stylesheet in order, hooks in lyrics.js, and the stage sheet covers nothing", () => {
  const html = read("app", "index.html");
  const at = (s) => { const i = html.indexOf(`src="${s}"`); assert.ok(i > 0, s); return i; };
  assert.ok(at("../core/lyrics-messages.js") < at("../core/lyrics-stage.js"), "the stage's rules build on the Messages thread");
  assert.ok(at("lib/js/lyrics.js") < at("../core/lyrics-stage.js"));
  assert.ok(at("../core/lyrics-stage.js") < at("lib/js/lyrics-stage.js"));
  assert.ok(at("lib/js/lyrics-stage.js") < at("lib/js/palette.js"));
  const link = (f) => { const i = html.indexOf(`<link rel="stylesheet" href="lib/css/${f}">`); assert.ok(i > 0, f); return i; };
  assert.ok(link("glass.css") < link("lyrics-stage.css"), "after the glass sheet it overrides");
  assert.match(LYRICS_SRC, /window\.tunelyLyricsStage\.check\(true\)/, "opening the view asks about Rave at once");
  assert.match(LYRICS_SRC, /redraw:/);

  const code = STAGE_SRC.replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|fetch\(|XMLHttpRequest|tunelyApi/);
  assert.equal((code.match(/guestExec\(/g) || []).length, 1, "one question to the page");
  assert.match(code, /guestExec\("lyrics rave", RAVE_OPEN\)/);

  const css = read("app", "lib", "css", "lyrics-stage.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rootRule = (/#lyricshowcase\[data-stage\]\s*\{([^}]*)\}/.exec(css) || [])[1] || "";
  assert.match(rootRule, /background:\s*transparent/);
  assert.match(rootRule, /backdrop-filter:\s*none/);
  assert.match(rootRule, /pointer-events:\s*none/, "clicks and the mouse go to Rave mode");
  assert.match(rootRule, /clip-path:\s*none\s*!important/, "the player-bar cut-out is not needed without a sheet");
  assert.match(css, /#lyricshowcase\[data-stage\] \.lyrichead[^{]*\{[^}]*display:\s*none/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, new RegExp(`\\.lyrstagenext\\s*\\{[^}]*font-size:\\s*${String(core.NEXT_SCALE).replace(".", "\\.")}em`), "the next line's size matches core/lyrics-stage.js");
  for (const k of lyricsCore.SIZES) assert.match(css, new RegExp(`\\[data-size="${k}"\\]\\s*\\{\\s*--lyric-stage:\\s*${String(core.SIZE_VH[k]).replace(".", "\\.")}vh`), "size " + k + " matches core/lyrics-stage.js");
});
