"use strict";
// src/main/lyrics.js with the ideas ported from BetterSoundCloud 0.9 (src/main/lyrics.ts lookUpLyrics, MIT, upstream
// commit cc4f029): the track's length goes with the lookup so a different edit's timing is never shown, several
// candidate names are tried in order, and no lookup sends more than 4 requests.
const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchLyrics, createLookups, MAX_REQUESTS } = require("../src/main/lyrics");

const res = (o, extra = {}) => ({ url: "https://lrclib.net/api/x", status: 200, text: async () => (typeof o === "string" ? o : JSON.stringify(o)), ...extra });
const miss = () => res({ statusCode: 404 }, { status: 404 });
function recorder(replies) {
  const calls = [];
  const impl = async (u, init) => { calls.push(u); const r = replies[calls.length - 1]; if (r instanceof Error) throw r; return r === undefined ? miss() : typeof r === "function" ? r(u, init) : r; };
  return { calls, impl, paths: () => calls.map((u) => { const x = new URL(u); return x.pathname.replace("/api/", "") + ":" + x.searchParams.get("artist_name") + "|" + x.searchParams.get("track_name"); }) };
}
const record = (o) => Object.assign({ id: 7, trackName: "Glue", artistName: "Bicep", duration: 269, instrumental: false, plainLyrics: "", syncedLyrics: "" }, o);

test("the track's length goes to /api/get (whole seconds) and nothing else new; without a length nothing changes", async () => {
  const r = recorder([res(record({ syncedLyrics: "[00:01.00] hi", plainLyrics: "hi" }))]);
  const out = await fetchLyrics("Bicep", "Glue", r.impl, { duration: 268.6 });
  assert.equal(r.calls[0], "https://lrclib.net/api/get?artist_name=Bicep&track_name=Glue&duration=269");
  assert.equal(out.status, "ok");
  assert.equal(out.synced, "[00:01.00] hi");
  assert.deepEqual(out.match, { artist: "Bicep", track: "Glue" }, "the record that matched, for the credit line");
  for (const bad of [-5, NaN, Infinity, "200", 1e9, null]) {
    const q = recorder([res(record({ plainLyrics: "x" }))]);
    await fetchLyrics("a", "t", q.impl, { duration: bad });
    assert.equal(new URL(q.calls[0]).searchParams.has("duration"), false, String(bad));
  }
});

test("search: timed lyrics from a different edit are shown as plain text, never mistimed", async () => {
  const hits = [record({ id: 1, duration: 330, syncedLyrics: "[00:01.00] extended", plainLyrics: "" }), record({ id: 2, duration: 281, syncedLyrics: "[00:01.00] one\n[00:02.00] two", plainLyrics: "" })];
  const out = await fetchLyrics("Bicep", "Glue", recorder([miss(), res(hits)]).impl, { duration: 269 });
  assert.equal(out.status, "ok");
  assert.equal(out.synced, "", "no timing: it belongs to a 281 s version");
  assert.equal(out.plain, "one\ntwo");
  assert.equal(out.otherEdit, true);
  const fits = await fetchLyrics("Bicep", "Glue", recorder([miss(), res([hits[0], record({ id: 3, duration: 271, syncedLyrics: "[00:01.00] right" })])]).impl, { duration: 269 });
  assert.equal(fits.synced, "[00:01.00] right", "the timed record within 5 s wins, wherever it is in the list");
  assert.equal(fits.otherEdit, undefined);
  const none = await fetchLyrics("Bicep", "Glue", recorder([miss(), res([hits[0]])]).impl, { duration: 269 });
  assert.deepEqual(none, { status: "notfound" }, "61 s longer: not this recording");
  const noLength = await fetchLyrics("Bicep", "Glue", recorder([miss(), res([record({ plainLyrics: "p", duration: 999 }), hits[0]])]).impl);
  assert.equal(noLength.synced, "[00:01.00] extended", "no length known: the first timed hit, as before");
});

test("an exact answer that does not fit the length is checked the same way", async () => {
  const r = recorder([res(record({ duration: 300, syncedLyrics: "[00:01.00] x" })), miss(), res([]), res([])]);
  const out = await fetchLyrics("Bicep", "Glue", r.impl, { duration: 200 });
  assert.deepEqual(out, { status: "notfound" });
  // an exact answer that does not say its length: LRCLIB already matched it on the length we sent, so it is used
  const quiet = await fetchLyrics("Bicep", "Glue", recorder([res(record({ duration: undefined, syncedLyrics: "[00:01.00] y" }))]).impl, { duration: 200 });
  assert.equal(quiet.synced, "[00:01.00] y");
});

