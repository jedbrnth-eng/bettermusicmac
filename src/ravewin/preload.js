// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Rave window preload (sandboxed, context-isolated). The page gets four things: send one of six fixed key commands,
// and ONE listener each for frames, preset sync and prefs. The IPC event object never reaches the page; the page checks
// every frame and sync message itself again (plugins/rave-frame.js).
const { contextBridge, ipcRenderer } = require("electron");

const COMMANDS = new Set(["next", "prev", "close", "text", "fullscreen", "hinted"]);
const once = (channel) => {
  let taken = false;
  return (cb) => {
    if (taken || typeof cb !== "function") return false;
    taken = true;
    ipcRenderer.on(channel, (_e, v) => cb(v));
    return true;
  };
};

contextBridge.exposeInMainWorld("tunelyRaveWin", Object.freeze({
  cmd: (c) => { const s = String(c); if (COMMANDS.has(s)) ipcRenderer.send("ravewin-cmd", s); },
  onFrame: once("rave:frame"),
  onSync: once("rave:sync"),
  onPrefs: once("rave:prefs"),
}));
