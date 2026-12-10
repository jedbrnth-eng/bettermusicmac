// Crowd Pulse core (core/crowd-pulse.js): pure binning / smoothing / peak picking / labelling over the timed
// comments SoundCloud's own page already loaded, plus the read-only api-v2 comment collector. Synthetic data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../core/crowd-pulse");

const MIN = 60000;
const c = (t, body = "nice", id) => ({ id: id == null ? Math.round(t * 7 + body.length) : id, t, body });
let nextId = 1;
const many = (t, n, body = "nice", spreadMs = 4000) => Array.from({ length: n }, (_, i) => ({ id: nextId++, t: t + (i % 9) * (spreadMs / 9), body }));

test("empty / no duration: nothing to draw, no peaks, never throws", () => {
  for (const [list, dur] of [[[], 180000], [null, 180000], [undefined, 0], [[c(1000)], 0], [[c(1000)], NaN], [[c(1000)], -5]]) {
    const r = P.analyse(list, dur);
    assert.equal(r.peaks.length, 0);
    assert.equal(r.used, list && dur > 0 ? r.used : 0);
    assert.ok(Array.isArray(r.bins));
    assert.ok(r.bins.every((v) => v === 0), "an empty track draws an empty (flat) ribbon");
  }
});

test("one comment: ribbon shows it, but one person is not a peak", () => {
  const r = P.analyse([c(60000, "TUNE")], 180000);
  assert.equal(r.used, 1);
  assert.ok(r.bins.some((v) => v > 0));
  assert.equal(Math.max(...r.bins), 1, "normalised to 0..1");
  assert.equal(r.peaks.length, 0, `a peak needs at least ${P.LIMITS.minPeakComments} comments`);
});

test("all comments at one second: one peak, at that second", () => {
  const list = Array.from({ length: 40 }, (_, i) => c(95000, "🔥", i + 1));
  const r = P.analyse(list, 4 * MIN);
  assert.equal(r.peaks.length, 1);
  assert.equal(r.peaks[0].t, 95000);
  assert.equal(r.peaks[0].count, 40);
  assert.equal(r.peaks[0].kind, "drop");
  assert.equal(r.peaks[0].label, "DROP");
});

test("dense mix: top 3 peaks by size, min separation, returned in time order with labels", () => {
  nextId = 1;
  const list = [
    ...many(10 * MIN, 30, "TUNE!!!"),
    ...many(10 * MIN + 20000, 25, "🔥🔥"), // same moment as the 10 min peak: must not become a second peak
    ...many(25 * MIN, 22, "ID?"),
    ...many(40 * MIN, 18, "this is amazing"),
    ...many(50 * MIN, 6, "drop"), // 4th biggest: not in the top 3
  ];
  for (let i = 0; i < 60; i++) list.push({ id: nextId++, t: (i * 61000) % (55 * MIN), body: "love it" }); // background chatter
  const r = P.analyse(list, 55 * MIN);
  assert.equal(r.peaks.length, 3);
  const ts = r.peaks.map((p) => p.t);
  assert.deepEqual(ts, ts.slice().sort((a, b) => a - b), "time order");
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= P.minSeparationMs(55 * MIN), "min separation");
  const near = (t, want) => Math.abs(t - want) < 45000;
  assert.ok(near(ts[0], 10 * MIN) && near(ts[1], 25 * MIN) && near(ts[2], 40 * MIN), JSON.stringify(ts));
  assert.equal(r.peaks[0].label, "DROP");
  assert.equal(r.peaks[1].kind, "id");
  assert.match(r.peaks[1].label, /^ID\? \u00d7\d+$/);
  assert.equal(r.peaks[2].kind, "hype");
  assert.equal(r.peaks[2].label, "HYPE");
  assert.ok(r.peaks[0].score >= r.peaks[2].score);
  assert.ok(r.peaks.every((p) => p.t >= 0 && p.t <= 55 * MIN));
});

