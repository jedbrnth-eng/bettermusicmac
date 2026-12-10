// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
const { Menu, app } = require("electron");
const { THEMES } = require("../../core/themes");
const { playerPlusMenuItems } = require("./nowplaying"); // Player+

/**
 * Application menu. Accelerators here only fire while the app is focused (no global grabs),
 * except media keys, which main.js registers globally.
 * @param {{send:(ch:string,...a:any[])=>void, toggleMini:()=>void, showMain:()=>void, state:{theme:string, mini:boolean}}} ctx
 */
function buildMenu(ctx) {
  const isMac = process.platform === "darwin";
  const send = ctx.send;
  const template = [
    ...(isMac ? [{
      label: "BetterMusicMac", // app.name is the storage name (main.js); people see the display name
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => { ctx.showMain(); send("appReqOpenSettings", "preferences"); } },
        ...(ctx.importBscLogin ? [{ label: "Import Login from BetterSoundCloud…", click: () => ctx.importBscLogin() }] : []),
        { type: "separator" },
        { role: "hide" }, { role: "hideOthers" }, { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    }] : []),
    {
      label: "Playback",
      submenu: [
        { label: "Play / Pause", accelerator: "CmdOrCtrl+Alt+P", click: () => send("appReqMediaPlayPause") },
        { label: "Next Track", accelerator: "CmdOrCtrl+Alt+Right", click: () => send("appReqMediaNextTrack") },
        { label: "Previous Track", accelerator: "CmdOrCtrl+Alt+Left", click: () => send("appReqMediaPreviousTrack") },
        { type: "separator" },
        { label: "Mini-player", type: "checkbox", checked: ctx.state.mini, accelerator: "CmdOrCtrl+Shift+M", click: () => ctx.toggleMini() },
        { label: "Song Showcase", accelerator: "CmdOrCtrl+Shift+S", click: () => send("appReqShowcase") },
        { label: "Lyrics", accelerator: "CmdOrCtrl+Shift+L", click: () => send("appReqLyrics") },
        // Rave mode (visualizer). Ctrl+Shift+V is plain-text paste on Windows/Linux, so those get Ctrl+Alt+V.
        { label: "Rave Mode", accelerator: isMac ? "Cmd+Shift+V" : "Ctrl+Alt+V", click: () => { ctx.showMain(); send("appReqRave"); } },
        // Rave window: the visuals alone in their own window, for OBS (Window Capture "BetterMusicMac Rave")
        { label: "Rave Window (for OBS)", type: "checkbox", checked: !!(ctx.state && ctx.state.raveWin), click: () => { if (ctx.toggleRaveWindow) ctx.toggleRaveWindow(); } },
        // Mix chapters. In the page plain `.` / `,` do next / previous; no accelerators, so typing them is never eaten.
        { label: "Next Chapter (.)", click: () => { ctx.showMain(); send("appReqChapter", "next"); } },
        { label: "Previous Chapter (,)", click: () => { ctx.showMain(); send("appReqChapter", "prev"); } },
        { label: "Chapter List…", click: () => { ctx.showMain(); send("appReqChapter", "list"); } },
      ],
    },
    {
      label: "Downloads",
      submenu: [
        { label: "Downloads Panel", accelerator: "CmdOrCtrl+Alt+D", click: () => { ctx.showMain(); send("appReqOpenDownloads"); } },
        { label: "Download This Page", accelerator: "CmdOrCtrl+Alt+Down", click: () => send("appReqDlCurrent") },
        // [dl-1101] the track in the player bar, wherever you are browsing
        { label: "Download What's Playing", accelerator: "CmdOrCtrl+Shift+D", click: () => (ctx.downloadPlaying ? ctx.downloadPlaying() : send("appReqDlPlaying")) },
        { type: "separator" },
        { label: "Sleep Timer", submenu: [15, 30, 45, 60, 90].map((m) => ({ label: `${m} minutes`, click: () => ctx.sleepSet(m) }))
          .concat([{ type: "separator" }, { label: "Off", click: () => ctx.sleepSet(0) }]) },
        { type: "separator" },
        { label: "Open Downloads Folder", click: () => ctx.openDownloadsFolder && ctx.openDownloadsFolder() },
      ],
    },
    {
      label: "Navigate",
      submenu: [
        // A menu accelerator fires whatever has focus inside the window (the SoundCloud webview usually does);
        // the shell's own Cmd+K listener only sees keys while the shell document is focused.
        { label: "Command Palette", accelerator: "CmdOrCtrl+K", click: () => { ctx.showMain(); send("appReqPalette"); } },
        { type: "separator" },
        { label: "Go to URL…", accelerator: "CmdOrCtrl+L", click: () => send("appReqGotoUrl") },
        { label: "Back", accelerator: "CmdOrCtrl+[", click: () => send("appReqBack") },
        { label: "Forward", accelerator: "CmdOrCtrl+]", click: () => send("appReqForward") },
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => send("appReqCtrlR") },
        { label: "Reload (F5)", accelerator: "F5", visible: false, click: () => send("appReqF5") },
      ],
    },
    {
      label: "Appearance",
      submenu: [
        ...THEMES.map((t, i) => ({
          label: t.name,
          type: "radio",
          checked: ctx.state.theme === t.id,
          accelerator: i < 9 ? `CmdOrCtrl+Alt+${i + 1}` : undefined,
          click: () => send("appReqTheme", t.id),
        })),
        { type: "separator" },
        { label: "Next Theme", accelerator: "CmdOrCtrl+Alt+T", click: () => send("appReqCycleTheme") },
        { label: "Listening Stats…", accelerator: "CmdOrCtrl+Alt+S", click: () => { ctx.showMain(); send("appReqOpenSettings", "stats"); } },
      ],
    },
    // ---- Player+ (seek, speed, pitch, A-B loop, like, copy link) ----
    { label: "Player+", submenu: playerPlusMenuItems(send) },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "togglefullscreen" },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        { type: "separator" },
        { label: "Developer Tools (player view)", accelerator: "CmdOrCtrl+Alt+I", click: () => send("appReqDevtools") },
      ],
    },
    { role: "windowMenu" },
  ];
  return Menu.buildFromTemplate(template);
}

module.exports = { buildMenu };
