"use strict";
// core/lyrics-messages.js: the pure half of the "Messages" lyrics style. The style setting, splitting a line into
// words, ESTIMATED word timing (LRCLIB times lines, not words), real word stamps when a line carries them, the thread
// (bubbles, sides, ends), what shows at a given time (offset, seeking backwards, instrumental gaps -> typing) and the
// renderer's update plan (advance by one = animate, anything else = rebuild instantly).
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../core/lyrics-messages");

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test("style: classic by default, only the two known values survive, read from the flat settings key", () => {
  assert.deepEqual(M.STYLES, ["classic", "messages"]);
  assert.equal(M.DEFAULT_STYLE, "classic");
  assert.equal(M.sanitiseStyle("messages"), "messages");
  assert.equal(M.sanitiseStyle("classic"), "classic");
  for (const junk of [undefined, null, "", "Messages", " messages", "<b>", 1, true, {}, ["messages"]]) assert.equal(M.sanitiseStyle(junk), "classic", String(junk));
  assert.equal(M.styleFromSettings({ lyricsstyle: "messages" }), "messages");
  assert.equal(M.styleFromSettings({}), "classic", "a profile from before this option gets the default");
  assert.equal(M.styleFromSettings(null), "classic");
  assert.equal(M.styleFromSettings({ lyricsstyle: "bubbles" }), "classic");
  assert.equal(M.SETTING_KEY, "lyricsstyle");
});

test("splitWords: whitespace-separated, empty-safe, capped", () => {
  assert.deepEqual(M.splitWords("  Hold   on,\tI'm coming  "), ["Hold", "on,", "I'm", "coming"]);
  assert.deepEqual(M.splitWords(""), []);
  assert.deepEqual(M.splitWords(null), []);
  assert.ok(M.splitWords("a ".repeat(1000)).length <= M.MAX_WORDS);
});

test("estimateWordTimes: spreads the window over the words weighted by length, in order, inside the window", () => {
  const w = M.estimateWordTimes(["I", "remember", "it"], 10, 14);
  assert.equal(w.length, 3);
  assert.equal(w[0].start, 10, "the first word starts with the line");
  for (let i = 1; i < w.length; i++) assert.ok(near(w[i].start, w[i - 1].end), "contiguous");
  assert.ok(w[2].end <= 14 + 1e-9, "never past the window");
  const dur = (x) => x.end - x.start;
  assert.ok(dur(w[1]) > dur(w[0]) * 3, "a long word takes longer than a one-letter word");
  assert.ok(dur(w[0]) > 0, "a one-letter word still gets time");
  assert.ok(w.every((x) => x.estimated === true), "estimates are labelled as estimates");
  // punctuation does not count as sung length
  const p = M.estimateWordTimes(["go!!!!!!", "go"], 0, 2);
  assert.ok(near(dur(p[0]), dur(p[1])), "punctuation is not weighted");
  assert.deepEqual(M.estimateWordTimes([], 0, 4), []);
  const z = M.estimateWordTimes(["a", "b"], 5, 5);
  assert.ok(z.every((x) => x.start === 5 && x.end === 5), "a zero window lights everything at once");
});

test("parseWordStamps: enhanced-LRC <mm:ss.xx> word stamps are real timings; plain text gives null", () => {
  const r = M.parseWordStamps("<00:12.00>Never <00:12.50>gonna <00:13.25>give");
  assert.deepEqual(r.words.map((x) => x.w), ["Never", "gonna", "give"]);
  assert.deepEqual(r.words.map((x) => x.t), [12, 12.5, 13.25]);
  assert.equal(r.text, "Never gonna give");
  assert.equal(M.parseWordStamps("Never gonna give"), null);
  assert.equal(M.parseWordStamps(""), null);
  assert.equal(M.parseWordStamps(null), null);
  const mixed = M.parseWordStamps("Hi <00:01.00>there");
  assert.deepEqual(mixed.words.map((x) => x.w), ["Hi", "there"], "a word before the first stamp keeps the line time");
  assert.equal(mixed.words[0].t, null);
});

