"use strict";
// Butterchurn advances its blend by 1/fps per render with its own fps estimate; the engine pins the blend to the wall
// clock so a preset change ends when it says it ends.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEnv } = require("./rave-env");

test("MilkDrop blend pin: half-way through a blend Butterchurn shows ~half of it; a normal key change is pinned too", () => {
  const env = makeEnv({ realEngines: true, milkFps: 30, saved: { preset: "md:Preset A", auto: false } });
  env.api().open({});
  env.advance(1000);
  const R = env.gpu.milk[0].renderer;
  env.api().next(); // [ ] key path: 1.5 s blend
  env.advance(750);
  assert.ok(R.blending && Math.abs(R.blendProgress - 0.5) < 0.05, "half-way: " + R.blendProgress);
  env.advance(800);
  assert.equal(R.blending, false, "done after 1.5 s of wall time");
  env.api().close();
});
