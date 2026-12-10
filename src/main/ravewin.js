// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Rave window: a pop-out window that shows ONLY the Rave mode visuals, for OBS (Window Capture, title "BetterMusicMac Rave").
// Architecture (why not stream the page's canvas): the page (plugins/rave.js) keeps the audio side - analysers on
// SoundCloud's own AudioContext, beat clock, auto-advance - and sends each analysed frame (3 KB: three
// byte waveforms + a few numbers, plugins/rave-frame.js) and every preset decision. This window runs its own copy of
// the same renderers from that data. No audio and no video ever leave the page; closing the window stops the feed.
// Path: page -> guest preload (sendToHost) -> shell (only while the pop-out is on) -> here (sender-checked shell IPC,
// format-checked, rate-capped) -> this window's preload -> its page (checked again).
// The window: sandboxed, isolated, no Node, its own deny-all session (main.js), local file only, strict CSP, no
// navigation or popups (main.js guards by role), never throttled in the background (OBS captures it while covered).
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const F = require("../../plugins/rave-frame");
const { fitWindowState } = require("../../core/window-bounds");

const DIR = path.join(__dirname, "..", "ravewin");
const HTML = path.join(DIR, "ravewin.html");
const RAVEWIN_URL = pathToFileURL(HTML).href;
const PARTITION = "tunely-ravewin";
const DEFAULT_SIZE = { width: 960, height: 540 };
const MIN_SIZE = { width: 320, height: 180 };
const COMMANDS = new Set(["next", "prev", "close", "text", "fullscreen", "hinted"]);
const MAX_FPS = 90; // the page sends 60; headroom for timer jitter, a hard stop for a flood

/**
 * @param {{ BrowserWindow: any, fs: { readFileSync: Function, writeFileSync: Function }, prefsFile: () => string,
 *   getWorkAreas: () => Array<{x:number,y:number,width:number,height:number}>, onState?: (on:boolean)=>void,
 *   onCmd?: (cmd:"next"|"prev")=>void, beforeCreate?: ()=>void, log?: Function, now?: ()=>number,
 *   setTimeout?: Function, clearTimeout?: Function }} deps
 */
