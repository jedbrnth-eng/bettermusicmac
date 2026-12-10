"use strict";
// Vibe search core: the typed-vibe parser, ranking over synthetic SoundCloud search results, queue-to-length maths,
// the BPM cache, and the read-only page hook (only search responses, nothing requested).
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const v = require("../core/vibe-search");

const P = (s) => v.parseVibe(s);

test("parser: BPM forms", () => {
  assert.deepEqual(P("125bpm").bpm, { target: 125, min: 122, max: 128, tol: 3 });
  assert.deepEqual(P("dark 125 BPM").bpm, { target: 125, min: 122, max: 128, tol: 3 });
  assert.deepEqual(P("~125 BPM").bpm, { target: 125, min: 120, max: 130, tol: 5 });
  assert.deepEqual(P("~ 125bpm").bpm, { target: 125, min: 120, max: 130, tol: 5 });
  assert.deepEqual(P("around 125 bpm").bpm, { target: 125, min: 120, max: 130, tol: 5 });
  assert.deepEqual(P("around 120-128").bpm, { target: 124, min: 120, max: 128, tol: 4 });
  assert.deepEqual(P("around 120 to 128").bpm, { target: 124, min: 120, max: 128, tol: 4 });
  assert.deepEqual(P("120\u2013128 bpm").bpm, { target: 124, min: 120, max: 128, tol: 4 });
  assert.deepEqual(P("bpm 140").bpm, { target: 140, min: 137, max: 143, tol: 3 });
  assert.deepEqual(P("~174").bpm, { target: 174, min: 169, max: 179, tol: 5 });
  assert.deepEqual(P("125 +/- 2 bpm").bpm, { target: 125, min: 123, max: 127, tol: 2 });
  assert.deepEqual(P("125\u00b12 bpm").bpm, { target: 125, min: 123, max: 127, tol: 2 });
  assert.deepEqual(P("125bpm-ish").bpm.tol, 5);
});

test("parser: no BPM invented; out-of-range numbers ignored", () => {
  assert.equal(P("dark minimal").bpm, null);
  assert.equal(P("909 acid").bpm, null); // a bare number is not a tempo
  assert.equal(P("2000 bpm").bpm, null);
  assert.equal(P("30 bpm").bpm, null);
  assert.equal(P("120-128").bpm, null); // a bare range needs "around", "~" or "bpm"
});

test("parser: durations", () => {
  assert.equal(P("1 hour").durationSec, 3600);
  assert.equal(P("an hour of techno").durationSec, 3600);
  assert.equal(P("one hour").durationSec, 3600);
  assert.equal(P("2 hours").durationSec, 7200);
  assert.equal(P("1.5 hours").durationSec, 5400);
  assert.equal(P("1,5h").durationSec, 5400);
  assert.equal(P("1 and a half hours").durationSec, 5400);
  assert.equal(P("45 min").durationSec, 2700);
  assert.equal(P("45 minutes").durationSec, 2700);
  assert.equal(P("90 mins").durationSec, 5400);
  assert.equal(P("1h").durationSec, 3600);
  assert.equal(P("1h30").durationSec, 5400);
  assert.equal(P("1h 30m").durationSec, 5400);
  assert.equal(P("1 hr 15 min").durationSec, 4500);
  assert.equal(P("half an hour").durationSec, 1800);
  assert.equal(P("deep house").durationSec, null);
  assert.equal(P("minimal house").durationSec, null); // "minimal"/"house" are words, not "m"/"h" units
});

test("parser: the roadmap example and word extraction", () => {
  const p = P("dark minimal ~125 BPM 1 hour");
  assert.deepEqual(p.terms, ["dark", "minimal"]);
  assert.deepEqual(p.genres, ["minimal"]);
  assert.deepEqual(p.moods, ["dark"]);
  assert.equal(p.query, "dark minimal");
  assert.deepEqual(p.bpm, { target: 125, min: 120, max: 130, tol: 5 });
  assert.equal(p.durationSec, 3600);
  assert.equal(v.describe(p), "dark minimal \u00b7 120-130 BPM \u00b7 ~1:00:00");
  const q = P("Give me some dreamy, Melancholic deep house vibes around 120-124 for 45 min please");
  assert.deepEqual(q.terms, ["dreamy", "melancholic", "deep", "house"]);
  assert.equal(q.durationSec, 2700);
  assert.deepEqual(q.bpm, { target: 122, min: 120, max: 124, tol: 2 });
  assert.equal(P("Café  Électro").query, "cafe electro");
  assert.equal(P("").query, "");
  assert.equal(P(null).terms.length, 0);
  assert.ok(P("a ".repeat(500) + "techno").query.length <= v.LIMITS.maxQueryLen);
  assert.equal(P("w1 w2 w3 w4 w5 w6 w7 w8 w9 w10").terms.length, v.LIMITS.maxTerms);
});

