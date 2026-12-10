// Crowd Pulse for creators (core/creator-pulse.js): uploader match (missing data = off), "ID?" request clustering and
// the summary card data. Synthetic comments only; comment text never reaches the output.
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../core/creator-pulse");
const P = require("../core/crowd-pulse");

const MIN = 60000;
let nid = 1;
const idc = (t, n, spread = 3000) => Array.from({ length: n }, (_, i) => ({ id: nid++, t: t + Math.round((i * spread) / Math.max(1, n)), k: "id" }));
const hype = (t, n, k = "drop") => Array.from({ length: n }, (_, i) => ({ id: nid++, t: t + i * 25, k }));

test("uploader match: equal positive ids only; any missing / junk value = off", () => {
  assert.equal(C.isOwnTrack(4242, 4242), true);
  assert.equal(C.isOwnTrack(4242, 4243), false);
  for (const [a, b] of [[null, 4242], [4242, null], [undefined, undefined], [0, 0], [-1, -1], [NaN, NaN], ["4242", 4242],
    [4242, "4242"], [1.5, 1.5], [Infinity, Infinity], [{}, {}], [Number.MAX_SAFE_INTEGER + 2, Number.MAX_SAFE_INTEGER + 2]]) {
    assert.equal(C.isOwnTrack(a, b), false, JSON.stringify([a, b]));
  }
});

test("uploaderIdOf: from a Cleaner record or an api-v2 track; nothing usable = 0", () => {
  assert.equal(C.uploaderIdOf({ userId: 77 }), 77);
  assert.equal(C.uploaderIdOf({ user_id: 78 }), 78);
  assert.equal(C.uploaderIdOf({ user: { id: 79 } }), 79);
  for (const t of [null, undefined, {}, { userId: "77" }, { userId: -3 }, { user: null }, { user: { id: "x" } }, 5, "s"]) {
    assert.equal(C.uploaderIdOf(t), 0, JSON.stringify(t));
  }
});

test("creatorFor: on only when page track uploader == signed-in user; signed out / unknown = null", () => {
  const info = { id: 1, durationMs: 10 * MIN, uploaderId: 500 };
  assert.ok(C.creatorFor(info, 500, []));
  assert.equal(C.creatorFor(info, 501, []), null, "someone else's track");
  assert.equal(C.creatorFor(info, 0, []), null, "signed out");
  assert.equal(C.creatorFor(info, undefined, []), null);
  assert.equal(C.creatorFor(Object.assign({}, info, { uploaderId: 0 }), 500, []), null, "uploader unknown");
  assert.equal(C.creatorFor(null, 500, []), null);
  assert.equal(C.creatorFor({ id: 1, durationMs: 0, uploaderId: 500 }, 500, []), null, "no duration");
});

test("ID clustering: nearby requests merge, far ones split, counts + time order of requests", () => {
  nid = 1;
  const list = [...idc(5 * MIN, 9), ...idc(5 * MIN + 12000, 3), ...idc(22 * MIN, 14), ...idc(40 * MIN, 1), ...hype(10 * MIN, 30)];
  const cl = C.idClusters(list, 60 * MIN);
  assert.deepEqual(cl.map((c) => c.count), [14, 12, 1], "biggest first; the 12 s neighbour joined the 5 min group");
  assert.ok(Math.abs(cl[0].t - 22 * MIN) < 5000);
  assert.ok(Math.abs(cl[1].t - 5 * MIN) < 5000);
  assert.ok(cl[1].from <= cl[1].t && cl[1].t <= cl[1].to);
  assert.equal(cl[2].t, 40 * MIN);
  assert.equal(C.idTotal(list), 27, "only id-kind comments are requests");
});

test("ID clustering: a steady trickle does not chain into one endless cluster", () => {
  nid = 1;
  const list = Array.from({ length: 40 }, (_, i) => ({ id: nid++, t: i * 15000, k: "id" })); // every 15 s for 10 min
  const cl = C.idClusters(list, 12 * MIN);
  assert.ok(cl.length >= 3, String(cl.length));
  for (const c of cl) assert.ok(c.to - c.from <= C.LIMITS.maxSpanMs, JSON.stringify(c));
  assert.ok(cl.reduce((s, c) => s + c.count, 0) <= 40);
});

test("ID clustering: kinds come from bodies when not pre-classified; junk ignored; capped; no text kept", () => {
  nid = 1;
  const list = [
    { id: 1, t: 60000, body: "ID?" }, { id: 2, t: 61000, body: "track id pls" }, { id: 3, t: 62000, body: "tune!!" },
    { id: 4, t: -5, k: "id" }, { id: 5, t: 99 * MIN, k: "id" }, null, 7, { id: 6, t: NaN, k: "id" }, { id: 1, t: 60000, k: "id" },
  ];
  const cl = C.idClusters(list, 10 * MIN);
  assert.equal(cl.length, 1);
  assert.equal(cl[0].count, 2);
  assert.ok(!JSON.stringify(cl).includes("pls"));
  const lots = [];
  for (let i = 0; i < 30; i++) lots.push(...idc(i * 2 * MIN, 1 + (i % 4)));
  assert.equal(C.idClusters(lots, 61 * MIN).length, C.LIMITS.maxClusters);
});

