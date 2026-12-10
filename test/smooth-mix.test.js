// Smooth Mix planner (core/smooth-mix.js): silence thresholds, intro search, fade envelopes, resume, short tracks,
// long mixes, silent tails, user seeks. Synthetic level series: level(t) is the pre-makeup peak at media time t.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const S = require("../core/smooth-mix");

// Plays a track through a controller: 100 ms ticks, seeks applied like the plugin does. The analyser reading at
// media time t covers [t - WINDOW, t], so "loud" means any audio inside that window.
function run(levelAt, { d, t0 = 0, ticks = 400, fadeIn = false, bpm = null, onTick = null, dt = 0.1 } = {}) {
  const ctl = S.createTrack({ fadeIn });
  let t = t0, now = 0;
  const log = [], seeks = [];
  for (let i = 0; i < ticks && t <= d + 0.001; i++) {
    let level = 0;
    for (let k = 0; k <= 4; k++) level = Math.max(level, levelAt(t - (S.CFG.WINDOW * k) / 4));
    const r = ctl.step({ t, d, level, now, bpm });
    log.push({ t, gain: r.gain, phase: r.phase, level, heard: level * r.gain });
    if (onTick) { const nt = onTick(t, r); if (typeof nt === "number") { t = nt; now += dt * 1000; continue; } }
    if (r.seek != null) { seeks.push({ from: t, to: r.seek }); t = r.seek; } else t = +(t + dt).toFixed(4);
    now += dt * 1000;
  }
  return { ctl, log, seeks, state: ctl.state() };
}
const musicFrom = (onset, amp = 0.5) => (t) => (t >= onset ? amp : 0);

test("silence threshold: -46 dBFS peak and below is near-silent, a quiet ambient intro is not", () => {
  assert.equal(S.isSilent(0), true);
  assert.equal(S.isSilent(0.004), true);
  assert.equal(S.isSilent(0.005), true);
  assert.equal(S.isSilent(0.006), false);
  assert.equal(S.isSilent(0.02), false, "-34 dBFS ambient pad is music");
  assert.equal(S.isSilent(NaN), true);
  assert.equal(S.isSilent(undefined), true);
});

test("intro: 7.3 s of silence -> lands just before the first audio, never after it, probes muted", () => {
  const r = run(musicFrom(7.3), { d: 200, ticks: 200 });
  const st = r.state;
  assert.equal(st.introReason, "skipped");
  assert.ok(st.landed <= 7.3 + 1e-9, "landed " + st.landed + " must not cut the first note at 7.3");
  assert.ok(7.3 - st.landed <= S.CFG.RESOLUTION + 0.11, "residual silence " + (7.3 - st.landed).toFixed(2) + " s");
  assert.ok(r.seeks.length >= 2 && r.seeks.length <= S.CFG.MAX_PROBES + 1, "seeks " + r.seeks.length);
  // nothing audible ever comes out of a probe into the music (search phase gain is 0)
  for (const x of r.log) if (x.phase === "intro-search") assert.equal(x.gain, 0);
  // after landing: a short ramp, then full gain, music heard from ~7.3
  const after = r.log.filter((x) => x.t > 7.3 + S.CFG.LAND_FADE + 0.05 && x.t < 20);
  assert.ok(after.length > 10 && after.every((x) => x.gain === 1), "full gain after the landing ramp");
});

test("intro: music at the very start -> no seek, gain stays 1", () => {
  const r = run(musicFrom(0), { d: 200, ticks: 100 });
  assert.equal(r.seeks.length, 0);
  assert.equal(r.state.introReason, "audio-at-start");
  assert.ok(r.log.every((x) => x.gain === 1));
});

test("intro: short silence (0.4 s, a normal gap) is NOT skipped", () => {
  const r = run(musicFrom(0.4), { d: 200, ticks: 50 });
  assert.equal(r.seeks.length, 0);
  assert.ok(r.log.every((x) => x.gain === 1));
});

test("intro: never skips more than 15 s (silence longer than the cap lands at ~15 s)", () => {
  const r = run(musicFrom(40), { d: 300, ticks: 200 });
  assert.equal(r.state.introReason, "cap");
  assert.ok(r.state.landed <= S.CFG.CAP + 1e-9 && r.state.landed >= S.CFG.CAP - S.CFG.STEP, "landed " + r.state.landed);
  for (const s of r.seeks) assert.ok(s.to <= S.CFG.CAP + 1e-9, "seek " + s.to);
});

