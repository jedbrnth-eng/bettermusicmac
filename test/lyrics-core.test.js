"use strict";
// core/lyrics.js: the pure half of the lyrics options. Query cleaning for messy SoundCloud titles, preferences,
// "may a request leave now?", per-track timing offsets, the size-capped local cache and the view model.
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../core/lyrics");

test("cleanQuery: real-looking SoundCloud titles become an artist + title LRCLIB can match", () => {
  const cases = [
    // [title as uploaded, uploader, artist, title]
    ["Fred again.. - Delilah (pull me out of this) [Free Download]", "fredagain", "Fred again..", "Delilah (pull me out of this)"],
    ["PREMIERE: Bicep - Glue (Original Mix)", "Mixmag", "Bicep", "Glue"],
    ["[Premiere] Four Tet – Baby feat. Ellie Goulding", "XLR8R", "Four Tet", "Baby"],
    ["Flume - Never Be Like You (feat. Kai) *FREE DOWNLOAD*", "flume", "Flume", "Never Be Like You"],
    ["Disclosure — Latch ft. Sam Smith [OUT NOW]", "Disclosure", "Disclosure", "Latch"],
    ["Kaytranada - Lite Spots (Official Audio)", "KAYTRANADA", "Kaytranada", "Lite Spots"],
    ["ODESZA - Say My Name (Feat. Zyra) | FREE DL", "ODESZA", "ODESZA", "Say My Name"],
    ["Jamie xx - Loud Places (with Romy) [Official Video]", "Jamie xx", "Jamie xx", "Loud Places"],
    ["Overmono - So U Kno (Extended Mix) // OUT NOW ON XL", "Overmono", "Overmono", "So U Kno"],
    ["Peggy Gou - (It Goes Like) Nanana [FREE DOWNLOAD]", "peggygou", "Peggy Gou", "(It Goes Like) Nanana"],
    ["Skrillex, Fred again.. & Flowdan - Rumble (prod. by Skrillex)", "Skrillex", "Skrillex, Fred again.. & Flowdan", "Rumble"],
    ["RÜFÜS DU SOL - Innerbloom (What So Not Remix) [Free DL]", "whatsonot", "RÜFÜS DU SOL", "Innerbloom (What So Not Remix)"],
    ["Bonobo - Kerala 🔥🔥 #electronic #newmusic", "Bonobo", "Bonobo", "Kerala"],
    ["Wide Awake", "Katy Perry", "Katy Perry", "Wide Awake"],
    ["Opus (Four Tet Remix) [Premiere]", "Eric Prydz Official", "Eric Prydz", "Opus (Four Tet Remix)"],
    ["Caribou - Can't Do Without You (FREE D/L) [HQ]", "caribouband", "Caribou", "Can't Do Without You"],
    ["Tame Impala - Let It Happen (Soulwax Remix) - Free Download", "soulwax", "Tame Impala", "Let It Happen (Soulwax Remix)"],
    ["A$AP Rocky featuring Skepta - Praise The Lord (Da Shine)", "asvpxrocky", "A$AP Rocky", "Praise The Lord (Da Shine)"],
  ];
  for (const [raw, up, artist, title] of cases) assert.deepEqual(L.cleanQuery(raw, up), { artist, title }, raw);
  assert.ok(cases.length >= 10);
});

test("cleanQuery: hostile or empty input never throws and is length-capped", () => {
  assert.deepEqual(L.cleanQuery("", ""), { artist: "", title: "" });
  assert.deepEqual(L.cleanQuery(null, undefined), { artist: "", title: "" });
  assert.deepEqual(L.cleanQuery("[Free Download]", "someone"), { artist: "someone", title: "" }, "nothing but noise = no title = no query");
  const big = L.cleanQuery("a".repeat(5000) + " - " + "b".repeat(5000), "c".repeat(5000));
  assert.ok(big.artist.length <= 200 && big.title.length <= 200);
  const odd = L.cleanQuery("<img src=x onerror=alert(1)> - \u0000T\u202Eitle\n", "u");
  assert.equal(/[\u0000-\u001f\u202a-\u202e]/.test(odd.artist + odd.title), false, "control and direction characters are removed");
  assert.equal(L.cleanQuery("((((((((((", "u").title.length <= 200, true);
});

