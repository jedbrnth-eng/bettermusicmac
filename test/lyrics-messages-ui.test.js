"use strict";
// The Messages lyrics style in the shell: app/lib/js/lyrics-messages.js run for real in a vm with a small fake DOM and a
// hand-cranked animation frame, plus its wiring (setting, Preferences control, script/CSS order, the one hook in
// app/lib/js/lyrics.js, the Cmd+K command). Proves: classic stays the default, a synced view becomes a thread, the
// intro shows a typing indicator, one step forward animates in one bubble, a seek rebuilds at once without replaying,
// pause freezes the words, reduced motion drops the pop, lyric text is text only, and nothing here asks for lyrics.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../core/lyrics-messages");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const SRC = read("app", "lib", "js", "lyrics-messages.js");
const html = read("app", "index.html");

function fakeEl(tag) {
  const cls = new Set();
  const el = {
    tagName: String(tag).toUpperCase(), children: [], parentNode: null, dataset: {}, attrs: {}, style: {}, _text: "", connected: false,
    classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c), toggle: (c, on) => { const w = on === undefined ? !cls.has(c) : !!on; if (w) cls.add(c); else cls.delete(c); return w; } },
    get className() { return [...cls].join(" "); }, set className(v) { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this._text = String(v); this.children = []; },
    set innerHTML(_v) { throw new Error("innerHTML must never be used for lyrics"); },
    insertAdjacentHTML() { throw new Error("insertAdjacentHTML must never be used for lyrics"); },
    get isConnected() { for (let n = this; n; n = n.parentNode) if (n.connected) return true; return false; },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    get offsetHeight() { return 100; },
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; },
    replaceChildren(...cs) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ""; for (const c of cs) this.appendChild(c); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    getBoundingClientRect() { const p = this.parentNode; const i = p ? p.children.indexOf(this) : 0; const n = p ? p.children.length : 1; return { top: 400 - (n - i) * 40, bottom: 440 - (n - i) * 40 }; },
  };
  return el;
}
const textNode = (t) => ({ nodeType: 3, parentNode: null, get textContent() { return t; }, classList: { contains: () => false } });

function makeEnv({ style = "messages", reduced = false } = {}) {
  const col = fakeEl("div"); col.connected = true;
  const root = fakeEl("div"); root.connected = true;
  const frames = [];
  const clock = { t: 0, off: 0, open: true, now: 1e12 }; // Date.now() moves 100 ms per step(): the 40 ms frame cap never skips one
  const calls = { changed: [], prefs: 0 };
  const settings = { lyricsstyle: style };
  const window = {
    tunelyLyrics: { position: () => clock.t, offset: () => clock.off, isOpen: () => clock.open },
    matchMedia: (q) => ({ matches: reduced && /reduce/.test(q) }),
    lyricsPrefsChanged: () => { calls.prefs++; },
    tunelyLyricsCommands: () => [{ id: "lyrics-toggle", label: "Show lyrics" }],
  };
  const ctx = {
    window, settings, Array, Map, Object, String, Number, Math, JSON, Date: { now: () => clock.now },
    document: { createElement: fakeEl, createTextNode: textNode, getElementById: () => root, querySelector: () => null },
    tunelyRequire: (id) => { assert.equal(id, "../core/lyrics-messages"); return core; },
    changeSettings: (k, v) => { settings[k] = v; calls.changed.push([k, v]); },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    setTimeout: (fn) => { frames.push(fn); return frames.length; }, // runs on the next step(), like a frame
  };
  vm.runInNewContext(SRC, ctx);
  const M = window.tunelyLyricsMessages;
  const step = (n = 1) => { for (let i = 0; i < n; i++) { clock.now += 100; const fs2 = frames.splice(0); fs2.forEach((f) => f()); } };
  const thread = () => col.children[0];
  const bubbles = () => thread().children.filter((c) => c.classList.contains("lyrbubble") && !c.classList.contains("lyrtyping"));
  const lit = (b) => b.children.filter((w) => w.classList && w.classList.contains("lyrlit")).length;
  return { M, col, root, clock, step, thread, bubbles, lit, calls, settings, window, frames };
}

const LINES = [
  { time: 8, text: "First line here" },
  { time: 11, text: "Second one" },
  { time: 13.5, text: "" },
  { time: 30, text: "After the break" },
  { time: 33, text: "Closing words of the song" },
  { time: 37, text: "<img src=x onerror=alert(1)>" },
];
const VIEW = { state: "synced", lines: LINES, fellBack: false };

