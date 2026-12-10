// Rave window (pop-out for OBS) inside plugins/rave.js: the page side ("popout": analyse + decide, send frames and
// preset sync, render nothing unless the in-app overlay is open) and the window side ("remote": draw from fed frames,
// take presets only from sync, flash-limit its own pixels). Real plugin file in a vm, fake DOM/timers/engines.
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEnv } = require("./rave-env");
const F = require("../plugins/rave-frame");

const IDS = ["rl-northern-lights", "rl-silk", "md:Preset A", "md:Preset B", "md:Preset C"];
const lastSync = (env) => { const s = env.win.__tunelyBus.syncs; return s.length ? F.parseSync(s[s.length - 1].s) : null; };

test("pop-out off: the page sends nothing (no frames, no sync) and runs nothing new", () => {
  const env = makeEnv({ frames: true });
  env.api().open({});
  env.advance(3000);
  env.api().close();
  env.advance(3000);
  assert.equal(env.win.__tunelyBus.frames.length, 0);
  assert.equal(env.win.__tunelyBus.syncs.length, 0);
  assert.equal(env.liveTimers(), 0, "nothing left running");
});

test("pop-out without the overlay: analysers + ~60 frames/s on a timer (no rAF), the preset is synced, nothing is drawn", () => {
  const env = makeEnv({ frames: true });
  assert.equal(env.api().popout(true), true);
  env.advance(1000);
  const n = env.win.__tunelyBus.frames.length;
  assert.ok(n >= 55 && n <= 62, "frames in 1 s: " + n);
  assert.equal(env.rafCalls(), 0, "a timer pump, so a minimised/occluded main window does not stop the stream");
  assert.equal(env.eng.made, 0, "no engine, no GL context in the page");
  assert.equal(env.created.filter((x) => x.kind === "analyser").length, 3);
  const st = env.api().state();
  assert.equal(st.open, false, "the in-app overlay stays closed");
  assert.equal(st.popout, true);
  const s = lastSync(env);
  assert.equal(s.preset, IDS[0]);
  assert.equal(s.run, true);
  assert.equal(s.title, "Test Track");
  // the frame really carries what the page analysed, stamped with the analyser read time (epoch ms)
  const x = F.readFrame(env.win.__tunelyBus.frames[n - 1].b);
  assert.ok(x, "valid frame");
  assert.ok(Math.abs(x.sampleT - (1.7e12 + env.win.__tunelyBus.frames[n - 1].at)) < 1, "sample time = analyser read time");
  assert.ok(x.rms > 0.1 && x.levels.timeByteArray.some((v) => v !== 128), "real waveform, not silence");
  assert.equal(x.seq, n);
  env.api().popout(false);
});

test("pop-out keeps streaming while the page is hidden (main window minimised) and pauses with the music", () => {
  const env = makeEnv({ frames: true });
  env.api().popout(true);
  env.setHidden(true);
  env.advance(1000);
  assert.ok(env.win.__tunelyBus.frames.length >= 55, "hidden page still feeds the window");
  env.playBtn.classList.remove("playing");
  env.advance(1000);
  const n = env.win.__tunelyBus.frames.length;
  env.advance(2000);
  assert.equal(env.win.__tunelyBus.frames.length, n, "paused: no frames");
  assert.equal(lastSync(env).run, false, "the window is told it is paused (heartbeat)");
  env.playBtn.classList.add("playing");
  env.advance(500);
  assert.ok(env.win.__tunelyBus.frames.length > n);
  assert.equal(lastSync(env).run, true);
  env.api().popout(false);
});

test("pop-out off: analysers disconnected, pump and status poll stopped, no message after it", () => {
  const env = makeEnv({ frames: true });
  env.api().popout(true);
  env.advance(1000);
  assert.equal(env.api().popout(false), false);
  const f = env.win.__tunelyBus.frames.length, s = env.win.__tunelyBus.syncs.length;
  env.advance(5000);
  assert.equal(env.win.__tunelyBus.frames.length, f, "no frames after close");
  assert.equal(env.win.__tunelyBus.syncs.length, s, "no sync after close");
  assert.equal(env.connections.length, 0);
  assert.equal(env.liveTimers(), 0);
  assert.equal(env.api().state().popout, false);
});