test("prefs: privacy-first defaults; junk falls back per key", () => {
  assert.deepEqual(L.DEFAULT_PREFS, { on: true, onlyWhenOpen: true, mode: "synced", size: "m", align: "left", autoscroll: true, mini: false });
  assert.deepEqual(L.sanitisePrefs(undefined), L.DEFAULT_PREFS);
  assert.deepEqual(L.sanitisePrefs({ on: false, onlyWhenOpen: false, mode: "plain", size: "xl", align: "center", autoscroll: false, mini: true }),
    { on: false, onlyWhenOpen: false, mode: "plain", size: "xl", align: "center", autoscroll: false, mini: true });
  assert.deepEqual(L.sanitisePrefs({ on: "yes", mode: "<b>", size: "huge", align: "right", autoscroll: 0, mini: 1, extra: 1 }), L.DEFAULT_PREFS);
  assert.deepEqual(L.prefsFromSettings({ lyricson: false, lyricsonlyopen: false, lyricsmode: "plain", lyricssize: "l", lyricsalign: "center", lyricsautoscroll: false, lyricsmini: true }),
    { on: false, onlyWhenOpen: false, mode: "plain", size: "l", align: "center", autoscroll: false, mini: true });
  assert.deepEqual(L.prefsFromSettings({}), L.DEFAULT_PREFS, "a profile from before the lyrics options gets the defaults");
});

test("shouldFetch: nothing leaves while lyrics are off, or closed with 'only when open' (the default)", () => {
  const p = (o) => L.sanitisePrefs(o);
  assert.equal(L.shouldFetch(p({}), false), false, "default + closed: no request");
  assert.equal(L.shouldFetch(p({}), true), true, "default + open: request");
  assert.equal(L.shouldFetch(p({ on: false }), true), false, "off: never, even with the view open");
  assert.equal(L.shouldFetch(p({ on: false, onlyWhenOpen: false }), false), false);
  assert.equal(L.shouldFetch(p({ onlyWhenOpen: false }), false), true, "opted in to background fetching");
  assert.equal(L.shouldFetch(p({ mini: true }), false), false, "the mini-player line never widens what is fetched");
  assert.equal(L.shouldFetch(null, true), true);
  assert.equal(L.shouldFetch(null, false), false);
});

test("text size: four steps, up and down stop at the ends", () => {
  assert.deepEqual(L.SIZES, ["s", "m", "l", "xl"]);
  assert.equal(L.stepSize("m", 1), "l");
  assert.equal(L.stepSize("xl", 1), "xl");
  assert.equal(L.stepSize("s", -1), "s");
  assert.equal(L.stepSize("junk", -1), "s");
  for (const s of L.SIZES) assert.ok(L.SIZE_PX[s] >= 14 && L.SIZE_PX[s] <= 40);
  assert.ok(L.SIZE_PX.s < L.SIZE_PX.m && L.SIZE_PX.m < L.SIZE_PX.l && L.SIZE_PX.l < L.SIZE_PX.xl);
});

test("timing offset: 0.5 s steps, remembered per track, clamped, reset, store capped and junk-proof", () => {
  const store = L.reviveOffsets(null);
  const key = L.trackKey("https://soundcloud.com/Bicep/Glue?in=x#t=1", "Bicep", "Glue");
  assert.equal(key, "/bicep/glue");
  assert.equal(L.trackKey("", "Bicep", "Glue "), "q:bicep|glue", "no URL: the cleaned artist + title");
  assert.equal(L.trackKey("", "", ""), "");
  assert.equal(L.getOffset(store, key), 0);
  assert.equal(L.nudgeOffset(store, key, 1, 10), 0.5);
  assert.equal(L.nudgeOffset(store, key, 1, 11), 1);
  assert.equal(L.nudgeOffset(store, key, -1, 12), 0.5);
  assert.equal(L.getOffset(store, "/other/track"), 0, "another track is untouched");
  for (let i = 0; i < 100; i++) L.nudgeOffset(store, key, 1, 13);
  assert.equal(L.getOffset(store, key), L.OFFSET_MAX);
  for (let i = 0; i < 100; i++) L.nudgeOffset(store, key, -1, 14);
  assert.equal(L.getOffset(store, key), -L.OFFSET_MAX);
  assert.equal(L.resetOffset(store, key), 0);
  assert.equal(key in store.e, false, "zero is not stored");
  assert.equal(L.nudgeOffset(store, "", 1, 1), 0, "no track = nothing to remember");
  for (let i = 0; i < L.OFFSET_ENTRIES + 50; i++) L.nudgeOffset(store, "/a/t" + i, 1, 100 + i);
  assert.equal(Object.keys(store.e).length, L.OFFSET_ENTRIES);
  assert.equal(L.getOffset(store, "/a/t0"), 0, "oldest dropped first");
  const back = L.reviveOffsets(JSON.stringify(store));
  assert.equal(L.getOffset(back, "/a/t" + (L.OFFSET_ENTRIES + 49)), 0.5);
  for (const junk of ["{", "[]", "null", '{"e":5}', '{"e":{"/a/b":{"o":"x"},"/c/d":{"o":999,"at":1},"__proto__":{"o":1,"at":1}}}']) {
    const s = L.reviveOffsets(junk);
    assert.equal(typeof s.e, "object");
    for (const v of Object.values(s.e)) assert.ok(Math.abs(v.o) <= L.OFFSET_MAX && v.o % 0.5 === 0);
  }
  assert.equal(L.offsetLabel(0), "0.0 s");
  assert.equal(L.offsetLabel(1.5), "+1.5 s");
  assert.equal(L.offsetLabel(-0.5), "\u22120.5 s");
});

