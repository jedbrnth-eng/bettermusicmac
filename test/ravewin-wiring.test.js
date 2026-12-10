// Rave window wiring outside the page: bus value, guest + shell preload bridges, the main-process window module
// (prefs, sender checks, forwarding, commands), main.js guards, the window page's CSP and preload, menu, palette.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const F = require("../plugins/rave-frame");
const { parseBusMessage } = require("../core/bus");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const goodFrame = () => F.packFrame({ dt: 1 / 60, time: 1, bass: 0.5, mid: 0.2, kick: 0, beat: 0.4, bclk: 3, energy: 0.3, rms: 0.2 }, 1, 1.7e12);
const goodSync = () => F.makeSync({ preset: "rl-silk", blend: 1, seq: 1, run: true });

test("bus: RaveMode accepts 'popout' (the in-app Pop out button) as a click action with that arg", () => {
  assert.deepEqual(parseBusMessage("RaveMode", "popout"), { kind: "action", name: "RaveMode", arg: "popout" });
  assert.deepEqual(parseBusMessage("RaveMode", "toggle"), { kind: "action", name: "RaveMode" });
  for (const v of ["pop", "popout ", "open", ""]) assert.equal(parseBusMessage("RaveMode", v), null, v);
});

function loadGuestPreload({ active = false } = {}) {
  let bus = null; const sent = []; let now = 0;
  const win = {}; win.top = win;
  vm.runInNewContext(read("src", "guest", "preload.js"), {
    require: () => ({ contextBridge: { exposeInMainWorld: (_n, a) => { bus = a; } }, ipcRenderer: { sendToHost: (...a) => sent.push(a) } }),
    window: win, location: { protocol: "https:", hostname: "soundcloud.com" }, navigator: { userActivation: { isActive: active } },
    Date: { now: () => now }, String, Set, Object, ArrayBuffer, Uint8Array,
  });
  return { bus, sent, tick: (ms) => { now += ms; } };
}

test("guest preload: raveFrame forwards exactly one frame-sized byte buffer per call, <= 75/s, on its own channel", () => {
  const g = loadGuestPreload();
  assert.equal(typeof g.bus.raveFrame, "function");
  assert.equal(g.bus.raveFrame(goodFrame()), true, "no click needed: frames are data, not actions");
  assert.deepEqual(g.sent[0].slice(0, 2), ["tunely-rave", "frame"]);
  assert.equal(g.sent[0][2].byteLength, F.FRAME_BYTES);
  for (const bad of [new Uint8Array(10), new Uint8Array(F.FRAME_BYTES + 1), "x".repeat(F.FRAME_BYTES), [1, 2], null, new Float32Array(F.FRAME_BYTES / 4)]) assert.equal(g.bus.raveFrame(bad), false);
  let ok = 1;
  for (let i = 0; i < 200; i++) if (g.bus.raveFrame(goodFrame())) ok++;
  assert.equal(ok, 75, "flood guard: 75 frames per second");
  g.tick(1001);
  assert.equal(g.bus.raveFrame(goodFrame()), true, "next second: allowed again");
  assert.ok(g.sent.every((m) => m[0] === "tunely-rave"));
});

test("guest preload: raveSync forwards short strings only, <= 20/s; the frame size constant matches the format", () => {
  const g = loadGuestPreload();
  assert.equal(g.bus.raveSync(goodSync()), true);
  assert.deepEqual(g.sent[0], ["tunely-rave", "sync", goodSync()]);
  assert.equal(g.bus.raveSync("x".repeat(F.SYNC_MAX + 1)), false);
  assert.equal(g.bus.raveSync({ p: "rl-silk" }), false);
  let ok = 1;
  for (let i = 0; i < 50; i++) if (g.bus.raveSync(goodSync())) ok++;
  assert.equal(ok, 20);
  assert.match(read("src", "guest", "preload.js"), new RegExp("RAVE_FRAME_BYTES = " + F.FRAME_BYTES + "\\b"));
  assert.match(read("src", "shell", "preload.js"), new RegExp("RAVE_FRAME_BYTES = " + F.FRAME_BYTES + "\\b"));
});

function loadShellPreload() {
  let api = null; const sends = []; const ons = [];
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { invoke() { return Promise.resolve(); }, on: (c) => ons.push(c), send: (...a) => sends.push(a), removeListener() {} } };
  vm.runInNewContext(read("src", "shell", "preload.js"), { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, process: { argv: [], platform: "darwin" }, String, Number, Object, Set, Array, ArrayBuffer });
  return { api, sends, ons };
}

