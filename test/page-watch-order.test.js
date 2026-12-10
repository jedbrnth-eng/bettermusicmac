"use strict";
// Injection order of the shared page watcher (plugins/page-watch.js). The shell injects it before the plugins, but two
// paths can put a plugin in the page FIRST: the dom-ready SCI poller (app/lib/js/startup.js startSciPolling, first check
// at +1 s) and a slow dom-ready chain on a busy page. A plugin that found no watcher used to log "page watcher missing"
// and never subscribe, so SCI's window buttons never came back after SoundCloud re-rendered its header (measured live
// with a 1-2.5 s busy main thread). Now a plugin that loads first queues itself and the watcher subscribes it on arrival.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { makePage, soundCloudPage } = require("./page-env");
const fx = require("../core/audiofx");
const cleanerCore = require("../core/cleaner");

const PLUGINS = ["SCI.js", "downloads.js", "audiofx.js", "infoticker.js", "player-plus.js", "custombg.js", "cleaner.js"];

function page({ watcherFirst }) {
  const env = makePage();
  const warns = [];
  env.win.console = Object.assign({}, console, { warn: (...a) => warns.push(a.join(" ")), log() {} });
  const sc = soundCloudPage(env);
  env.win.__tunelyFxSpec = fx.spec();
  env.win.sessionStorage = env.win.localStorage;
  vm.runInContext(cleanerCore.pageLibScript(), env.ctx);
  env.win.__tunelyCleanerSpec = cleanerCore.spec(cleanerCore.sanitize(null));
  if (watcherFirst) env.load("page-watch.js");
  for (const p of PLUGINS) env.load(p);
  if (!watcherFirst) { env.advance(1000); env.load("page-watch.js"); }
  return { env, sc, warns };
}

test("plugins injected BEFORE the page watcher still subscribe once it arrives (no 'page watcher missing')", () => {
  const ref = page({ watcherFirst: true });
  const late = page({ watcherFirst: false });
  assert.deepEqual(late.warns.filter((w) => /page watcher missing/.test(w)), [], "no plugin gave up on the watcher");
  assert.equal(late.env.page().stats().subscribers, ref.env.page().stats().subscribers, "same subscribers as the normal order");
  assert.equal(late.env.page().stats().mediaSubscribers, ref.env.page().stats().mediaSubscribers, "same media subscribers");
  assert.equal(late.env.win.__tunelyPageQueue, undefined, "the wait queue is drained and removed");
});

test("SCI injected before the watcher: its window buttons come back after SoundCloud re-renders the header", () => {
  const { env, sc } = page({ watcherFirst: false });
  assert.ok(sc.rightNav.querySelector(".header__appclosebtn"), "window buttons mounted");
  for (const c of sc.rightNav.children.slice()) c.remove();
  for (const c of sc.bar.children.slice()) if (/btn/.test(c.className)) c.remove();
  env.advance(400);
  assert.ok(sc.rightNav.querySelector(".header__appclosebtn"), "window buttons re-attached");
  assert.ok(sc.bar.querySelector(".playControls__pluginbtn"), "player-bar buttons re-attached");
  assert.equal(env.log.intervals.length, 0, "still no timer");
});

test("a subscriber queued before the watcher runs exactly once on arrival, and a later one subscribes directly", () => {
  const env = makePage();
  vm.runInContext("(window.__tunelyPageQueue = window.__tunelyPageQueue || []).push(function (p) { p.onChange(function () { window.__runs = (window.__runs || 0) + 1; }); });", env.ctx);
  env.load("page-watch.js");
  assert.equal(env.win.__runs, 1, "first mount right after subscribing");
  env.load("page-watch.js"); // a second injection (shell + Cleaner both inject it) changes nothing
  assert.equal(env.win.__runs, 1);
  assert.equal(env.page().stats().subscribers, 1);
});

test("shell: the dom-ready SCI poller injects the page watcher before it (re-)injects SCI.js", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "app", "lib", "js", "startup.js"), "utf8");
  const poller = src.slice(src.indexOf("function startSciPolling"), src.indexOf("webview.addEventListener(\"dom-ready\", startSciPolling)"));
  assert.ok(poller.length > 0, "poller found");
  const watch = poller.indexOf("await addscript(\"plugins/page-watch.js\")");
  const sci = poller.indexOf("addscript(\"plugins/SCI.js\")");
  assert.ok(watch >= 0 && sci > watch, "await page-watch.js, then SCI.js");
});

test("no plugin gives up when the watcher is missing: every subscriber waits through __tunelyPageQueue", () => {
  for (const f of [...PLUGINS, "rave.js"]) {
    const src = fs.readFileSync(path.join(__dirname, "..", "plugins", f), "utf8");
    assert.doesNotMatch(src, /page watcher missing/, f);
    assert.match(src, /__tunelyPageQueue/, f);
  }
});
