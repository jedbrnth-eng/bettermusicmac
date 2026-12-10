// Loads the REAL plugins/rave.js in a vm with a fake DOM, a fake rAF and a fake Audio FX tap (SoundCloud's own
// AudioContext stand-in). Engines are swapped for counting fakes via window.__tunelyRaveTestEngines (no WebGL in Node).
const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEnv } = require("./rave-env");

test("off: only the chip is mounted (after the FX chip); no rAF, no analyser, no listeners", () => {
  const env = makeEnv();
  env.advance(10000);
  assert.equal(env.rafCalls(), 0, "no requestAnimationFrame while off");
  assert.equal(env.created.length, 0, "no AnalyserNode while off");
  assert.equal(env.connections.length, 0);
  assert.equal(env.liveTimers(), 0, "no timer: the chip re-mounts on page changes (plugins/page-watch.js)");
  assert.deepEqual(env.bar.children.map((c) => c.id), ["tunely-fx-chip", "tunely-rave-chip"]);
  assert.equal(env.pageSubs.length, 1, "one page-change subscription");
  // SoundCloud re-renders its player bar: the next page change puts the chip back, after the FX chip
  env.bar.children.find((c) => c.id === "tunely-rave-chip").remove();
  env.pageChange();
  assert.deepEqual(env.bar.children.map((c) => c.id), ["tunely-fx-chip", "tunely-rave-chip"]);
  env.pageChange();
  assert.equal(env.bar.children.length, 2, "an unchanged page mounts nothing twice");
  assert.equal((env.listeners.window.keydown || []).length, 0);
  assert.equal(env.api().isOpen(), false);
});

