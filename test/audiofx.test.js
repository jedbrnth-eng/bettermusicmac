const test = require("node:test");
const assert = require("node:assert/strict");
const fx = require("../core/audiofx");

test("spec carries every band and every preset (the guest gets no other source)", () => {
  const s = fx.spec();
  assert.equal(s.BANDS.length, 10);
  // ISO-ish centres, ascending: a filter chain built out of order sounds like nothing on purpose
  for (let i = 1; i < s.BANDS.length; i++) assert.ok(s.BANDS[i] > s.BANDS[i - 1], "bands ascending");
  assert.deepEqual(Object.keys(s.PRESETS).sort(), ["bass", "flat", "night", "vocal"]);
  // every preset is a full-length table; a short one would leave bands at NaN
  for (const [id, p] of Object.entries(s.PRESETS)) {
    assert.equal(p.gains.length, 10, id + " gains");
    assert.equal(typeof p.label, "string");
  }
});

test("spec is a copy: the guest cannot mutate our tables", () => {
  const s = fx.spec();
  s.BANDS[0] = 999;
  s.PRESETS.flat.gains[0] = 999;
  assert.equal(fx.BANDS[0], 31.5);
  assert.equal(fx.PRESETS.flat.gains[0], 0);
});

test("preset() falls back to flat and returns fresh arrays", () => {
  assert.equal(fx.preset("nope").id, "flat");
  const a = fx.preset("bass");
  a.gains[0] = 99;
  assert.equal(fx.preset("bass").gains[0], 7);
  assert.equal(fx.preset(null).id, "flat");
});

test("clamps: band +-12 dB, makeup 0..12, rate 0.5..3, junk never becomes a number", () => {
  assert.equal(fx.clampDb(40), 12);
  assert.equal(fx.clampDb(-40), -12);
  assert.equal(fx.clampDb("garbage"), 0);
  assert.equal(fx.clampDb(null), 0);
  assert.equal(fx.clampMakeup(-5), 0);
  assert.equal(fx.clampMakeup(30), 12);
  assert.equal(fx.clampRate(0.1), 0.5);
  assert.equal(fx.clampRate(9), 3);
  assert.equal(fx.clampRate("x"), 1);
});

test("sanitize: hand-edited storage becomes a valid state", () => {
  assert.deepEqual(fx.sanitize(null), { preset: "flat", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], makeupDb: 0, rate: 1, normalise: false });
  const s = fx.sanitize({ preset: "night", gains: [1, 2], makeupDb: -9, rate: 99, normalise: "yes" });
  assert.equal(s.preset, "night");
  assert.equal(s.gains.length, 10, "short gains replaced by the preset's own table");
  assert.equal(s.makeupDb, 0);
  assert.equal(s.rate, 3);
  assert.equal(s.normalise, false, "only a real boolean counts");
  assert.equal(fx.sanitize("string").preset, "flat");
});

test("normaliseDb boosts a quiet track to the target and never cuts a loud one", () => {
  // -20 dB peak (0.1) needs +19 dB, which the 12 dB ceiling caps
  assert.equal(fx.normaliseDb(0.1), 12);
  // 0.5 -> +5.1 dB
  assert.ok(Math.abs(fx.normaliseDb(0.5) - 5.1) < 0.11, String(fx.normaliseDb(0.5)));
  // already at/over the target: no cut
  assert.equal(fx.normaliseDb(0.95), 0);
  assert.equal(fx.normaliseDb(1), 0);
  assert.equal(fx.normaliseDb(0), 0);
  assert.equal(fx.normaliseDb(null), 0);
  assert.equal(fx.normaliseDb(NaN), 0);
});

test("peakOf reads a PCM window and survives junk", () => {
  assert.equal(fx.peakOf([0, -0.8, 0.4]), 0.8);
  assert.ok(Math.abs(fx.peakOf(new Float32Array([0.1, 0.2]) ) - 0.2) < 1e-6, "Float32 precision");
  assert.equal(fx.peakOf([1.5]), 1, "clamped to 1");
  assert.equal(fx.peakOf(null), 0);
  assert.equal(fx.peakOf([]), 0);
  assert.equal(fx.peakOf(["x", NaN]), 0);
});
