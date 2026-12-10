const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { buildApiSig, validateTrackPayload, createTracker } = require("../core/lastfm");

test("buildApiSig sorts keys, skips format/callback/api_sig, appends secret, md5", () => {
  const sig = buildApiSig({ method: "x", b: "2", a: "1", format: "json", api_sig: "z" }, "S");
  assert.equal(sig, crypto.createHash("md5").update("a1b2methodxS", "utf8").digest("hex"));
});
test("buildApiSig handles unicode as utf8", () => {
  const sig = buildApiSig({ artist: "Björk" }, "s");
  assert.equal(sig, crypto.createHash("md5").update("artistBjörks", "utf8").digest("hex"));
});
test("validateTrackPayload keeps only allowed fields and types", () => {
  const ok = validateTrackPayload({ artist: "A", track: "T", timestamp: 1700000000, duration: 200, evil: "x", sk: "stolen" });
  assert.deepEqual(ok, { artist: "A", track: "T", timestamp: 1700000000, duration: 200 });
  assert.equal(validateTrackPayload(null), null);
  assert.equal(validateTrackPayload({ artist: "", track: "T" }), null);
  assert.equal(validateTrackPayload({ artist: "A", track: 5 }), null);
  assert.equal(validateTrackPayload({ artist: "A", track: "T", timestamp: "now" }).timestamp, undefined);
  assert.equal(validateTrackPayload({ artist: "A".repeat(1000), track: "T" }).artist.length, 300);
});
test("tracker: new playing track -> nowPlaying; change after half -> scrobble previous", () => {
  const t = createTracker();
  const a = { title: "T1", artist: "A", durationSec: 200, playing: true };
  assert.deepEqual(t.tick(a, 0).map((x) => x.type), ["nowPlaying"]);
  assert.deepEqual(t.tick(a, 50000), []);
  const out = t.tick({ title: "T2", artist: "A", durationSec: 100, playing: true }, 150000);
  assert.deepEqual(out.map((x) => x.type), ["scrobble", "nowPlaying"]);
  assert.equal(out[0].track.title, "T1");
  assert.equal(out[0].track.startTime, 0);
});
test("tracker: short play is not scrobbled; pause after half scrobbles", () => {
  const t = createTracker();
  t.tick({ title: "T1", artist: "A", durationSec: 200, playing: true }, 0);
  const out = t.tick({ title: "T2", artist: "A", durationSec: 200, playing: true }, 10000);
  assert.deepEqual(out.map((x) => x.type), ["nowPlaying"]);
  const p = createTracker();
  p.tick({ title: "T", artist: "A", durationSec: 100, playing: true }, 0);
  assert.deepEqual(p.tick({ title: "T", artist: "A", durationSec: 100, playing: false }, 60000).map((x) => x.type), ["scrobble"]);
});
test("tracker ignores empty info", () => {
  assert.deepEqual(createTracker().tick({ title: "", artist: "", durationSec: 0, playing: true }, 0), []);
});