test("shell preload: Rave window bridge sends fixed commands and size-checked frames/sync; the pop event is allow-listed", () => {
  const { api, sends, ons } = loadShellPreload();
  api.raveWindow("open"); api.raveWindow("close"); api.raveWindow("rm -rf"); api.raveWindow();
  assert.deepEqual(sends.splice(0), [["ravewin:cmd", "open"], ["ravewin:cmd", "close"], ["ravewin:cmd", "toggle"], ["ravewin:cmd", "toggle"]]);
  api.raveFrame(goodFrame()); api.raveFrame(new Uint8Array(4)); api.raveFrame("frame");
  assert.equal(sends.length, 1);
  assert.equal(sends[0][0], "rave:frame");
  sends.length = 0;
  api.raveSync(goodSync()); api.raveSync("x".repeat(F.SYNC_MAX + 1)); api.raveSync(5);
  assert.deepEqual(sends, [["rave:sync", goodSync()]]);
  api.on("appReqRavePop", () => {});
  assert.deepEqual(ons, ["appReqRavePop"]);
});

// ---------------- main-process window module ----------------
function fakeElectron() {
  const made = [];
  class FakeWC {
    constructor(win) { this.win = win; this.sent = []; this.handlers = {}; this.mainFrame = { url: "" }; this.muted = false; }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
    send(ch, ...a) { this.sent.push([ch, ...a]); }
    setAudioMuted(m) { this.muted = m; }
    isDestroyed() { return this.win.destroyed; }
    emit(ev, ...a) { for (const f of this.handlers[ev] || []) f(...a); }
  }
  class FakeWin {
    constructor(opts) { this.opts = opts; this.handlers = {}; this.webContents = new FakeWC(this); this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height }; this.full = false; this.destroyed = false; made.push(this); }
    loadFile(f) { this.file = f; this.webContents.mainFrame.url = require("node:url").pathToFileURL(f).href; }
    on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
    emit(ev, ...a) { for (const f of this.handlers[ev] || []) f(...a); }
    getBounds() { return { ...this.bounds }; }
    isDestroyed() { return this.destroyed; }
    isFullScreen() { return this.full; }
    setFullScreen(v) { this.full = v; }
    show() { this.shown = true; } focus() {}
    close() { if (this.destroyed) return; this.destroyed = true; this.emit("closed"); }
  }
  return { BrowserWindow: FakeWin, made };
}
function makeRw(over = {}) {
  const { createRaveWindow, RAVEWIN_URL } = require("../src/main/ravewin");
  const el = fakeElectron();
  const files = {};
  const fsx = { readFileSync: (p) => { if (!(p in files)) throw new Error("ENOENT"); return files[p]; }, writeFileSync: (p, t) => { files[p] = String(t); } };
  const events = { state: [], cmd: [], before: 0 };
  let timers = [];
  const rw = createRaveWindow({
    BrowserWindow: el.BrowserWindow, fs: fsx, prefsFile: () => "/p/rave-window.json", getWorkAreas: () => [{ x: 0, y: 0, width: 1920, height: 1080 }],
    onState: (on) => events.state.push(on), onCmd: (c) => events.cmd.push(c), beforeCreate: () => events.before++,
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {}, now: over.now || Date.now,
    ...over,
  });
  const flush = () => { const t = timers; timers = []; t.forEach((f) => f()); };
  return { rw, el, files, events, flush, RAVEWIN_URL, win: () => el.made[el.made.length - 1] };
}

test("window: sandboxed, isolated, no node, own partition, keeps drawing when covered, titled 'BetterMusicMac Rave', frameless + resizable", () => {
  const { rw, win, events, RAVEWIN_URL } = makeRw();
  rw.open();
  const o = win().opts;
  assert.equal(events.before, 1, "role announced to main.js guards before creation");
  assert.equal(o.title, "BetterMusicMac Rave");
  assert.equal(o.frame, false);
  assert.equal(o.resizable, true);
  assert.equal(o.backgroundColor, "#000000");
  const w = o.webPreferences;
  assert.equal(w.sandbox, true); assert.equal(w.contextIsolation, true); assert.equal(w.nodeIntegration, false);
  assert.equal(w.webviewTag, false); assert.equal(w.webSecurity, true);
  assert.equal(w.backgroundThrottling, false, "OBS captures it while other windows cover it");
  assert.equal(w.partition, "tunely-ravewin");
  assert.equal(path.basename(w.preload), "preload.js");
  assert.equal(win().webContents.mainFrame.url, RAVEWIN_URL);
  assert.ok(RAVEWIN_URL.startsWith("file://") && RAVEWIN_URL.endsWith("/src/ravewin/ravewin.html"));
  assert.equal(win().webContents.muted, true, "no audio, ever");
  // page title changes cannot rename it (OBS finds the window by title)
  let prevented = false;
  win().emit("page-title-updated", { preventDefault: () => { prevented = true; } }, "x");
  assert.equal(prevented, true);
  rw.open();
  assert.equal(events.before, 1, "a second open focuses the same window");
});