test("intro: short tracks (< 60 s) are untouched: no seek, gain 1 everywhere, no fade-out", () => {
  const r = run(musicFrom(8), { d: 45, ticks: 1000 });
  assert.equal(r.seeks.length, 0);
  assert.equal(r.state.introReason, "short");
  assert.ok(r.log.every((x) => x.gain === 1), "no fade at the end of a short track either");
});

test("intro: mixes > 20 min get no intro skip (they still fade out at the end)", () => {
  const r = run(musicFrom(9), { d: 3600, ticks: 200 });
  assert.equal(r.seeks.length, 0);
  assert.equal(r.state.introReason, "long");
});

test("resume: a track first seen mid-way (Player+ resume / user seek) never gets an intro skip", () => {
  const r = run((t) => (t > 120 ? 0.5 : 0), { d: 600, t0: 95, ticks: 100 });
  assert.equal(r.seeks.length, 0);
  assert.equal(r.state.introReason, "resumed");
  assert.ok(r.log.every((x) => x.gain === 1), "silence at the resume point is left alone");
  assert.equal(S.introEligible(300, 1.01).ok, false);
  assert.equal(S.introEligible(300, 0.2).ok, true);
});

test("intro: the user (or Player+) seeking during the search aborts it and restores full gain", () => {
  let moved = false;
  const r = run(musicFrom(12), {
    d: 300, ticks: 80,
    onTick: (t, res) => { if (!moved && res.phase === "intro-search" && res.seek == null && t > 3) { moved = true; return 100; } },
  });
  assert.equal(r.state.introReason, "user-seek");
  const tail = r.log.filter((x) => x.t >= 100);
  assert.ok(tail.length > 5 && tail.every((x) => x.gain === 1));
});

test("intro: a stalled stream gives up after INTRO_WALL_MS and plays from the last silent point", () => {
  // media clock frozen after the first jump (HLS stall): wall time runs, t does not
  let first = null;
  const r = run(musicFrom(9), {
    d: 300, ticks: 200,
    onTick: (t, res) => { if (res.seek != null && first == null) { first = res.seek; return first; } if (first != null && res.phase === "intro-search") return t; },
  });
  assert.equal(r.state.introReason, "timeout");
  assert.ok(r.log[r.log.length - 1].gain > 0, "not stuck muted");
});

test("fade-out envelope: time-based 4 s, monotonic, 1 before, ~0.707 at half way, 0 at the end", () => {
  const f = S.fadeOutSeconds(null);
  assert.deepEqual([f.sec, f.beatAware], [4, false]);
  assert.equal(S.fadeOutGain(195.9, 200, 4), 1);
  assert.ok(Math.abs(S.fadeOutGain(198, 200, 4) - Math.SQRT1_2) < 1e-9);
  assert.equal(S.fadeOutGain(200, 200, 4), 0);
  let prev = 1;
  for (let t = 196; t <= 200; t += 0.05) { const g = S.fadeOutGain(t, 200, 4); assert.ok(g <= prev + 1e-12); prev = g; }
});

test("fade-out length is beat-aware with a locked beat clock: whole bars inside 3-6 s", () => {
  const at = (bpm) => S.fadeOutSeconds(bpm);
  assert.deepEqual([at(128).bars, +at(128).sec.toFixed(3), at(128).beatAware], [2, 3.75, true]);
  assert.deepEqual([at(174).bars, +at(174).sec.toFixed(3)], [3, 4.138]); // 2 bars = 2.76 s too short
  assert.deepEqual([at(90).bars, +at(90).sec.toFixed(3)], [2, 5.333]); // 1 bar = 2.67 s too short
  assert.equal(at(70).bars, 1); // 1 bar = 3.43 s
  for (const bpm of [60, 75, 100, 120, 128, 140, 150, 174, 200]) {
    const f = at(bpm);
    assert.ok(f.sec >= 3 - 1e-9 && f.sec <= 6 + 1e-9, bpm + " -> " + f.sec);
    assert.ok(Math.abs(f.sec / ((4 * 60) / bpm) - f.bars) < 1e-9, "whole bars");
  }
  assert.equal(at(NaN).beatAware, false);
  assert.equal(at(400).beatAware, false);
});

