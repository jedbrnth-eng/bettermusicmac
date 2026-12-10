"use strict";
// main.js must stop the dl engine on quit so a running yt-dlp child is not orphaned.
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");

function deep(name, hooks) {
  const fn = function () { return deep(name + "()", hooks); };
  return new Proxy(fn, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      if (k === "getPath") return () => fs.mkdtempSync(path.join(os.tmpdir(), "tun-"));
      if (k === "whenReady") return () => new Promise(() => {});
      if (k === "platform") return "darwin";
      if (k === "on" && name === "electron.app") return (ev, h) => { hooks.push([ev, h]); };
      return deep(name + "." + String(k), hooks);
    },
    construct() { return deep(name + "#new", hooks); },
    apply() { return deep(name + "()", hooks); },
  });
}

test("main.js stops the dl engine when the app quits", () => {
  const hooks = [];
  let stops = 0;
  const orig = Module._load;
  Module._load = function (req) {
    if (req === "electron") return deep("electron", hooks);
    if (req.endsWith("src/main/downloader")) return { createDownloader: () => ({ download: async () => ({}), apiGet: async () => ({}) }) };
    if (req.endsWith("core/dl/engine")) return { createEngine: () => new Proxy({ stop: () => { stops += 1; } }, { get: (t, k) => (k in t ? t[k] : () => ({})) }) };
    return orig.apply(this, arguments);
  };
  try {
    try { require(path.join(__dirname, "..", "main.js")); } catch (_) { /* stubs stop main.js late */ }
  } finally { Module._load = orig; }
  const quit = hooks.filter(([ev]) => ev === "before-quit" || ev === "will-quit");
  assert.ok(quit.length, "quit hooks registered");
  for (const [, h] of quit) { try { h({ preventDefault() {} }); } catch (_) { /* other hooks touch stubs */ } }
  assert.ok(stops >= 1, "engine.stop() called on quit");
});