test("window: remembers size + position (debounced), restores them on screen, keeps the text toggle and hint flag", () => {
  const a = makeRw();
  a.rw.open();
  a.win().bounds = { x: 100, y: 120, width: 1280, height: 720 };
  a.win().emit("resize"); a.win().emit("move");
  a.flush();
  const saved = JSON.parse(a.files["/p/rave-window.json"]);
  assert.deepEqual([saved.x, saved.y, saved.width, saved.height], [100, 120, 1280, 720]);
  a.win().webContents.emit("did-finish-load");
  a.rw.command("text");
  assert.equal(JSON.parse(a.files["/p/rave-window.json"]).showText, true);
  assert.deepEqual(a.win().webContents.sent.filter((m) => m[0] === "rave:prefs").pop()[1], { showText: true, hinted: false });
  a.rw.command("hinted");
  assert.equal(JSON.parse(a.files["/p/rave-window.json"]).hinted, true);
  // next run reads them back
  const b = makeRw();
  b.files["/p/rave-window.json"] = a.files["/p/rave-window.json"];
  b.rw.open();
  assert.deepEqual([b.win().opts.x, b.win().opts.y, b.win().opts.width, b.win().opts.height], [100, 120, 1280, 720]);
  b.win().webContents.emit("did-finish-load");
  assert.deepEqual(b.win().webContents.sent.find((m) => m[0] === "rave:prefs")[1], { showText: true, hinted: true });
  // garbage / off-screen -> defaults
  const c = makeRw();
  c.files["/p/rave-window.json"] = "{\"x\":99999,\"y\":-5000,\"width\":\"big\",\"showText\":\"yes\"}";
  c.rw.open();
  assert.equal(c.win().opts.width, 960); assert.equal(c.win().opts.height, 540);
  assert.equal(c.win().opts.x, undefined, "unreachable position dropped");
  assert.equal(c.win().opts.minWidth, 320);
});

test("window: frames and sync are forwarded only while it is open and loaded, only when valid, <= 90 frames/s", () => {
  let t = 0;
  const { rw, win, events } = makeRw({ now: () => t });
  assert.equal(rw.frame(goodFrame()), false, "closed: nothing to forward");
  assert.equal(rw.sync(goodSync()), false);
  rw.open();
  assert.equal(rw.frame(goodFrame()), false, "not loaded yet");
  win().webContents.emit("did-finish-load");
  assert.deepEqual(events.state, [true], "shell is told to start feeding once the page is up");
  assert.equal(rw.frame(goodFrame()), true);
  assert.equal(rw.frame(new Uint8Array(12)), false);
  const bad = goodFrame(); bad[0] = 7;
  assert.equal(rw.frame(bad), false);
  assert.equal(rw.sync(goodSync()), true);
  assert.equal(rw.sync("{\"v\":1,\"p\":\"<script>\"}"), false);
  let n = 1;
  for (let i = 0; i < 200; i++) if (rw.frame(goodFrame())) n++;
  assert.equal(n, 90);
  t += 1001;
  assert.equal(rw.frame(goodFrame()), true);
  const sent = win().webContents.sent;
  assert.equal(sent.filter((m) => m[0] === "rave:frame").length, 91);
  assert.deepEqual(sent.filter((m) => m[0] === "rave:sync").map((m) => m[1]), [goodSync()]);
  assert.ok(sent.every((m) => ["rave:frame", "rave:sync", "rave:prefs"].includes(m[0])));
  // closing: told once, nothing forwarded afterwards
  win().close();
  assert.deepEqual(events.state, [true, false]);
  const before = sent.length;
  assert.equal(rw.frame(goodFrame()), false);
  assert.equal(rw.sync(goodSync()), false);
  assert.equal(sent.length, before);
  assert.equal(rw.isOpen(), false);
});

