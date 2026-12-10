// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The SoundCloud view's guards in the REAL main.js (#55 cross-family review). main.js is loaded against a stub
// Electron and its own web-contents-created handler is driven with a fake view.
//  P1: the view followed any HTTP redirect. will-navigate does not fire for a 30x, and main.js skipped will-redirect
//      for the view, so a redirect from SoundCloud or a sign-in host could land it on any site (with the session's
//      cookies and popups). Now a top-page redirect off the in-app hosts is stopped (and handed to the browser if it is
//      a web link); frames inside the page (ads among them) still redirect as they like and open nothing.
//  P2: the shell checks "is the view on SoundCloud?" and then, a step later, the main process runs the script or CSS
//      in the view. A sign-in page that commits in between got it (plugins, the theme, the user's Custom JS). Now the
//      main process checks the view's committed URL at the moment it runs anything there.
const test = require("node:test");
const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

function deep(name = "stub") {
  const fn = function () { return deep(name + "()"); };
  return new Proxy(fn, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      if (k === "getPath") return () => fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tun-"));
      if (k === "whenReady") return () => new Promise(() => {});
      if (k === "platform") return "darwin";
      return deep(name + "." + String(k));
    },
    construct() { return deep(name + "#new"); },
    apply() { return deep(name + "()"); },
  });
}

const rec = { app: {}, opened: [] };
function electronStub() {
  const base = deep("electron");
  const appBase = deep("app");
  const app = new Proxy(appBase, { get(t, k) {
    if (k === "on") return (ev, fn) => { (rec.app[ev] = rec.app[ev] || []).push(fn); return app; };
    return t[k];
  } });
  const shell = { openExternal: async (u) => { rec.opened.push(u); }, openPath: async () => "", showItemInFolder() {}, beep() {} };
  return new Proxy({}, { get(_t, k) { return k === "app" ? app : k === "shell" ? shell : base[k]; } });
}

let created = null;
function mainHandler() {
  if (created) return created;
  const stub = electronStub();
  const orig = Module._load;
  Module._load = function (req) { return req === "electron" ? stub : orig.apply(this, arguments); };
  try {
    try { require(path.join(__dirname, "..", "main.js")); } catch (_) { /* the stubs stop main.js late; the guards are set up first */ }
  } finally { Module._load = orig; }
  created = (rec.app["web-contents-created"] || [])[0];
  assert.equal(typeof created, "function", "main.js registers its web-contents-created guard");
  return created;
}

function fakeContents(type, url) {
  const c = new EventEmitter();
  Object.assign(c, {
    url, ran: [], css: [],
    getType: () => type, getURL: () => c.url, isDestroyed: () => false,
    setWindowOpenHandler(fn) { c.openHandler = fn; },
    executeJavaScript(code, gesture) { c.ran.push([code, gesture]); return Promise.resolve("ran"); },
    insertCSS(css, opts) { c.css.push([css, opts]); return Promise.resolve("key"); },
  });
  c.mainFrame = { get url() { return c.url; }, parent: null };
  return c;
}
/** Emit will-redirect the way Electron 45 does: a details event first, then the old positional arguments. */
function redirect(c, url, isMainFrame) {
  let prevented = false;
  const details = { url, isMainFrame, isSameDocument: false, preventDefault() { prevented = true; } };
  c.emit("will-redirect", details, url, false, isMainFrame);
  return prevented;
}

test("the SoundCloud view: a top-page redirect off the in-app hosts is stopped; sign-in chains and frames are not", () => {
  const onCreated = mainHandler();
  const view = fakeContents("webview", "https://soundcloud.com/discover");
  onCreated({}, view);
  rec.opened.length = 0;
  assert.equal(redirect(view, "https://evil.example/landing", true), true, "open redirect to another site");
  assert.deepEqual(rec.opened, ["https://evil.example/landing"], "a web link goes to the system browser instead");
  assert.equal(redirect(view, "file:///etc/passwd", true), true, "file: is stopped");
  assert.equal(redirect(view, "javascript:alert(1)", true), true, "javascript: is stopped");
  assert.deepEqual(rec.opened, ["https://evil.example/landing"], "and neither is handed to the OS");
  // every hop of the sign-in chains the view may show stays in the view
  for (const url of ["https://secure.soundcloud.com/web-auth", "https://api-auth.soundcloud.com/connect/callback", "https://accounts.google.com/v3/signin/identifier",
    "https://accounts.youtube.com/accounts/SetSID", "https://accounts.google.co.th/accounts/SetSID", "https://idmsa.apple.com/appleauth/auth/signin", "https://m.facebook.com/login"]) {
    assert.equal(redirect(view, url, true), false, url);
  }
  // an ad frame inside SoundCloud's page redirecting is not a navigation of the view, and opens nothing
  assert.equal(redirect(view, "https://tpc.googlesyndication.com/simgad/1", false), false);
  assert.deepEqual(rec.opened, ["https://evil.example/landing"]);
});

test("popups keep their redirect guard", () => {
  const onCreated = mainHandler();
  const popup = fakeContents("window", "about:blank");
  onCreated({}, popup);
  assert.equal(redirect(popup, "https://evil.example/x", true), true);
  assert.equal(redirect(popup, "https://accounts.google.com/o/oauth2/auth", true), false);
});

test("the main process runs the shell's scripts and CSS in the view only while the view's committed page is SoundCloud", async () => {
  const onCreated = mainHandler();
  const view = fakeContents("webview", "https://soundcloud.com/discover");
  onCreated({}, view);
  assert.equal(await view.executeJavaScript("1 + 1", true), "ran");
  assert.equal(await view.insertCSS("body{}", { cssOrigin: "user" }), "key");
  assert.deepEqual(view.ran, [["1 + 1", true]], "SoundCloud: runs, with the user-gesture flag passed on");
  assert.deepEqual(view.css, [["body{}", { cssOrigin: "user" }]]);
  // the shell decided "SoundCloud", then a sign-in page committed before the script reached the view
  for (const url of ["https://accounts.google.com/v3/signin/identifier", "https://www.facebook.com/login.php", "https://soundcloud.com.evil.example/", "about:blank", ""]) {
    view.url = url;
    await assert.rejects(view.executeJavaScript("window.__customJs = document.cookie"), /soundcloud/i, url);
    await assert.rejects(view.insertCSS("html{display:none}"), /soundcloud/i, url);
  }
  assert.deepEqual(view.ran, [["1 + 1", true]], "nothing ran off SoundCloud");
  assert.equal(view.css.length, 1, "nothing was styled off SoundCloud");
  view.getURL = () => { throw new Error("destroyed"); };
  view.mainFrame = null;
  await assert.rejects(view.executeJavaScript("1"), /soundcloud/i, "a view that cannot say where it is gets nothing");
});

test("the shell's own window and popups are not wrapped (their scripts are Electron's and the harness's business)", () => {
  const onCreated = mainHandler();
  const popup = fakeContents("window", "https://accounts.google.com/");
  const before = popup.executeJavaScript;
  onCreated({}, popup);
  assert.equal(popup.executeJavaScript, before);
});
