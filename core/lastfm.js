// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Pure Last.fm helpers (no Electron, no network). Used by the main process (signing/validation)
// and by the local shell (scrobble tracking). The shared secret never leaves the main process.

/** Last.fm API signature: sorted key+value pairs, then the secret, md5 (utf8). */
function buildApiSig(params, secret) {
  const keys = Object.keys(params).filter((k) => k !== "format" && k !== "callback" && k !== "api_sig").sort();
  let base = "";
  for (const k of keys) base += k + params[k];
  return require("node:crypto").createHash("md5").update(base + secret, "utf8").digest("hex");
}

/** Whitelist an IPC payload: only artist/track (+ optional numeric timestamp/duration). */
function validateTrackPayload(p) {
  if (!p || typeof p !== "object") return null;
  if (typeof p.artist !== "string" || typeof p.track !== "string") return null;
  const artist = p.artist.trim().slice(0, 300);
  const track = p.track.trim().slice(0, 300);
  if (!artist || !track) return null;
  const out = { artist, track };
  if (Number.isFinite(p.timestamp) && p.timestamp > 0) out.timestamp = Math.floor(p.timestamp);
  if (Number.isFinite(p.duration) && p.duration > 0) out.duration = Math.floor(p.duration);
  return out;
}

/**
 * Decides when to send now-playing / scrobble from successive snapshots
 * { title, artist, durationSec, playing }. Returns actions for the caller to perform.
 */
function createTracker() {
  let tracked = null;
  const played = (t, now) => now - t.startTime > Math.min(t.durationSec * 1000 * 0.5, 4 * 60 * 1000);
  return {
    tick(info, now) {
      const actions = [];
      if (!info || !info.title || !info.artist) return actions;
      const isNew = !tracked || tracked.title !== info.title || tracked.artist !== info.artist;
      if (isNew && info.playing) {
        if (tracked && !tracked.scrobbled && played(tracked, now)) {
          tracked.scrobbled = true;
          actions.push({ type: "scrobble", track: { ...tracked } });
        }
        tracked = { title: info.title, artist: info.artist, durationSec: info.durationSec, startTime: now, playing: true, scrobbled: false };
        actions.push({ type: "nowPlaying", track: { ...tracked } });
      } else if (tracked && !isNew && tracked.playing !== info.playing) {
        tracked.playing = info.playing;
        if (!info.playing && !tracked.scrobbled && played(tracked, now)) {
          tracked.scrobbled = true;
          actions.push({ type: "scrobble", track: { ...tracked } });
        }
      }
      return actions;
    },
  };
}

module.exports = { buildApiSig, validateTrackPayload, createTracker };
})();