const LINES = [
  { time: 8, text: "First line here" }, // 8 s of intro before it
  { time: 11, text: "Second one" },
  { time: 13.5, text: "" }, // blank = the singing stops
  { time: 30, text: "After the break" }, // 16.5 s pause
  { time: 33, text: "Closing words of the song" },
];

test("buildThread: one bubble per sung line, sides alternate, blank lines end the previous bubble", () => {
  const th = M.buildThread(LINES);
  assert.deepEqual(th.bubbles.map((b) => b.text), ["First line here", "Second one", "After the break", "Closing words of the song"]);
  assert.deepEqual(th.bubbles.map((b) => b.side), ["in", "out", "in", "out"]);
  assert.deepEqual(th.bubbles.map((b) => b.line), [0, 1, 3, 4], "the index into view.lines (seek target, mini line)");
  assert.equal(th.bubbles[0].end, 11, "runs until the next line");
  assert.equal(th.bubbles[1].end, 13.5, "a blank line ends it");
  assert.ok(th.bubbles[3].end > 33 && th.bubbles[3].end <= 33 + M.MAX_LINE_SEC, "the last line gets a capped window");
  assert.equal(th.estimated, true);
  for (const b of th.bubbles) {
    assert.equal(b.words[0].start, b.time);
    assert.ok(b.words.at(-1).end <= b.end + 1e-9);
  }
  // a line followed by a long silence is capped: its words do not crawl across the whole gap
  const long = M.buildThread([{ time: 0, text: "two words" }, { time: 40, text: "next" }]);
  assert.ok(long.bubbles[0].end <= M.MAX_LINE_SEC, "capped at " + long.bubbles[0].end);
  assert.ok(long.bubbles[0].end >= 1, "but not squashed");
  // junk in, nothing out
  assert.deepEqual(M.buildThread(null).bubbles, []);
  assert.deepEqual(M.buildThread([{ time: NaN, text: "x" }, { text: "y" }, null]).bubbles, []);
  assert.deepEqual(M.buildThread([{ time: 1, text: "   " }]).bubbles, [], "whitespace is not a bubble");
});

test("buildThread: real word stamps are used as they are and the thread says so", () => {
  const th = M.buildThread([{ time: 12, text: "<00:12.00>Never <00:12.50>gonna <00:13.25>give" }, { time: 15, text: "you up" }]);
  const b = th.bubbles[0];
  assert.equal(b.text, "Never gonna give", "stamps never reach the screen");
  assert.deepEqual(b.words.map((x) => x.start), [12, 12.5, 13.25]);
  assert.deepEqual(b.words.map((x) => x.estimated), [false, false, false]);
  assert.equal(th.bubbles[1].words[0].estimated, true, "a line without stamps is still estimated");
  assert.equal(th.estimated, true, "any estimated line = the thread is (partly) estimated");
  const real = M.buildThread([{ time: 1, text: "<00:01.00>a <00:01.50>b" }]);
  assert.equal(real.estimated, false);
});

test("stateAt: bubble + lit words at a time, with the track offset (positive = earlier)", () => {
  const th = M.buildThread(LINES);
  const s = M.stateAt(th, 11.2, 0);
  assert.equal(s.bubble, 1);
  assert.equal(s.line, 1);
  assert.equal(s.lit, 1, "the first word lights with the line");
  assert.equal(s.from, 0);
  const end = M.stateAt(th, 13.4, 0);
  assert.equal(end.lit, 2, "all words lit before the line's window closes");
  const mid = M.stateAt(th, 34, 0);
  assert.equal(mid.bubble, 3);
  assert.ok(mid.lit >= 1 && mid.lit < 5, "partly lit: " + mid.lit);
  // offset: +1 s means lyrics one second earlier
  assert.equal(M.stateAt(th, 10.2, 1).bubble, 1);
  assert.equal(M.stateAt(th, 10.2, 0).bubble, 0);
  assert.equal(M.stateAt(th, 11.2, -1).bubble, 0);
  // seeking backwards is just another time: the answer depends on the time only
  const fwd = M.stateAt(th, 34, 0), back = M.stateAt(th, 9, 0), again = M.stateAt(th, 34, 0);
  assert.equal(back.bubble, 0);
  assert.deepEqual(fwd, again);
  // the visible window keeps the last VISIBLE bubbles
  const many = M.buildThread(Array.from({ length: 20 }, (_, i) => ({ time: i * 2, text: "line " + i })));
  const late = M.stateAt(many, 30.5, 0);
  assert.equal(late.bubble, 15);
  assert.equal(late.from, 15 - M.VISIBLE + 1);
  assert.equal(M.stateAt(many, "x", 0).bubble, -1);
});

