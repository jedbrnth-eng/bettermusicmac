// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Web permissions (#55 cross-family review, P1). Electron grants every permission to every page unless the session
// says otherwise: camera, microphone, location, screen capture, MIDI, USB / HID / serial, clipboard reading,
// notifications... The default session holds the SoundCloud view, the sign-in pages it shows and their popups, and
// BetterMusicMac's own shell; the mini-player has its own session. Now: deny by default; allow only what a feature uses.
//   SoundCloud's own pages in the view: mediaKeySystem (Widevine), fullscreen, clipboard-sanitized-write (SoundCloud's
//   Copy link writes the clipboard; reading it stays denied). BetterMusicMac's shell: notifications (Player+ Now Playing).
// The real main.js is loaded against a stub Electron and its own handlers are asked.
const test = require("node:test");
const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.join(__dirname, "..");
const SHELL = "file:///Applications/BetterMusicMac.app/Contents/Resources/app/app/index.html";

// Everything Electron 45 may ask about, request or check.
const ALL = ["clipboard-read", "clipboard-sanitized-write", "deprecated-sync-clipboard-read", "display-capture", "fileSystem", "fullscreen",
  "geolocation", "hid", "idle-detection", "keyboardLock", "media", "mediaKeySystem", "midi", "midiSysex", "notifications", "openExternal",
  "pointerLock", "serial", "speaker-selection", "storage-access", "top-level-storage-access", "usb", "window-management", "unknown"];

test("decision table: deny by default; SoundCloud gets DRM, fullscreen and clipboard writing; the shell gets notifications", () => {
  const { permissionAllowed } = require("../core/permissions");
  const ask = (role, permission, pageUrl, requestingUrl = pageUrl) => permissionAllowed({ role, permission, pageUrl, requestingUrl, shellUrl: SHELL });
  const sc = "https://soundcloud.com/discover";
  const grantedOnSc = ALL.filter((p) => ask("guest", p, sc));
  assert.deepEqual(grantedOnSc.sort(), ["clipboard-sanitized-write", "fullscreen", "mediaKeySystem"]);
  assert.equal(ask("guest", "mediaKeySystem", "https://m.soundcloud.com/forss", "https://w.soundcloud.com"), true, "SoundCloud sub-domains and origins");
  // the view on any page that is not SoundCloud's, or a frame from elsewhere inside SoundCloud's page: nothing
  for (const page of ["https://accounts.google.com/v3/signin/identifier", "https://accounts.google.co.th/accounts/SetSID", "https://www.facebook.com/login.php",
    "https://appleid.apple.com/auth/authorize", "https://soundcloud.com.evil.example/", "http://soundcloud.com/", "about:blank", "", undefined]) {
    assert.deepEqual(ALL.filter((p) => ask("guest", p, page)), [], "view on " + page);
  }
  assert.equal(ask("guest", "mediaKeySystem", sc, "https://ads.example/frame.html"), false, "a third-party frame in SoundCloud's page");
  assert.equal(ask("guest", "fullscreen", sc, "https://accounts.google.com/gsi/iframe"), false, "Google's sign-in iframe in SoundCloud's page");
  // the shell: only notifications, only on its own packaged page
  assert.deepEqual(ALL.filter((p) => ask("shell", p, SHELL, "file:///")), ["notifications"]);
  assert.equal(ask("shell", "notifications", SHELL, ""), true, "file pages may report no origin");
  assert.equal(ask("shell", "notifications", "file:///tmp/evil.html"), false, "another file is not the shell");
  assert.equal(ask("shell", "notifications", SHELL, "https://evil.example/"), false, "a remote frame in the shell");
  // popups (sign-in windows), the mini-player, anything unknown: nothing at all
  for (const role of ["popup", "mini", "ravewin", undefined, null]) {
    assert.deepEqual(ALL.filter((p) => ask(role, p, sc)), [], String(role));
  }
});

test("a locked session answers requests, checks and device prompts with the decision, and denies when deciding fails", () => {
  const { lockSession } = require("../src/main/permissions");
  const ses = {};
  for (const k of ["setPermissionRequestHandler", "setPermissionCheckHandler", "setDevicePermissionHandler"]) ses[k] = (fn) => { ses[k.replace(/^set/, "")] = fn; };
  const seen = [];
  lockSession(ses, (wc, permission, requestingUrl) => { seen.push([wc && wc.id, permission, requestingUrl]); if (permission === "boom") throw new Error("x"); return permission === "ok"; });
  const answers = [];
  ses.PermissionRequestHandler({ id: 1 }, "ok", (v) => answers.push(v), { requestingUrl: "https://soundcloud.com/a" });
  ses.PermissionRequestHandler({ id: 1 }, "media", (v) => answers.push(v), { requestingUrl: "https://soundcloud.com/a", mediaTypes: ["video"] });
  ses.PermissionRequestHandler({ id: 1 }, "boom", (v) => answers.push(v), {});
  assert.deepEqual(answers, [true, false, false]);
  assert.equal(ses.PermissionCheckHandler({ id: 2 }, "ok", "https://soundcloud.com", { requestingUrl: "https://soundcloud.com/b" }), true);
  assert.equal(ses.PermissionCheckHandler(null, "media", "https://soundcloud.com", {}), false);
  assert.equal(ses.PermissionCheckHandler({ id: 2 }, "boom", "https://x", {}), false);
  assert.equal(ses.DevicePermissionHandler({ deviceType: "hid", origin: "https://soundcloud.com" }), false, "no USB / HID / serial device, ever");
  assert.deepEqual(seen.slice(0, 2), [[1, "ok", "https://soundcloud.com/a"], [1, "media", "https://soundcloud.com/a"]], "the asking frame's URL is passed on");
  assert.deepEqual(seen[3], [2, "ok", "https://soundcloud.com/b"]);
  assert.deepEqual(seen[4], [null, "media", "https://soundcloud.com"], "a check without a URL falls back to the origin");
});