test("peak time lands at the start of the reaction (people type after the moment)", () => {
  nextId = 1;
  const list = many(120000, 30, "drop", 9000); // 120 s .. 129 s
  const r = P.analyse(list, 5 * MIN);
  assert.equal(r.peaks.length, 1);
  assert.ok(r.peaks[0].t >= 120000 && r.peaks[0].t <= 123000, String(r.peaks[0].t));
});

test("intro pile-up (people comment the moment they press play) is drawn but never a peak, and does not wash out the scale", () => {
  // measured on a real 46 min Boiler Room mix: 17 of 202 loaded comments sit in the first 10 s
  nextId = 1;
  const list = [...many(500, 25, "first!", 6000), ...many(3 * MIN, 12, "drop"), ...many(9 * MIN, 1, "x")];
  const r = P.analyse(list, 10 * MIN);
  assert.ok(r.peaks.every((p) => p.t >= P.LIMITS.introMs), JSON.stringify(r.peaks));
  assert.equal(r.peaks[0].label, "DROP");
  const at3 = r.bins[Math.floor((3 * MIN + 2000) / r.binMs)];
  assert.equal(Math.max(...r.bins.slice(Math.ceil(P.LIMITS.introMs / r.binMs))), 1, "scale set by the body of the track");
  assert.ok(at3 > 0.8, String(at3));
  assert.equal(r.bins[0], 1, "the intro is still drawn (clamped)");
});

test("very long 2 h mix: bins capped, all three peaks found, fast enough", () => {
  nextId = 1;
  const dur = 120 * MIN;
  const list = [...many(15 * MIN, 40, "tune"), ...many(70 * MIN, 30, "track id?"), ...many(110 * MIN, 20, "wow")];
  for (let i = 0; i < 4000; i++) list.push({ id: nextId++, t: (i * 1777) % dur, body: "x" });
  const t0 = Date.now();
  const r = P.analyse(list, dur);
  assert.ok(Date.now() - t0 < 200, "analyse a 2 h mix with 4k comments in < 200 ms");
  assert.ok(r.bins.length <= P.LIMITS.maxBins && r.bins.length >= 50, String(r.bins.length));
  assert.equal(r.binMs * r.bins.length >= dur, true);
  assert.equal(r.peaks.length, 3);
  assert.deepEqual(r.peaks.map((p) => p.kind), ["drop", "id", "hype"]);
});

test("bad timestamps are dropped: negative, NaN, strings, Infinity, beyond the duration, duplicates by id", () => {
  const list = [c(-1, "a", 1), c(NaN, "b", 2), { id: 3, t: "1000", body: "c" }, c(Infinity, "d", 4), c(200001, "e", 5),
    null, 7, { id: 8 }, c(5000, "ok", 9), c(5000, "dupe", 9), c(200000, "last ms ok", 10)];
  const s = P.sanitizeComments(list, 200000);
  assert.deepEqual(s.map((x) => x.id), [9, 10]);
  const r = P.analyse(list, 200000);
  assert.equal(r.used, 2);
  assert.equal(r.ignored, 9);
});

test("unicode / emoji / hostile bodies: classified, never echoed back as labels", () => {
  assert.equal(P.classifyComment("🔥🔥🔥"), "drop");
  assert.equal(P.classifyComment("TUUUNE"), "drop");
  assert.equal(P.classifyComment("what a tune"), "drop");
  assert.equal(P.classifyComment("ID?"), "id");
  assert.equal(P.classifyComment("track id pls"), "id");
  assert.equal(P.classifyComment("Tune ID??"), "id", "an ID request wins over 'tune'");
  assert.equal(P.classifyComment("what's this track"), "id");
  assert.equal(P.classifyComment("idea"), "", "'id' inside a word is not an ID request");
  assert.equal(P.classifyComment("Ça c'est beau 🎶"), "");
  assert.equal(P.classifyComment(null), "");
  assert.equal(P.classifyComment({ toString() { throw new Error("x"); } }), "");
  const evil = Array.from({ length: 10 }, (_, i) => c(30000, "<img src=x onerror=alert(1)> @someone https://evil.example", i + 1));
  const r = P.analyse(evil, 60000);
  assert.equal(r.peaks.length, 1);
  assert.equal(r.peaks[0].label, "HYPE");
  assert.ok(!JSON.stringify(r).includes("evil") && !JSON.stringify(r).includes("<img"), "analysis output carries no comment text");
});