test("classic (the default) and plain text: Messages draws nothing and lyrics.js keeps its lines", () => {
  const e = makeEnv({ style: "classic" });
  assert.equal(e.M.take(VIEW, e.col, e.root), false);
  assert.equal(e.col.children.length, 0);
  assert.equal(e.root.dataset.lstyle, undefined);
  const m = makeEnv();
  assert.equal(m.M.take({ state: "plain", lines: [{ text: "a" }] }, m.col, m.root), false, "plain text has no timing: shown as lines");
  assert.equal(m.M.take({ state: "synced", lines: [{ time: 1, text: "" }] }, m.col, m.root), false, "nothing to put in a bubble");
});

test("a synced view becomes a thread: typing in the intro, one bubble per line, words light as they come", () => {
  const e = makeEnv();
  e.clock.t = 3;
  assert.equal(e.M.take(VIEW, e.col, e.root), true);
  assert.equal(e.root.dataset.lstyle, "messages");
  assert.equal(e.thread().className, "lyrthread");
  assert.equal(e.thread().getAttribute("role"), "log");
  assert.equal(e.bubbles().length, 0);
  assert.equal(e.M.state().typing, true, "intro: typing indicator");
  e.clock.t = 8.05; e.step();
  assert.equal(e.bubbles().length, 1);
  assert.equal(e.M.state().typing, false, "the bubble replaces the typing indicator");
  const first = e.bubbles()[0];
  assert.match(first.className, /lyrin/);
  assert.match(first.className, /lyrenter/, "it pops in");
  assert.equal(e.lit(first), 1, "only the first word so far");
  e.clock.t = 10; e.step();
  assert.equal(e.lit(first), 3, "then the rest");
  e.clock.t = 11.1; e.step();
  const [a, b] = e.bubbles();
  assert.equal(e.bubbles().length, 2);
  assert.match(b.className, /lyrout/, "sides alternate");
  assert.equal(e.lit(a), 3, "the earlier bubble stays fully lit");
  assert.equal(a.dataset.age, "1");
  assert.equal(b.dataset.age, "0");
  // pause: the clock stops, so do the words
  const before = e.lit(b);
  for (let i = 0; i < 5; i++) e.step();
  assert.equal(e.lit(b), before, "paused = frozen");
  // long instrumental pause after the blank line: typing on the side the next bubble comes from
  e.clock.t = 20; e.step();
  assert.equal(e.M.state().typing, true);
  assert.match(e.thread().lastChild.className, /lyrtyping/);
  assert.match(e.thread().lastChild.className, /lyrin/);
});

test("seeking rebuilds the thread at the right bubble at once (no replay, no pop) and backwards too", () => {
  const e = makeEnv();
  e.clock.t = 9;
  e.M.take(VIEW, e.col, e.root);
  e.clock.t = 38; e.step(); // a jump of four bubbles
  const after = e.bubbles();
  assert.deepEqual(after.map((x) => x.dataset.k), ["0", "1", "2", "3", "4"]);
  assert.equal(after.filter((x) => /lyrenter/.test(x.className)).length, 0, "a seek does not animate every bubble in");
  assert.equal(e.M.state().shown.bubble, 4);
  e.clock.t = 11.2; e.step();
  assert.deepEqual(e.bubbles().map((x) => x.dataset.k), ["0", "1"], "seek back");
  // the per-track offset (positive = lyrics earlier) moves the thread with it
  e.clock.off = 3; e.clock.t = 9; e.step();
  assert.equal(e.M.state().shown.bubble, 1, "9 s + 3 s offset = second bubble");
});

test("reduced motion: no pop, no slide; the words still light up", () => {
  const e = makeEnv({ reduced: true });
  e.clock.t = 8.05;
  e.M.take(VIEW, e.col, e.root);
  e.clock.t = 11.05; e.step();
  assert.equal(e.bubbles().length, 2);
  assert.equal(e.bubbles().filter((x) => /lyrenter/.test(x.className)).length, 0);
  assert.equal(e.bubbles().filter((x) => x.style.transform).length, 0);
  e.clock.t = 12.9; e.step();
  assert.equal(e.lit(e.bubbles()[1]), 2);
});

test("lyric text is text: a markup payload is shown verbatim, never parsed", () => {
  const e = makeEnv();
  e.clock.t = 37.5;
  e.M.take(VIEW, e.col, e.root); // would throw on innerHTML
  const last = e.bubbles().at(-1);
  assert.equal(last.textContent, "<img src=x onerror=alert(1)>");
  assert.ok(last.children.every((c) => c.nodeType === 3 || c.tagName === "SPAN"), "only text nodes and word spans");
});