// ---- the real main.js ----
function deep(name = "stub") {
  const fn = function () { return deep(name + "()"); };
  return new Proxy(fn, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === "then") return undefined;
      if (k === "getPath") return () => fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tun-"));
      if (k === "platform") return "darwin";
      return deep(name + "." + String(k));
    },
    construct() { return deep(name + "#new"); },
    apply() { return deep(name + "()"); },
  });
}
function recordingSession(name) {
  const s = { name, handlers: {} };
  return new Proxy(s, { get(t, k) {
    if (k in t) return t[k];
    const slot = { setPermissionRequestHandler: "request", setPermissionCheckHandler: "check", setDevicePermissionHandler: "device" }[k];
    if (slot) return (fn) => { t.handlers[slot] = fn; };
    return deep("session." + name + "." + String(k));
  } });
}
const sessions = { default: recordingSession("default"), parts: {} };
const created = [];
function loadMain() {
  // app.whenReady(): only the first step of main.js's start-up runs (where the sessions are set up), synchronously
  const firstStepOnly = () => ({ then(fn) { try { fn(); } catch (e) { created.push(["whenReady step threw", e.message]); } return { then() { return this; }, catch() { return this; } }; } });
  const app = new Proxy(deep("app"), { get(t, k) {
    if (k === "whenReady") return firstStepOnly;
    if (k === "on") return (ev, fn) => { if (ev === "web-contents-created") created.push(fn); return app; };
    return t[k];
  } });
  const session = { get defaultSession() { return sessions.default; }, fromPartition: (p) => (sessions.parts[p] = sessions.parts[p] || recordingSession(p)) };
  const base = deep("electron");
  const stub = new Proxy({}, { get(_t, k) { return k === "app" ? app : k === "session" ? session : base[k]; } });
  const orig = Module._load;
  Module._load = function (req) { return req === "electron" ? stub : orig.apply(this, arguments); };
  try { try { require(path.join(ROOT, "main.js")); } catch (_) { /* the stubs stop main.js late */ } } finally { Module._load = orig; }
}
function contents(type, url) {
  const c = new EventEmitter();
  Object.assign(c, { getType: () => type, getURL: () => c.url, url, isDestroyed: () => false, setWindowOpenHandler() {}, executeJavaScript: async () => {}, insertCSS: async () => "" });
  c.mainFrame = { get url() { return c.url; }, parent: null };
  return c;
}

test("main.js locks the default session and the mini-player's session before any window exists", () => {
  loadMain();
  const ds = sessions.default.handlers;
  assert.equal(typeof ds.request, "function", "default session: request handler");
  assert.equal(typeof ds.check, "function", "default session: check handler");
  assert.equal(typeof ds.device, "function", "default session: device handler");
  const mini = sessions.parts["tunely-mini"];
  assert.ok(mini, "the mini-player's session is set up at start");
  assert.equal(typeof mini.handlers.request, "function");
  assert.equal(typeof mini.handlers.check, "function");
  const src = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  assert.ok(src.indexOf("lockPermissions()") > 0 && src.indexOf("lockPermissions()") < src.indexOf("widevineReady();"), "locked in the first start-up step, before the window");
  assert.match(src, /contentsRole\.set\(contents, role\)/, "every web contents' role is remembered for the permission check");

  const onCreated = created.find((f) => typeof f === "function");
  const view = contents("webview", "https://soundcloud.com/discover");
  const popup = contents("window", "https://accounts.google.com/o/oauth2/auth");
  onCreated({}, view); onCreated({}, popup);
  const req = (wc, p, url) => { let got; ds.request(wc, p, (v) => { got = v; }, { requestingUrl: url, isMainFrame: true }); return got; };
  const chk = (wc, p, url) => ds.check(wc, p, new URL(url).origin, { requestingUrl: url, isMainFrame: true });
  const sc = "https://soundcloud.com/discover";
  assert.equal(req(view, "mediaKeySystem", sc), true, "Widevine on SoundCloud");
  assert.equal(chk(view, "mediaKeySystem", sc), true);
  for (const p of ["media", "geolocation", "display-capture", "clipboard-read", "notifications", "midi", "hid", "window-management", "idle-detection"]) {
    assert.equal(req(view, p, sc), false, "view on SoundCloud: " + p);
    assert.equal(chk(view, p, sc), false, "view on SoundCloud (check): " + p);
  }
  view.url = "https://www.facebook.com/login.php";
  assert.equal(req(view, "mediaKeySystem", view.url), false, "the same view on a sign-in page");
  assert.equal(req(popup, "media", popup.url), false, "sign-in popup: camera");
  assert.equal(chk(popup, "geolocation", popup.url), false, "sign-in popup: location");
  assert.equal(ds.check(null, "notifications", "", {}), false, "no web contents: no permission");
  assert.equal(ds.device({ deviceType: "usb", origin: "https://soundcloud.com" }), false, "no device, ever");
  const m = sessions.parts["tunely-mini"].handlers;
  let miniAnswer;
  m.request(contents("window", "file:///x/mini.html"), "notifications", (v) => { miniAnswer = v; }, {});
  assert.equal(miniAnswer, false);
  assert.equal(m.check(contents("window", "file:///x/mini.html"), "media", "file://", {}), false);
});
