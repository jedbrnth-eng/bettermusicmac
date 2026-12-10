"use strict";
// src/main/lyrics.js: the only place lyrics requests are made. https://lrclib.net only, capped + encoded parameters,
// at most two requests per lookup for one name (exact match, then one search; more names: test/lyrics-match-fetch.test.js),
// and honest result states.
const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchLyrics, MAX_FIELD } = require("../src/main/lyrics");

const res = (o, extra = {}) => ({ url: "https://lrclib.net/api/x", status: 200, text: async () => (typeof o === "string" ? o : JSON.stringify(o)), ...extra });
function recorder(replies) {
  const calls = [];
  const impl = async (u, init) => { calls.push({ u, init }); const r = replies[calls.length - 1]; if (r instanceof Error) throw r; return typeof r === "function" ? r(u) : r; };
  return { calls, impl };
}

test("every request goes to https://lrclib.net with encoded, length-capped parameters and nothing else", async () => {
  const r = recorder([res({ statusCode: 404 }, { status: 404 }), res([])]);
  await fetchLyrics("A&B?=#/\\ <x>" + "a".repeat(1000), "T?x&y=1 " + "t".repeat(1000), r.impl);
  assert.equal(r.calls.length, 2);
  for (const c of r.calls) {
    const u = new URL(c.u);
    assert.equal(u.protocol, "https:");
    assert.equal(u.host, "lrclib.net");
    assert.ok(["/api/get", "/api/search"].includes(u.pathname), u.pathname);
    assert.deepEqual([...u.searchParams.keys()].sort(), ["artist_name", "track_name"]);
    assert.ok(u.searchParams.get("artist_name").length <= MAX_FIELD && u.searchParams.get("track_name").length <= MAX_FIELD);
    assert.ok(u.searchParams.get("artist_name").startsWith("A&B?=#/\\ <x>"), "special characters arrive intact because they are encoded");
    assert.equal(/[<>\s\\]/.test(c.u), false, "nothing unencoded in the URL: " + c.u.slice(0, 80));
    assert.equal(c.init.method === undefined || c.init.method === "GET", true);
    assert.equal(c.init.body, undefined);
    assert.deepEqual(Object.keys(c.init.headers).sort(), ["Accept", "Lrclib-Client"].sort(), "no cookies, no identifiers beyond the app name");
    assert.equal(c.init.redirect, "error", "a redirect off lrclib.net is refused, not followed");
    assert.equal(c.init.credentials, "omit");
  }
  assert.equal(MAX_FIELD, 200);
});

test("exact match found: one request; synced + plain + instrumental flag come back as plain data", async () => {
  const r = recorder([res({ syncedLyrics: "[00:01.00] hi", plainLyrics: "hi", instrumental: false, id: 5, name: "x" })]);
  assert.deepEqual(await fetchLyrics("a", "t", r.impl), { status: "ok", synced: "[00:01.00] hi", plain: "hi", instrumental: false });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].u, "https://lrclib.net/api/get?artist_name=a&track_name=t");
});

test("no exact match: one search, best hit wins (synced before plain); still nothing = notfound", async () => {
  const hits = [
    { trackName: "t", artistName: "a", plainLyrics: "plain only", syncedLyrics: null },
    { trackName: "t", artistName: "a", plainLyrics: "p", syncedLyrics: "[00:02.00] s" },
  ];
  const r = recorder([res({ statusCode: 404 }, { status: 404 }), res(hits)]);
  assert.deepEqual(await fetchLyrics("a", "t", r.impl), { status: "ok", synced: "[00:02.00] s", plain: "p", instrumental: false, match: { artist: "a", track: "t" } });
  assert.equal(r.calls[1].u, "https://lrclib.net/api/search?artist_name=a&track_name=t");
  const none = recorder([res({ statusCode: 404 }, { status: 404 }), res([])]);
  assert.deepEqual(await fetchLyrics("a", "t", none.impl), { status: "notfound" });
  assert.equal(none.calls.length, 2, "never more than two requests per lookup");
  const junk = recorder([res("<html>404</html>", { status: 404 }), res({ not: "an array" })]);
  assert.deepEqual(await fetchLyrics("a", "t", junk.impl), { status: "notfound" });
  const many = recorder([res({}, { status: 404 }), res(Array.from({ length: 500 }, () => ({ plainLyrics: 7 })))]);
  assert.deepEqual(await fetchLyrics("a", "t", many.impl), { status: "notfound" }, "wrong types are not lyrics");
});

test("instrumental is its own state", async () => {
  assert.deepEqual(await fetchLyrics("a", "t", recorder([res({ instrumental: true, syncedLyrics: null, plainLyrics: null })]).impl), { status: "instrumental" });
  assert.deepEqual(await fetchLyrics("a", "t", recorder([res({}, { status: 404 }), res([{ instrumental: true }])]).impl), { status: "instrumental" });
});

