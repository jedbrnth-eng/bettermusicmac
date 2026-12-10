// Discord allows 5 presence updates per 20 s. Bug 2026-11-07: while SoundCloud buffered (position frozen, clock
// running) the start timestamp slid 1 s per second, the 2 s rounding flipped every ~2 s and presence was re-sent
// every ~2 s. Fix: timestamps within a drift tolerance of the last sent ones count as unchanged (root cause), and a
// limiter (>= 4 s between updates, never more than 5 in any 20 s, trailing send of the latest state) caps the rest.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDiscord } = require("../src/main/discord");

const URL0 = "https://soundcloud.com/platform/trevor-jackson-2-hour-boiler";
const track = { playing: true, title: "Trevor Jackson 2 hour Boiler Room mix", artist: "Boiler Room", cur: "1:30", dur: "1:57:53", url: URL0 };
const clock = (s) => `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ":" + String(Math.floor((s % 3600) / 60)).padStart(2, "0") : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// Fake Discord client + fake clock/timers: the test owns time, timers fire when the clock passes them.
function rig(getTrack, opts = {}) {
  const sent = [];
  const events = {};
  class Client {
    constructor() { this.user = { setActivity: async (a) => sent.push({ at: env.now, a }), clearActivity: async () => sent.push({ at: env.now, clear: true }) }; }
    on(e, f) { events[e] = f; }
    async login() { events.ready(); }
    async destroy() {}
  }
  const timers = [];
  const env = {
    now: 5_000_000,
    sent,
    timers,
    early: opts.early || 0, // timers fire this many ms before their deadline (setTimeout vs Date.now drift)
  };
  const setTimer = (fn, ms) => { const t = { fn, at: env.now + ms - env.early, live: true }; timers.push(t); return t; };
  const clearTimer = (t) => { if (t) t.live = false; };
  env.d = createDiscord({ getTrack, version: "9", loadLib: () => ({ Client }), now: () => env.now, intervalMs: 1e9, setTimer, clearTimer, ...opts.discord });
  // advance the clock in 100 ms steps, firing due timers, and run the 1 s tick like the real interval
  env.advance = async (ms, { tickEvery = 1000 } = {}) => {
    const end = env.now + ms;
    while (env.now < end) {
      env.now += 100;
      for (const t of timers.filter((x) => x.live && x.at <= env.now)) { t.live = false; await t.fn(); }
      if (tickEvery && env.now % tickEvery === 0) await env.d._tick();
    }
  };
  return env;
}
const settle = () => new Promise((r) => setTimeout(r, 5));

function assertWithinLimit(sent, label) {
  for (let i = 0; i < sent.length; i++) {
    const inWindow = sent.filter((s) => s.at >= sent[i].at && s.at < sent[i].at + 20000).length;
    assert.ok(inWindow <= 5, `${label}: ${inWindow} updates in the 20 s from ${sent[i].at}`);
  }
}

test("buffering (frozen position, clock running) for 60 s stays under 5 updates / 20 s, >= 4 s apart", async (tt) => {
  let t = { ...track };
  const env = rig(() => t);
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  assert.equal(env.sent.length, 1);
  await env.advance(60000); // cur stays "1:30": SoundCloud is buffering
  assertWithinLimit(env.sent, "buffering");
  const sets = env.sent.filter((s) => s.a);
  for (let i = 1; i < sets.length; i++) assert.ok(sets[i].at - sets[i - 1].at >= 4000, `gap ${sets[i].at - sets[i - 1].at} ms`);
  assert.ok(env.sent.length <= 13, `60 s of buffering sent ${env.sent.length} updates (was ~30 before the fix)`);
});

test("root cause: a short stall (drift within the tolerance) sends nothing and the progress bar keeps its anchor", async (tt) => {
  let t = { ...track };
  const env = rig(() => t);
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  const first = env.sent[0].a;
  await env.advance(2000); // 2 s frozen
  for (let s = 1; s <= 20; s++) { t = { ...t, cur: clock(90 + s) }; await env.advance(1000); } // playback resumes, 2 s behind
  assert.equal(env.sent.length, 1, "a 2 s stall is not worth a presence update");
  // jitter both ways inside the tolerance is absorbed too
  t = { ...t, cur: clock(90 + 21 + 2) }; await env.advance(1000);
  t = { ...t, cur: clock(90 + 22 - 2) }; await env.advance(1000);
  assert.equal(env.sent.length, 1);
  assert.equal(first.startTimestamp, env.sent[0].a.startTimestamp);
});

test("a long stall or a seek re-anchors the timestamps (to the new position)", async (tt) => {
  let t = { ...track };
  const env = rig(() => t);
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  await env.advance(10000); // 10 s frozen: Discord's bar is now 10 s ahead of the audio
  const sets = env.sent.filter((s) => s.a);
  assert.ok(sets.length >= 2, "re-anchored once the drift passes the tolerance");
  const last = sets[sets.length - 1];
  assert.ok(Math.abs(last.a.startTimestamp - (last.at - 90000)) <= 1000, "bar matches the frozen 1:30 at the time it was sent");
  t = { ...t, cur: "1:00:00" }; await env.advance(5000); // seek (sent within the 4 s gap at most)
  const lastSet = env.sent.filter((s) => s.a).pop();
  assert.equal(lastSet.a.buttons[1].url, URL0 + "#t=1:00:00", "seek sent");
  assert.ok(Math.abs(lastSet.a.startTimestamp - (lastSet.at - 3600000)) <= 1000);
});

test("bursts coalesce: only the latest activity is sent (trailing), >= 4 s apart", async (tt) => {
  let t = { ...track };
  const env = rig(() => t);
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  for (let i = 1; i <= 9; i++) { t = { ...t, title: "Track " + i, url: URL0 + "-" + i, cur: "0:01" }; await env.d._tick(); await env.advance(500, { tickEvery: 0 }); }
  await env.advance(6000, { tickEvery: 0 }); // no interval tick: the trailing timer alone must deliver the latest
  const sets = env.sent.filter((s) => s.a);
  for (let i = 1; i < sets.length; i++) assert.ok(sets[i].at - sets[i - 1].at >= 4000);
  assert.ok(sets.length <= 3, `${sets.length} sends for 9 changes in 4.5 s`);
  assert.equal(sets[sets.length - 1].a.details, "Track 9", "the latest one wins");
  assertWithinLimit(env.sent, "burst");
});

test("pause clears promptly (inside the 4 s gap) but counts: play/pause flapping stays under the limit", async (tt) => {
  let t = { ...track };
  const env = rig(() => t);
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  await env.advance(1000);
  t = { ...t, playing: false };
  const pausedAt = env.now;
  await env.advance(1000);
  assert.ok(env.sent[1] && env.sent[1].clear && env.sent[1].at - pausedAt <= 1000, "clear went out within a second (2 s after the set: inside the 4 s gap)");
  for (let i = 0; i < 30; i++) { t = { ...t, playing: !t.playing }; await env.advance(1000); }
  assertWithinLimit(env.sent, "flapping");
  t = { ...t, playing: false };
  await env.advance(25000);
  assert.ok(env.sent[env.sent.length - 1].clear, "ends cleared: never advertises a paused track");
  assertWithinLimit(env.sent, "flapping");
});

test("a trailing timer that fires early re-arms instead of stranding the update", async (tt) => {
  let t = { ...track };
  const env = rig(() => t, { early: 50 });
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  t = { ...t, title: "Next", url: URL0 + "-next", cur: "0:01" };
  await env.d._tick();
  assert.equal(env.sent.length, 1, "deferred");
  await env.advance(8000, { tickEvery: 0 });
  assert.equal(env.sent.length, 2);
  assert.equal(env.sent[1].a.details, "Next");
  assert.ok(env.sent[1].at - env.sent[0].at >= 4000);
});

test("disabling cancels a pending trailing send", async (tt) => {
  let t = { ...track };
  const env = rig(() => t);
  tt.after(() => env.d.close());
  env.d.setEnabled(true);
  await settle();
  t = { ...t, title: "Next", url: URL0 + "-next" };
  await env.d._tick();
  env.d.setEnabled(false);
  await settle();
  await env.advance(8000, { tickEvery: 0 });
  assert.equal(env.sent.filter((s) => s.a).length, 1);
});
