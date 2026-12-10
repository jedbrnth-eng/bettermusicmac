// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("tunelyMini", {
  cmd: (c) => ipcRenderer.send("mini-cmd", String(c)),
  onTrack: (cb) => ipcRenderer.on("mini-track", (_e, data) => cb(data)),
});
