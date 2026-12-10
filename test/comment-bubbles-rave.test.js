// Comment bubbles in Rave mode (plugins/rave.js, plugins/rave-frame.js, src/main/ravewin.js): default off with a hint
// that says where to turn them on; timestamp crossing, on-screen cap, rate cap, seeks; Reduce Motion; textContent only;
// the flash limiter measures them; the Rave window gets only cleaned text and only with its track-text toggle on.
// Real plugin file in a vm, fake DOM/timers/engines (test/rave-env.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEnv } = require("./rave-env");
const F = require("../plugins/rave-frame");

const NOTE_OFF = "Comment bubbles: off \u2014 turn on in Settings";
const walk = (n, out = []) => { for (const c of n.children || []) { out.push(c); walk(c, out); } return out; };
const bubblesIn = (env) => walk(env.win.document.documentElement).filter((n) => n.className === "tunely-rave-bubble");
const layerIn = (env) => walk(env.win.document.documentElement).find((n) => n.className === "tunely-rave-bubbles") || null;
const noteIn = (env) => walk(env.win.document.documentElement).find((n) => n.id === "tunely-rave-bubbles-note");

/** env with the comment collector fake + a comments() fake; bubbles = the setting flag the shell sets in the page */
function pulseEnv({ bubbles = false, list = null, reduced = false, frames = false } = {}) {
  const env = makeEnv({ pulse: {}, reduced, frames });
  const texts = list || Array.from({ length: 600 }, (_, i) => ({ t: 1000 + i * 1000, text: "comment " + i }));
  const calls = { comments: 0 };
  env.win.__tunelyPulse.comments = () => { calls.comments++; return env.win.__tunelyBubblesOn === true ? { key: "1:1", path: "/artist/mix", list: texts } : null; };
  if (bubbles) env.win.__tunelyBubblesOn = true;
  return { env, calls, texts };
}

test("default OFF: no planner, no bubble DOM, no comment reads; the hint says it is off and where to turn it on", () => {
  const { env, calls } = pulseEnv();
  env.api().open({});
  env.advance(20000);
  assert.equal(calls.comments, 0, "off: the texts are never even asked for");
  assert.equal(layerIn(env), null, "off: no bubble layer in the DOM");
  assert.equal(bubblesIn(env).length, 0);
  const st = env.api().state();
  assert.equal(st.bubbles.on, false);
  assert.equal(st.bubbles.planned, false);
  assert.equal(st.bubbles.note, NOTE_OFF);
  assert.equal(noteIn(env).style.display, "block");
  assert.equal(env.api().stats().bubbles.planner, undefined, "no planner was made");
  env.api().close();
});

test("default OFF on a track without comments: no hint either (nothing to turn on)", () => {
  const env = makeEnv({}); // Crowd Pulse off / no comments
  env.api().open({});
  env.advance(2000);
  assert.equal(env.api().state().bubbles.note, "");
  assert.equal(noteIn(env).style.display, "none");
});

test("ON: a comment appears only once the playing position passes its timestamp, as textContent", () => {
  const { env } = pulseEnv({ bubbles: true, list: [{ t: 3000, text: "<b>so good</b> 🔥" }, { t: 9000, text: "second" }] });
  env.api().open({});
  env.advance(2900);
  assert.equal(bubblesIn(env).length, 0, "not yet at 0:03");
  env.advance(400);
  const b = bubblesIn(env);
  assert.equal(b.length, 1);
  assert.equal(b[0].textContent, "<b>so good</b> 🔥", "text node, markup shown literally");
  assert.equal(b[0].children.length, 0, "no parsed markup");
  assert.equal("innerHTML" in b[0], false);
  assert.ok(Number(b[0].style.opacity) < 0.3, "fades in slowly, never pops: " + b[0].style.opacity);
  env.advance(1500);
  assert.ok(Number(b[0].style.opacity) > 0.8);
  assert.equal(env.api().state().bubbles.note, "", "on and working: no hint");
  env.advance(8000);
  assert.equal(bubblesIn(env).length, 1, "the first faded out and was removed; the second is up");
  assert.equal(bubblesIn(env)[0].textContent, "second");
  env.api().close();
  assert.equal(layerIn(env), null, "closing removes the layer");
});

