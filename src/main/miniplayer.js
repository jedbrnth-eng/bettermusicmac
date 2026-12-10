// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
const { BrowserWindow, screen, app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { fitBounds } = require("../../core/window-bounds");

const SIZE = { width: 380, height: 112 };
const MINI_URL = require("node:url").pathToFileURL(path.join(__dirname, "..", "mini", "mini.html")).href;
let win = null;
let lastTrack = null;
const hooks = { beforeCreate: () => {} }; // main.js announces the window's role just before it is created

function boundsFile() {
  return path.join(app.getPath("userData"), "mini-bounds.json");
}
function loadSaved() {
  try { return JSON.parse(fs.readFileSync(boundsFile(), "utf8")); } catch (_) { return null; }
}

function isOpen() {
  return !!win && !win.isDestroyed();
}

/** Is this IPC event from the mini window's own page? */
function isSender(e) {
  try { return isOpen() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && e.senderFrame.url === MINI_URL; } catch (_) { return false; }
}

function open() {
  if (isOpen()) { win.show(); return win; }
  const b = fitBounds(loadSaved(), screen.getAllDisplays().map((d) => d.workArea), SIZE);
  hooks.beforeCreate();
  win = new BrowserWindow({
    ...b,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    title: "BetterMusicMac Mini",
    webPreferences: {
      preload: path.join(__dirname, "..", "mini", "preload.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: ["--tunely-role=mini"],
      partition: "tunely-mini", // isolated from the SoundCloud session and its request hooks
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, "..", "mini", "mini.html"));
  win.webContents.on("did-finish-load", () => lastTrack && win.webContents.send("mini-track", lastTrack));
  let t;
  win.on("moved", () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (!isOpen()) return;
      const [x, y] = win.getPosition();
      try { fs.writeFileSync(boundsFile(), JSON.stringify({ x, y })); } catch (_) { /* non-fatal */ }
    }, 400);
  });
  win.on("closed", () => { win = null; });
  return win;
}

function close() {
  if (isOpen()) win.close();
}
function toggle() {
  isOpen() ? close() : open();
  return isOpen();
}
function update(track) {
  lastTrack = track;
  if (isOpen() && !win.webContents.isLoading()) win.webContents.send("mini-track", track);
}

module.exports = { open, close, toggle, update, isOpen, isSender, MINI_URL, hooks };
