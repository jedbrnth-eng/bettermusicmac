const test = require("node:test");
const assert = require("node:assert/strict");
const { escapeHtml, parseLrc, stripTimestamps } = require("../core/lrc");

test("escapeHtml neutralises markup", () => {
  assert.equal(escapeHtml(`<img src=x onerror="a()">&'`), "&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;");
  assert.equal(escapeHtml(null), "");
});
test("parseLrc handles fractions, multi-stamps, junk", () => {
  const l = parseLrc("[ti:x]\n[00:12.50] hello\n[00:05.00][00:30.00]chorus\nno stamp\n[01:00]end");
  assert.deepEqual(l.map((x) => [x.time, x.text]), [[5, "chorus"], [12.5, "hello"], [30, "chorus"], [60, "end"]]);
});

// Ported from BetterSoundCloud src/shared/lyrics.ts parseLrc (MIT, upstream commit cc4f029).
test("parseLrc honours [offset:±ms]: positive shows the lyrics earlier, never before 0", () => {
  assert.deepEqual(parseLrc("[offset:+500]\n[00:10.00] a\n[00:00.20] b").map((x) => [x.time, x.text]), [[0, "b"], [9.5, "a"]]);
  assert.deepEqual(parseLrc("[offset: -250 ]\n[00:10.00] a").map((x) => x.time), [10.25]);
  assert.deepEqual(parseLrc("[OFFSET:junk]\n[00:10.00] a").map((x) => x.time), [10], "an unreadable offset is ignored");
});

test("parseLrc: control characters out, whitespace collapsed, lines capped, empty timed lines kept as gaps", () => {
  const l = parseLrc("[00:01.00] he\u0000llo\u0007  \t world\u001b\n[00:02.00]\n[00:03.00]   \n[00:04.00] " + "x".repeat(2000));
  assert.deepEqual(l.slice(0, 3).map((x) => [x.time, x.text]), [[1, "hello world"], [2, ""], [3, ""]]);
  assert.equal(l[3].text.length, 500);
});

test("parseLrc: only leading stamps time a line; stray inline and word-level stamps are not shown as text", () => {
  const l = parseLrc("[00:01.00] <00:01.00>one <00:01.50>two\n[00:05.0] five [00:06.00]\n[1:2] odd but readable\n[ar: Someone]\n[length: 03:20]");
  assert.deepEqual(l.map((x) => [x.time, x.text]), [[1, "one two"], [5, "five"], [62, "odd but readable"]]);
});

test("stripTimestamps reads timed lyrics as plain text (for timing that belongs to another edit)", () => {
  assert.equal(stripTimestamps("[ar:x]\n[00:01.00] one\n[00:02.00][00:09.00] two\n[00:03.00]\n[00:04.00] three"), "one\ntwo\n\nthree");
  assert.equal(stripTimestamps(null), "");
});