test("fmtDur", () => {
  assert.equal(v.fmtDur(65), "1:05");
  assert.equal(v.fmtDur(3723), "1:02:03");
  assert.equal(v.fmtDur(-3), "0:00");
});

// ---- synthetic SoundCloud search results ----
const api = (o) => Object.assign({ kind: "track", policy: "ALLOW", tag_list: "", genre: "" }, o, {
  permalink_url: "https://soundcloud.com/" + o.u + "/" + o.t, duration: o.sec * 1000, user: { username: o.artist || o.u },
});
const RESULTS = { collection: [
  api({ u: "sunny", t: "happy-pop-hit", title: "Happy Pop Hit", genre: "Pop", sec: 200, id: 1 }), // SoundCloud's #1, wrong vibe
  api({ u: "nox", t: "dark-minimal-mix", title: "Dark Minimal Mix 2025", genre: "Minimal", sec: 3550, id: 2 }),
  api({ u: "kern", t: "tunnel", title: "Tunnel", genre: "Techno", tag_list: 'dark "minimal techno"', sec: 400, id: 3 }),
  api({ u: "kern", t: "void", title: "Void (Dark Minimal)", genre: "Techno", sec: 380, id: 4 }),
  api({ u: "gold", t: "preview-only", title: "Dark Minimal Anthem", genre: "Minimal", sec: 30, policy: "SNIP", id: 5 }),
  api({ u: "geo", t: "blocked", title: "Dark Minimal Blocked", genre: "Minimal", sec: 300, policy: "BLOCK", id: 6 }),
  api({ u: "long", t: "five-hour-set", title: "Dark minimal 5 hour set", genre: "Minimal", sec: 18000, id: 7 }),
  { kind: "user", permalink_url: "https://soundcloud.com/someone" },
  { kind: "playlist", permalink_url: "https://soundcloud.com/x/sets/y" },
] };

test("collectSearch keeps tracks in SoundCloud's order with the fields ranking needs", () => {
  const c = v.collectSearch(RESULTS);
  assert.deepEqual(c.map((x) => x.path), ["/sunny/happy-pop-hit", "/nox/dark-minimal-mix", "/kern/tunnel", "/kern/void",
    "/gold/preview-only", "/geo/blocked", "/long/five-hour-set"]);
  assert.deepEqual(c[2].tags, ["dark", "minimal techno"]);
  assert.equal(c[1].durationSec, 3550);
  assert.equal(c[4].policy, "SNIP");
  assert.deepEqual(v.collectSearch(null), []);
  assert.deepEqual(v.collectSearch({ collection: "x" }), []);
});

test("rank: vibe words + duration fit beat SoundCloud's order; blocked dropped; previews last; BPM unknown stays null", () => {
  const r = v.rank(v.collectSearch(RESULTS), P("dark minimal ~125 bpm 1 hour"), {});
  const paths = r.map((x) => x.path);
  assert.equal(paths[0], "/nox/dark-minimal-mix"); // fills the hour alone and matches both words
  assert.ok(!paths.includes("/geo/blocked"));
  assert.equal(paths[paths.length - 1], "/gold/preview-only");
  assert.ok(paths.indexOf("/sunny/happy-pop-hit") > paths.indexOf("/kern/tunnel"));
  assert.ok(paths.indexOf("/long/five-hour-set") > paths.indexOf("/kern/void")); // 5 h overshoots an hour
  for (const t of r) { assert.equal(t.bpm, null); assert.equal(t.bpmFit, null); }
  assert.equal(r[0].wholeFit, true);
});

