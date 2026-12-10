"use strict";
// The shared page-change watcher itself (plugins/page-watch.js), in the fake page of test/page-env.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makePage } = require("./page-env");

function setup() {
  const env = makePage();
  env.load("page-watch.js");
  const page = env.page();
  const runs = [];
  page.onChange(() => runs.push(env.now));
  return { env, page, runs };
}

test("subscribing runs the callback once; an idle page then runs nothing and keeps no timer", () => {
  const { env, runs } = setup();
  assert.deepEqual(runs, [0]);
  env.advance(120000);
  assert.deepEqual(runs, [0]);
  assert.deepEqual(env.liveTimers(), []);
  assert.deepEqual(env.log.intervals, []);
});

test("a burst of page changes = one run now + one trailing run (never more than one per 300 ms)", () => {
  const { env, page, runs } = setup();
  env.advance(1000);
  for (let i = 0; i < 20; i++) { env.body.appendChild(env.h("div")); env.deliver(); env.advance(10); }
  env.advance(1000);
  assert.deepEqual(runs.slice(1), [1000, 1300], "leading run at the first change, one trailing run for the rest");
  assert.ok(page.stats().observing);
});

test("what a subscriber writes during a run does not wake the watcher again", () => {
  const { env, page } = setup();
  let n = 0;
  page.onChange(() => { n++; env.body.appendChild(env.h("span")); }); // writes the DOM on EVERY run
  env.advance(1000);
  env.body.appendChild(env.h("div")); // one real page change
  env.advance(5000);
  assert.equal(n, 2, "subscribe run + the one page change, no self-sustaining loop");
});

test("ignored attributes (style, our own data-*) are not page changes; class and title are", () => {
  const { env, runs } = setup();
  const el = env.h("div");
  env.quiet(() => env.body.appendChild(el));
  env.advance(1000);
  el.setAttribute("style", "width:40%"); el.setAttribute("data-tunely-hide", "1");
  env.advance(1000);
  assert.equal(runs.length, 1);
  el.setAttribute("class", "playing");
  env.advance(1000);
  assert.equal(runs.length, 2);
  el.setAttribute("title", "Unlike");
  env.advance(1000);
  assert.equal(runs.length, 3);
});

test("detached media: play() teaches the watcher the element; its events reach onMedia; play/pause are page changes", () => {
  const { env, page, runs } = setup();
  const events = [];
  page.onMedia((type, el) => events.push(type));
  const a = env.newAudio(); // never appended, like SoundCloud's
  assert.equal(page.playing(), false);
  env.advance(1000);
  a.play();
  assert.equal(page.playing(), true);
  env.advance(1000);
  a.pause();
  assert.equal(page.playing(), false);
  env.advance(1000);
  assert.deepEqual(events.filter((t) => t !== "timeupdate"), ["play", "playing", "pause"]);
  assert.equal(events.filter((t) => t === "timeupdate").length, 4, "timeupdate every 250 ms while playing, none after the pause");
  assert.equal(runs.length, 3, "subscribe + play + pause (timeupdate is not a page change)");
  env.advance(60000);
  assert.equal(runs.length, 3);
});

test("an element in the DOM that never went through play() is caught by the capture listener, once per event", () => {
  const { env, page } = setup();
  const events = [];
  page.onMedia((type) => events.push(type));
  const a = env.newAudio();
  env.quiet(() => { env.body.appendChild(a); a.parentElement = env.body; });
  a.paused = false; // autoplay: no play() call
  a.dispatch("playing");
  a.dispatch("timeupdate");
  assert.deepEqual(events, ["playing", "timeupdate"]);
  assert.equal(page.playing(), true);
});

test("a subscriber that throws is logged once and does not stop the others", () => {
  const { env, page } = setup();
  const warns = [];
  env.win.console = { warn: (m) => warns.push(m), log() {} };
  let ok = 0;
  page.onChange(() => { throw new Error("boom"); });
  page.onChange(() => { ok++; });
  env.advance(1000);
  env.body.appendChild(env.h("div"));
  env.advance(1000);
  assert.equal(ok, 2);
  assert.equal(warns.filter((w) => /boom/.test(w)).length, 1);
});