test("the loop lets go when the view draws something else, and pauses while the view is closed", () => {
  const e = makeEnv();
  e.clock.t = 9;
  e.M.take(VIEW, e.col, e.root);
  e.clock.open = false; e.step();
  assert.equal(e.frames.length, 0, "closed: no more frames (lyrics.js calls take() again on open)");
  const e2 = makeEnv();
  e2.clock.t = 9;
  e2.M.take(VIEW, e2.col, e2.root);
  e2.col.replaceChildren(fakeEl("div")); // e.g. "Looking for lyrics..."
  e2.step();
  assert.equal(e2.frames.length, 0);
  assert.equal(e2.root.dataset.lstyle, undefined);
  assert.equal(e2.M.state().active, false);
});

test("Cmd+K: one command flips the style, saves it and tells the lyrics view; the other commands stay", () => {
  const e = makeEnv({ style: "classic" });
  const list = e.window.tunelyLyricsCommands();
  assert.equal(list[0].id, "lyrics-toggle", "lyrics.js's own commands are kept");
  const cmd = list.find((c) => c.id === "lyrics-style");
  assert.match(cmd.label, /show as messages \(now Lines\)/);
  cmd.run();
  assert.deepEqual(e.calls.changed.at(-1), ["lyricsstyle", "messages"]);
  assert.equal(e.calls.prefs, 1);
  assert.match(e.window.tunelyLyricsCommands().find((c) => c.id === "lyrics-style").label, /show as lines \(now Messages\)/);
  assert.equal(e.M.setStyle("<junk>"), "classic", "junk is sanitised");
});

// ---- wiring ----
test("settings: lyricsstyle defaults to classic and is saved", () => {
  const s = read("app", "lib", "js", "settings.js");
  assert.ok(s.includes('lyricsstyle: dbResolve("settings.lyricsstyle", "classic")'));
  assert.ok(s.includes('dbSetItem("settings.lyricsstyle", settings.lyricsstyle);'));
});

test("Preferences > Lyrics has a Style select (Lines first = default); the copy calls the word pace an estimate", () => {
  const start = html.indexOf('<h4 id="lyrics">Lyrics</h4>');
  const sec = html.slice(start, html.indexOf("<h4 ", start + 10));
  assert.match(sec, /<select name="lyricsstyle">\s*<option value="classic">[^<]+<\/option>\s*<option value="messages">Messages<\/option>\s*<\/select>/);
  const item = sec.slice(sec.lastIndexOf('<div class="settingitem">', sec.indexOf('name="lyricsstyle"')), sec.indexOf('name="lyricsstyle"'));
  assert.match(item, /estimate/i);
  assert.doesNotMatch(html, /word[- ]?(?:by[- ]word[- ]?)?sync/i, "the UI copy never claims word-synced lyrics");
  const ui = SRC.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n"); // labels in the renderer (not its comments)
  assert.doesNotMatch(ui, /word[- ]?sync/i);
});

test("scripts and CSS: core before the renderer, both after lyrics.js and before the palette; one hook in lyrics.js", () => {
  const at = (s) => { const i = html.indexOf(`src="${s}"`); assert.ok(i > 0, s); return i; };
  assert.ok(at("lib/js/lyrics.js") < at("../core/lyrics-messages.js"));
  assert.ok(at("../core/lyrics-messages.js") < at("lib/js/lyrics-messages.js"));
  assert.ok(at("lib/js/lyrics-messages.js") < at("lib/js/palette.js"));
  assert.match(html, /<link rel="stylesheet" href="lib\/css\/lyrics-messages\.css">/);
  const lyr = read("app", "lib", "js", "lyrics.js");
  assert.match(lyr, /window\.tunelyLyricsMessages\.take\(view, col, root\)/);
  assert.match(lyr, /window\.tunelyLyrics\.position = position; window\.tunelyLyrics\.offset = offset;/);
  // the renderer asks for nothing and parses no markup
  const code = SRC.replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|fetch\(|XMLHttpRequest|tunelyApi\.lyrics|guestExec/);
  // CSS uses the preset tokens only (no fixed colours) and honours reduced motion
  const css = read("app", "lib", "css", "lyrics-messages.css");
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /#[0-9a-f]{3,8}\b|rgba?\(/i);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});