test("preset changes reach the window: in-app keys, window keys (next/prev), auto-advance, idle look", () => {
  const env = makeEnv({ frames: true });
  env.api().open({});
  env.api().popout(true);
  env.advance(200);
  env.key("]");
  assert.deepEqual([lastSync(env).preset, lastSync(env).blend], [IDS[1], 1.5]);
  env.api().close(); // overlay closed, the window keeps going
  assert.equal(env.api().state().popout, true);
  env.advance(500);
  assert.ok(env.win.__tunelyBus.frames.length > 30);
  env.api().next(); // what the window's ] asks for
  assert.equal(lastSync(env).preset, IDS[2]);
  env.api().prev();
  assert.equal(lastSync(env).preset, IDS[1]);
  assert.equal(JSON.parse(env.store["tunely.rave"]).preset, IDS[1], "the page keeps the choice, like in-app Rave");
  // auto-advance runs headless too, on the phrase grid
  env.advance(130000);
  const auto = env.api().stats().events.filter((e) => e.why === "auto");
  assert.ok(auto.length >= 1);
  for (const e of auto) assert.ok(e.beat >= 0 && e.beat % 32 === 0);
  assert.equal(lastSync(env).preset, env.api().state().preset);
  // silence -> idle look, synced
  env.setSound("silent");
  env.advance(4000);
  assert.equal(lastSync(env).preset, "rl-northern-lights");
  assert.equal(lastSync(env).idle, true);
  env.api().popout(false);
});

test("in-app 'Pop out' button sends one fixed bus action", () => {
  const env = makeEnv({ frames: true });
  env.api().open({});
  const btn = env.win.document.getElementById("tunely-rave-popout");
  assert.ok(btn);
  for (const f of btn._l.click) f({ stopPropagation() {} });
  assert.deepEqual(env.win.__tunelyBus.sent.pop(), ["RaveMode", "popout"]);
  env.api().close();
});

// ---------------- the window side ----------------
function remoteEnv(opts) {
  const env = makeEnv({ remote: true, ...opts });
  const cmds = [];
  let seq = 0;
  const frame = (over = {}) => {
    const lv = new Uint8Array(1024); for (let i = 0; i < 1024; i++) lv[i] = 128 + Math.round(50 * Math.sin(i / 5));
    return F.packFrame({ dt: 1 / 60, time: env.now() / 1000, bass: 0.5, mid: 0.3, kick: 0.5, beat: 0.5, bclk: env.now() / 500, energy: 0.5, rms: 0.3, levels: { timeByteArray: lv, timeByteArrayL: lv, timeByteArrayR: lv }, ...over }, ++seq, 1.7e12 + env.now() - (over.lag || 0));
  };
  // a 60 Hz feed like the page sends, interleaved with the window's own frames
  const pump = (ms, over) => { for (let t = 0; t < ms; t += 1000 / 60) { env.api().feed(frame(over)); env.advance(1000 / 60); } };
  const sync = (o) => env.api().sync(F.makeSync({ seq: 1, run: true, ...o }));
  return { env, cmds, frame, pump, sync, open: (o) => env.api().open({ cmd: (c) => cmds.push(c), ...o }) };
}

test("window: no chip, no audio tap, no storage; draws from fed frames and takes the preset only from sync", () => {
  const r = remoteEnv();
  const { env } = r;
  assert.deepEqual(env.bar.children.map((c) => c.id), ["tunely-fx-chip"], "no chip in the window");
  assert.equal(env.liveTimers(), 0, "nothing runs before open");
  assert.equal(r.open(), true);
  r.sync({ preset: "md:Preset B", blend: 0 });
  r.pump(1000);
  assert.equal(env.api().state().preset, "md:Preset B");
  assert.ok(env.eng.renders.milk >= 50, "renders " + env.eng.renders.milk);
  assert.equal(env.created.length, 0, "no AnalyserNode: the window never touches audio");
  assert.deepEqual(env.store, {}, "nothing persisted in the window");
  r.sync({ preset: "rl-silk", blend: 2 });
  assert.deepEqual(env.eng.set[env.eng.set.length - 1], ["rl-silk", 0], "cross-engine change: a fade over the old canvas");
  r.sync({ preset: "md:Nope", blend: 1 });
  assert.equal(env.api().state().preset, "rl-silk", "unknown id ignored");
  assert.equal(env.api().sync("{bad"), false);
  assert.equal(env.api().feed(new Uint8Array(10)), false);
  assert.equal(env.api().stats().rejected, 2);
});

