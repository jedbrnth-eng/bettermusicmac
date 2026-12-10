// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Sender-validated IPC. Every channel the shell can reach goes through on()/handle(): the message must come
// from the top frame of the main window AND that frame must currently be showing the packaged shell page
// (exact file URL, fragment ignored). Anything else (the SoundCloud webview, a popup, a navigated shell)
// is dropped without a reply. There is deliberately no generic "run this" channel.
const { isShellUrl } = require("../../core/urls");

function createIpc({ ipcMain, getShell, shellUrl, log = () => {} }) {
  function trusted(e) {
    try {
      const sc = getShell();
      const f = e && e.senderFrame;
      return !!sc && !sc.isDestroyed() && e.sender === sc && !!f && f === sc.mainFrame && isShellUrl(f.url, shellUrl);
    } catch (_) { return false; }
  }
  function on(channel, fn) {
    ipcMain.on(channel, (e, ...args) => {
      if (!trusted(e)) { log("rejected IPC (untrusted sender):", channel); return; }
      try { fn(e, ...args); } catch (err) { log("IPC handler failed:", channel, err && err.message); }
    });
  }
  function handle(channel, fn) {
    ipcMain.handle(channel, async (e, ...args) => {
      if (!trusted(e)) { log("rejected IPC (untrusted sender):", channel); return { ok: false, error: "rejected" }; }
      try { return await fn(e, ...args); } catch (err) { return { ok: false, error: String((err && err.message) || err).slice(0, 300) }; }
    });
  }
  return { on, handle, trusted };
}

module.exports = { createIpc };
