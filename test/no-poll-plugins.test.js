"use strict";
// "Push, don't poll": the page plugins used to run ~10 timers (0.15-1.8 s) that re-scraped SoundCloud's DOM and
// re-mounted chips forever, even while nothing played. This loads the REAL plugin files into one fake SoundCloud page
// (test/page-env.js) with the shared watcher (plugins/page-watch.js) and proves:
//   - no plugin starts a setInterval at load, and an idle, paused page runs no timer at all for a minute;
//   - what each plugin shows still follows the page: SoundCloud re-rendering its header / player bar re-mounts our
//     buttons and chips, the track info reaches the shell bus, the cover backdrop follows the track;
//   - while a track plays, updates are driven by the page's own changes, and they stop again on pause.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makePage, soundCloudPage } = require("./page-env");
const fx = require("../core/audiofx");
const cleanerCore = require("../core/cleaner");

const PLUGINS = ["SCI.js", "downloads.js", "audiofx.js", "infoticker.js", "player-plus.js", "custombg.js", "cleaner.js"];

function fullPage(opts) {
  const env = makePage();
  const sc = soundCloudPage(env, opts);
  env.win.__tunelyFxSpec = fx.spec();
  env.win.sessionStorage = env.win.localStorage;
  env.load("page-watch.js");
  // the cleaner's library + settings, as the shell injects them at dom-ready (core/cleaner.js)
  require("node:vm").runInContext(cleanerCore.pageLibScript(), env.ctx);
  env.win.__tunelyCleanerSpec = cleanerCore.spec(cleanerCore.sanitize(null));
  for (const p of PLUGINS) env.load(p);
  return { env, sc };
}

test("no page plugin starts a setInterval; an idle paused page runs no timer for a minute", () => {
  const { env } = fullPage();
  assert.deepEqual(env.log.intervals.map((t) => t.ms), [], "setInterval calls at load");
  env.advance(1000); // let any one-shot start-up work settle
  const fired = env.log.fired;
  const flushes = env.page().stats().flushes;
  env.advance(60000);
  assert.equal(env.log.fired - fired, 0, "timer callbacks while idle + paused");
  assert.equal(env.page().stats().flushes - flushes, 0, "watcher flushes while idle + paused");
  assert.deepEqual(env.liveTimers().map((t) => t.kind + ":" + t.ms), [], "timers still pending");
});

test("SoundCloud re-renders the header and player bar: SCI buttons and every chip come back without a timer", () => {
  const { env, sc } = fullPage();
  const ids = () => sc.bar.children.map((c) => c.id || c.className).filter((x) => /tunely|playControls__(plugin|theme|lyric|showcase)btn/.test(x));
  const before = ids();
  assert.ok(before.includes("tunely-fx-chip"), "FX chip mounted");
  assert.ok(before.includes("tunely-pp-chip"), "Player+ chip mounted");
  assert.ok(before.includes("playControls__pluginbtn"), "SCI buttons mounted");
  assert.ok(sc.rightNav.querySelector(".header__appclosebtn"), "window buttons in the header");
  // SoundCloud throws its player bar contents and header menu away and renders fresh ones
  for (const c of sc.bar.children.slice()) if (/tunely|btn/.test(c.id || c.className)) c.remove();
  for (const c of sc.rightNav.children.slice()) c.remove();
  env.advance(400);
  assert.deepEqual(ids().sort(), before.slice().sort(), "all chips and buttons re-mounted after the page change");
  assert.ok(sc.rightNav.querySelector(".header__appclosebtn"), "window buttons back in the header");
  assert.equal(env.log.intervals.length, 0);
  // and the remount itself does not wake the watcher again (no self-sustaining loop)
  const flushes = env.page().stats().flushes;
  env.advance(5000);
  assert.equal(env.page().stats().flushes, flushes);
});