test("window commands: only from the window's own page; fixed set; Esc closes only this window", () => {
  const { rw, win, events, RAVEWIN_URL } = makeRw();
  rw.open();
  win().webContents.emit("did-finish-load");
  const wc = win().webContents;
  assert.equal(rw.isSender({ sender: wc, senderFrame: wc.mainFrame }), true);
  assert.equal(rw.isSender({ sender: {}, senderFrame: wc.mainFrame }), false, "other webContents");
  assert.equal(rw.isSender({ sender: wc, senderFrame: { url: RAVEWIN_URL } }), false, "subframe");
  wc.mainFrame.url = "file:///etc/evil.html";
  assert.equal(rw.isSender({ sender: wc, senderFrame: wc.mainFrame }), false, "navigated away");
  wc.mainFrame.url = RAVEWIN_URL;
  for (const c of ["next", "prev", "fullscreen", "rm", "__proto__", 5]) rw.command(c);
  assert.deepEqual(events.cmd, ["next", "prev"], "preset steps go to the page (the one place that decides)");
  assert.equal(win().full, true, "F: full screen");
  rw.command("close");
  assert.equal(rw.isOpen(), false);
});

test("main.js: the Rave window gets its own guarded role, a deny-all session, and closes with the main window", () => {
  const src = read("main.js");
  assert.match(src, /createRaveWindow\(/);
  assert.match(src, /beforeCreate: \(\) => announceRole\("ravewin"\)/);
  assert.match(src, /role === "ravewin"\) \{ if \(!isShellUrl\(url, RAVEWIN_URL\)\) e\.preventDefault\(\); return; \}/, "will-navigate: own page only, nothing handed to the OS");
  assert.match(src, /if \(role === "ravewin"\) return \{ action: "deny" \};/, "no popups at all");
  assert.match(src, /fromPartition\("tunely-ravewin"\)/);
  assert.match(src, /setPermissionRequestHandler\(\(_wc, _p, cb\) => cb\(false\)\)/);
  assert.match(src, /onBeforeRequest\(\(d, cb\) => cb\(\{ cancel: !\/\^\(file\|devtools\):\/\.test\(d\.url\) \}\)\)/, "local files only");
  assert.match(src, /mainWindow\.on\("close", \(e\) => \{\s*raveWin\.close\(\);/, "closing the main window closes it");
  assert.match(src, /ipcMain\.on\("ravewin-cmd", \(e, cmd\) => \{ if \(raveWin\.isSender\(e\)\) raveWin\.command\(cmd\); \}\);/);
  for (const ch of ["ravewin:cmd", "rave:frame", "rave:sync"]) assert.match(src, new RegExp("shellIpc\\.on\\(\"" + ch + "\""), ch + " only from the trusted shell");
});

test("window page: strict CSP like the shell (no eval, no network, no inline), title, scripts in order, all local", () => {
  const html = read("src", "ravewin", "ravewin.html");
  const d = Object.fromEntries(/Content-Security-Policy"\s+content="([^"]+)"/.exec(html)[1].split(";").map((x) => x.trim()).filter(Boolean).map((x) => { const [k, ...v] = x.split(/\s+/); return [k, v]; }));
  assert.deepEqual(d["default-src"], ["'none'"]);
  assert.deepEqual(d["script-src"], ["'self'"], "no 'unsafe-eval': MilkDrop equations ship pre-compiled");
  assert.deepEqual(d["style-src"], ["'self'"]);
  for (const k of ["connect-src", "media-src", "frame-src", "object-src", "base-uri", "form-action"]) assert.deepEqual(d[k], ["'none'"], k);
  assert.deepEqual(d["img-src"], ["data:"], "only Butterchurn's built-in preset textures (data: URIs inside rave-vendor.js)");
  for (const [k, v] of Object.entries(d)) assert.ok(!v.some((x) => /unsafe-|\*|https?:|blob:|file:/.test(x)), k + ": " + v);
  assert.match(html, /<title>BetterMusicMac Rave<\/title>/);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/i, "no inline script");
  assert.doesNotMatch(html, /<style|\sstyle\s*=|\son[a-z]+\s*=/i, "no inline style / handlers");
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ["ravewin-boot.js", "../../plugins/rave-frame.js", "../../plugins/rave-looks.js", "../../plugins/rave-vendor.js", "../../plugins/rave.js", "ravewin.js"]);
  for (const s of srcs) assert.ok(fs.existsSync(path.join(ROOT, "src", "ravewin", s)), s);
  assert.match(read("src", "ravewin", "ravewin-boot.js"), /window\.__tunelyRaveRemote = true/);
  // no HTML sinks in the window glue
  assert.doesNotMatch(read("src", "ravewin", "ravewin.js"), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test("window preload: fixed commands only, one listener per channel, nothing else exposed", () => {
  let api = null, name = ""; const sends = []; const ons = [];
  const electron = { contextBridge: { exposeInMainWorld: (n, a) => { name = n; api = a; } }, ipcRenderer: { send: (...a) => sends.push(a), on: (c, f) => ons.push([c, f]) } };
  vm.runInNewContext(read("src", "ravewin", "preload.js"), { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, String, Set, Object });
  assert.equal(name, "tunelyRaveWin");
  assert.deepEqual(Object.keys(api).sort(), ["cmd", "onFrame", "onPrefs", "onSync"]);
  for (const c of ["next", "prev", "close", "text", "fullscreen", "hinted", "quit", "open", "x".repeat(50)]) api.cmd(c);
  assert.deepEqual(sends.map((s) => s[1]), ["next", "prev", "close", "text", "fullscreen", "hinted"]);
  assert.ok(sends.every((s) => s[0] === "ravewin-cmd"));
  const got = [];
  assert.equal(api.onFrame((b) => got.push(b)), true);
  assert.equal(api.onFrame(() => {}), false, "second subscriber refused");
  api.onSync(() => {}); api.onPrefs(() => {});
  assert.deepEqual(ons.map((o) => o[0]), ["rave:frame", "rave:sync", "rave:prefs"]);
  ons[0][1]({}, "bytes");
  assert.deepEqual(got, ["bytes"], "the IPC event object itself never reaches the page");
});

function menuTemplate(ctxOver = {}) {
  const orig = Module._load;
  Module._load = function (req, ...a) { if (req === "electron") return { Menu: { buildFromTemplate: (t) => t }, app: { name: "BetterMusicMac" } }; return orig.call(this, req, ...a); };
  try {
    delete require.cache[require.resolve("../src/main/menu")];
    return require("../src/main/menu").buildMenu({ send() {}, toggleMini() {}, showMain() {}, state: { theme: "tunely-night", mini: false, raveWin: false }, sleepSet() {}, ...ctxOver });
  } finally { Module._load = orig; delete require.cache[require.resolve("../src/main/menu")]; }
}
test("menu: Playback > 'Rave Window (for OBS)' is a checkbox that toggles the window (no new accelerator)", () => {
  let n = 0;
  const pb = menuTemplate({ toggleRaveWindow: () => n++, state: { theme: "", mini: false, raveWin: true } }).find((m) => m.label === "Playback");
  const it = pb.submenu.find((i) => i.label === "Rave Window (for OBS)");
  assert.ok(it);
  assert.equal(it.type, "checkbox");
  assert.equal(it.checked, true);
  assert.equal(it.accelerator, undefined);
  it.click();
  assert.equal(n, 1);
  const pb2 = menuTemplate().find((m) => m.label === "Playback"); // callers that pass no toggle still build
  assert.doesNotThrow(() => pb2.submenu.find((i) => i.label === "Rave Window (for OBS)").click());
});

test("shell: palette action, bus action and the feed relay exist; the relay only runs while the pop-out is on", () => {
  assert.match(read("app", "lib", "js", "palette.js"), /id: "ravewin", label: "Rave window \(pop-out for OBS\)"[^\n]*run: \(\) => ravePopToggle\(false\)/);
  assert.match(read("app", "lib", "js", "app.js"), /case "RaveMode": if \(msg\.arg === "popout"\) ravePopToggle\(true\); else raveToggle\(\); break;/);
  const rave = read("app", "lib", "js", "rave.js");
  assert.match(rave, /if \(e\.channel !== "tunely-rave" \|\| !ravePopOn\) return;/);
  assert.match(rave, /addscript\("plugins\/rave-frame\.js"\)/);
  const { readAsset } = require("../src/main/assets");
  assert.ok(readAsset(ROOT, "plugins/rave-frame.js").length > 1000, "the page can be given the frame packer");
  // packaging keeps the window page
  const ign = require("../forge.config").packagerConfig.ignore;
  for (const f of ["/src/ravewin/ravewin.html", "/src/ravewin/preload.js", "/plugins/rave-frame.js"]) assert.ok(!ign.some((r) => r.test(f)), f);
});
