"use strict";
// Loads the real main.js with stub electron/downloader and checks the dl engine is wired to a real
// downloader (regression: main.js referenced an undefined `downloader`, so watch folders and the
// no-yt-dlp fallback threw ReferenceError on every call).
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");

function deep(name = "stub") {
  const fn = function () { return deep(name + "()"); };
  return new Proxy(fn, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      if (k === "getPath") return () => fs.mkdtempSync(path.join(os.tmpdir(), "tun-"));
      if (k === "whenReady") return () => new Promise(() => {});
      if (k === "platform") return "darwin";
      return deep(name + "." + String(k));
    },
    construct() { return deep(name + "#new"); },
    apply() { return deep(name + "()"); },
  });
}

test("main.js wires the dl engine to the shared downloader", async () => {
  let opts = null;
  const calls = [];
  const fakeDownloader = {
    download: async (url, dir, onProgress, o) => { calls.push(["download", url, dir, o]); return { target: "/tmp/x.mp3" }; },
    apiGet: async (p) => { calls.push(["apiGet", p]); return { collection: [] }; },
    listSet: async (u) => { calls.push(["listSet", u]); return { tracks: [] }; },
    tagExisting: async (f) => { calls.push(["tagExisting", f]); return { ok: true }; },
  };
  const orig = Module._load;
  Module._load = function (req) {
    if (req === "electron") return deep("electron");
    if (req.endsWith("src/main/downloader")) return { createDownloader: () => fakeDownloader };
    if (req.endsWith("core/dl/engine")) return { createEngine: (o) => { opts = o; return deep("engine"); } };
    return orig.apply(this, arguments);
  };
  try {
    try { require(path.join(__dirname, "..", "main.js")); } catch (_) { /* stubs stop main.js late; engine wiring is reached first */ }
  } finally { Module._load = orig; }
  assert.ok(opts, "createEngine was reached");
  assert.deepEqual(await opts.apiGet("/users/1/tracks"), { collection: [] });
  assert.deepEqual(await opts.fallbackDownload("https://soundcloud.com/a/b", "/tmp"), { target: "/tmp/x.mp3" });
  assert.deepEqual(calls.map((c) => c[0]), ["apiGet", "download"]);
  // [dl-1101] sets, yt-dlp tagging and the built-in-first policy are wired too
  await opts.expandSet("https://soundcloud.com/a/sets/b");
  await opts.postTag("/tmp/x.m4a", "https://soundcloud.com/a/b", {});
  assert.deepEqual(calls.slice(2).map((c) => c[0]), ["listSet", "tagExisting"]);
  assert.equal(opts.preferBuiltin, !process.env.TUNELY_YTDLP);
  await opts.fallbackDownload("https://soundcloud.com/a/b", "/tmp", { onProgress: () => {}, template: "{title}" });
  assert.equal(calls.at(-1)[3].template, "{title}", "folder/template options reach the downloader");
});