test("bodies are read for the keyword match only (no text kept); huge inputs are capped", () => {
  const s = P.sanitizeComments([c(1000, "x".repeat(5000), 1), c(2000, "TUNE 🔥", 2)], 10000);
  assert.equal("body" in s[0], false, "no comment text in the analysis input");
  assert.deepEqual(s.map((x) => x.k), ["", "drop"]);
  const big = Array.from({ length: P.LIMITS.maxComments + 500 }, (_, i) => c(i % 9000, "a", i + 1));
  assert.equal(P.sanitizeComments(big, 10000).length, P.LIMITS.maxComments);
});

test("labelPeak: ID wins with enough asks; count shown; DROP vs HYPE", () => {
  assert.deepEqual(P.labelPeak(["ID?", "id?", "track id", "nice", "🔥"]), { kind: "id", label: "ID? \u00d73" });
  assert.deepEqual(P.labelPeak(["🔥", "tune", "drop!!", "nice", "id?"]), { kind: "drop", label: "DROP" });
  assert.deepEqual(P.labelPeak(["nice", "wow", "love", "id?"]), { kind: "hype", label: "HYPE" });
  assert.deepEqual(P.labelPeak([]), { kind: "hype", label: "HYPE" });
});

test("smooth and normalise: pure, same length, 0..1", () => {
  const a = [0, 0, 10, 0, 0];
  const s = P.smooth(a, 1);
  assert.equal(s.length, 5);
  assert.deepEqual(a, [0, 0, 10, 0, 0], "input untouched");
  assert.ok(s[2] > s[1] && s[1] > 0 && s[0] === 0);
  assert.deepEqual(P.normalise([0, 2, 4]), [0, 0.5, 1]);
  assert.deepEqual(P.normalise([0, 0]), [0, 0]);
});

test("collectComments: only api-v2 comment objects with a numeric track id; bounded per track and in total", () => {
  const db = P.createDb();
  P.collectComments({ collection: [
    { kind: "comment", id: 1, track_id: 77, timestamp: 1000, body: "a", user: { username: "x" } },
    { kind: "comment", id: 2, track_id: 77, timestamp: 2000, body: "b" },
    { kind: "comment", id: 2, track_id: 77, timestamp: 2000, body: "b" },
    { kind: "comment", id: 3, track_id: "77; drop", timestamp: 1, body: "bad id" },
    { kind: "track", id: 77 },
  ], next_href: "x" }, db);
  assert.equal(db.byTrack.get(77).size, 2);
  assert.equal(db.byTrack.size, 1);
  const list = P.commentsFor(db, 77);
  assert.deepEqual(list.map((x) => [x.id, x.t, x.k]), [[1, 1000, ""], [2, 2000, ""]]);
  assert.equal("user" in list[0], false, "no user data kept");
  assert.equal("body" in list[0] || "text" in list[0], false, "no comment text kept (bubbles off)");
  assert.deepEqual(P.commentsFor(db, 5), []);
  for (let t = 1; t <= P.LIMITS.maxTracks + 5; t++) P.collectComments({ collection: [{ kind: "comment", id: t, track_id: 1000 + t, timestamp: 1, body: "" }] }, db);
  assert.ok(db.byTrack.size <= P.LIMITS.maxTracks);
  assert.doesNotThrow(() => P.collectComments("garbage", db));
  assert.doesNotThrow(() => P.collectComments({ collection: [{ kind: "comment", get id() { throw new Error("x"); } }] }, db));
});