test("stateAt: typing indicator in the intro and in a long pause, never in a short breath or after the last line", () => {
  const th = M.buildThread(LINES);
  const intro = M.stateAt(th, 3, 0);
  assert.equal(intro.bubble, -1);
  assert.deepEqual(intro.typing, { side: "in" }, "before the first line: typing on the side the first bubble will come from");
  assert.equal(M.stateAt(th, 9, 0).typing, null, "singing: no typing");
  assert.equal(M.stateAt(th, 12.9, 0).typing, null, "a short gap is not an instrumental");
  const pause = M.stateAt(th, 20, 0);
  assert.equal(pause.bubble, 1, "the last sung bubble stays");
  assert.deepEqual(pause.typing, { side: "in" }, "16 s pause after a blank line: typing, from the next bubble's side");
  assert.equal(M.stateAt(th, 13.6, 0).typing, null, "not straight away: a moment after the line ends");
  assert.equal(M.stateAt(th, 29.9, 0).typing, null, "and not in the last moment before the next line");
  assert.equal(M.stateAt(th, 120, 0).typing, null, "after the last line: the song is ending, nobody is typing");
  // a song whose first line is at 0.3 s has no intro to fill
  const quick = M.buildThread([{ time: 0.3, text: "go" }, { time: 2, text: "on" }]);
  assert.equal(M.stateAt(quick, 0.1, 0).typing, null);
  // a pause without a blank line: the capped window of the line before it ends, then typing
  const gap = M.buildThread([{ time: 0, text: "short" }, { time: 30, text: "late" }]);
  assert.deepEqual(M.stateAt(gap, 15, 0).typing, { side: "out" });
  assert.equal(M.stateAt(gap, 15, 0).lit, 1, "the line before stays fully lit");
});

test("planUpdate: one step forward animates, anything else rebuilds instantly, same bubble only relights words", () => {
  const st = (bubble, lit, typing = null) => ({ bubble, lit, typing, from: Math.max(0, bubble - M.VISIBLE + 1) });
  assert.equal(M.planUpdate(null, st(3, 1)), "rebuild", "first frame");
  assert.equal(M.planUpdate(st(3, 1), st(4, 1)), "advance");
  assert.equal(M.planUpdate(st(-1, 0, { side: "in" }), st(0, 1)), "advance", "the first bubble arrives after the intro");
  assert.equal(M.planUpdate(st(3, 1), st(9, 1)), "rebuild", "seek forward: no replay of every bubble");
  assert.equal(M.planUpdate(st(9, 1), st(2, 1)), "rebuild", "seek backwards");
  assert.equal(M.planUpdate(st(3, 1), st(3, 2)), "words");
  assert.equal(M.planUpdate(st(3, 2), st(3, 2, { side: "out" })), "words", "typing toggles without a rebuild");
  assert.equal(M.planUpdate(st(3, 2), st(3, 2)), "none");
});

test("steadyTime: a small backwards wobble of the clock does not un-light a word; a real seek back does", () => {
  assert.equal(M.steadyTime(10.2, 10.0), 10.2);
  assert.equal(M.steadyTime(10.2, 10.6), 10.6);
  assert.equal(M.steadyTime(10.2, 4), 4, "seek back");
  assert.equal(M.steadyTime(null, 3), 3);
  assert.equal(M.steadyTime(3, NaN), 3);
});

test("the module is pure: no DOM, network, storage or timers", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "core", "lyrics-messages.js"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1"); // comments may say "window"
  assert.doesNotMatch(code, /\b(document|window|fetch|XMLHttpRequest|localStorage|setTimeout|setInterval|innerHTML)\b/);
  assert.match(src, /ESTIMATED/, "the estimate is labelled in code");
});