test("cache: replays do not re-query; capped by entries and bytes; offline is never cached; misses expire", () => {
  const c = L.reviveCache(null);
  const key = L.cacheKey("Bicep", " GLUE ");
  assert.equal(key, "bicep|glue");
  assert.equal(L.cacheGet(c, key, 1000), null);
  const ok = { status: "ok", synced: "[00:01.00] hi", plain: "hi", instrumental: false };
  assert.equal(L.cachePut(c, key, ok, 1000), true);
  assert.deepEqual(L.cacheGet(c, key, 2000), ok);
  assert.equal(L.cachePut(c, "x|offline", { status: "offline" }, 1000), false);
  assert.equal(L.cachePut(c, "x|error", { status: "error" }, 1000), false);
  assert.equal(L.cachePut(c, "", ok, 1000), false);
  assert.equal(L.cachePut(c, "x|miss", { status: "notfound" }, 1000), true);
  assert.deepEqual(L.cacheGet(c, "x|miss", 1000 + L.CACHE.missTtlMs - 1), { status: "notfound" });
  assert.equal(L.cacheGet(c, "x|miss", 1000 + L.CACHE.missTtlMs + 1), null, "a miss is asked again after a day (lyrics get added)");
  assert.equal(L.cachePut(c, "x|inst", { status: "instrumental" }, 1000), true);
  // entry cap
  for (let i = 0; i < L.CACHE.maxEntries + 20; i++) L.cachePut(c, "a|t" + i, ok, 2000 + i);
  assert.ok(Object.keys(c.e).length <= L.CACHE.maxEntries);
  assert.equal(L.cacheGet(c, key, 9e6), null, "least recently used went first");
  // byte cap: one huge text is not kept at all, many big ones stay under the total
  assert.equal(L.cachePut(c, "big|one", { status: "ok", synced: "", plain: "x".repeat(L.CACHE.maxEntryBytes + 1) }, 5000), false);
  const d = L.reviveCache(null);
  for (let i = 0; i < 40; i++) L.cachePut(d, "b|t" + i, { status: "ok", synced: "", plain: "y".repeat(L.CACHE.maxEntryBytes - 100) }, 6000 + i);
  assert.ok(L.serialiseCache(d).length <= L.CACHE.maxBytes + 4096, "total stays near the cap: " + L.serialiseCache(d).length);
  assert.ok(Object.keys(d.e).length >= 2);
  // survives a round trip; junk in storage is dropped entry by entry
  const e = L.reviveCache(L.serialiseCache(c));
  assert.deepEqual(L.cacheGet(e, "a|t" + (L.CACHE.maxEntries + 19), 9000), ok);
  for (const junk of ["{", "[]", '{"e":{"k":{"r":{"status":"ok","plain":5},"at":1},"j":{"r":{"status":"evil"},"at":1},"n":7}}']) {
    const s = L.reviveCache(junk);
    assert.equal(Object.keys(s.e).length, 0, junk);
  }
});

