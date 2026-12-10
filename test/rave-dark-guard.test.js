// Rave mode never sits on a black screen: a removed / unknown saved preset falls back to a valid one, and a preset whose
// shown frame stays near-black while the music has energy is skipped with a normal blend (bounded; Northern Lights last).
// REAL plugins/rave.js in the vm fake page (test/rave-env.js), virtual clock, fake engines whose pixels we choose.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEnv } = require("./rave-env");
const { MILK_PRESETS } = require("../core/rave-presets");

const DARK_TIDES = "shifter - dark tides bdrv mix 2";
const events = (env, why) => env.api().stats().events.filter((e) => e.why === why);

test("the near-black 'dark tides' preset is out of the curated list", () => {
  assert.equal(MILK_PRESETS.includes(DARK_TIDES), false);
  assert.ok(MILK_PRESETS.length >= 40, "the rest of the list is still there (" + MILK_PRESETS.length + ")");
});

test("a saved last preset that no longer exists (e.g. dark tides) opens a valid preset and the save is repaired", () => {
  const env = makeEnv({ saved: { preset: "md:" + DARK_TIDES, auto: false } });
  assert.equal(env.api().open({}), true);
  const st = env.api().state();
  assert.ok(env.api().presetIds().includes(st.preset), "shows a preset from the catalogue: " + st.preset);
  assert.equal(st.preset, "rl-northern-lights", "the first catalogue entry (a RAVE LIVE look)");
  assert.equal(st.auto, false, "the auto flag from the same save is kept");
  const saved = JSON.parse(env.store["tunely.rave"]);
  assert.equal(saved.preset, "rl-northern-lights", "the stale id is not left in storage");
  assert.equal(saved.auto, false);
  env.advance(2000);
  assert.ok(env.eng.renders.look > 60, "it renders");
  env.api().close();
});

test("dark guard: a preset that stays near-black for ~4 s with music playing advances with a normal blend", () => {
  const env = makeEnv({ saved: { preset: "md:Preset A", auto: false } });
  env.setPixels(() => (env.api().state().preset === "md:Preset A" ? 2 : 90)); // Preset A renders ~black, others lit
  env.api().open({});
  env.advance(3500);
  assert.equal(env.api().state().preset, "md:Preset A", "not before ~4 s");
  assert.equal(events(env, "dark").length, 0);
  env.advance(1500);
  const d = events(env, "dark");
  assert.equal(d.length, 1, "skipped once");
  assert.equal(env.api().state().preset, "md:Preset B", "to the next preset");
  assert.ok(d[0].t >= 4 && d[0].t <= 4.5, "after ~4 s of black (" + d[0].t + ")");
  const set = env.eng.set.filter((s) => s[0] === "md:Preset B");
  assert.ok(set.length === 1 && set[0][1] >= 4, "normal (auto-advance) blend, not a cut: " + JSON.stringify(set));
  assert.equal(JSON.parse(env.store["tunely.rave"]).preset, "md:Preset B", "the next open does not land on the dark one again");
  env.advance(60000);
  assert.equal(events(env, "dark").length, 1, "a lit preset is left alone");
  assert.ok(env.api().stats().flashMaxPerSec <= 3, "the flash limiter still governs: " + env.api().stats().flashMaxPerSec);
  env.api().close();
});

test("dark guard: short dark passages, silence and the idle look are not skipped", () => {
  // dark for 3 s out of every 6 s: never 4 s in a row
  const env = makeEnv({ saved: { preset: "md:Preset A", auto: false } });
  env.setPixels((t) => (Math.floor(t / 3000) % 2 ? 90 : 2));
  env.api().open({});
  env.advance(30000);
  assert.equal(events(env, "dark").length, 0, "dips shorter than 4 s are content");
  env.api().close();
  // silence: a black frame with no music is fine (and the idle look takes over anyway)
  const quiet = makeEnv({ saved: { preset: "md:Preset A", auto: false }, audio: "silent" });
  quiet.setPixels(() => 2);
  quiet.api().open({});
  quiet.advance(20000);
  assert.equal(events(quiet, "dark").length, 0, "no skip without audio energy");
  assert.equal(quiet.api().state().preset, "rl-northern-lights", "the idle look, as before");
  quiet.api().close();
});

test("dark guard: if every preset comes up dark it stops after a few skips on Northern Lights (no loop)", () => {
  const env = makeEnv({ saved: { preset: "md:Preset A", auto: false } });
  env.setPixels(() => 2);
  env.api().open({});
  env.advance(120000);
  const d = events(env, "dark");
  assert.ok(d.length >= 1 && d.length <= 4, "bounded skips: " + d.length);
  assert.equal(env.api().state().preset, "rl-northern-lights", "gives up on the RAVE LIVE look Northern Lights");
  env.advance(120000);
  assert.equal(events(env, "dark").length, d.length, "and stays there");
  assert.ok(env.api().stats().flashMaxPerSec <= 3);
  env.api().close();
});

test("dark guard: pure check on the util (threshold, timing, energy, blending)", () => {
  const { createDarkGuard, DARK } = makeEnv().api().util;
  assert.ok(DARK.lum > 0 && DARK.lum < 0.02 && DARK.secs === 4);
  const g = createDarkGuard();
  const base = { lum: 0, energetic: true, blending: false };
  let fired = -1;
  for (let f = 0; f <= 300 && fired < 0; f++) if (g.step({ ...base, t: f / 60 })) fired = f / 60;
  assert.ok(fired >= 4 && fired < 4.05, "fires at 4 s (" + fired + ")");
  const g2 = createDarkGuard();
  for (let f = 0; f <= 600; f++) assert.equal(g2.step({ ...base, t: f / 60, lum: f % 120 === 0 ? 0.2 : 0 }), false, "one lit frame every 2 s keeps it");
  const g3 = createDarkGuard();
  for (let f = 0; f <= 600; f++) assert.equal(g3.step({ ...base, t: f / 60, energetic: false }), false);
  const g4 = createDarkGuard();
  for (let f = 0; f <= 600; f++) assert.equal(g4.step({ ...base, t: f / 60, blending: true }), false, "never mid-blend");
  const g5 = createDarkGuard();
  for (let f = 0; f <= 600; f++) assert.equal(g5.step({ ...base, t: f / 60, lum: DARK.lum * 1.5 }), false, "dim but not black is content");
});