test("several names: /api/get for the first two, then a search per name, never more than 4 requests", async () => {
  assert.equal(MAX_REQUESTS, 4);
  const alts = [{ artist: "Four Tet", title: "Baby feat. Ellie Goulding" }, { artist: "XLR8R", title: "Four Tet - Baby" }, { artist: "XLR8R", title: "Four Tet - Baby feat. Ellie Goulding" }];
  const r = recorder([]);
  assert.deepEqual(await fetchLyrics("Four Tet", "Baby", r.impl, { alts, duration: 200 }), { status: "notfound" });
  assert.deepEqual(r.paths(), ["get:Four Tet|Baby", "get:Four Tet|Baby feat. Ellie Goulding", "search:Four Tet|Baby", "search:Four Tet|Baby feat. Ellie Goulding"]);
  const found = recorder([miss(), miss(), res([]), res([record({ duration: 201, plainLyrics: "la" })])]);
  const out = await fetchLyrics("Four Tet", "Baby", found.impl, { alts, duration: 200 });
  assert.equal(out.plain, "la");
  assert.equal(found.calls.length, 4);
  const second = recorder([miss(), res(record({ duration: 200, syncedLyrics: "[00:01.00] b" }))]);
  assert.equal((await fetchLyrics("Four Tet", "Baby", second.impl, { alts, duration: 200 })).synced, "[00:01.00] b", "the second name's exact answer");
  assert.equal(second.calls.length, 2);
});

test("candidate names from the shell are checked again: at most 3 extra, strings only, capped, no duplicates", async () => {
  const r = recorder([]);
  const alts = [{ artist: "a", title: "T" }, { artist: "A", title: "t" }, "junk", { artist: 5, title: "x" }, { artist: "b", title: "" }, { artist: "c".repeat(900), title: "u".repeat(900) }, { artist: "d", title: "v" }, { artist: "e", title: "w" }];
  await fetchLyrics("a", "t", r.impl, { alts });
  const names = [...new Set(r.calls.map((u) => new URL(u).searchParams.get("artist_name") + "|" + new URL(u).searchParams.get("track_name")))];
  assert.ok(r.calls.length <= 4);
  assert.equal(names[0], "a|t");
  assert.ok(names.every((n) => n.length <= 401));
  assert.equal(names.includes("A|t") || names.includes("a|T"), false, "the same name in another case is not asked twice");
  assert.deepEqual(await fetchLyrics("a", "t", recorder([]).impl, { alts: "not an array" }), { status: "notfound" });
});

test("cancelled between candidates: nothing more is sent", async () => {
  const ctrl = new AbortController();
  const calls = [];
  const impl = async (u) => { calls.push(u); if (calls.length === 2) ctrl.abort(); return miss(); };
  const alts = [{ artist: "b", title: "u" }];
  assert.deepEqual(await fetchLyrics("a", "t", impl, { signal: ctrl.signal, alts }), { status: "cancelled" });
  assert.equal(calls.length, 2);
});

test("a search the listener typed (loose): the closest text even when the length is off, untimed", async () => {
  const hits = [record({ duration: 400, syncedLyrics: "[00:01.00] one", plainLyrics: "one" })];
  assert.deepEqual(await fetchLyrics("Bicep", "Glue", recorder([miss(), res(hits)]).impl, { duration: 200 }), { status: "notfound" });
  const out = await fetchLyrics("Bicep", "Glue", recorder([miss(), res(hits)]).impl, { duration: 200, loose: true });
  assert.equal(out.plain, "one");
  assert.equal(out.synced, "");
  assert.equal(out.otherEdit, true);
});

test("createLookups passes the length, names and loose flag through; cancel still stops everything", async () => {
  const calls = [];
  const L = createLookups(async (u) => { calls.push(u); return miss(); });
  await L.get("a", "t", { duration: 100, alts: [{ artist: "b", title: "u" }], loose: false, evil: 1 });
  assert.equal(new URL(calls[0]).searchParams.get("duration"), "100");
  assert.equal(calls.length, 4);
  await L.get("a", "t");
  assert.equal(calls.length, 6, "no extras: exact match + one search, as before");
});