function createRaveWindow(deps) {
  const { BrowserWindow, fs } = deps;
  const onState = deps.onState || (() => {});
  const onCmd = deps.onCmd || (() => {});
  const beforeCreate = deps.beforeCreate || (() => {});
  const now = deps.now || Date.now;
  const later = deps.setTimeout || setTimeout, cancel = deps.clearTimeout || clearTimeout;
  let win = null, loaded = false, lastSync = "", rateAt = 0, rateN = 0, saveTimer = 0;
  const counts = { frames: 0, dropped: 0, syncs: 0, bubbles: 0, bubblesHeld: 0 };

  function loadPrefs() {
    let o = null;
    try { o = JSON.parse(fs.readFileSync(deps.prefsFile(), "utf8")); } catch (_) { o = null; }
    o = o && typeof o === "object" && !Array.isArray(o) ? o : {};
    const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    return { x: num(o.x), y: num(o.y), width: num(o.width), height: num(o.height), showText: o.showText === true, hinted: o.hinted === true };
  }
  let prefs = loadPrefs();
  function savePrefs() { try { fs.writeFileSync(deps.prefsFile(), JSON.stringify(prefs)); } catch (_) { /* non-fatal */ } }
  const sendPrefs = () => { if (isOpen() && loaded) win.webContents.send("rave:prefs", { showText: prefs.showText, hinted: prefs.hinted }); };

  function isOpen() { return !!win && !win.isDestroyed(); }
  /** Is this IPC event from the Rave window's own page (top frame, exact file URL)? */
  function isSender(e) {
    try { return isOpen() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && e.senderFrame.url === RAVEWIN_URL; } catch (_) { return false; }
  }

  function open() {
    if (isOpen()) { win.show(); win.focus(); return win; }
    prefs = loadPrefs();
    const b = fitWindowState(prefs, deps.getWorkAreas(), DEFAULT_SIZE, MIN_SIZE);
    beforeCreate();
    win = new BrowserWindow({
      ...(b.x !== undefined ? { x: b.x, y: b.y } : {}),
      width: b.width, height: b.height, minWidth: MIN_SIZE.width, minHeight: MIN_SIZE.height,
      title: "BetterMusicMac Rave", // OBS lists windows by title
      frame: false, resizable: true, fullscreenable: true, maximizable: true, hasShadow: true,
      backgroundColor: "#000000",
      webPreferences: {
        preload: path.join(DIR, "preload.js"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        webSecurity: true,
        backgroundThrottling: false, // keep drawing while other windows cover it (Window Capture still sees it)
        partition: PARTITION,
        additionalArguments: ["--tunely-role=ravewin"],
      },
    });
    loaded = false;
    const me = win;
    me.webContents.setAudioMuted(true); // visuals only, belt and braces: the page has no audio to play anyway
    me.on("page-title-updated", (e) => e.preventDefault());
    me.webContents.on("did-finish-load", () => {
      if (win !== me) return;
      loaded = true;
      sendPrefs();
      if (lastSync) me.webContents.send("rave:sync", lastSync);
      onState(true);
    });
    const scheduleSave = () => {
      cancel(saveTimer);
      saveTimer = later(() => {
        if (win !== me || !isOpen() || win.isFullScreen()) return;
        const r = win.getBounds();
        Object.assign(prefs, { x: r.x, y: r.y, width: r.width, height: r.height });
        savePrefs();
      }, 400);
    };
    me.on("resize", scheduleSave);
    me.on("move", scheduleSave);
    me.on("closed", () => {
      if (win !== me) return;
      win = null; loaded = false; lastSync = "";
      onState(false);
    });
    me.loadFile(HTML);
    return me;
  }
  function close() { if (isOpen()) win.close(); }
  function toggle() { if (isOpen()) close(); else open(); return isOpen(); }

  /** One analysed frame from the page (via the trusted shell). Forwarded as is when it checks out. */
  function frame(bytes) {
    if (!isOpen() || !loaded) return false;
    if (!F.checkFrame(bytes)) { counts.dropped++; return false; }
    const t = now();
    if (t - rateAt > 1000) { rateAt = t; rateN = 0; }
    if (++rateN > MAX_FPS) { counts.dropped++; return false; }
    win.webContents.send("rave:frame", bytes);
    counts.frames++;
    return true;
  }
  /** Preset sync from the page. Kept (a window that is still loading gets it on load) and forwarded. A comment bubble
   *  rides along only while the window's track-text toggle is on (streaming privacy: off = the window never gets the
   *  text), and is never kept for replay. */
  function sync(s) {
    if (!isOpen() || typeof s !== "string") return false;
    const p = F.parseSync(s);
    if (!p) return false;
    let out = s;
    if (p.bubble) {
      const bare = F.makeSync(Object.assign({}, p, { bubble: null }));
      lastSync = bare;
      if (prefs.showText) counts.bubbles++; else { out = bare; counts.bubblesHeld++; }
    } else lastSync = s;
    if (loaded) win.webContents.send("rave:sync", out);
    counts.syncs++;
    return true;
  }
  /** A key pressed in the Rave window (fixed set; isSender() checked by the caller). */
  function command(cmd) {
    if (typeof cmd !== "string" || !COMMANDS.has(cmd) || !isOpen()) return false;
    switch (cmd) {
      case "next": case "prev": onCmd(cmd); break; // the page steps the preset; the change comes back as sync
      case "close": close(); break; // Esc: this window only
      case "fullscreen": win.setFullScreen(!win.isFullScreen()); break;
      case "text": prefs.showText = !prefs.showText; savePrefs(); sendPrefs(); break;
      case "hinted": if (!prefs.hinted) { prefs.hinted = true; savePrefs(); } break;
    }
    return true;
  }

  return { open, close, toggle, isOpen, isSender, frame, sync, command, stats: () => ({ ...counts, open: isOpen(), loaded }) };
}

module.exports = { createRaveWindow, RAVEWIN_URL, PARTITION };
