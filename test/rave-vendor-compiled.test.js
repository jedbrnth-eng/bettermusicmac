// The MilkDrop preset equations ship pre-compiled (real functions in plugins/rave-vendor.js), so Butterchurn's
// loadPreset never reaches its `new Function(...)` path. That lets the Rave window run Butterchurn under a CSP without
// 'unsafe-eval'. The functions must behave exactly like Butterchurn's own compile of the *_str equations.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");

function loadVendor() {
  const win = {};
  win.window = win;
  vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "plugins", "rave-vendor.js"), "utf8"), win);
  return win;
}
function originals() {
  const hadWindow = "window" in global;
  if (!hadWindow) global.window = global;
  try {
    const m = require(require.resolve("butterchurn-presets/lib/butterchurnPresets.min.js", { paths: [ROOT] }));
    return (m.getPresets ? m : m.default).getPresets();
  } finally { if (!hadWindow) delete global.window; }
}

test("vendor: every curated preset carries compiled equations in the exact shape Butterchurn's loadPreset expects", () => {
  const B = loadVendor().__tunelyButterchurn;
  const all = originals();
  for (const n of B.names) {
    const p = B.presets[n], o = all[n];
    assert.equal(typeof p.init_eqs, "function", n + " init_eqs");
    assert.equal(typeof p.frame_eqs, "function", n + " frame_eqs");
    if (o.pixel_eqs_str) assert.equal(typeof p.pixel_eqs, "function", n + " pixel_eqs");
    else assert.equal(p.pixel_eqs, "", n + " no pixel eqs");
    o.shapes.forEach((s, i) => {
      if ((s.baseVals.enabled === undefined ? 0 : s.baseVals.enabled) === 0) return assert.equal(p.shapes[i].init_eqs, undefined, n + " disabled shape untouched");
      assert.equal(typeof p.shapes[i].init_eqs, "function"); assert.equal(typeof p.shapes[i].frame_eqs, "function");
    });
    o.waves.forEach((w, i) => {
      if ((w.baseVals.enabled === undefined ? 0 : w.baseVals.enabled) === 0) return;
      assert.equal(typeof p.waves[i].init_eqs, "function"); assert.equal(typeof p.waves[i].frame_eqs, "function");
      if (w.point_eqs_str) assert.equal(typeof p.waves[i].point_eqs, "function"); else assert.equal(p.waves[i].point_eqs, "");
    });
    for (const k of Object.keys(p)) assert.doesNotMatch(k, /_str$/, n + ": source strings are not shipped twice");
    assert.deepEqual(JSON.parse(JSON.stringify(p.baseVals)), o.baseVals, n + " baseVals");
    assert.equal(p.warp, o.warp); assert.equal(p.comp, o.comp);
  }
});

test("vendor: compiled equations compute the same values as Butterchurn's new Function compile", () => {
  const win = loadVendor();
  const B = win.__tunelyButterchurn;
  const all = originals();
  // deterministic Math.random in the page realm (some presets call rand())
  vm.runInContext("(() => { let s = 1; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; })()", win);
  const reseed = () => vm.runInContext("(() => { let s = 1; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; })()", win);
  const compile = (str) => vm.runInContext("(s) => new Function('a', s + ' return a;')", win)(str);
  const vars = () => vm.runInContext("({ frame: 120, time: 4.25, fps: 60, bass: 1.2, bass_att: 1.1, mid: 0.9, mid_att: 0.95, treb: 0.7, treb_att: 0.8, meshx: 48, meshy: 36, aspectx: 1, aspecty: 1.77, pixelsx: 1280, pixelsy: 720, gmegabuf: new Array(65536).fill(0), x: 0.3, y: 0.6, rad: 0.4, ang: 1.1, zoom: 1, rot: 0, warp: 1, cx: 0.5, cy: 0.5, dx: 0, dy: 0, sx: 1, sy: 1, zoomexp: 1, sample: 0.5, value1: 0.1, value2: -0.2, q1: 0.5, q2: 0.25, q3: 0.1 })", win);
  const strip = (o) => { const c = { ...o }; delete c.gmegabuf; return JSON.stringify(c, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v)); };
  let checked = 0, threw = 0;
  for (const n of B.names) {
    const p = B.presets[n], o = all[n];
    const pairs = [[p.init_eqs, o.init_eqs_str], [p.frame_eqs, o.frame_eqs_str]];
    if (o.pixel_eqs_str) pairs.push([p.pixel_eqs, o.pixel_eqs_str]);
    o.waves.forEach((w, i) => { if ((w.baseVals.enabled === undefined ? 0 : w.baseVals.enabled) !== 0 && w.point_eqs_str) pairs.push([p.waves[i].point_eqs, w.point_eqs_str]); });
    for (const [fn, str] of pairs) {
      // same result, or the same error (some equations expect buffers Butterchurn adds at run time)
      const run = (f) => { reseed(); try { return strip(f(vars())); } catch (e) { return "throws " + e.constructor.name + ": " + e.message; } };
      const ra = run(fn); assert.equal(ra, run(compile(str)), n); if (ra.startsWith("throws")) threw++;
      checked++;
    }
  }
  assert.ok(checked > 100 && threw < checked / 4, "equations compared: " + checked + ", threw both ways: " + threw);
});