test("isCommentsUrl: only SoundCloud's own api-v2 track comments endpoint", () => {
  assert.ok(P.isCommentsUrl("https://api-v2.soundcloud.com/tracks/118680721/comments?threaded=0&limit=200&offset=0"));
  assert.ok(P.isCommentsUrl("https://api-v2.soundcloud.com/tracks/soundcloud:tracks:1/comments?x"));
  assert.ok(!P.isCommentsUrl("https://api-v2.soundcloud.com/tracks/1/likers"));
  assert.ok(!P.isCommentsUrl("https://evil.example/api-v2.soundcloud.com/tracks/1/comments"));
  assert.ok(!P.isCommentsUrl(null));
});

test("installHook: read-only (requests pass through), parses only comment responses, does nothing while off", async () => {
  const sent = [];
  function XHR() { this._l = {}; }
  XHR.prototype.open = function (m, u) { sent.push(["open", m, u]); this.url = u; };
  XHR.prototype.addEventListener = function (t, fn) { (this._l[t] = this._l[t] || []).push(fn); };
  const body = { collection: [{ kind: "comment", id: 9, track_id: 5, timestamp: 4000, body: "🔥" }] };
  const fetch = (input) => Promise.resolve({ clone: () => ({ json: () => Promise.resolve(body) }), url: String(input) });
  const win = { XMLHttpRequest: XHR, fetch, __tunelyPulseOn: true };
  const db = P.installHook(win);
  assert.equal(P.installHook(win), db, "once per document");
  const x = new win.XMLHttpRequest();
  x.open("GET", "https://api-v2.soundcloud.com/tracks/5/comments?limit=200");
  assert.deepEqual(sent[0], ["open", "GET", "https://api-v2.soundcloud.com/tracks/5/comments?limit=200"]);
  x.responseType = ""; x.responseText = JSON.stringify(body);
  x._l.load[0].call(x);
  assert.equal(P.commentsFor(db, 5).length, 1);
  const y = new win.XMLHttpRequest();
  y.open("GET", "https://api-v2.soundcloud.com/users/5");
  assert.equal(y._l.load, undefined, "other endpoints are not even listened to");
  // Crowd Pulse for creators: the page's own /me response gives the signed-in user's id (and nothing else is kept)
  const me = new win.XMLHttpRequest();
  me.open("GET", "https://api-v2.soundcloud.com/me?client_id=x");
  me.responseType = "json"; me.response = { kind: "user", id: 4242, username: "jed", email: "secret@example.com" };
  me._l.load[0].call(me);
  assert.equal(db.meId, 4242);
  assert.ok(!JSON.stringify([...db.byTrack.values()].map((m) => [...m.values()])).includes("secret"));
  const meMe = new win.XMLHttpRequest();
  meMe.open("GET", "https://api-v2.soundcloud.com/me/play-history");
  assert.equal(meMe._l.load, undefined, "/me/... sub-resources are not the user");
  win.__tunelyPulseOn = false;
  const z = new win.XMLHttpRequest();
  z.open("GET", "https://api-v2.soundcloud.com/tracks/6/comments");
  assert.equal(z._l.load, undefined, "off: no work");
  win.__tunelyPulseOn = true;
  const r = await win.fetch("https://api-v2.soundcloud.com/tracks/7/comments?x");
  assert.ok(r && r.clone, "fetch result passed through untouched");
  await new Promise((res) => setTimeout(res, 5));
  assert.equal(db.version >= 2, true);
});

test("pageLibScript: self-contained factory that runs in a bare context", () => {
  const vm = require("node:vm");
  const ctx = { JSON, Math, Number, String, Array, Map, Set, Object, Date };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(P.pageLibScript(), ctx);
  assert.equal(typeof ctx.__tunelyPulseLib.analyse, "function");
  assert.equal(ctx.__tunelyPulseLib.analyse([], 1000).peaks.length, 0);
});