test("summary: 'Most reactions at 12:34 · 23 ID requests' from the top peak; quiet tracks say so", () => {
  nid = 1;
  const list = [...hype(12 * MIN + 34000, 40), ...hype(30 * MIN, 12, ""), ...idc(20 * MIN, 23)];
  const dur = 46 * MIN;
  const v = C.creatorFor({ id: 1, durationMs: dur, uploaderId: 9 }, 9, list, P.analyse(list, dur));
  assert.equal(v.summary, "Most reactions at 12:34 \u00b7 23 ID requests");
  assert.equal(v.idRequests, 23);
  assert.equal(v.clusters[0].count, 23);
  assert.ok(v.reactions.length >= 2 && v.reactions.every((r) => typeof r.label === "string" && r.count > 0));
  assert.ok(v.reactions.every((r) => r.label === "Peak" || /^ID\? \u00d7\d+$/.test(r.label)), "neutral labels: " + v.reactions.map((r) => r.label).join("|"));
  const idPeak = C.creatorFor({ id: 1, durationMs: dur, uploaderId: 9 }, 9, [], { peaks: [{ t: 1000, count: 5, kind: "id", label: "ID? \u00d75" }, { t: 90000, count: 4, kind: "drop", label: "DROP" }, { t: 190000, count: 4 }] });
  assert.deepEqual(idPeak.reactions.map((r) => r.label), ["ID? \u00d75", "Peak", "Peak"]);
  assert.equal(v.dropOff, null, "drop-off is not available without the API: never faked");
  assert.match(C.DROP_OFF_NOTE, /not available/i);
  const one = C.creatorFor({ id: 1, durationMs: dur, uploaderId: 9 }, 9, idc(60000, 1), P.analyse(idc(60000, 1), dur));
  assert.match(one.summary, /1 ID request$/);
  const none = C.creatorFor({ id: 1, durationMs: dur, uploaderId: 9 }, 9, [], P.analyse([], dur));
  assert.equal(none.summary, "No comments loaded yet");
  assert.equal(none.idRequests, 0);
});

test("'Most reactions' = the peak with the most comments, not the sharpest one (live: 20-comment peak lost to an 11)", () => {
  const analysis = { binMs: 17000, used: 41, peaks: [
    { t: 17 * MIN + 37000, score: 0.8, count: 20, kind: "hype", label: "HYPE" },
    { t: 26 * MIN + 9000, score: 1, count: 11, kind: "hype", label: "HYPE" },
    { t: 40 * MIN + 18000, score: 0.7, count: 10, kind: "hype", label: "HYPE" }] };
  assert.equal(C.topMoment([], 87 * MIN, analysis), 17 * MIN + 37000);
  const tie = { binMs: 17000, used: 8, peaks: [{ t: 60000, score: 0.5, count: 4 }, { t: 120000, score: 0.9, count: 4 }] };
  assert.equal(C.topMoment([], 10 * MIN, tie), 120000, "equal counts: the denser one");
});

test("summary without a peak falls back to the busiest bin; hours format", () => {
  nid = 1;
  const list = [{ id: 1, t: 61 * MIN + 5000, k: "" }, { id: 2, t: 61 * MIN + 6000, k: "" }];
  const dur = 2 * 60 * MIN;
  const v = C.creatorFor({ id: 1, durationMs: dur, uploaderId: 9 }, 9, list, P.analyse(list, dur));
  assert.match(v.summary, /^Most reactions at 1:0[01]:\d\d \u00b7 0 ID requests$/);
});

test("clock + page lib script runs in a bare context and exposes the same functions", () => {
  assert.equal(C.clock(754000), "12:34");
  assert.equal(C.clock(3723000), "1:02:03");
  const vm = require("node:vm");
  const ctx = {}; ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(C.pageLibScript(), ctx);
  assert.equal(typeof ctx.__tunelyCreatorLib.creatorFor, "function");
  assert.equal(ctx.__tunelyCreatorLib.isOwnTrack(3, 3), true);
});

test("crowd-pulse hook: current user id from the page's own /me response or hydration; nothing else counts", () => {
  assert.equal(P.meIdFrom({ kind: "user", id: 123, username: "jed" }), 123);
  for (const j of [null, {}, { kind: "track", id: 5 }, { kind: "user", id: "5" }, { kind: "user", id: -1 }, []]) assert.equal(P.meIdFrom(j), 0);
  assert.equal(P.isMeUrl("https://api-v2.soundcloud.com/me?client_id=x"), true);
  assert.equal(P.isMeUrl("https://api-v2.soundcloud.com/me"), true);
  assert.equal(P.isMeUrl("https://api-v2.soundcloud.com/me/play-history"), false);
  assert.equal(P.isMeUrl("https://api-v2.soundcloud.com/users/5"), false);
  assert.equal(P.meIdFromHydration([{ hydratable: "anonymousId", data: "x" }, { hydratable: "meUser", data: { kind: "user", id: 77 } }]), 77);
  assert.equal(P.meIdFromHydration([{ hydratable: "user", data: { kind: "user", id: 66 } }]), 0, "a profile page's user is not me");
  assert.equal(P.meIdFromHydration(null), 0);
});
