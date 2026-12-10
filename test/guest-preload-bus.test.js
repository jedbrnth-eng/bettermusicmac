"use strict";
// Runs the sandboxed guest preload in a vm with a fake electron/DOM, to check the bus guards.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "guest", "preload.js"), "utf8");

function load({ active = true, clock } = {}) {
  const sent = [];
  let bus = null;
  const electron = {
    contextBridge: { exposeInMainWorld: (_name, api) => { bus = api; } },
    ipcRenderer: { sendToHost: (...a) => sent.push(a) },
  };
  const win = {};
  win.top = win;
  const ctx = {
    require: (m) => { if (m === "electron") return electron; throw new Error("unexpected require " + m); },
    window: win,
    location: { protocol: "https:", hostname: "soundcloud.com" },
    navigator: { userActivation: { isActive: active } },
    Date: clock ? { now: () => clock.t } : Date, String, Set, Object,
  };
  vm.runInNewContext(SRC, ctx);
  return { bus, sent };
}

test("a 200-track set queued in one click is forwarded in full", () => {
  const { bus, sent } = load();
  let ok = 0;
  for (let i = 0; i < 200; i++) if (bus.send("DlAdd", "https://soundcloud.com/u/t" + i) === true) ok++;
  assert.strictEqual(ok, 200);
  assert.strictEqual(sent.length, 200);
});

test("DlAdd budget does not eat the player-data budget", () => {
  const { bus } = load();
  for (let i = 0; i < 100; i++) bus.send("DlAdd", "https://soundcloud.com/u/t" + i);
  assert.strictEqual(bus.send("Playing", ""), true);
});

test("send reports drops: no gesture, unknown type, data flood", () => {
  assert.strictEqual(load({ active: false }).bus.send("DlAdd", "https://soundcloud.com/u/t"), false);
  const { bus } = load();
  assert.strictEqual(bus.send("Nope", "x"), false);
  let ok = 0;
  for (let i = 0; i < 80; i++) if (bus.send("CurrentDur", "0:01") === true) ok++;
  assert.strictEqual(ok, 60);
});

test("DlAdd: 200 per 5 s activation window, even spread over several seconds", () => {
  const clock = { t: 1e6 };
  const { bus, sent } = load({ clock });
  let ok = 0, n = 0;
  // a page script holding one activation fires 500/s for ~5 s with fresh URLs
  for (let s = 0; s < 5; s++) { for (let i = 0; i < 500; i++) if (bus.send("DlAdd", "https://soundcloud.com/u/t" + n++) === true) ok++; clock.t += 999; }
  assert.strictEqual(ok, 200);
  assert.strictEqual(sent.length, 200);
  clock.t += 2000; // next window
  assert.strictEqual(bus.send("DlAdd", "https://soundcloud.com/u/next"), true);
});

test("DlAdd: the same URL is forwarded once per window, and reports false when dropped", () => {
  const clock = { t: 1e6 };
  const { bus, sent } = load({ clock });
  let ok = 0;
  for (let i = 0; i < 500; i++) { if (bus.send("DlAdd", "https://soundcloud.com/u/same") === true) ok++; clock.t += 2; }
  assert.strictEqual(ok, 1);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(bus.send("DlAdd", "https://soundcloud.com/u/other"), true);
  clock.t += 6000;
  assert.strictEqual(bus.send("DlAdd", "https://soundcloud.com/u/same"), true); // later deliberate re-click
});