test("cap + rate: a dense crowd (10 comments/s) shows <= 6 at once and starts <= 2 per second (sampled)", () => {
  const list = Array.from({ length: 1200 }, (_, i) => ({ t: 1000 + i * 100, text: "c" + i }));
  const { env } = pulseEnv({ bubbles: true, list });
  env.api().open({});
  let maxOn = 0;
  for (let i = 0; i < 60 * 60; i++) { env.advance(1000 / 60); maxOn = Math.max(maxOn, bubblesIn(env).length); }
  assert.ok(maxOn <= 6, "max on screen " + maxOn);
  assert.ok(maxOn >= 4, "it does fill up: " + maxOn);
  const st = env.api().stats().bubbles;
  assert.ok(st.planner.sampled > 300, "denser than shown -> sampled: " + st.planner.sampled);
  assert.equal(st.maxOnScreen, maxOn);
  // spawn times from the planner's point of view: any 1 s window holds at most 2 starts
  assert.ok(st.spawned >= 30 && st.spawned <= 60 * 2, "spawned " + st.spawned);
  env.api().close();
});

test("rate cap holds in any 1 s window (checked on the spawn log)", () => {
  const list = Array.from({ length: 3000 }, (_, i) => ({ t: i * 40, text: "x" + i }));
  const { env } = pulseEnv({ bubbles: true, list });
  env.api().open({});
  const starts = [];
  let seen = new Set();
  for (let i = 0; i < 60 * 40; i++) {
    env.advance(1000 / 60);
    for (const b of bubblesIn(env)) if (!seen.has(b)) { seen.add(b); starts.push(env.now()); }
  }
  for (let i = 0; i < starts.length; i++) {
    let n = 0;
    for (let j = i; j < starts.length && starts[j] - starts[i] < 1000; j++) n++;
    assert.ok(n <= 2, "starts in 1 s from " + starts[i] + ": " + n);
  }
  env.api().close();
});

test("seeks re-plan without a burst: nothing from the skipped stretch, no catch-up flood (forward and back)", () => {
  const list = Array.from({ length: 2000 }, (_, i) => ({ t: i * 250, text: "t" + i * 250 }));
  const { env } = pulseEnv({ bubbles: true, list });
  env.api().open({});
  env.advance(5000);
  const before = env.api().stats().bubbles.spawned;
  env.seek(300); // 5 s -> 300 s
  const seen = new Set(bubblesIn(env));
  env.advance(1000);
  const after = bubblesIn(env).filter((b) => !seen.has(b));
  assert.ok(after.length <= 2, "<= 2 new in the first second after the seek: " + after.length);
  for (const b of after) assert.ok(Number(b.textContent.slice(1)) >= 300000, "only comments after the new position: " + b.textContent);
  assert.ok(env.api().stats().bubbles.planner.seeks >= 1);
  env.seek(10); // back
  const seen2 = new Set(bubblesIn(env));
  env.advance(1000);
  const back = bubblesIn(env).filter((b) => !seen2.has(b));
  assert.ok(back.length <= 2);
  for (const b of back) { const t = Number(b.textContent.slice(1)); assert.ok(t >= 10000 && t <= 11500, "after the back seek: " + t); }
  assert.ok(env.api().stats().bubbles.spawned - before < 10);
  env.api().close();
});

test("paused: no new bubbles (the position does not move)", () => {
  const { env } = pulseEnv({ bubbles: true });
  env.api().open({});
  env.advance(4000);
  const n = env.api().stats().bubbles.spawned;
  env.playBtn.classList.remove("playing");
  env.advance(6000);
  assert.equal(env.api().stats().bubbles.spawned, n);
});

test("Reduce Motion: no bubbles at all, and the hint says why", () => {
  const { env } = pulseEnv({ bubbles: true, reduced: true });
  env.api().open({});
  env.advance(15000);
  assert.equal(layerIn(env), null);
  assert.equal(env.api().stats().bubbles.spawned, 0);
  assert.equal(env.api().state().bubbles.note, "Comment bubbles: off with Reduce Motion");
});

test("on, but no texts yet (setting switched on mid-track): the hint says it starts with the next track", () => {
  const { env } = pulseEnv({ bubbles: true, list: [] });
  env.api().open({});
  env.advance(1000);
  assert.equal(env.api().state().bubbles.note, "Comment bubbles: on from the next track you open");
});