test("fade-in envelope: 1.5 s quarter-sine from the start of the next track", () => {
  assert.equal(S.fadeInGain(0, 0, 1.5), 0);
  assert.ok(Math.abs(S.fadeInGain(0.75, 0, 1.5) - Math.SQRT1_2) < 1e-9);
  assert.equal(S.fadeInGain(1.5, 0, 1.5), 1);
  assert.equal(S.fadeInGain(9, 0, 1.5), 1);
});

test("outro: the last 4 s fade to 0 on the media clock; seeking back restores full gain", () => {
  const d = 90;
  const r = run(musicFrom(0), { d, t0: 0, ticks: 1000 });
  const g = (t) => r.log.find((x) => Math.abs(x.t - t) < 0.051).gain;
  assert.equal(g(85.9), 1);
  assert.ok(Math.abs(g(88) - Math.SQRT1_2) < 0.03, "half way " + g(88));
  assert.ok(g(89.9) < 0.05);
  // back from inside the fade
  const ctl = S.createTrack({});
  ctl.step({ t: 0.5, d, level: 0.5, now: 0 });
  assert.ok(ctl.step({ t: 88, d, level: 0.5, now: 100 }).gain < 0.8);
  assert.equal(ctl.step({ t: 40, d, level: 0.5, now: 200 }).gain, 1);
});

test("outro: beat-aware fade uses the bpm sampled when the tail window opens (no jitter later)", () => {
  const d = 200;
  const ctl = S.createTrack({});
  ctl.step({ t: 0.5, d, level: 0.5, now: 0, bpm: 128 });
  for (let t = 165; t < 195; t += 0.1) ctl.step({ t, d, level: 0.5, now: t * 1000, bpm: t < 171 ? 128 : 90 });
  assert.equal(ctl.state().fade.bars, 2);
  assert.ok(Math.abs(ctl.state().fade.sec - 3.75) < 1e-9);
});

test("outro: a silent tail (track's own fade into silence) jumps to the end so SoundCloud advances", () => {
  const d = 240;
  const r = run((t) => (t < 225 ? 0.5 : 0), { d, t0: 200, ticks: 400 });
  assert.equal(r.seeks.length, 1, JSON.stringify(r.seeks));
  assert.ok(r.seeks[0].from >= 225 + S.CFG.TAIL_SILENCE - 0.01 && r.seeks[0].from <= 225 + S.CFG.TAIL_SILENCE + S.CFG.WINDOW + 0.25);
  assert.equal(r.seeks[0].to, d - S.CFG.END_LAND);
  assert.equal(r.log[r.log.length - 1].gain, 0, "ends at 0 -> the next track fades in");
});

test("outro: a 1.5 s break near the end is NOT treated as the end", () => {
  const r = run((t) => (t > 220 && t < 221.5 ? 0 : 0.5), { d: 240, t0: 200, ticks: 400 });
  assert.equal(r.seeks.length, 0);
});

test("next track after a faded one: muted until the intro is settled, then a 1.5 s fade-in", () => {
  const r = run(musicFrom(0), { d: 180, fadeIn: true, ticks: 40 });
  const first = r.log.find((x) => x.gain > 0);
  assert.ok(first.t <= 0.15, "fade-in starts with the first sample when music starts at 0 (" + first.t + ")"); // live run 5: the probe muted 0.36 s
  const g = (t) => r.log.find((x) => Math.abs(x.t - t) < 0.051).gain;
  assert.ok(g(0.6) > 0.2 && g(0.6) < 0.8, "mid fade " + g(0.6));
  assert.equal(g(2.0), 1);
  // monotonic rise
  for (let i = 1; i < r.log.length; i++) assert.ok(r.log[i].gain >= r.log[i - 1].gain - 1e-12);
  // and after a silent intro it starts at the landing point, not during the silence
  const r2 = run(musicFrom(6), { d: 180, fadeIn: true, ticks: 200 });
  const landed = r2.state.landed;
  const at = r2.log.filter((x) => x.t >= landed && x.t <= landed + S.CFG.FADE_IN + 0.05 && x.phase === "fade-in");
  assert.ok(at.length >= 10, "fade-in ran over ~1.5 s after the landing");
});

test("next track after a faded one that is SHORT still fades in (gain never stuck below 1)", () => {
  const r = run(musicFrom(0), { d: 30, fadeIn: true, ticks: 100 });
  assert.equal(r.log[r.log.length - 1].gain, 1);
});