test("chip click asks the shell over the bus (the shell loads the engines and opens it)", () => {
  const env = makeEnv();
  const chip = env.bar.children.find((c) => c.id === "tunely-rave-chip");
  for (const f of chip._l.click) f({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(env.win.__tunelyBus.sent, [["RaveMode", "toggle"]]);
});

test("open: three analysers on the FX tap + rAF; close: everything disconnected, rAF stops, listeners gone", () => {
  const env = makeEnv();
  assert.equal(env.api().open({ raveLive: false }), true);
  env.advance(1000);
  assert.ok(env.rafCalls() >= 55, "renders at ~60 fps while open + playing (" + env.rafCalls() + ")");
  assert.equal(env.created.filter((n) => n.kind === "analyser").length, 3);
  assert.ok(env.connections.some((c) => c[0] === env.fxNode), "analysers hang off the FX chain output");
  assert.ok(env.eng.renders.milk + env.eng.renders.look >= 55);
  assert.equal(env.api().state().running, true);
  assert.equal(env.api().close(), true);
  assert.equal(env.connections.length, 0, "every analyser connection removed");
  assert.equal(env.eng.destroyed, env.eng.made, "GL contexts released");
  const calls = env.rafCalls();
  env.advance(5000);
  assert.equal(env.rafCalls(), calls, "no rAF after close");
  assert.equal(env.rafPending(), 0);
  assert.equal(env.liveTimers(), 0, "status poll stopped; nothing left running");
  assert.equal((env.listeners.window.keydown || []).length, 0);
  assert.equal((env.listeners.document.visibilitychange || []).length, 0);
});

test("renders only while playing and visible", () => {
  const env = makeEnv({ playing: false });
  env.api().open({});
  env.advance(2000);
  assert.equal(env.rafCalls(), 0, "paused: no frames");
  assert.equal(env.api().state().note, "Paused");
  env.playBtn.classList.add("playing");
  env.advance(1000);
  assert.ok(env.rafCalls() > 20, "resumes on play");
  assert.equal(env.api().state().note, "");
  env.setHidden(true);
  const c = env.rafCalls();
  env.advance(2000);
  assert.equal(env.rafCalls(), c, "hidden/minimised: no frames");
  env.setHidden(false);
  env.advance(500);
  assert.ok(env.rafCalls() > c);
  env.api().close();
});

test("Esc / ] / [ / A: presets cycle (with wrap), choice and auto flag persist and come back on reopen", () => {
  const env = makeEnv();
  env.api().open({});
  const ids = ["rl-northern-lights", "rl-silk", "md:Preset A", "md:Preset B", "md:Preset C"];
  assert.equal(env.api().state().preset, ids[0], "first catalogue entry by default");
  assert.equal(env.key("]").prevented, true);
  assert.equal(env.api().state().preset, ids[1]);
  env.key("]"); env.key("]");
  assert.equal(env.api().state().preset, ids[3]);
  env.key("[");
  assert.equal(env.api().state().preset, ids[2]);
  env.key("["); env.key("["); env.key("[");
  assert.equal(env.api().state().preset, ids[4], "wraps around backwards");
  assert.equal(JSON.parse(env.store["tunely.rave"]).preset, ids[4]);
  env.key("a");
  assert.equal(JSON.parse(env.store["tunely.rave"]).auto, false);
  assert.equal(env.key("x").prevented, false, "other keys reach SoundCloud");
  env.key("Escape");
  assert.equal(env.api().isOpen(), false);
  env.api().open({});
  assert.equal(env.api().state().preset, ids[4], "last preset restored");
  assert.equal(env.api().state().auto, false);
  env.api().close();
});

test("a saved preset that no longer exists falls back to the first one", () => {
  const env = makeEnv({ saved: { preset: "md:gone", auto: true } });
  env.api().open({});
  assert.equal(env.api().state().preset, "rl-northern-lights");
  env.api().close();
});

test("RAVE LIVE button is always shown: 'Open in RAVE LIVE' when installed, 'Get RAVE LIVE' (download page) when not; one fixed bus action", () => {
  for (const live of [false, true]) {
    const env = makeEnv();
    env.api().open({ raveLive: live });
    const root = env.win.document.getElementById("tunely-rave");
    const btn = env.win.document.getElementById("tunely-rave-ravelive");
    assert.ok(root && btn);
    assert.notEqual(btn.style.display, "none", "visible either way");
    assert.equal(btn.textContent, live ? "Open in RAVE LIVE" : "Get RAVE LIVE");
    assert.match(btn.title, live ? /Open the RAVE LIVE app/ : /download page/);
    for (const f of btn._l.click) f({ stopPropagation() {} });
    assert.deepEqual(env.win.__tunelyBus.sent.pop(), ["RaveLive", "open"]);
    assert.equal(env.api().isOpen(), false, "Rave mode closes when RAVE LIVE takes over");
  }
});

test("RAVE LIVE button label follows each open (installed later / removed later)", () => {
  const env = makeEnv();
  const btn = () => env.win.document.getElementById("tunely-rave-ravelive");
  env.api().open({ raveLive: false });
  assert.equal(btn().textContent, "Get RAVE LIVE");
  env.api().close();
  env.api().open({ raveLive: true });
  assert.equal(btn().textContent, "Open in RAVE LIVE");
  env.api().close();
  env.api().open({ raveLive: "yes" });
  assert.equal(btn().textContent, "Get RAVE LIVE", "only a strict true counts as installed");
  env.api().close();
});

test("flash limiter: a 10 Hz full-frame strobe is held to <= 3 flashes per second; calm content is untouched", () => {
  const { createFlashLimiter, maxFlashesPerSecond, createTransitionCounter, meanLuminance } = makeEnv().api().util;
  const px = (v) => { const d = new Uint8ClampedArray(32 * 18 * 4); for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } return d; };
  assert.ok(Math.abs(meanLuminance(px(255)) - 1) < 1e-6 && meanLuminance(px(0)) === 0);
  // raw strobe: 10 Hz black/white at 60 fps
  const raw = createTransitionCounter(), lim = createFlashLimiter();
  for (let f = 0; f < 600; f++) {
    const t = f / 60, v = Math.floor(t * 20) % 2 ? 255 : 10;
    raw.push(t, meanLuminance(px(v)));
    lim.step(t, px(v));
  }
  assert.ok(maxFlashesPerSecond(raw.times()) >= 9, "the input really flashes (" + maxFlashesPerSecond(raw.times()) + "/s)");
  assert.ok(lim.maxFlashesPerSecond() <= 3, "shown: " + lim.maxFlashesPerSecond() + " flashes/s");
  // the same check on random frame-to-frame noise (worst case for a detector with state)
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lim2 = createFlashLimiter();
  for (let f = 0; f < 1800; f++) lim2.step(f / 60, px(Math.floor(rnd() * 256)));
  assert.ok(lim2.maxFlashesPerSecond() <= 3, "noise: " + lim2.maxFlashesPerSecond());
  // slow, calm changes pass through unchanged
  const lim3 = createFlashLimiter();
  let worst = 0;
  for (let f = 0; f < 600; f++) { const v = 60 + Math.round(30 * Math.sin(f / 60)); const r = lim3.step(f / 60, px(v)); worst = Math.max(worst, Math.abs(r.brightness - 1)); }
  assert.ok(worst < 0.05, "calm content keeps brightness ~1 (worst " + worst.toFixed(3) + ")");
  // reduced motion is stricter
  const lim4 = createFlashLimiter({ slew: 0.6, guardAt: 3 });
  for (let f = 0; f < 600; f++) lim4.step(f / 60, px(Math.floor(f / 3) % 2 ? 255 : 0));
  assert.ok(lim4.maxFlashesPerSecond() <= 2, "reduced: " + lim4.maxFlashesPerSecond());
});

test("transition counter follows WCAG: >= 0.1 swings count, tiny wobble and bright-only swings do not", () => {
  const { createTransitionCounter } = makeEnv().api().util;
  const c = createTransitionCounter();
  const seq = [0.1, 0.15, 0.12, 0.3, 0.25, 0.1, 0.95, 0.85, 0.96]; // up, down, up; 0.95->0.85 is bright-only (both >= 0.8)
  seq.forEach((L, i) => c.push(i / 10, L));
  assert.equal(c.times().length, 3);
});

test("beat clock locks to 128 BPM and auto-advance waits for a phrase boundary and a minimum dwell", () => {
  const { createBeatClock, shouldAdvance, blendSeconds } = makeEnv().api().util;
  const clock = createBeatClock();
  let s;
  for (let f = 0; f < 60 * 20; f++) {
    const t = f / 60, ph = (t % (60 / 128));
    s = clock.update(t, ph < 0.06 ? 2e-3 : 2e-4); // linear bass power: kick ~10 dB over the floor
  }
  assert.equal(s.locked, true);
  assert.ok(Math.abs(s.bpm - 128) < 3, "bpm " + s.bpm.toFixed(1));
  const base = { auto: true, blending: false, locked: true, newBeat: true, beatIdx: 64, sinceSwitch: 50 };
  assert.equal(shouldAdvance(base), true);
  assert.equal(shouldAdvance({ ...base, beatIdx: 65 }), false, "mid-phrase: never");
  assert.equal(shouldAdvance({ ...base, newBeat: false }), false, "only on the beat itself");
  assert.equal(shouldAdvance({ ...base, sinceSwitch: 20 }), false, "dwell first");
  assert.equal(shouldAdvance({ ...base, blending: true }), false);
  assert.equal(shouldAdvance({ ...base, auto: false }), false);
  assert.equal(shouldAdvance({ ...base, locked: false, sinceSwitch: 50 }), false);
  assert.equal(shouldAdvance({ ...base, locked: false, sinceSwitch: 80 }), true, "no beat grid: by time");
  assert.equal(blendSeconds(true, 60 / 128, false), 3.75 < 4 ? 4 : 3.75, "two bars, at least 4 s");
  assert.equal(blendSeconds(false, 0.5, true), 8);
});

test("auto-advance in the running plugin changes preset only on a 32-beat boundary", () => {
  const env = makeEnv();
  env.api().open({});
  env.advance(130000);
  const ev = env.api().stats().events.filter((e) => e.why === "auto");
  assert.ok(ev.length >= 1, "advanced at least once in 130 s");
  for (const e of ev) {
    assert.ok(e.t >= 40, "not before the minimum dwell");
    assert.ok(e.beat >= 0 && e.beat % 32 === 0, "on a phrase boundary (beat " + e.beat + ")");
  }
  env.api().close();
});

test("DRM / silent analyser while playing: calm idle look + note, never a stopped loop; audio back restores the preset", () => {
  const env = makeEnv({ saved: { preset: "md:Preset B" }, audio: "silent", encrypted: true });
  env.api().open({});
  env.advance(5000);
  const st = env.api().state();
  assert.equal(st.idle, true);
  assert.equal(st.preset, "rl-northern-lights", "idle look");
  assert.equal(st.note, "Visuals can't hear protected tracks");
  const r = env.eng.renders.look;
  env.advance(1000);
  assert.ok(env.eng.renders.look > r + 50, "idle look keeps animating (not a frozen frame)");
  env.setSound("music");
  env.advance(1000);
  assert.equal(env.api().state().idle, false);
  assert.equal(env.api().state().note, "");
  assert.equal(env.api().state().preset, "md:Preset B", "back to the chosen preset");
  assert.equal(JSON.parse(env.store["tunely.rave"] || "{}").preset || "md:Preset B", "md:Preset B", "idle look is not saved as the choice");
  env.api().close();
});

test("silence on a free track (quiet intro) gets the idle look without the DRM note", () => {
  const env = makeEnv({ audio: "silent", encrypted: false });
  env.api().open({});
  env.advance(5000);
  assert.equal(env.api().state().idle, true);
  assert.equal(env.api().state().note, "");
  env.api().close();
});

test("opened before SoundCloud played anything: 'Waiting for audio', then the tap is picked up", () => {
  const env = makeEnv({ tap: false });
  env.api().open({});
  env.advance(4000);
  assert.equal(env.api().state().tap, false);
  assert.equal(env.api().state().note, "Waiting for audio\u2026");
  env.setTap(true);
  env.advance(2000);
  assert.equal(env.api().state().tap, true);
  assert.equal(env.api().state().note, "");
  env.api().close();
});

test("prefers-reduced-motion: no auto-advance and a stricter limiter", () => {
  const env = makeEnv({ reduced: true });
  env.api().open({});
  assert.equal(env.api().state().reduced, true);
  env.advance(130000);
  assert.equal(env.api().stats().events.filter((e) => e.why === "auto").length, 0);
  env.api().close();
});

test("strobing frames in the running plugin: measured shown luminance stays <= 3 flashes/s", () => {
  const env = makeEnv();
  env.setPixels((t) => (Math.floor(t / 50) % 2 ? 250 : 5)); // 10 Hz strobe from the 'renderer'
  env.api().open({});
  env.advance(10000);
  const s = env.api().stats(true);
  assert.ok(s.frames > 500);
  assert.ok(s.flashMaxPerSec <= 3, "flashes/s " + s.flashMaxPerSec);
  assert.ok(s.series.length > 500 && s.series[10].length === 3, "per-frame [ms, raw, shown] series for the live proof");
  env.api().close();
});

// ================= Drop Sync: the preset blend lands on the next Crowd Pulse peak =================
