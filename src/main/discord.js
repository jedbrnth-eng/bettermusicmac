// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Discord rich presence, main process. OFF until the user turns it on in Settings: nothing is loaded, no
// socket is opened and no retry loop runs while it is disabled. The application ID is still the upstream
// BetterSoundCloud one; the shown name ("BetterMusicMac") is sent with every activity (core/discord-activity.js).
// Paused / idle clears the presence instead of advertising a track that is not playing.
// Updates are deduped: start/end timestamps within driftMs (5 s) of the last SENT ones count as unchanged (and the
// sent ones are reused), and the "Listen along" button's #t= position is left out of the comparison, so playback,
// jitter and short buffering stalls never resend. The position is taken when the activity is (re)sent (track change,
// pause/play, seek, chapter, a stall longer than driftMs) and refreshed at most every listenRefreshMs (60 s) while
// nothing else changes, so friends land up to ~1 min behind the listener. Accepted trade-off.
// Rate limit: Discord allows 5 presence updates per 20 s. Every update (set or clear) is counted in a sliding
// window (windowMax per windowMs) and setActivity also waits minGapMs (4 s) after the previous update. A blocked
// update is not dropped: a trailing timer re-reads the latest snapshot when the limit allows it, so bursts coalesce
// to the newest state. A clear (pause) skips the 4 s gap so presence disappears promptly, but still uses a slot.
// Bug 2026-11-07: while SoundCloud buffered (position frozen, clock running) the start timestamp slid 1 s per second
// and the old 2 s rounding of start AND end flipped on alternate seconds for odd-second durations, so presence was
// resent every 1-2 s, over Discord's limit.
const { buildActivity } = require("../../core/discord-activity");

const CLIENT_ID = "1054636117284106270";

function createDiscord({ getTrack, version, loadLib = () => require("@xhayper/discord-rpc"), clientId = CLIENT_ID, now = Date.now, log = () => {}, intervalMs = 1000, listenRefreshMs = 60000, retryBaseMs = 5000, retryMaxMs = 60000,
  minGapMs = 4000, windowMs = 20000, windowMax = 5, driftMs = 5000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let enabled = false;
  let client = null;
  let ready = false;
  let loopTimer = null;
  let retryTimer = null;
  let trailTimer = null;
  let attempts = 0;
  let last = null;
  let lastAlong = null;
  let lastSentAt = 0; // last setActivity (listen-along refresh clock)
  let lastUpdateAt = -Infinity; // last update of any kind (min gap)
  let sentTs = null; // { start, end } of the last sent activity
  let updates = []; // times of recent updates (sliding window)

  const stopLoop = () => { clearInterval(loopTimer); loopTimer = null; };
  const stopRetry = () => { clearTimeout(retryTimer); retryTimer = null; };
  const stopTrail = () => { if (trailTimer) clearTimer(trailTimer); trailTimer = null; };

  /** ms until an update of this kind is allowed (0 = now). */
  function waitFor(isClear, t) {
    updates = updates.filter((u) => u > t - windowMs);
    const windowWait = updates.length >= windowMax ? updates[0] + windowMs - t : 0;
    const gapWait = isClear ? 0 : lastUpdateAt + minGapMs - t;
    return Math.max(0, windowWait, gapWait);
  }

  function armTrail(ms) {
    if (trailTimer) return; // already armed; it re-reads the latest snapshot when it fires
    // +1 ms and the re-check in tick(): a timer may fire a hair before a Date.now() deadline; tick() then re-arms.
    trailTimer = setTimer(() => { trailTimer = null; return tick(); }, Math.max(1, Math.ceil(ms)) + 1);
    if (trailTimer && trailTimer.unref) trailTimer.unref();
  }

  async function tick() {
    if (!enabled || !ready || !client) return;
    const t = now();
    const activity = buildActivity(getTrack() || { playing: false }, { version, now: t });
    // Drift tolerance: a progress bar within driftMs of the sent one is the same bar (jitter, short stalls).
    if (activity && sentTs && typeof activity.startTimestamp === "number"
      && Math.abs(activity.startTimestamp - sentTs.start) <= driftMs && Math.abs(activity.endTimestamp - sentTs.end) <= driftMs) {
      activity.startTimestamp = sentTs.start;
      activity.endTimestamp = sentTs.end;
    }
    const key = activity ? JSON.stringify(activity, (k, v) => (k === "url" && typeof v === "string" ? v.split("#")[0] : v)) : "clear";
    const along = (activity && activity.buttons || []).map((b) => b.url).find((u) => u.includes("#t=")) || null;
    if (key === last && !(along && along !== lastAlong && t - lastSentAt >= listenRefreshMs)) { stopTrail(); return; }
    const wait = waitFor(!activity, t);
    if (wait > 0) { armTrail(wait); return; }
    stopTrail();
    last = key;
    lastAlong = along;
    lastUpdateAt = t;
    updates.push(t);
    if (activity) {
      lastSentAt = t;
      sentTs = typeof activity.startTimestamp === "number" ? { start: activity.startTimestamp, end: activity.endTimestamp } : null;
    } else sentTs = null;
    try {
      if (activity) await client.user.setActivity(activity);
      else await client.user.clearActivity();
    } catch (err) { log("Discord presence update failed:", err && err.message); }
  }

  function scheduleRetry() {
    if (!enabled || retryTimer) return;
    const delay = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.min(attempts, 6));
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
    if (retryTimer.unref) retryTimer.unref();
  }

  async function connect() {
    if (!enabled) return;
    try {
      if (!client) {
        const { Client } = loadLib();
        client = new Client({ clientId });
        client.on("ready", () => { ready = true; attempts = 0; last = null; sentTs = null; stopLoop(); loopTimer = setInterval(tick, intervalMs); tick(); });
        client.on("disconnected", () => { ready = false; last = null; sentTs = null; stopLoop(); stopTrail(); client = null; if (enabled) { attempts++; scheduleRetry(); } });
      }
      await client.login();
    } catch (err) {
      ready = false;
      attempts++;
      try { if (client && client.destroy) await client.destroy(); } catch (_) { /* ignore */ }
      client = null;
      log("Discord RPC unavailable:", err && err.message);
      scheduleRetry();
    }
  }

  async function disable() {
    stopLoop(); stopRetry(); stopTrail();
    const c = client; client = null; ready = false; last = null; sentTs = null; attempts = 0;
    if (c) { try { await c.user.clearActivity(); } catch (_) { /* not connected */ } try { await c.destroy(); } catch (_) { /* ignore */ } }
  }

  return {
    setEnabled(v) {
      v = v === true;
      if (v === enabled) return;
      enabled = v;
      if (v) connect(); else disable();
    },
    isEnabled: () => enabled,
    close: () => { enabled = false; return disable(); },
    _tick: tick,
  };
}

module.exports = { createDiscord, CLIENT_ID };