test("pageLibScript defines the same planner in a page realm, with the setting flag", () => {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(S.pageLibScript(true), ctx);
  assert.equal(ctx.window.__tunelySmoothOn, true);
  const lib = ctx.window.__tunelySmoothLib;
  assert.equal(typeof lib.createTrack, "function");
  assert.equal(lib.fadeOutSeconds(128).bars, 2);
  const off = { window: {} };
  vm.createContext(off);
  vm.runInContext(S.pageLibScript(false), off);
  assert.equal(off.window.__tunelySmoothOn, false);
});

// ---- found live: a loaded Mac (load 45+) crawled the HLS clock ~1 s of media per 40 s of wall time, the stream read
// as silence, and the probe then took Player+'s seek to 128 s as "more silence" and jumped to 15 s.
test("live regression: silence from a crawling / stalled stream is not evidence -> no intro skip", () => {
  const ctl = S.createTrack({});
  const seeks = [];
  let t = 0, now = 0;
  for (let i = 0; i < 400; i++) { // media advances 0.0025 s per 100 ms tick (1/40 speed), always silent
    const r = ctl.step({ t, d: 142, level: 0, now });
    if (r.seek != null) seeks.push(r.seek);
    assert.equal(r.gain, 1, "never muted while probing a normal start");
    t += 0.0025; now += 100;
  }
  assert.deepEqual(seeks, []);
  // the plugin's own stall flag counts the same way
  const c2 = S.createTrack({});
  let t2 = 0;
  for (let i = 0; i < 30; i++) { const r = c2.step({ t: t2, d: 142, level: 0, now: i * 100, stalled: true }); assert.equal(r.seek, null); t2 += 0.1; }
});

test("live regression: a seek during the start probe (Player+ / harness / user) ends the intro logic, no jump", () => {
  const ctl = S.createTrack({});
  ctl.step({ t: 0.0, d: 142, level: 0, now: 0 });
  ctl.step({ t: 0.1, d: 142, level: 0, now: 100 });
  const r = ctl.step({ t: 128.2, d: 142, level: 0, now: 200 });
  assert.equal(r.seek, null);
  assert.equal(ctl.state().introReason, "user-seek");
  for (let i = 1; i < 20; i++) assert.equal(ctl.step({ t: 128.2 + i * 0.1, d: 142, level: 0.4, now: 200 + i * 100 }).seek, null);
});

test("outro: a stalled stream in the tail is not a silent tail (no jump to the end)", () => {
  const ctl = S.createTrack({});
  ctl.step({ t: 0.5, d: 240, level: 0.5, now: 0 });
  let t = 220, now = 1000;
  for (let i = 0; i < 60; i++) { const r = ctl.step({ t, d: 240, level: 0, now, stalled: i > 2 }); assert.equal(r.seek, null, "tick " + i); t += 0.1; now += 100; }
});

// found live (local Electron proof): the first ticks of a new element have duration NaN (metadata not loaded);
// the planner fixed "no-duration" for the whole track, so neither the intro skip nor the fade-out ever ran.
test("live regression: duration unknown on the first ticks -> decided once metadata arrives", () => {
  const ctl = S.createTrack({});
  const seeks = [];
  let t = 0, now = 0;
  for (let i = 0; i < 200; i++) {
    const d = i < 3 ? NaN : 76; // three ticks without metadata
    const level = t >= 6 ? 0.5 : 0;
    const r = ctl.step({ t, d, level, now });
    if (r.seek != null) { seeks.push(r.seek); t = r.seek; } else t += 0.1;
    now += 100;
  }
  assert.ok(seeks.length > 0, "the silent intro was still skipped");
  assert.equal(ctl.state().introReason, "skipped");
  const g = ctl.step({ t: 74, d: 76, level: 0.5, now: now + 100 }).gain;
  assert.ok(g < 0.8, "fade-out still planned: " + g);
});

test("duration never known: no intro logic after 3 s, a pending fade-in still completes (never stuck muted)", () => {
  const ctl = S.createTrack({ fadeIn: true });
  let r, t = 0;
  for (let i = 0; i < 80; i++) { r = ctl.step({ t, d: NaN, level: 0.5, now: i * 100 }); t += 0.1; }
  assert.equal(ctl.state().introReason, "no-duration");
  assert.equal(r.gain, 1);
});
