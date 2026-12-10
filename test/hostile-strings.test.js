"use strict";
// Hostile SoundCloud strings (track title, artist, cover URL, track URL, chapter JSON, download URL) pushed through the
// REAL guest->shell validator (core/bus.js) and the REAL mini-player page script (src/mini/mini.js) with a tiny fake
// DOM. Passing = no HTML sink is reached and URL fields are confined to their hosts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const { parseBusMessage } = require(path.join(ROOT, "core/bus.js"));
const XSS = `<img src=x onerror="require('child_process').exec('open -a Calculator')">`;

test("bus: title/artist stay plain capped text (the shell sets them with textContent)", () => {
  const t = parseBusMessage("CurSongTitle", XSS + "\u0000\u001b[31m" + "A".repeat(5000));
  assert.equal(t.kind, "data");
  assert.equal(typeof t.value, "string");
  assert.ok(t.value.length <= 300, "capped at 300");
  assert.ok(!/[\u0000-\u001f]/.test(t.value), "control characters stripped");
});

test("bus: cover URL must be https://*.sndcdn.com, anything else becomes ''", () => {
  const bad = [
    "javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "https://evil.example/x.jpg",
    "https://evilsndcdn.com/x.jpg", "https://i1.sndcdn.com.evil.example/x.jpg", "https://i1.sndcdn.com@evil.example/x.jpg",
    'https://i1.sndcdn.com/x.jpg" onerror="alert(1)', "https://i1.sndcdn.com/a b", "file:///etc/passwd", "http://i1.sndcdn.com/x.jpg",
  ];
  for (const u of bad) assert.equal(parseBusMessage("CurSongCoverUrl", u).value, "", u);
  assert.equal(parseBusMessage("CurSongCoverUrl", "https://i1.sndcdn.com/artworks-abc-t50x50.jpg").value, "https://i1.sndcdn.com/artworks-abc-t500x500.jpg");
});

test("bus: track URL is rebuilt under https://soundcloud.com/, download URL must already be there", () => {
  for (const u of ["//evil.example/x", "javascript:alert(1)", "https://evil.example", "a b", "x?next=//evil", "x#y", "x\\y"]) {
    const v = parseBusMessage("CurSongUrl", u).value;
    assert.ok(v === "" || v.startsWith("https://soundcloud.com/"), u + " -> " + v);
    if (v) assert.equal(new URL(v).hostname, "soundcloud.com", u);
  }
  for (const u of ["https://evil.example/a/b", "https://soundcloud.com.evil.example/a/b", "https://soundcloud.com@evil.example/a", "file:///a", "https://soundcloud.com/a?b=1", "https://soundcloud.com/a\nb"]) {
    assert.equal(parseBusMessage("DlAdd", u), null, u);
  }
  assert.equal(parseBusMessage("DlAdd", "https://soundcloud.com/artist/track").value, "https://soundcloud.com/artist/track");
});

test("bus: unknown types, oversized or mistyped chapter/player JSON are dropped", () => {
  assert.equal(parseBusMessage("Eval", "alert(1)"), null);
  assert.equal(parseBusMessage("UISettingRelaunch", ""), null);
  assert.equal(parseBusMessage({ toString: () => "Playing" }, ""), null);
  assert.equal(parseBusMessage("CurChapter", JSON.stringify({ i: 0, n: 1, start: 0, title: { toString: () => XSS } })), null);
  assert.equal(parseBusMessage("CurChapter", "[" + "1,".repeat(400) + "1]"), null);
  assert.equal(parseBusMessage("CurChapter", JSON.stringify({ i: 0, n: 9e9, start: 0 })), null);
  const c = parseBusMessage("CurChapter", JSON.stringify({ i: 0, n: 2, start: 1, artist: XSS, title: XSS, __proto__: { x: 1 }, extra: XSS }));
  assert.deepEqual(Object.keys(c.value).sort(), ["artist", "i", "n", "start", "title"], "only known keys survive");
  assert.equal(parseBusMessage("PlayerPlus", "speed-up; require('fs')"), null);
  assert.equal(parseBusMessage("PlayerState", "x".repeat(601)), null);
});