test("rank: a cached HUD BPM lifts a matching track; half/double tempo counts; out-of-range sinks", () => {
  const c = v.collectSearch(RESULTS);
  const parsed = P("dark minimal ~125 bpm");
  const base = v.rank(c, parsed, {});
  assert.ok(base.findIndex((x) => x.path === "/kern/void") > base.findIndex((x) => x.path === "/kern/tunnel"));
  const lifted = v.rank(c, parsed, { "/kern/void": 126, "/kern/tunnel": 140 });
  const void_ = lifted.find((x) => x.path === "/kern/void");
  assert.equal(void_.bpm, 126); assert.equal(void_.bpmFit, 1);
  assert.equal(lifted.find((x) => x.path === "/kern/tunnel").bpmFit, 0);
  assert.ok(lifted.findIndex((x) => x.path === "/kern/void") < lifted.findIndex((x) => x.path === "/kern/tunnel"));
  assert.equal(v.bpmFit(63, { min: 120, max: 130 }), 0.8); // 63 x 2 = 126
  assert.equal(v.bpmFit(125, null), null);
  assert.equal(v.bpmFit(null, { min: 120, max: 130 }), null);
});

test("rank: junk in, nothing thrown", () => {
  assert.deepEqual(v.rank(null, P("x"), null), []);
  assert.deepEqual(v.rank([null, {}, 3], P("x")), []);
  assert.equal(v.rank(v.collectSearch(RESULTS), P(""), {}).length, 6);
});

const T = (id, sec, extra) => Object.assign({ path: "/a/" + id, durationSec: sec, preview: false }, extra);

test("planQueue: fills ~target within 10%, skipping tracks that overshoot, in rank order", () => {
  const ranked = [T("a", 1500), T("b", 1500), T("c", 1200), T("d", 500), T("e", 400)];
  const q = v.planQueue(ranked, 3600);
  assert.deepEqual(q.items.map((x) => x.path), ["/a/a", "/a/b", "/a/d"]); // 1500+1500=3000, +1200 would be 4200 > 3960, +500 = 3500 >= 3240
  assert.equal(q.totalSec, 3500);
  assert.equal(q.within, true);
  assert.equal(q.shortSec, 0);
});

test("planQueue: one mix that fills the target alone", () => {
  const q = v.planQueue([T("mix", 3550), T("x", 300)], 3600);
  assert.deepEqual(q.items.map((x) => x.path), ["/a/mix"]);
  assert.equal(q.within, true);
});

test("planQueue: not enough music -> says how short; previews and unknown lengths never queued", () => {
  const q = v.planQueue([T("p", 30, { preview: true }), T("z", 0), T("a", 600), T("b", 600)], 3600);
  assert.deepEqual(q.items.map((x) => x.path), ["/a/a", "/a/b"]);
  assert.equal(q.within, false);
  assert.equal(q.shortSec, 3240 - 1200);
});

test("planQueue: no target = top playable tracks (capped); empty in = empty out", () => {
  const many = Array.from({ length: 80 }, (_, i) => T("t" + i, 200));
  assert.equal(v.planQueue(many, null).items.length, v.LIMITS.maxQueue);
  const none = v.planQueue([], 3600);
  assert.equal(none.items.length, 0); assert.equal(none.within, false);
  assert.equal(v.planQueue(many, 600, { tol: 0 }).totalSec, 600);
});

test("BPM cache: only valid track paths and integer HUD tempos, capped, recency order", () => {
  const c = {};
  v.recordBpm(c, "https://soundcloud.com/Kern/Void", 126);
  v.recordBpm(c, "/kern/void", 127);
  v.recordBpm(c, "/kern/sets/x", 120);
  v.recordBpm(c, "/kern/tunnel", 125.5);
  v.recordBpm(c, "/kern/tunnel", 300);
  assert.deepEqual(c, { "/kern/void": 127 });
  assert.deepEqual(v.sanitiseBpmCache('{"/a/b": 120, "/c/d": "x", "bad": 1}'), { "/a/b": 120 });
  assert.deepEqual(v.sanitiseBpmCache("not json"), {});
  assert.deepEqual(v.sanitiseBpmCache([1, 2]), {});
  const big = {};
  for (let i = 0; i < v.LIMITS.maxBpmCache + 10; i++) v.recordBpm(big, "/u/t" + i, 120);
  assert.equal(Object.keys(big).length, v.LIMITS.maxBpmCache);
  assert.ok(!("/u/t0" in big) && "/u/t" + (v.LIMITS.maxBpmCache + 9) in big);
});

