"use strict";
// Runs the real main.js inside Electron with a throwaway profile and drives the SHELL page (downloads panel, sleep
// timer label, command palette, library scan), writing a JSON result to E2E_OUT. Network-free where it matters: the
// dl engine is paused before anything is queued, so nothing is fetched. Used by test/e2e/shell-panel.test.js only.
const path = require("node:path");
const fs = require("node:fs");
const { app, shell, globalShortcut, webContents, BrowserWindow, Menu, ipcMain } = require("electron");
const REPO = path.join(__dirname, "..", "..");
app.setPath("userData", process.env.E2E_PROFILE);
shell.openExternal = async () => {};
shell.openPath = async () => "";
globalShortcut.register = () => true;
BrowserWindow.prototype.loadFile = function (f, o) { return this.webContents.loadFile(path.isAbsolute(f) ? f : path.join(REPO, f), o); };

// 405 tiny audio files in the downloads folder: the library scan must cap at 400.
const DL = path.join(process.env.E2E_PROFILE, "Downloads");
fs.mkdirSync(path.join(DL, "sub"), { recursive: true });
for (let i = 0; i < 405; i++) fs.writeFileSync(path.join(DL, i % 2 ? "sub" : "", `t${i}.mp3`), Buffer.from("ID3"));

// Count IPC invocations per channel (in-flight guard check).
const ipcCount = {};
const origHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (ch, fn) => origHandle(ch, (...a) => { ipcCount[ch] = (ipcCount[ch] || 0) + 1; return fn(...a); });

// Sleep timer: while armed, the next minutes-long setTimeout (the sleep timer's) fires after SLEEP_FIRE_MS instead.
const SLEEP_FIRE_MS = 6000;
let shrinkNext = false;
const origSetTimeout = global.setTimeout;
global.setTimeout = function (fn, ms, ...rest) {
  if (shrinkNext && ms >= 60000 && ms % 60000 === 0) { shrinkNext = false; ms = SLEEP_FIRE_MS; }
  return origSetTimeout(fn, ms, ...rest);
};

require(path.join(REPO, "main.js"));

const sleep = (ms) => new Promise((r) => origSetTimeout(r, ms));
const out = {};
const finish = () => { fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(out)); app.quit(); };
function findItem(items, pred) {
  for (const it of items || []) {
    if (pred(it)) return it;
    const sub = it.submenu && findItem(it.submenu.items, pred);
    if (sub) return sub;
  }
  return null;
}

