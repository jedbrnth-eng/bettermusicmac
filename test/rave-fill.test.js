// Rave visuals must fill the whole canvas. Regression: on a Retina screen (devicePixelRatio 2, capped to 1.25) the
// MilkDrop canvas was sized w*1.25 x h*1.25 but Butterchurn was told width=w, height=h, and Butterchurn draws its final
// pass into viewport(0, 0, width, height): the picture covered only the bottom-left 80% (black bands top and right).
// The REAL makeMilk/makeLooks run here against recording stand-ins (test/rave-env.js realEngines).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeEnv } = require("./rave-env");
const F = require("../plugins/rave-frame");

const VENDOR = fs.readFileSync(path.join(__dirname, "..", "plugins", "rave-vendor.js"), "utf8");

test("vendored Butterchurn: width/height are drawing-buffer pixels (final pass viewport), pixelRatio only scales textures", () => {
  // the contract the fake in rave-env.js models; if a Butterchurn update changes it, this fails and the fake must follow
  assert.match(VENDOR, /bindFrambufferAndSetViewport\(null,this\.width,this\.height\)/, "final output pass viewport = width x height");
  assert.match(VENDOR, /this\.texsizeX=this\.width\*this\.pixelRatio\*this\.textureRatio/, "texture size = width * pixelRatio * textureRatio");
});

function fills(rec, label) {
  const [cw, ch] = rec.drawn;
  assert.ok(cw > 0 && ch > 0, label + ": drew");
  assert.deepEqual(rec.viewport, [0, 0, cw, ch], label + ": output viewport " + rec.viewport + " must cover the " + cw + "x" + ch + " canvas");
}

function milkChecks(env, label, open) {
  open();
  env.advance(200);
  const m = env.gpu.milk;
  assert.equal(m.length, 1, label + ": one Butterchurn visualizer");
  const r = m[0];
  assert.deepEqual([r.canvas.width, r.canvas.height], [1600, 1000], label + ": 1280x800 css at pixel ratio 1.25");
  fills(r, label + " open");
  assert.deepEqual(r.texsize, [1600, 1000], label + ": internal textures stay at the canvas size (no extra GPU cost)");
  env.resizeTo(1000, 600, 2);
  env.advance(100);
  assert.deepEqual([r.canvas.width, r.canvas.height], [1250, 750], label + ": canvas follows the resize");
  fills(r, label + " after resize");
  assert.deepEqual(r.texsize, [1250, 750]);
  env.resizeTo(1000, 600, 1); // dragged to a non-Retina screen
  env.advance(100);
  assert.deepEqual([r.canvas.width, r.canvas.height], [1000, 600]);
  fills(r, label + " after dpr change");
}

function looksChecks(env, label, open) {
  open();
  env.advance(200);
  const L = env.gpu.looks.filter((x) => x.viewport);
  assert.equal(L.length, 1, label + ": one looks context drew");
  const r = L[0];
  assert.deepEqual([r.canvas.width, r.canvas.height], [1600, 1000]);
  fills(r, label + " open");
  assert.deepEqual(r.uRes, r.drawn, label + ": uRes = drawing buffer");
  env.resizeTo(1000, 600, 2);
  env.advance(100);
  fills(r, label + " after resize");
  assert.deepEqual(r.uRes, [1250, 750]);
}

test("in-app overlay, MilkDrop at devicePixelRatio 2: Butterchurn fills the canvas, also after resize", () => {
  const env = makeEnv({ realEngines: true, saved: { preset: "md:Preset A", auto: false } });
  milkChecks(env, "in-app milk", () => assert.equal(env.api().open({}), true));
  assert.equal(env.api().state().preset, "md:Preset A");
});

test("in-app overlay, RAVE LIVE look at devicePixelRatio 2: viewport and uRes fill the canvas, also after resize", () => {
  const env = makeEnv({ realEngines: true, saved: { preset: "rl-silk", auto: false } });
  looksChecks(env, "in-app looks", () => assert.equal(env.api().open({}), true));
});

function remoteOpen(env, preset) {
  return () => {
    assert.equal(env.api().open({ cmd() {} }), true);
    env.api().sync(F.makeSync({ seq: 1, run: true, preset, blend: 0 }));
    const lv = new Uint8Array(1024).fill(128);
    for (let i = 1; i <= 12; i++) { env.api().feed(F.packFrame({ dt: 1 / 60, time: i / 60, bass: 0.5, mid: 0.3, kick: 0.5, beat: 0.5, bclk: i / 30, energy: 0.5, rms: 0.3, levels: { timeByteArray: lv, timeByteArrayL: lv, timeByteArrayR: lv } }, i, 1.7e12 + env.now())); env.advance(1000 / 60); }
  };
}

test("Rave window (remote), MilkDrop: fills the canvas, also after resize", () => {
  const env = makeEnv({ realEngines: true, remote: true });
  milkChecks(env, "window milk", remoteOpen(env, "md:Preset B"));
  assert.equal(env.api().state().preset, "md:Preset B");
});

test("Rave window (remote), RAVE LIVE look: fills the canvas, also after resize", () => {
  const env = makeEnv({ realEngines: true, remote: true });
  looksChecks(env, "window looks", remoteOpen(env, "rl-silk"));
});