test("switching the setting off while bubbles are up: they fade out (no pop) and the layer goes; no more work", () => {
  const { env, calls } = pulseEnv({ bubbles: true });
  env.api().open({});
  env.advance(6000);
  assert.ok(bubblesIn(env).length >= 2);
  env.win.__tunelyBubblesOn = false;
  env.advance(600); // the status poll notices
  const mid = bubblesIn(env);
  assert.ok(mid.length >= 1, "still fading");
  env.advance(1500);
  assert.equal(bubblesIn(env).length, 0);
  assert.equal(layerIn(env), null);
  assert.equal(env.api().state().bubbles.planned, false);
  const c = calls.comments;
  env.advance(5000);
  assert.equal(calls.comments, c, "off: no comment reads");
  assert.equal(env.api().state().bubbles.note, NOTE_OFF);
});

test("bubble opacity never moves faster than ~1 per second (slow fades, nothing that could flash)", () => {
  const U = makeEnv().api().util;
  let maxRate = 0;
  for (let t = 0; t < 9; t += 0.004) maxRate = Math.max(maxRate, Math.abs(U.bubbleAlpha(t + 0.004) - U.bubbleAlpha(t)) / 0.004);
  for (let t = 0; t < 1.3; t += 0.004) maxRate = Math.max(maxRate, Math.abs(U.bubbleAlpha(0, t + 0.004, 0.92) - U.bubbleAlpha(0, t, 0.92)) / 0.004);
  assert.ok(maxRate < 1.2, "max opacity rate " + maxRate.toFixed(3) + "/s");
});

test("the flash limiter measures the bubbles (composited into its frame), and all 6 at once can't make a WCAG transition alone", () => {
  const U = makeEnv().api().util;
  const W = 32, H = 18, black = new Uint8ClampedArray(W * H * 4); for (let i = 3; i < black.length; i += 4) black[i] = 255;
  // the six slots, each a big 420x60 px bubble on a small 1280x800 view, fully visible
  const rects = U.BUBBLE_SLOTS.map(([x, y]) => ({ x0: x, y0: y, x1: x + 420 / 1280, y1: y + 60 / 800, a: U.BUBBLE.alpha }));
  const lit = U.compositeBubbles(black, W, H, rects);
  assert.equal(black[0], 0, "input untouched");
  const dL = U.meanLuminance(lit) - U.meanLuminance(black);
  assert.ok(dL > 0.005 && dL < 0.1, "six bubbles vs none: luminance step " + dL.toFixed(4) + " (< 0.1, the WCAG transition size)");
  // a bubble at the top-left lands in the top rows of the GL frame (rows are bottom-up)
  const one = U.compositeBubbles(black, W, H, [{ x0: 0, y0: 0, x1: 0.2, y1: 0.12, a: 1 }]);
  assert.ok(one[((H - 1) * W) * 4] > 0 && one[0] === 0);
  // in the plugin: with bubbles up, the limiter's measured frame is brighter than the bare visuals
  const { env } = pulseEnv({ bubbles: true });
  env.setPixels(() => 0);
  env.api().open({});
  env.advance(10000);
  const series = env.api().stats(true).series;
  const raws = series.map((s) => s[1]);
  assert.equal(raws[0], 0, "black visuals, no bubble yet: 0");
  assert.ok(Math.max(...raws) > 0.0001, "bubbles show up in what the limiter measures: " + Math.max(...raws));
  assert.ok(env.api().stats().flashMaxPerSec <= 3);
  env.api().close();
});

test("bubbles sit inside the stage (under the limiter's brightness), above the engine canvases, never take the mouse", () => {
  const { env } = pulseEnv({ bubbles: true });
  env.api().open({});
  env.advance(3000);
  const layer = layerIn(env);
  assert.ok(layer);
  const stage = layer.parentNode;
  assert.ok(stage.children.some((c) => c.tagName === "CANVAS"), "same parent as the canvases (the stage)");
  assert.match(layer.style.cssText, /z-index:1/);
  assert.match(layer.style.cssText, /pointer-events:none/);
  env.api().close();
});

