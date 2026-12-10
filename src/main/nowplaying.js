// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Player+ in the main process: the macOS Dock menu (Play/Pause, Next, Previous, current track) and the
// "Player+" application-menu items. Commands go to the shell as appReqPlayer(<command>); the shell checks them
// against core/player-plus.js COMMANDS again before acting.
const { dockItems, isCommand } = require("../../core/player-plus");

/**
 * @param {{app: any, Menu: any, send: (ch: string, ...a: any[]) => void, isMac: boolean}} deps
 */
function createDockMenu({ app, Menu, send, isMac }) {
  let lastSig = "";
  function update(snap) {
    if (!isMac || !app || !app.dock || typeof app.dock.setMenu !== "function") return false;
    const items = dockItems(snap);
    const sig = JSON.stringify(items);
    if (sig === lastSig) return false; // rebuild only when the title or play state changed
    lastSig = sig;
    const template = items.map((it) => (it.type === "separator" ? { type: "separator" } : {
      label: it.label,
      enabled: it.enabled,
      click: it.cmd && isCommand(it.cmd) ? () => send("appReqPlayer", it.cmd) : undefined,
    }));
    try { app.dock.setMenu(Menu.buildFromTemplate(template)); } catch (_) { return false; }
    return true;
  }
  return { update };
}

/** Accelerators. None clash with the existing menus (README shortcut table) or the Edit/View/Window roles. */
const SHORTCUTS = Object.freeze([
  { label: "Player+ Panel", cmd: "panel", accelerator: "CmdOrCtrl+Alt+O" },
  { type: "separator" },
  { label: "Seek Back 10 s", cmd: "seek-back", accelerator: "CmdOrCtrl+Alt+J" },
  { label: "Seek Forward 10 s", cmd: "seek-forward", accelerator: "CmdOrCtrl+Alt+L" },
  { type: "separator" },
  { label: "Slower", cmd: "speed-down", accelerator: "CmdOrCtrl+Alt+," },
  { label: "Faster", cmd: "speed-up", accelerator: "CmdOrCtrl+Alt+." },
  { label: "Normal Speed", cmd: "speed-reset", accelerator: "CmdOrCtrl+Alt+0" },
  { label: "Keep Pitch On / Off", cmd: "pitch-toggle" },
  { type: "separator" },
  { label: "Loop: Set A", cmd: "loop-a", accelerator: "CmdOrCtrl+Alt+A" },
  { label: "Loop: Set B", cmd: "loop-b", accelerator: "CmdOrCtrl+Alt+B" },
  { label: "Loop: Clear", cmd: "loop-clear", accelerator: "CmdOrCtrl+Alt+Backspace" },
  { type: "separator" },
  { label: "Like Current Track", cmd: "like", accelerator: "CmdOrCtrl+Alt+F" },
  { label: "Copy Track Link", cmd: "copy-link", accelerator: "CmdOrCtrl+Shift+C" },
]);

/** Menu template items for the "Player+" application menu. */
function playerPlusMenuItems(send) {
  return SHORTCUTS.map((s) => (s.type === "separator" ? { type: "separator" } : {
    label: s.label, accelerator: s.accelerator, click: () => send("appReqPlayer", s.cmd),
  }));
}

module.exports = { createDockMenu, playerPlusMenuItems, SHORTCUTS };