test("track info reaches the shell bus on change only; while playing the clock keeps 'Playing' fresh; pause = silence", () => {
  const { env, sc } = fullPage();
  const info = () => env.sent.filter(([t]) => t !== "PlayerState");
  const first = info().map(([t]) => t);
  for (const t of ["Paused", "CurSongTitle", "CurrentDur", "EndDur", "CurSongCoverUrl", "CurSongArtist", "CurSongLiked", "CurSongUrl"]) assert.ok(first.includes(t), "sent " + t);
  assert.deepEqual(info().find(([t]) => t === "CurSongTitle"), ["CurSongTitle", "Night Drive"]);
  env.sent.length = 0;
  env.advance(30000);
  assert.deepEqual(env.sent, [], "nothing re-sent while nothing changed");

  // play: SoundCloud flips its play button and ticks its clock once a second
  const audio = env.newAudio();
  audio.play();
  sc.setPlaying(true);
  for (let s = 13; s < 18; s++) { env.advance(1000); sc.setClock("0:" + s); }
  env.advance(400);
  const playing = info().filter(([t]) => t === "Playing").length;
  assert.ok(playing >= 5, "'Playing' re-sent with every clock change (the shell's 4 s liveness check), got " + playing);
  assert.deepEqual(info().filter(([t]) => t === "CurrentDur").map(([, v]) => v), ["0:13", "0:14", "0:15", "0:16", "0:17"]);
  assert.equal(info().filter(([t]) => t === "CurSongTitle").length, 0, "unchanged title not re-sent");

  // pause: one Paused, then silence
  audio.pause();
  sc.setPlaying(false);
  env.advance(400);
  env.sent.length = 0;
  env.advance(30000);
  assert.deepEqual(env.sent, [], "paused + unchanged = no messages");

  // a new track: its title and url go out once
  sc.setTrack({ title: "Second Song", href: "/x/second-song", cover: "https://i1.sndcdn.com/artworks-def-t50x50.jpg" });
  env.advance(400);
  assert.deepEqual(info().filter(([t]) => t === "CurSongTitle"), [["CurSongTitle", "Second Song"]]);
  assert.deepEqual(info().filter(([t]) => t === "CurSongUrl"), [["CurSongUrl", "/x/second-song"]]);
});

test("custom background follows the playing track's cover and hides under the signed-in iframe layout", () => {
  const { env, sc } = fullPage();
  const bg = env.win.__tunelyCustomBg;
  assert.ok(bg, "backdrop created");
  // two art layers (a track change cross-fades); the one at opacity 1 is the cover on screen
  const shown = () => { const l = bg.children.filter((c) => c.className === "custombg-art" && c.style.opacity === "1"); return l.length === 1 ? l[0].style.backgroundImage : ""; };
  assert.match(shown(), /artworks-abc-t500x500/);
  sc.setTrack({ title: "Second Song", href: "/x/second-song", cover: "https://i1.sndcdn.com/artworks-def-t50x50.jpg" });
  env.advance(400);
  assert.match(shown(), /artworks-def-t500x500/, "cover follows the track");
  env.body.classList.add("crossfade-iframe-active");
  env.advance(400);
  assert.equal(bg.style.display, "none", "hidden while the signed-in iframe layout is on screen");
  env.body.classList.remove("crossfade-iframe-active");
  env.advance(400);
  assert.equal(bg.style.display, "", "shown again");
});

test("Player+ pushes its state over the bus while playing (about once a second) and stops when paused", () => {
  const { env, sc } = fullPage();
  const states = () => env.sent.filter(([t]) => t === "PlayerState").map(([, v]) => JSON.parse(v));
  const audio = env.newAudio();
  audio.duration = 225;
  audio.play();
  sc.setPlaying(true);
  env.advance(5000);
  const s = states();
  assert.ok(s.length >= 4 && s.length <= 8, "about one state per second while playing, got " + s.length);
  const last = s[s.length - 1];
  assert.equal(last.paused, false);
  assert.equal(last.hasMedia, true);
  assert.equal(last.url, "/some-artist/night-drive");
  assert.ok(last.t > 4 && last.t <= 5.01, "position " + last.t);
  audio.pause();
  sc.setPlaying(false);
  env.advance(400);
  assert.equal(states()[states().length - 1].paused, true, "the pause itself is pushed");
  env.sent.length = 0;
  env.advance(30000);
  assert.deepEqual(states(), [], "no state pushes while paused");
  // seeking while paused is a change: pushed once
  audio.currentTime = 100;
  env.advance(400);
  assert.equal(states().length, 1);
  assert.equal(states()[0].t, 100);
});

test("Player+ A-B loop runs only while a loop is set AND the track plays", () => {
  const { env } = fullPage();
  const audio = env.newAudio();
  audio.duration = 3600;
  const api = env.win.__tunelyPlayer;
  audio.play();
  audio.currentTime = 55;
  api.exec({ op: "loop", a: 50, b: 60 });
  env.advance(6000);
  assert.ok(audio.currentTime >= 50 && audio.currentTime < 60.2, "looped back to A, at " + audio.currentTime);
  const intervals = () => env.liveTimers().filter((t) => t.kind === "interval").map((t) => t.ms);
  assert.deepEqual(intervals(), [150], "the 150 ms loop clock runs while looping");
  audio.pause();
  env.advance(2000); // one-shot work caused by the pause settles
  assert.deepEqual(intervals(), [], "no loop timer while paused");
  const fired = env.log.fired;
  env.advance(10000);
  assert.equal(env.log.fired, fired, "nothing fires while paused");
  audio.play();
  assert.deepEqual(intervals(), [150], "resumed: looping again");
  api.exec({ op: "loop", a: null, b: null });
  assert.deepEqual(intervals(), [], "no loop timer once the loop is cleared");
});