test("mini-player: a hostile title/artist/lyric only ever reaches textContent/title; a non-sndcdn cover is refused", () => {
  const els = {};
  const sinks = [];
  const mk = (id) => {
    const el = { id, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, style: {}, dataset: {},
      firstElementChild: { setAttribute(k, v) { sinks.push(["setAttribute:" + k, v]); } },
      removeAttribute(k) { sinks.push(["removeAttribute:" + k, id]); } };
    return new Proxy(el, {
      set(t, k, v) { sinks.push([id + "." + String(k), v]); t[k] = v; return true; },
    });
  };
  let onTrack;
  const sandbox = {
    document: { getElementById: (id) => (els[id] = els[id] || mk(id)), documentElement: { style: { setProperty() {} }, dataset: {} } },
    window: { tunelyMini: { cmd() {}, onTrack: (cb) => { onTrack = cb; } } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "src/mini/mini.js"), "utf8"), sandbox, { filename: "mini.js" });
  onTrack({ title: XSS, artist: XSS, lyric: XSS, cover: "https://evil.example/x.jpg", playing: true, cur: "0:01", dur: "3:00", progress: 0.1,
    chapter: null, theme: { vars: { "--cx-bg": "url(https://evil.example/x)" }, filter: "url(https://evil.example)", scheme: "dark" } });
  const html = sinks.filter(([k]) => /innerHTML|outerHTML|srcdoc/.test(k));
  assert.deepEqual(html, [], "no HTML sink written");
  const src = sinks.filter(([k]) => /\.src$/.test(k));
  assert.deepEqual(src, [], "the non-sndcdn cover never became an <img src>");
  assert.equal(els.title.textContent.includes("<img"), true, "the markup is shown as literal text");
});

// The mini-player page re-checks the cover address itself. The check used to be /^https:\/\/[^/]*sndcdn\.com\//, which
// lets any host that merely ENDS in "sndcdn.com" through. The bus and the page CSP stopped those anyway; the page's own
// check now says the same thing they do.
function miniCover(cover) {
  const els = {};
  const src = [];
  const mk = (id) => new Proxy({ id, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, style: {}, dataset: {},
    firstElementChild: { setAttribute() {} }, removeAttribute() {} }, {
    set(t, k, v) { if (k === "src") src.push(v); t[k] = v; return true; },
  });
  let onTrack;
  const sandbox = {
    document: { getElementById: (id) => (els[id] = els[id] || mk(id)), documentElement: { style: { setProperty() {} }, dataset: {} } },
    window: { tunelyMini: { cmd() {}, onTrack: (cb) => { onTrack = cb; } } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "src/mini/mini.js"), "utf8"), sandbox, { filename: "mini.js" });
  onTrack({ title: "t", artist: "a", cover });
  return [...new Set(src)];
}

test("mini-player: a cover from a host that only looks like sndcdn.com is refused", () => {
  for (const u of [
    "https://evilsndcdn.com/x.jpg", "https://i1.evilsndcdn.com/x.jpg", "https://sndcdn.com.evil.example/x.jpg",
    "https://i1.sndcdn.com.evil.example/x.jpg", "https://i1.sndcdn.com@evil.example/x.jpg", "https://evil.example/https://i1.sndcdn.com/x.jpg",
    "https://evil.example\\@i1.sndcdn.com/x.jpg", "https://evil.example?.sndcdn.com/x.jpg", "https://evil.example#.sndcdn.com/x.jpg",
    "http://i1.sndcdn.com/x.jpg", "//i1.sndcdn.com/x.jpg", "javascript:alert(1)//sndcdn.com/", "data:image/png;base64,AAAA", "",
  ]) assert.deepEqual(miniCover(u), [], u);
});

test("mini-player: real SoundCloud covers still show", () => {
  for (const u of ["https://i1.sndcdn.com/artworks-abc-t500x500.jpg", "https://a-v2.sndcdn.com/x.png", "https://a.b.sndcdn.com/x.jpg", "https://sndcdn.com/x.jpg"]) {
    assert.deepEqual(miniCover(u), [u], u);
  }
});

test("the mini-player's cover check and its page CSP name the same host", () => {
  const js = fs.readFileSync(path.join(ROOT, "src/mini/mini.js"), "utf8");
  assert.ok(js.includes(String.raw`/^https:\/\/([a-z0-9-]+\.)*sndcdn\.com\//`), "the strict pattern");
  assert.doesNotMatch(js, /\[\^\/\]\*sndcdn/, "the loose pattern is gone");
  assert.match(fs.readFileSync(path.join(ROOT, "src/mini/mini.html"), "utf8"), /img-src https:\/\/\*\.sndcdn\.com data:;/);
});
