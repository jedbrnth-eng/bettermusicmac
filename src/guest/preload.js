// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Preload for the SoundCloud <webview>. Sandboxed + context-isolated; Node is not available here.
// It replaces the old console.log("BSCReceive|...") channel (which ANY frame on the page could write to).
//  - runs only in the top frame, only on https://*.soundcloud.com
//  - hands the injected BetterMusicMac plugins ONE function, window.__tunelyBus.send(type, value)
//  - forwards to the shell with ipcRenderer.sendToHost; the shell allow-lists and validates every message
//  - messages that stand for a user click (settings, back/forward, window buttons, lyrics...) are only
//    forwarded while the page has transient user activation, so a script cannot fire them on its own
//  - nothing here can quit or relaunch the app; the shell decides what each message means
const { contextBridge, ipcRenderer } = require("electron");

const ACTION_TYPES = new Set([
  "UISettingMaximizeApp", "UISettingMinimizeApp", "UISettingCloseApp", "UISettingShowRequest",
  "UIActivateLyricShowCase", "UIActivateShowCase", "UISettingPreviousFrame", "UISettingNextFrame",
  "PlayerPlus", // Player+ panel buttons (a click; the shell validates the command)
  "RaveMode", "RaveLive", // Rave mode chip / "Open in RAVE LIVE" button (clicks)
]);
const DATA_TYPES = new Set([
  "Playing", "Paused", "CurrentDur", "EndDur", "CurSongTitle", "CurSongArtist", "CurSongLiked",
  "CurSongCoverUrl", "CurSongUrl", "MouseClicked", "DlAdd",
  "CurChapter", // Mix chapters: current sub-track (plain data, validated by core/bus.js)
  "PlayerState", // Player+: the player state as JSON, pushed on change (validated by core/bus.js + core/player-plus.js)
]);

function isSoundCloudTop() {
  try {
    return window.top === window && location.protocol === "https:" && /(^|\.)soundcloud\.com$/.test(location.hostname);
  } catch (_) { return false; }
}

if (isSoundCloudTop()) {
  // DlAdd budget. Transient user activation lasts ~5 s (Chromium), so a page script holding one
  // click could otherwise re-send for that whole window. Per DL_WINDOW_MS window: at most DL_CAP
  // DlAdd messages, and each distinct URL at most once. 200 covers a "Download set" click on any
  // normal set (SoundCloud sets are rarely bigger); larger sets need a second click after 5 s, and
  // the URLs the cap dropped report false so the plugin leaves them clickable.
  const DL_WINDOW_MS = 5000, DL_CAP = 200;
  let last = 0, burst = 0, dlStart = -Infinity, dlCount = 0, dlSeen = new Set();
  // Returns true only when the message was actually forwarded, so callers (the downloads plugin)
  // never mark work as done that the guards dropped.
  const send = (type, value) => {
    if (typeof type !== "string") return false;
    // Downloads enqueue real work and disk writes, so like the menu actions they need a live user
    // gesture (the panel button click provides it); page scripts cannot download unattended.
    const needsActivation = type === "DlAdd" || ACTION_TYPES.has(type);
    if (!needsActivation && !DATA_TYPES.has(type)) return false;
    if (needsActivation && !(navigator.userActivation && navigator.userActivation.isActive)) return false;
    const now = Date.now();
    const payload = String(value == null ? "" : value).slice(0, 600);
    if (type === "DlAdd") {
      // Own budget so a big set neither is cut off by nor starves the 60/s player-data budget.
      if (now - dlStart > DL_WINDOW_MS) { dlStart = now; dlCount = 0; dlSeen = new Set(); }
      if (dlSeen.has(payload) || dlCount >= DL_CAP) return false;
      dlSeen.add(payload);
      dlCount++;
    } else {
      if (now - last > 1000) { last = now; burst = 0; }
      if (++burst > 60) return false; // flood guard
    }
    ipcRenderer.sendToHost("tunely", type, payload);
    return true;
  };
  // Rave window (pop-out for OBS): plugins/rave.js hands over one analysed frame per frame (plugins/rave-frame.js
  // format) and short preset-sync strings. Data only, on their own channel with their own budgets, so the visualizer
  // neither starves nor is starved by the player-data budget above. Main and the window check every byte again.
  const RAVE_FRAME_BYTES = 3136, RAVE_SYNC_MAX = 1000;
  let rfAt = 0, rfN = 0, rsAt = 0, rsN = 0;
  const raveFrame = (bytes) => {
    if (!bytes || typeof bytes !== "object" || !ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1 || bytes.byteLength !== RAVE_FRAME_BYTES) return false;
    const now = Date.now();
    if (now - rfAt > 1000) { rfAt = now; rfN = 0; }
    if (++rfN > 75) return false;
    ipcRenderer.sendToHost("tunely-rave", "frame", bytes);
    return true;
  };
  const raveSync = (s) => {
    if (typeof s !== "string" || !s || s.length > RAVE_SYNC_MAX) return false;
    const now = Date.now();
    if (now - rsAt > 1000) { rsAt = now; rsN = 0; }
    if (++rsN > 20) return false;
    ipcRenderer.sendToHost("tunely-rave", "sync", s);
    return true;
  };
  contextBridge.exposeInMainWorld("__tunelyBus", Object.freeze({ send, raveFrame, raveSync }));
}
