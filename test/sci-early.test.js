"use strict";
// plugins/SCI.js can reach a SoundCloud document before SoundCloud has drawn its header and player bar: the dom-ready
// SCI poller (app/lib/js/startup.js, first check at +1 s) and the 3 s after loading stops are both earlier than the
// page's own rendering on a slow or busy machine. SCI used to append straight into the header, so it threw on the
// missing element half way through; its top-level `let`s then stay declared in that document, every later injection
// fails with "Identifier ... has already been declared", and the back / forward buttons, the window buttons and the
// player-bar buttons never appear on that page (seen as the hidden sidebar e2e failing at "back, forward ... stay").
// Now SCI mounts through __tunelyEnsureUi only, which waits for the elements and is re-run on every page change.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makePage, soundCloudPage } = require("./page-env");

function earlyPage() {
  const env = makePage();
  env.win.console = Object.assign({}, console, { warn() {}, log() {} });
  env.load("page-watch.js");
  // SoundCloud has not rendered anything yet: no header, no player bar
  env.load("SCI.js");
  return env;
}

test("SCI injected before SoundCloud drew its header does not throw, and says it is loaded", () => {
  const env = makePage();
  env.win.console = Object.assign({}, console, { warn() {}, log() {} });
  env.load("page-watch.js");
  assert.doesNotThrow(() => env.load("SCI.js"));
  assert.equal(env.win.issciloaded, true, "the shell's readiness flag is set, so the poller stops re-injecting");
});

test("SCI injected early: back, forward, window and player-bar buttons appear once SoundCloud renders", () => {
  const env = earlyPage();
  const sc = soundCloudPage(env); // SoundCloud renders its header and player bar after SCI ran
  env.body.appendChild(env.h("div", { class: "sc-rendered" })); // a page change the watcher sees
  env.advance(400);
  assert.ok(sc.leftNav.querySelector(".header__apppreviousbtn"), "back button");
  assert.ok(sc.leftNav.querySelector(".header__appnextbtn"), "forward button");
  assert.equal(sc.leftNav.children[0].className.includes("header__apppreviousbtn"), true, "back comes first");
  assert.equal(sc.leftNav.children[1].className.includes("header__appnextbtn"), true, "then forward");
  assert.ok(sc.rightNav.querySelector(".header__appclosebtn"), "window buttons");
  assert.ok(sc.bar.querySelector(".playControls__pluginbtn"), "player-bar buttons");
  assert.ok(sc.bar.querySelector(".playControls__lyricbtn"), "lyrics button");
  const items = sc.leftNav.querySelectorAll(".header__navMenuItem");
  assert.ok(items.slice(0, 3).every((a) => a.querySelector("svg")), "home / feed / library get their icons");
});

test("SCI on a page that is already rendered mounts everything at once (no page change needed)", () => {
  const env = makePage();
  env.win.console = Object.assign({}, console, { warn() {}, log() {} });
  const sc = soundCloudPage(env);
  env.load("page-watch.js");
  env.load("SCI.js");
  assert.equal(sc.leftNav.children[0].className.includes("header__apppreviousbtn"), true);
  assert.equal(sc.leftNav.children[1].className.includes("header__appnextbtn"), true);
  assert.equal(sc.rightNav.querySelectorAll(".header__app__custombtns").length, 3, "minimise, maximise, close once each");
  assert.equal(sc.bar.querySelectorAll(".playControls__pluginbtn").length, 1);
});

test("SCI injected early and before the page watcher: it still mounts once both are there", () => {
  const env = makePage();
  env.win.console = Object.assign({}, console, { warn() {}, log() {} });
  assert.doesNotThrow(() => env.load("SCI.js"));
  const sc = soundCloudPage(env);
  env.load("page-watch.js"); // subscribes the queued SCI and runs its first mount
  assert.ok(sc.leftNav.querySelector(".header__apppreviousbtn"), "back button");
  assert.ok(sc.rightNav.querySelector(".header__appclosebtn"), "window buttons");
});
