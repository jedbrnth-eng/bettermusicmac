const test = require("node:test");
const assert = require("node:assert/strict");
const { fitBounds } = require("../core/window-bounds");
const area = [{ x: 0, y: 0, width: 1440, height: 900 }];
const size = { width: 360, height: 120 };

test("no saved -> bottom-right of primary", () => {
  assert.deepEqual(fitBounds(null, area, size), { x: 1440 - 360 - 24, y: 900 - 120 - 24, width: 360, height: 120 });
});
test("saved on-screen is kept", () => assert.deepEqual(fitBounds({ x: 100, y: 100 }, area, size), { x: 100, y: 100, ...size }));
test("saved on a disconnected monitor falls back", () => assert.equal(fitBounds({ x: 5000, y: 100 }, area, size).x, 1440 - 360 - 24));
test("NaN falls back", () => assert.equal(fitBounds({ x: NaN, y: 1 }, area, size).y, 900 - 120 - 24));

const { fitWindowState } = require("../core/window-bounds");
const def = { width: 1366, height: 768 };
const min = { width: 720, height: 480 };
const work = [{ x: 0, y: 0, width: 1920, height: 1080 }];

test("main window: nothing saved -> default size, OS picks the position", () => {
  assert.deepEqual(fitWindowState(null, work, def, min), { width: 1366, height: 768, maximized: false });
});
test("main window: saved bounds on-screen are restored", () => {
  assert.deepEqual(fitWindowState({ x: 100, y: 80, width: 1000, height: 700, maximized: false }, work, def, min), { x: 100, y: 80, width: 1000, height: 700, maximized: false });
});
test("main window: maximised flag survives", () => {
  assert.equal(fitWindowState({ x: 0, y: 0, width: 1920, height: 1080, maximized: true }, work, def, min).maximized, true);
});
test("main window: below-minimum or huge sizes are clamped", () => {
  const b = fitWindowState({ x: 10, y: 10, width: 100, height: 50 }, work, def, min);
  assert.equal(b.width, 720); assert.equal(b.height, 480);
  const c = fitWindowState({ x: 0, y: 0, width: 9000, height: 9000 }, work, def, min);
  assert.equal(c.width, 1920); assert.equal(c.height, 1080);
});
test("main window: position on a disconnected monitor is dropped, size kept", () => {
  const b = fitWindowState({ x: 5000, y: 100, width: 900, height: 600 }, work, def, min);
  assert.equal(b.x, undefined); assert.equal(b.y, undefined); assert.equal(b.width, 900);
});
test("main window: garbage in saved file falls back to defaults", () => {
  assert.deepEqual(fitWindowState({ x: "a", y: null, width: NaN, height: {} }, work, def, min), { width: 1366, height: 768, maximized: false });
  assert.deepEqual(fitWindowState("nope", work, def, min), { width: 1366, height: 768, maximized: false });
});
