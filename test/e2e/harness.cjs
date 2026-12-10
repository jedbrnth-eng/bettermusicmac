"use strict";
// Runs the real main.js inside Electron with a throwaway profile (E2E_PROFILE) and runs one phase (E2E_PHASE),
// writing a JSON result to E2E_OUT. Media keys and the system browser are stubbed so a test run never touches the
// user's other apps. Used by test/e2e/*.test.js only (not packaged).
const path = require("node:path");
const fs = require("node:fs");
const { app, shell, globalShortcut, webContents, session, BrowserWindow } = require("electron");
const REPO = path.join(__dirname, "..", "..");
app.setPath("userData", process.env.E2E_PROFILE);
shell.openExternal = async () => {};
globalShortcut.register = () => true;
// this harness is the app entry, so resolve main.js's relative loadFile() against the repo
BrowserWindow.prototype.loadFile = function (f, o) { return this.webContents.loadFile(path.isAbsolute(f) ? f : path.join(REPO, f), o); };
require(path.join(REPO, "main.js"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
const finish = () => { fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(out)); app.quit(); };
app.whenReady().then(async () => {
  let guest;
  for (let i = 0; i < 80 && !guest; i++) { await sleep(250); guest = webContents.getAllWebContents().find((w) => w.getType() === "webview"); }
  if (!guest) { out.error = "no guest"; return finish(); }
  // main.js runs scripts in the view only while it shows SoundCloud (src/main/view-guard.js), checked when
  // the call is made. A call made before the view's first page commits is refused, not queued until it loads, so wait
  // for SoundCloud before acting as its page (window.open below, navigator.userAgent at the end).
  const { isSoundCloudPage } = require(path.join(REPO, "core", "urls"));
  for (let i = 0; i < 120 && !isSoundCloudPage(guest.getURL()); i++) await sleep(250);
  out.guestUsesDefaultSession = guest.session === session.defaultSession;
  out.persistent = guest.session.isPersistent();
  out.storagePath = guest.session.storagePath;
  const NAME = "tunely_e2e_dummy";
  if (process.env.E2E_PHASE === "write") {
    await guest.session.cookies.set({ url: "https://soundcloud.com", name: NAME, value: "dummy-" + process.env.E2E_NONCE,
      secure: true, expirationDate: Math.floor(Date.now() / 1000) + 3600 });
    // a sign-in popup opened by the SoundCloud view must share the view's cookie jar
    await guest.executeJavaScript("window.__p = window.open('about:blank'); !!window.__p", true).catch(() => {});
    let popup;
    for (let i = 0; i < 20 && !popup; i++) { await sleep(250); popup = webContents.getAllWebContents().find((w) => w.getType() === "window" && w.getURL() === "about:blank"); }
    out.popupOpened = !!popup;
    out.popupSharesSession = !!popup && popup.session === guest.session;
    out.popupNode = popup ? await popup.executeJavaScript("typeof require + ',' + typeof process") : null;
    // The popup navigates itself (SoundCloud points it at the provider), like a real Google sign-in popup does.
    if (popup) {
      // Serve a stand-in for accounts.google.com locally (an in-app host, so the popup guard lets it through); no network.
      const { net } = require("electron");
      const seen = [];
      guest.session.protocol.handle("https", (req) => {
        if (new URL(req.url).hostname !== "accounts.google.com") return net.fetch(req, { bypassCustomProtocolHandlers: true });
        seen.push(req.headers.get("user-agent"));
        return new Response("<p>stand-in</p>", { headers: { "content-type": "text/html" } });
      });
      await guest.executeJavaScript(`window.__p.location.href = "https://accounts.google.com/e2e-popup"; 1`, true).catch(() => {});
      for (let i = 0; i < 20 && !seen.length; i++) await sleep(250);
      await sleep(300);
      out.popupHeaderUA = seen[0] || null;
      out.popupUA = await popup.executeJavaScript("navigator.userAgent").catch(() => null);
      out.popupPrefs = popup.getLastWebPreferences ? (({ sandbox, contextIsolation, nodeIntegration }) => ({ sandbox, contextIsolation, nodeIntegration }))(popup.getLastWebPreferences()) : null;
      guest.session.protocol.unhandle("https");
    }
  } else {
    const c = await guest.session.cookies.get({ name: NAME });
    out.cookieValue = c.length ? c[0].value : null;
  }
  out.guestUA = await guest.executeJavaScript("navigator.userAgent").catch(() => null);
  finish(); // app.quit(): the real quit path (before-quit flushes the cookie store)
});
