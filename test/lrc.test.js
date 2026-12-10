const test = require("node:test");
const assert = require("node:assert/strict");
const { escapeHtml, parseLrc } = require("../core/lrc");

test("escapeHtml neutralises markup", () => {
  assert.equal(escapeHtml(`<img src=x onerror="a()">&'`), "&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;");
  assert.equal(escapeHtml(null), "");
});
test("parseLrc handles fractions, multi-stamps, junk", () => {
  const l = parseLrc("[ti:x]\n[00:12.50] hello\n[00:05.00][00:30.00]chorus\nno stamp\n[01:00]end");
  assert.deepEqual(l.map((x) => [x.time, x.text]), [[5, "chorus"], [12.5, "hello"], [30, "chorus"], [60, "end"]]);
});
