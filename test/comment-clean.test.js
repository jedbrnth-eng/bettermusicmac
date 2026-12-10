// Comment bubbles: cleaning one untrusted comment body into a short line Rave mode may show (core/comment-clean.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../core/comment-clean");

const clean = C.cleanComment;

test("links are stripped: with a scheme, www., and bare domains with paths", () => {
  assert.equal(clean("insane https://evil.example/x?y=1 drop"), "insane drop");
  assert.equal(clean("listen www.spam.io now"), "listen now");
  assert.equal(clean("free promo at discord.gg/abc123 lol"), "free promo at lol");
  assert.equal(clean("go to soundcloud.com/someone"), "go to");
  assert.equal(clean("javascript://alert(1) nice set"), "nice set");
  assert.equal(clean("https://only.a.link"), "", "nothing left -> dropped");
});

test("@handles and e-mail addresses are stripped (people are never named)", () => {
  assert.equal(clean("@dj_some.one: this part!!"), "this part!!");
  assert.equal(clean("thanks @Bonobo and @someone-else"), "thanks and");
  assert.equal(clean("mail me me.name+x@example.com for the ID"), "mail me for the ID");
  assert.equal(clean("@ユーザー 最高"), "最高");
  assert.equal(clean("@justahandle"), "");
});

test("control, bidi-override and zero-width characters are removed; emoji (incl. ZWJ sequences) are kept", () => {
  assert.equal(clean("abc\u202Edcba\u202C ok"), "abcdcba ok", "RLO/PDF gone");
  assert.equal(clean("\u2066x\u2069 isolate \u200Fmark"), "x isolate mark");
  assert.equal(clean("ze\u200Bro\u200Cwi\u2060dth\uFEFF"), "zerowidth");
  assert.equal(clean("bell\u0007 nul\u0000 esc\u001B[31m red"), "bell nul esc[31m red");
  assert.equal(clean("tune \uD83D\uDD25\uD83D\uDD25"), "tune 🔥🔥");
  const family = "👨\u200D👩\u200D👧";
  assert.equal(clean("we " + family), "we " + family, "the joiner between emoji stays");
  assert.equal(clean("a\u200Db c"), "ab c", "a lone joiner between letters goes");
  assert.equal(clean("👍🏽 yes"), "👍🏽 yes", "skin tone kept");
  assert.equal(clean("🔥"), "🔥", "a single emoji is a fine reaction");
  assert.equal(clean("tag\u{E0041}\u{E0042} chars"), "tag chars");
});

test("whitespace collapsed; repeats capped; zalgo flattened", () => {
  assert.equal(clean("  so \n\n  good\t\tthis  "), "so good this");
  assert.equal(clean("TUUUUUUUUUNE"), "TUUUNE");
  assert.equal(clean("!!!!!!!!!! wow"), "!!! wow");
  assert.equal(clean("🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥"), "🔥🔥🔥");
  assert.equal(clean("lol lol lol lol lol lol lol"), "lol lol lol lol", "a repeated sequence keeps three copies (+ the tail)");
  const z = clean("h\u0301\u0302\u0303\u0304\u0305\u0306ey");
  assert.equal(z, "h\u0301\u0302ey");
});

test("length is capped at ~80 characters, never mid-emoji", () => {
  const long = "this is a very long comment ".repeat(10);
  const s = clean(long);
  assert.ok([...s].length <= C.LIMITS.maxChars, String([...s].length));
  assert.ok(s.endsWith("\u2026"));
  const emo = clean("ab " + "👨\u200D👩\u200D👧 ".repeat(60));
  assert.ok(!/\u200D\u2026$/.test(emo) && !/\u200D$/.test(emo.replace(/\u2026$/, "")), "no half family emoji");
  assert.ok(clean("x".repeat(100000)).length <= 4, "huge input is bounded (and a single repeated letter is noise)");
});

test("drops empty, punctuation-only and one-character spam", () => {
  for (const s of ["", "   ", "...", "!!!", "?", "a", "1", ":)", "-", "\u200B\u200B", null, undefined, {}, "@x: ."]) assert.equal(clean(s), "", JSON.stringify(s));
  assert.equal(clean("id?"), "id?");
  assert.equal(clean("10/10"), "10/10");
  assert.equal(clean({ toString() { throw new Error("x"); } }), "");
});

test("HTML is just text (it is set with textContent): kept literally, links inside stripped", () => {
  assert.equal(clean("<img src=x onerror=alert(1)> wow"), "<img src=x onerror=alert(1)> wow");
  assert.equal(clean("<a href=\"https://evil.example\">ID</a>"), "<a href=\"", "a link eats to the next space");
});

test("pageScript: on = the same factory + the flag; off = flag false and kept text forgotten", () => {
  const on = C.pageScript(true);
  assert.ok(on.includes(C.factory.toString()));
  assert.match(on, /__tunelyBubblesOn = true/);
  const off = C.pageScript(false);
  assert.match(off, /__tunelyBubblesOn = false/);
  assert.match(off, /dropText\(window\.__tunelyPulseDb\)/);
  assert.ok(!off.includes("cleanComment"), "off ships no cleaner");
  // the factory is self-contained: it runs from its own source
  const f = new Function("return (" + C.factory.toString() + ")()")();
  assert.equal(f.cleanComment("@a: nice https://x.io"), "nice");
});