// ---------------- pop-out: page -> window ----------------
test("pop-out: the page sends each bubble once in a sync message (cleaned text + id), <= 2/s; none while off", () => {
  const { env } = pulseEnv({ bubbles: true, frames: true, list: Array.from({ length: 900 }, (_, i) => ({ t: i * 100, text: "w" + i })) });
  env.api().popout(true);
  env.advance(10000);
  const withB = env.win.__tunelyBus.syncs.map((x) => F.parseSync(x.s)).filter((s) => s && s.bubble);
  assert.ok(withB.length >= 5, "bubbles sent: " + withB.length);
  assert.equal(new Set(withB.map((s) => s.bubble.i)).size, withB.length, "unique ids");
  assert.ok(withB.length <= 20 + 1);
  assert.equal(bubblesIn(env).length, 0, "no overlay open: nothing drawn in the page");
  env.api().popout(false);
  const off = pulseEnv({ frames: true });
  off.env.api().popout(true);
  off.env.advance(5000);
  assert.equal(off.env.win.__tunelyBus.syncs.filter((x) => F.parseSync(x.s).bubble).length, 0, "setting off: no text leaves the page");
  off.env.api().popout(false);
});

function remote(opts) {
  const env = makeEnv({ remote: true, ...opts });
  let seq = 0;
  const lv = new Uint8Array(1024).fill(128);
  const frame = () => F.packFrame({ dt: 1 / 60, time: env.now() / 1000, bass: 0.3, mid: 0.3, kick: 0, beat: 0.3, bclk: 1, energy: 0.3, rms: 0.2, levels: { timeByteArray: lv, timeByteArrayL: lv, timeByteArrayR: lv } }, ++seq, 1.7e12 + env.now());
  const pump = (ms) => { for (let t = 0; t < ms; t += 1000 / 60) { env.api().feed(frame()); env.advance(1000 / 60); } };
  const sync = (bubble) => env.api().sync(F.makeSync({ preset: "rl-silk", seq: 1, run: true, bubble }));
  return { env, pump, sync };
}

test("window: shows a bubble only with the track-text toggle on; ignores replays; text off fades them out", () => {
  const r = remote();
  r.env.api().open({ cmd() {}, showText: false });
  r.sync(null); r.pump(200);
  r.sync({ i: 7, x: "hidden" });
  r.pump(500);
  assert.equal(bubblesIn(r.env).length, 0, "track text off: no bubble in the window");
  assert.equal(r.env.api().stats().bubbles.held, 1);
  r.env.api().setText(true);
  r.sync({ i: 8, x: "shown 🔥" });
  r.sync({ i: 8, x: "shown 🔥" }); // replay (e.g. main resent on load)
  r.pump(2000);
  assert.equal(bubblesIn(r.env).length, 1);
  assert.equal(bubblesIn(r.env)[0].textContent, "shown 🔥");
  r.env.api().setText(false);
  r.pump(1500);
  assert.equal(bubblesIn(r.env).length, 0, "faded out and removed");
  assert.equal(layerIn(r.env), null);
});

test("window: Reduce Motion -> no bubbles; cap of 6 on screen", () => {
  const rr = remote({ reduced: true });
  rr.env.api().open({ cmd() {}, showText: true });
  rr.sync({ i: 1, x: "nope" }); rr.pump(500);
  assert.equal(bubblesIn(rr.env).length, 0);
  const r = remote();
  r.env.api().open({ cmd() {}, showText: true });
  for (let i = 0; i < 10; i++) { r.sync({ i: 100 + i, x: "b" + i }); r.pump(100); }
  assert.equal(bubblesIn(r.env).length, 6);
  assert.equal(r.env.api().stats().bubbles.dropped, 4);
});