test("searchQueryOf: only api-v2 track/all search, q decoded + normalised", () => {
  assert.equal(v.searchQueryOf("https://api-v2.soundcloud.com/search?q=Dark%20Minimal&limit=20"), "dark minimal");
  assert.equal(v.searchQueryOf("https://api-v2.soundcloud.com/search/tracks?q=dark+minimal&facet=genre"), "dark minimal");
  assert.equal(v.searchQueryOf("https://api-v2.soundcloud.com/search/users?q=dark"), null);
  assert.equal(v.searchQueryOf("https://api-v2.soundcloud.com/tracks/1/comments"), null);
  assert.equal(v.searchQueryOf("https://evil.example/search?q=x"), null);
  assert.equal(v.searchQueryOf("https://api-v2.soundcloud.com/search/tracks?q=%E0%A4%A"), null);
  assert.equal(v.searchUrl("dark minimal"), "https://soundcloud.com/search/sounds?q=dark%20minimal");
});

test("search db: pages of one query merge; newest other query is the fallback; capped", () => {
  const db = v.createSearchDb();
  db.add("dark minimal", v.collectSearch(RESULTS).slice(0, 2), 1);
  const since = db.seq;
  db.add("dark minimal", v.collectSearch(RESULTS).slice(1, 4), 2);
  assert.equal(db.results("Dark Minimal").tracks.length, 4);
  assert.equal(db.results("dark minimal").exact, true);
  assert.equal(db.results("other", since).q, "dark minimal");
  assert.equal(db.results("other", db.seq), null);
  assert.deepEqual(JSON.parse(JSON.stringify(db.results("dark minimal").kinds)), ["all"]);
  db.add("dark minimal", [], 3, "tracks");
  assert.deepEqual(db.results("dark minimal").kinds, ["all", "tracks"]);
  for (let i = 0; i < 10; i++) db.add("q" + i, [], 3);
  assert.equal(db.searches.size, v.LIMITS.maxSearches);
});

test("page hook: records only search responses, passes every request through, never requests anything", async () => {
  const opened = [];
  let fetches = 0;
  class XHR {
    constructor() { this.l = {}; }
    open(m, u) { opened.push(u); this.url = u; }
    addEventListener(t, f) { this.l[t] = f; }
    fire(json) { this.responseType = ""; this.responseText = JSON.stringify(json); this.l.load && this.l.load.call(this); }
  }
  const realFetch = (u) => { fetches++; return Promise.resolve({ clone: () => ({ json: () => Promise.resolve(RESULTS) }), u }); };
  const win = { XMLHttpRequest: XHR, fetch: realFetch, Date };
  vm.createContext(win);
  vm.runInContext(v.pageLibScript(), Object.assign(win, { window: win }));
  const db = win.__tunelyVibeDb;
  assert.ok(db && win.__tunelyVibeLib);
  // XHR search -> recorded
  const x = new win.XMLHttpRequest();
  x.open("GET", "https://api-v2.soundcloud.com/search/tracks?q=dark%20minimal");
  x.fire(RESULTS);
  assert.equal(JSON.parse(JSON.stringify(db.results("dark minimal").tracks)).length, 7);
  // XHR non-search -> no listener at all
  const y = new win.XMLHttpRequest();
  y.open("GET", "https://api-v2.soundcloud.com/tracks/2/comments");
  assert.equal(y.l.load, undefined);
  // fetch search -> recorded, the page gets the original promise; exactly one network call
  const r = await win.fetch("https://api-v2.soundcloud.com/search?q=acid");
  assert.equal(r.u, "https://api-v2.soundcloud.com/search?q=acid");
  await new Promise((res) => setTimeout(res, 5));
  assert.equal(db.results("acid").tracks.length, 7);
  assert.equal(JSON.stringify(db.results("acid").kinds), '["all"]'); // vm realm: compare as JSON
  assert.equal(JSON.stringify(db.results("dark minimal").kinds), '["tracks"]');
  assert.equal(fetches, 1);
  assert.deepEqual(opened, ["https://api-v2.soundcloud.com/search/tracks?q=dark%20minimal", "https://api-v2.soundcloud.com/tracks/2/comments"]);
  // second injection is a no-op (same db)
  vm.runInContext(v.pageLibScript(), win);
  assert.equal(win.__tunelyVibeDb, db);
});

test("core has no network, eval or HTML sinks", () => {
  const src = require("node:fs").readFileSync(require.resolve("../core/vibe-search"), "utf8");
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|eval\(|new Function|XMLHttpRequest\(\)|sendBeacon/);
  assert.doesNotMatch(src.replace(/win\.fetch|const f = win\.fetch|f\.apply/g, ""), /\bfetch\(/);
});
