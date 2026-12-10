const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { purgeLegacyLastfm, legacyPurgeScript } = require("../core/legacy-storage");

function fakeStorage(init) {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    removeItem: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
}
const upgradeFixture = () => ({
  lastfm_api_key: "k", lastfm_shared_secret: "S3CRET", lastfm_session_key: "SESSION",
  lastfm_pending_token: "TOK", lastfm_username: "u", "tunely.other": "keep", theme: "dark",
});

test("purgeLegacyLastfm removes all lastfm_* keys and keeps others", () => {
  const s = fakeStorage(upgradeFixture());
  assert.equal(purgeLegacyLastfm(s), 5);
  assert.deepEqual(s.keys().sort(), ["theme", "tunely.other"]);
  assert.equal(purgeLegacyLastfm(s), 0);
});
test("legacyPurgeScript runs in a page context and returns only a count", () => {
  const s = fakeStorage(upgradeFixture());
  const out = vm.runInNewContext(legacyPurgeScript(), { window: { localStorage: s } });
  assert.equal(out, 5);
  assert.equal(s.getItem("lastfm_shared_secret"), null);
  assert.equal(s.getItem("lastfm_session_key"), null);
  assert.ok(!legacyPurgeScript().includes("S3CRET"));
});