test("viewOf: synced or plain as preferred, with automatic fallback; honest states for everything else", () => {
  const both = { status: "ok", synced: "[00:05.00] one\n[00:10.00] two", plain: "one\ntwo" };
  const s = L.viewOf(both, "synced");
  assert.equal(s.state, "synced");
  assert.deepEqual(s.lines, [{ time: 5, text: "one" }, { time: 10, text: "two" }]);
  assert.equal(s.fellBack, false);
  const p = L.viewOf(both, "plain");
  assert.equal(p.state, "plain");
  assert.deepEqual(p.lines.map((l) => l.text), ["one", "two"]);
  const onlyPlain = L.viewOf({ status: "ok", synced: "", plain: "a\n\nb" }, "synced");
  assert.equal(onlyPlain.state, "plain");
  assert.equal(onlyPlain.fellBack, true, "wanted synced, got plain: the view says so");
  assert.deepEqual(onlyPlain.lines.map((l) => l.text), ["a", "", "b"]);
  const onlySynced = L.viewOf({ status: "ok", synced: "[00:05.00] one\n[00:10.00] two", plain: "" }, "plain");
  assert.equal(onlySynced.state, "plain");
  assert.deepEqual(onlySynced.lines.map((l) => l.text), ["one", "two"], "plain preferred, only synced exists: its text without the times");
  assert.equal(onlySynced.fellBack, false);
  const stampsOnly = L.viewOf({ status: "ok", synced: "not lrc at all", plain: "" }, "synced");
  assert.equal(stampsOnly.state, "notfound");
  assert.equal(L.viewOf({ status: "instrumental" }, "synced").state, "instrumental");
  assert.equal(L.viewOf({ status: "ok", synced: "", plain: "", instrumental: true }, "synced").state, "instrumental");
  assert.equal(L.viewOf({ status: "notfound" }, "synced").state, "notfound");
  assert.equal(L.viewOf({ status: "empty" }, "synced").state, "notfound");
  assert.equal(L.viewOf({ status: "offline" }, "synced").state, "offline");
  assert.equal(L.viewOf({ status: "error" }, "synced").state, "error");
  for (const junk of [null, undefined, 5, "x", {}, { status: "weird" }]) assert.equal(L.viewOf(junk, "synced").state, "error");
  assert.equal(L.viewOf({ status: "ok", synced: "", plain: "x\n".repeat(50000) }, "plain").lines.length <= L.MAX_LINES, true);
});

test("lineAt: the active line follows the position plus the per-track offset", () => {
  const lines = [{ time: 5, text: "a" }, { time: 10, text: "b" }, { time: 20, text: "c" }];
  assert.equal(L.lineAt(lines, 4, 0), -1);
  assert.equal(L.lineAt(lines, 5, 0), 0);
  assert.equal(L.lineAt(lines, 9.6, 0.5), 1, "+0.5 s: lyrics show earlier");
  assert.equal(L.lineAt(lines, 10.2, -0.5), 0, "-0.5 s: lyrics show later");
  assert.equal(L.lineAt(lines, 999, 0), 2);
  assert.equal(L.lineAt([], 3, 0), -1);
  assert.equal(L.lineAt(lines, NaN, 0), -1);
  assert.equal(L.seekTarget(lines[1], 0.5), 9.5, "clicking a line seeks to where it is shown");
  assert.equal(L.seekTarget(lines[0], 9), 0, "never before the start");
  assert.equal(L.seekTarget({ text: "plain" }, 0), null);
});

test("copyText: the lyric text only, capped", () => {
  assert.equal(L.copyText(L.viewOf({ status: "ok", synced: "[00:05.00] one\n[00:10.00] two", plain: "" }, "synced")), "one\ntwo");
  assert.equal(L.copyText(L.viewOf({ status: "notfound" }, "synced")), "");
  assert.ok(L.copyText({ lines: Array.from({ length: 99999 }, () => ({ text: "x".repeat(100) })) }).length <= 200000);
});

test("pageLoadable: the file is a classic script for the sandboxed shell (shim) and a CommonJS module for Node", () => {
  const src = require("node:fs").readFileSync(require.resolve("../core/lyrics"), "utf8");
  assert.match(src, /^(\/\/ SPDX-License-Identifier: [^\n]+\n)?\/\/ Loaded both by Node/, "the licence line may come first, nothing else");
  assert.doesNotMatch(src, /\brequire\((?!"\.\/lrc"\))/, "only ./lrc, which the shim also provides");
  assert.doesNotMatch(src, /innerHTML|fetch\(|XMLHttpRequest|localStorage/, "pure: no DOM, no network, no storage");
});