test("window keys: [ ] T F Esc become commands for the main process; the window never steps presets itself", () => {
  const r = remoteEnv();
  r.open();
  r.sync({ preset: "rl-silk" });
  for (const k of ["]", "[", "t", "f", "Escape", "a", "d", "x"]) r.env.key(k);
  assert.deepEqual(r.cmds, ["next", "prev", "text", "fullscreen", "close"]);
  assert.equal(r.env.api().state().preset, "rl-silk");
});

test("window flash limiter: a 10 Hz full-frame strobe is held to <= 3 flashes per second in the window too", () => {
  const r = remoteEnv();
  r.open();
  r.sync({ preset: "md:Preset A" });
  r.env.setPixels((now) => (Math.floor(now / 50) % 2 ? 255 : 10));
  r.pump(10000);
  const st = r.env.api().stats(true);
  const rawT = [];
  const { createTransitionCounter, maxFlashesPerSecond } = r.env.api().util;
  const c = createTransitionCounter();
  for (const [ms, raw] of st.series) if (c.push(ms / 1000, raw)) rawT.push(ms / 1000);
  assert.ok(maxFlashesPerSecond(rawT) >= 9, "input strobes at " + maxFlashesPerSecond(rawT) + "/s");
  assert.ok(st.flashMaxPerSec <= 3, "shown: " + st.flashMaxPerSec + "/s");
});

test("window: paused -> stops drawing; stale feed -> calm silent levels; latency = analyser read -> draw", () => {
  const r = remoteEnv();
  r.open();
  r.sync({ preset: "md:Preset A" });
  r.pump(1000, { lag: 4 });
  const st = r.env.api().stats();
  assert.ok(st.latencyP50 >= 4 && st.latencyP50 < 25, "latency p50 " + st.latencyP50);
  assert.ok(st.transitP50 >= 4 && st.transitP50 < 5, "transit p50 " + st.transitP50);
  assert.ok(st.fed >= 59);
  r.sync({ preset: "md:Preset A", run: false });
  const n = r.env.eng.renders.milk;
  r.env.advance(2000);
  assert.equal(r.env.eng.renders.milk, n, "paused: no frames drawn");
  assert.equal(r.env.api().state().running, false);
  r.sync({ preset: "md:Preset A", run: true });
  r.env.advance(1000); // no feed: keeps drawing (OBS keeps a live picture), audio treated as silence
  assert.ok(r.env.eng.renders.milk > n + 50);
});

test("window: on a 120 Hz display it still draws ~60 frames/s (OBS captures 60; half the GPU)", () => {
  const r = remoteEnv();
  r.open();
  r.sync({ preset: "md:Preset A" });
  r.env.api().feed(r.frame());
  const n0 = r.env.eng.renders.milk;
  r.env.advance(2000, 1000 / 120);
  const per = (r.env.eng.renders.milk - n0) / 2;
  assert.ok(per >= 55 && per <= 62, "draws/s at 120 Hz: " + per);
});

test("window: track text only when the toggle is on; the first-open hint carries the audio note", () => {
  const r = remoteEnv();
  r.open({ showText: false });
  r.sync({ preset: "md:Preset A", title: "Song", artist: "Artist" });
  const doc = r.env.win.document;
  const info = doc.getElementById("tunely-rave").children.find((c) => c.children && c.children.some((x) => x.className === "tunely-rave-cover"));
  assert.equal(info.style.display, "none", "no text by default");
  r.env.api().setText(true);
  assert.notEqual(info.style.display, "none");
  assert.equal(doc.getElementById("tunely-rave").querySelector(".tunely-rave-title").textContent, "Song");
  r.env.api().hint();
  const hint = doc.getElementById("tunely-rave-hint");
  const all = (n) => [n.textContent, ...n.children.map(all)].join(" ");
  assert.match(all(hint), /Visuals only\. The stream's audio is your responsibility\./);
  assert.notEqual(hint.style.display, "none");
  r.env.advance(9000);
  assert.equal(hint.style.display, "none", "the hint goes away by itself");
  r.env.api().close();
  assert.equal(r.env.liveTimers(), 0, "closed window copy: nothing left running");
});