// ---------------- the sync format + main process ----------------
test("sync format: bubble validated (id, length, no control/bidi/zero-width); oversize messages shrink the bubble, never break", () => {
  const s = F.parseSync(F.makeSync({ preset: "rl-silk", seq: 1, run: true, bubble: { i: 5, x: "hi 👋" } }));
  assert.deepEqual(s.bubble, { i: 5, x: "hi 👋" });
  assert.equal(F.parseSync(F.makeSync({ preset: "rl-silk", seq: 1, run: true })).bubble, undefined);
  const raw = (bub) => JSON.stringify({ v: 1, p: "rl-silk", b: 0, s: 1, run: true, idle: false, title: "", artist: "", drop: "", bub });
  for (const bad of [{ i: -1, x: "a" }, { i: 1.5, x: "a" }, { i: "1", x: "a" }, { i: 1, x: "" }, { i: 1, x: 5 }, { i: 1, x: "a\u202Eb" }, { i: 1, x: "a\u200Bb" }, { i: 1, x: "a\u0007" }, { i: 1, x: "x".repeat(F.BUBBLE_MAX + 1) }, [1, "a"], "text"]) {
    assert.equal(F.parseSync(raw(bad)), null, JSON.stringify(bad));
  }
  assert.ok(F.parseSync(raw({ i: 1, x: "ok" })));
  // makeSync strips bad characters itself and caps on whole code points
  assert.equal(F.parseSync(F.makeSync({ preset: "rl-silk", bubble: { i: 1, x: "a\u202Eb" } })).bubble.x, "ab");
  const emo = F.parseSync(F.makeSync({ preset: "rl-silk", bubble: { i: 1, x: "🔥".repeat(150) } })).bubble.x;
  assert.ok(emo.length <= F.BUBBLE_MAX && !/[\ud800-\udbff]$/.test(emo), "no half emoji");
  // worst case: long preset + title/artist full of quotes (JSON doubles them) + a long bubble -> still <= SYNC_MAX
  const big = F.makeSync({ preset: "md:" + "q".repeat(180), title: "\"".repeat(120), artist: "\\".repeat(80), drop: "DROP IN 0:05", run: true, bubble: { i: 1, x: "\"".repeat(200) } });
  assert.ok(big.length <= F.SYNC_MAX, String(big.length));
  assert.ok(F.parseSync(big), "still a valid message");
});

function fakeElectron() {
  const made = [];
  class WC { constructor(w) { this.w = w; this.sent = []; this.h = {}; this.mainFrame = { url: "" }; } on(e, f) { (this.h[e] = this.h[e] || []).push(f); } send(c, ...a) { this.sent.push([c, ...a]); } setAudioMuted() {} isDestroyed() { return this.w.destroyed; } emit(e, ...a) { for (const f of this.h[e] || []) f(...a); } }
  class Win { constructor(o) { this.opts = o; this.h = {}; this.webContents = new WC(this); this.destroyed = false; made.push(this); } loadFile(f) { this.webContents.mainFrame.url = require("node:url").pathToFileURL(f).href; } on(e, f) { (this.h[e] = this.h[e] || []).push(f); } getBounds() { return { x: 0, y: 0, width: 960, height: 540 }; } isDestroyed() { return this.destroyed; } isFullScreen() { return false; } setFullScreen() {} show() {} focus() {} close() { this.destroyed = true; for (const f of this.h.closed || []) f(); } }
  return { BrowserWindow: Win, made };
}

test("main process: the bubble reaches the window only while its track text is on; it is never kept for replay", () => {
  const { createRaveWindow } = require("../src/main/ravewin");
  const el = fakeElectron(), files = {};
  const rw = createRaveWindow({ BrowserWindow: el.BrowserWindow, fs: { readFileSync: (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]; }, writeFileSync: (p, t) => { files[p] = String(t); } },
    prefsFile: () => "/p/rw.json", getWorkAreas: () => [{ x: 0, y: 0, width: 1920, height: 1080 }], setTimeout: () => 0, clearTimeout: () => {} });
  rw.open();
  const w = el.made[0];
  w.webContents.emit("did-finish-load");
  const msg = F.makeSync({ preset: "rl-silk", seq: 2, run: true, title: "T", bubble: { i: 3, x: "secret-ish comment" } });
  assert.equal(rw.sync(msg), true);
  const syncs = () => w.webContents.sent.filter((m) => m[0] === "rave:sync").map((m) => m[1]);
  assert.ok(!syncs().at(-1).includes("secret-ish"), "text toggle off (default): stripped in main");
  assert.equal(F.parseSync(syncs().at(-1)).preset, "rl-silk", "the rest of the message still arrives");
  rw.command("text"); // T in the window
  rw.sync(msg);
  assert.equal(F.parseSync(syncs().at(-1)).bubble.x, "secret-ish comment");
  assert.deepEqual([rw.stats().bubbles, rw.stats().bubblesHeld], [1, 1]);
  // a reload of the window page replays the last sync: without the bubble
  w.webContents.emit("did-finish-load");
  assert.ok(!syncs().at(-1).includes("secret-ish"));
  assert.equal(rw.sync(msg.replace("secret-ish", "\u202Eevil")), false, "invalid bubble -> whole message refused");
});