app.whenReady().then(async () => {
  try {
    let guest, shellWc;
    for (let i = 0; i < 80 && !(guest && shellWc); i++) {
      await sleep(250);
      const all = webContents.getAllWebContents();
      guest = all.find((w) => w.getType() === "webview");
      shellWc = all.find((w) => w.getType() === "window" && /app\/index\.html$/.test(w.getURL()));
    }
    if (!shellWc) { out.error = "no shell"; return finish(); }
    const sh = (code) => shellWc.executeJavaScript(code, true);
    for (let i = 0; i < 40 && !(await sh("typeof openDlPanel === 'function' && typeof cmdOpen === 'function'").catch(() => false)); i++) await sleep(250);
    for (let i = 0; i < 40 && !Menu.getApplicationMenu(); i++) await sleep(250);
    const menu = Menu.getApplicationMenu();
    await sh(`window.__toasts = []; { const o = window.dlToast; window.dlToast = (t) => { window.__toasts.push(String(t)); return o(t); }; } 1`);

    // 1. sleep timer set from the menu BEFORE the panel was ever opened; label must count down, then turn off.
    const sleep15 = findItem(menu.items, (it) => it.label === "15 minutes");
    shrinkNext = true;
    const setAt = Date.now();
    sleep15.click();
    await sleep(300);
    await sh("openDlPanel(); 1");
    await sleep(900);
    out.sleepLabel1 = await sh("[...document.querySelectorAll('#dlpanel .dlnote')].map((n) => n.textContent).find((t) => /^Sleep timer/.test(t))");
    await sleep(2100);
    out.sleepLabel2 = await sh("[...document.querySelectorAll('#dlpanel .dlnote')].map((n) => n.textContent).find((t) => /^Sleep timer/.test(t))");
    await sleep(Math.max(0, SLEEP_FIRE_MS + 1500 - (Date.now() - setAt)));
    out.sleepLabelAfterExpire = await sh("[...document.querySelectorAll('#dlpanel .dlnote')].map((n) => n.textContent).find((t) => /^Sleep timer/.test(t))");

    // 2. page-driven DlAdd: a real success says Queued, a refusal says why (engine paused so nothing downloads).
    await sh("tunelyApi.dlPaused(true)");
    const dladd = (u) => sh(`(() => { const ev = new Event("ipc-message"); ev.channel = "tunely"; ev.args = ["DlAdd", ${JSON.stringify(u)}]; webview.dispatchEvent(ev); return 1; })()`);
    const URL1 = "https://soundcloud.com/e2e-artist/e2e-track";
    await sh("window.__toasts = []; 1");
    await dladd(URL1);
    await sleep(500);
    out.dladdFirstToasts = await sh("window.__toasts");
    await sleep(1700); // past the burst window
    await sh("window.__toasts = []; 1");
    await dladd("https://soundcloud.com/discover"); // passes the page bus shape check, refused by main (not a track/set)
    await sleep(500);
    out.dladdRefusedToasts = await sh("window.__toasts");

    // 3. Command palette from the app menu (works whatever has focus), no double toggle with the document listener.
    const pal = findItem(menu.items, (it) => it.label === "Command Palette");
    out.paletteAccelerator = pal ? pal.accelerator : null;
    const palOpen = () => sh("!!document.getElementById('cmdbar') && !document.getElementById('cmdbar').classList.contains('dlhide')");
    if (pal) {
      if (guest) guest.focus();
      pal.click();
      await sleep(400);
      out.paletteOpenedByMenu = await palOpen();
      await sh("cmdClose(); 1");
      await sleep(400);
      // the same Cmd+K seen by both the shell document and the menu accelerator: must open exactly once
      await sh(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: false, bubbles: true })); 1`);
      pal.click();
      await sleep(400);
      out.paletteOpenAfterBoth = await palOpen();
      await sh("cmdClose(); 1");
    }

    // 4 + 5. queue rows: updated in place, no Remove on a downloading row; overlapping refreshes coalesce.
    await sh("closeDlPanel(); 1");
    out.rows = await sh(`(() => {
      const J = (pct, state) => [{ id: 9001, url: "https://soundcloud.com/a/b", kind: "track", state, pct, attempts: 1 },
                                 { id: 9002, url: "https://soundcloud.com/a/c", kind: "track", state: "queued", pct: 0, attempts: 0 }];
      const host = document.getElementById("dljobs");
      dlRenderJobs(J(10, "downloading"));
      const row = host.children[0];
      const btn = row.querySelector("button");
      dlRenderJobs(J(60, "downloading"));
      const row2 = host.children[0];
      const fill = row2.querySelector(".dlbar > div");
      return {
        sameRow: row === row2,
        sameButtonNode: btn ? row2.contains(btn) : null,
        width: fill ? fill.style.width : null,
        downloadingButtons: [...row2.querySelectorAll("button")].map((b) => b.textContent),
        queuedButtons: [...host.children[1].querySelectorAll("button")].map((b) => b.textContent),
        rowCount: host.querySelectorAll(".dlrow").length,
      };
    })()`);
    await sh("openDlPanel(); 1");
    await sleep(800);
    ipcCount["dl:list"] = 0;
    await sh("Promise.all([dlPanelRefresh(), dlPanelRefresh(), dlPanelRefresh(), dlPanelRefresh(), dlPanelRefresh()]).then(() => 1)");
    await sleep(600);
    out.dlListCalls = ipcCount["dl:list"];

    // 6. library scan: 405 files on disk, the scan returns at most 400.
    out.libraryCount = await sh("tunelyApi.libraryRefresh().then((r) => (r && r.entries ? r.entries.length : -1))");
  } catch (err) {
    out.error = String(err && err.stack || err);
  }
  finish();
});