test("offline, timeouts, rate limits and server errors are not 'no lyrics found'", async () => {
  assert.deepEqual(await fetchLyrics("a", "t", recorder([new Error("net")]).impl), { status: "offline" });
  assert.deepEqual(await fetchLyrics("a", "t", recorder([res({}, { status: 404 }), new Error("net")]).impl), { status: "offline" });
  assert.deepEqual(await fetchLyrics("a", "t", recorder([res("busy", { status: 429 })]).impl), { status: "error" });
  assert.deepEqual(await fetchLyrics("a", "t", recorder([res("oops", { status: 503 })]).impl), { status: "error" });
  assert.deepEqual(await fetchLyrics("a", "t", recorder([{ url: "https://lrclib.net/api/get", status: 200, text: async () => { throw new Error("cut"); } }]).impl), { status: "offline" });
});

test("no title = no request; a response from another host or an oversized body is dropped", async () => {
  const r = recorder([]);
  assert.deepEqual(await fetchLyrics("a", "   ", r.impl), { status: "empty" });
  assert.deepEqual(await fetchLyrics("a", null, r.impl), { status: "empty" });
  assert.equal(r.calls.length, 0);
  const evil = recorder([{ url: "https://evil.example/", status: 200, text: async () => JSON.stringify({ plainLyrics: "x" }) }]);
  assert.deepEqual(await fetchLyrics("a", "t", evil.impl), { status: "error" });
  assert.equal(evil.calls.length, 1, "no second request after a foreign response");
  const big = recorder([res(JSON.stringify({ plainLyrics: "x".repeat(600 * 1024) }))]);
  assert.deepEqual(await fetchLyrics("a", "t", big.impl), { status: "error" });
});

test("lyric text is returned as inert strings (markup untouched, never interpreted here), capped", async () => {
  const payload = '<img src=x onerror="alert(1)">';
  const out = await fetchLyrics("a", "t", recorder([res({ syncedLyrics: "[00:01.00] " + payload, plainLyrics: payload })]).impl);
  assert.equal(out.plain, payload);
  assert.equal(typeof out.synced, "string");
  const long = await fetchLyrics("a", "t", recorder([res({ plainLyrics: "y".repeat(300000) })]).impl);
  assert.ok(long.plain.length <= 200000);
});

// ---- a lookup that is no longer wanted sends nothing more ---------------------------------------------------------

test("cancelled between the exact match and the search: the search request is never made", async () => {
  const ctrl = new AbortController();
  const calls = [];
  const impl = async (u) => { calls.push(u); ctrl.abort(); return res({ statusCode: 404 }, { status: 404 }); }; // the user closes lyrics while /api/get is pending
  assert.deepEqual(await fetchLyrics("a", "t", impl, { signal: ctrl.signal }), { status: "cancelled" });
  assert.equal(calls.length, 1, calls.join(" "));
  // already cancelled before it starts: nothing at all
  const none = recorder([res({})]);
  assert.deepEqual(await fetchLyrics("a", "t", none.impl, { signal: ctrl.signal }), { status: "cancelled" });
  assert.equal(none.calls.length, 0);
});

test("the request itself carries the cancel signal, so an in-flight one is aborted too", async () => {
  const ctrl = new AbortController();
  let seen;
  const impl = (u, init) => new Promise((_ok, fail) => { seen = init.signal; init.signal.addEventListener("abort", () => fail(new Error("aborted"))); });
  const p = fetchLyrics("a", "t", impl, { signal: ctrl.signal });
  await new Promise((r) => setImmediate(r));
  assert.equal(seen.aborted, false);
  ctrl.abort();
  assert.deepEqual(await p, { status: "cancelled" }, "cancelled, not 'offline'");
  assert.equal(seen.aborted, true);
});

test("createLookups: cancel() stops the running lookup; a new get() replaces the old one; without cancel it is unchanged", async () => {
  const { createLookups } = require("../src/main/lyrics");
  const calls = [], waiting = [];
  const impl = (u) => { calls.push(new URL(u).pathname + "?" + new URL(u).searchParams.get("track_name")); return new Promise((ok) => waiting.push(ok)); };
  const miss = () => res({ statusCode: 404 }, { status: 404 });
  const tickle = () => new Promise((r) => setImmediate(r));
  const L = createLookups(impl);
  const first = L.get("a", "one");
  await tickle();
  L.cancel();
  waiting.shift()(miss());
  assert.deepEqual(await first, { status: "cancelled" });
  assert.deepEqual(calls, ["/api/get?one"], "no /api/search after cancel()");
  const second = L.get("a", "two");
  await tickle();
  const third = L.get("a", "three"); // a newer track replaces the lookup
  await tickle();
  waiting.shift()(miss());
  assert.deepEqual(await second, { status: "cancelled" });
  waiting.shift()(miss());
  await tickle();
  waiting.shift()(res([]));
  assert.deepEqual(await third, { status: "notfound" });
  assert.deepEqual(calls, ["/api/get?one", "/api/get?two", "/api/get?three", "/api/search?three"]);
  L.cancel(); // nothing running: harmless
});

test("cancelled while the reply body is still arriving: the result is 'cancelled', never the lyrics and never 'offline'", async () => {
  for (const bodyFails of [false, true]) {
    const ctrl = new AbortController();
    const impl = async () => ({ url: "https://lrclib.net/api/get", status: 200, text: async () => { ctrl.abort(); if (bodyFails) throw new Error("aborted"); return JSON.stringify({ plainLyrics: "la" }); } });
    assert.deepEqual(await fetchLyrics("a", "t", impl, { signal: ctrl.signal }), { status: "cancelled" }, "bodyFails=" + bodyFails);
  }
});
