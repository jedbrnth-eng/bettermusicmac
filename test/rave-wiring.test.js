// Rave mode wiring outside the page: the "Open in RAVE LIVE" main-process handler, the bus/preload allow-lists,
// the shell preload bridge, the menu accelerator, and the generated vendor bundle.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const { createRaveLive, BUNDLE_ID, RELEASES_URL } = require("../src/main/ravelive");
const { createIpc } = require("../src/main/ipc");
const { parseBusMessage, ACTIONS } = require("../core/bus");

const ROOT = path.join(__dirname, "..");

function fakeExec(results) {
  const calls = [];
  const execFile = (file, args, opts, cb) => { calls.push([file, args.slice()]); const r = results(file, args); setImmediate(() => cb(r.err || null, r.stdout || "")); };
  return { execFile, calls };
}

test("RAVE LIVE: availability via Spotlight with the fixed bundle id; open runs `open -b <fixed id>` without a shell", async () => {
  const ex = fakeExec((file) => (file === "/usr/bin/mdfind" ? { stdout: "/Users/x/Applications/RAVE LIVE.app\n" } : { stdout: "" }));
  const rl = createRaveLive({ platform: "darwin", execFile: ex.execFile });
  assert.equal(BUNDLE_ID, "io.github.jedbrnth-eng.ravelive");
  assert.equal(await rl.available(), true);
  assert.deepEqual(await rl.open(), { ok: true });
  assert.deepEqual(ex.calls, [
    ["/usr/bin/mdfind", ["kMDItemCFBundleIdentifier == 'io.github.jedbrnth-eng.ravelive'"]],
    ["/usr/bin/open", ["-b", "io.github.jedbrnth-eng.ravelive"]],
  ], "absolute binaries, fixed argv; availability cached for the open");
});

test("RAVE LIVE: not installed -> unavailable and open() runs nothing; other platforms never exec", async () => {
  const ex = fakeExec(() => ({ stdout: "" }));
  const rl = createRaveLive({ platform: "darwin", execFile: ex.execFile, readFile: () => { throw new Error("ENOENT"); }, homedir: "/Users/x" });
  assert.equal(await rl.available(), false);
  assert.deepEqual(await rl.open(), { ok: false, error: "RAVE LIVE is not installed" });
  assert.ok(!ex.calls.some((c) => c[0] === "/usr/bin/open"));
  const ex2 = fakeExec(() => ({ stdout: "x.app" }));
  const rl2 = createRaveLive({ platform: "linux", execFile: ex2.execFile });
  assert.equal(await rl2.available(), false);
  assert.equal(ex2.calls.length, 0);
});

function fakeOpenExternal(fail) {
  const urls = [];
  return { urls, openExternal: async (...a) => { urls.push(a); if (fail) throw new Error("no browser"); } };
}

test("RAVE LIVE: installed -> `open -b`, the download page is never opened", async () => {
  const ex = fakeExec((file) => (file === "/usr/bin/mdfind" ? { stdout: "/Applications/RAVE LIVE.app\n" } : { stdout: "" }));
  const oe = fakeOpenExternal();
  const rl = createRaveLive({ platform: "darwin", execFile: ex.execFile, openExternal: oe.openExternal });
  assert.deepEqual(await rl.open(), { ok: true });
  assert.deepEqual(ex.calls.filter((c) => c[0] === "/usr/bin/open"), [["/usr/bin/open", ["-b", BUNDLE_ID]]]);
  assert.equal(oe.urls.length, 0);
});

test("RAVE LIVE: not installed (or not macOS) -> openExternal with exactly the fixed releases URL, nothing exec'd", async () => {
  assert.equal(RELEASES_URL, "https://github.com/jedbrnth-eng/rave-live/releases/latest");
  const ex = fakeExec(() => ({ stdout: "" }));
  const oe = fakeOpenExternal();
  const rl = createRaveLive({ platform: "darwin", execFile: ex.execFile, readFile: () => { throw new Error("ENOENT"); }, homedir: "/Users/x", openExternal: oe.openExternal });
  assert.deepEqual(await rl.open(), { ok: true, opened: "download" });
  assert.deepEqual(oe.urls, [["https://github.com/jedbrnth-eng/rave-live/releases/latest"]], "one call, one argument: the constant");
  assert.ok(!ex.calls.some((c) => c[0] === "/usr/bin/open"));
  for (const platform of ["linux", "win32"]) {
    const ex2 = fakeExec(() => ({ stdout: "x.app" }));
    const oe2 = fakeOpenExternal();
    const rl2 = createRaveLive({ platform, execFile: ex2.execFile, openExternal: oe2.openExternal });
    assert.deepEqual(await rl2.open(), { ok: true, opened: "download" }, platform);
    assert.deepEqual(oe2.urls, [[RELEASES_URL]], platform);
    assert.equal(ex2.calls.length, 0, platform + ": never execs");
  }
  // the browser could not be opened: say so, don't pretend
  const oe3 = fakeOpenExternal(true);
  const rl3 = createRaveLive({ platform: "linux", execFile: ex.execFile, openExternal: oe3.openExternal });
  assert.deepEqual(await rl3.open(), { ok: false, error: "could not open the RAVE LIVE download page" });
  // no openExternal wired: the old answer
  const rl4 = createRaveLive({ platform: "linux", execFile: ex.execFile });
  assert.deepEqual(await rl4.open(), { ok: false, error: "RAVE LIVE is not installed" });
});

test("RAVE LIVE IPC: not installed + arguments -> refused before anything opens; no argument reaches the URL", async () => {
  const SHELL = "file:///app/index.html";
  const handle = {};
  const ipc = createIpc({ ipcMain: { on() {}, handle: (c, f) => { handle[c] = f; } }, getShell: () => shell, shellUrl: SHELL });
  const shellFrame = { url: SHELL };
  const shell = { mainFrame: shellFrame, isDestroyed: () => false };
  const ex = fakeExec(() => ({ stdout: "" }));
  const oe = fakeOpenExternal();
  createRaveLive({ platform: "linux", execFile: ex.execFile, openExternal: oe.openExternal }).register(ipc);
  const ok = { sender: shell, senderFrame: shellFrame };
  for (const args of [["https://evil.example/"], ["file:///etc/passwd"], [{ url: "x" }], ["-a", "Terminal"]]) {
    assert.deepEqual(await handle["ravelive:open"](ok, ...args), { ok: false, error: "rejected" }, JSON.stringify(args));
  }
  assert.deepEqual(await handle["ravelive:open"]({ sender: {}, senderFrame: shellFrame }), { ok: false, error: "rejected" }, "the SoundCloud view cannot call it");
  assert.equal(oe.urls.length, 0, "nothing opened by refused calls");
  assert.deepEqual(await handle["ravelive:available"](ok), { ok: true, available: false });
  assert.deepEqual(await handle["ravelive:open"](ok), { ok: true, opened: "download" });
  assert.deepEqual(oe.urls, [[RELEASES_URL]]);
});

test("main.js hands shell.openExternal to the RAVE LIVE handler (the URL is ravelive.js's constant, not the caller's)", () => {
  const src = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  const call = /createRaveLive\(\{[^\n]*\}\)\.register\(shellIpc\)/.exec(src);
  assert.ok(call, "createRaveLive(...).register(shellIpc) on one line");
  assert.match(call[0], /openExternal: \(\) => shell\.openExternal\(RAVELIVE_URL\)|openExternal: \(u\) => shell\.openExternal\(u\)/);
});

test("RAVE LIVE: Spotlight off -> the standard install places are checked by Info.plist bundle id", async () => {
  const ex = fakeExec(() => ({ err: new Error("mdfind failed") }));
  const seen = [];
  const plist = "<key>CFBundleIdentifier</key>\n\t<string>io.github.jedbrnth-eng.ravelive</string>";
  const rl = createRaveLive({ platform: "darwin", execFile: ex.execFile, homedir: "/Users/x", readFile: (p) => { seen.push(p); if (p.startsWith("/Users/x/")) return plist; throw new Error("ENOENT"); } });
  assert.equal(await rl.available(), true);
  assert.deepEqual(seen, ["/Applications/RAVE LIVE.app/Contents/Info.plist", "/Users/x/Applications/RAVE LIVE.app/Contents/Info.plist"]);
  const rl2 = createRaveLive({ platform: "darwin", execFile: ex.execFile, homedir: "/Users/x", readFile: () => "<string>com.other.app</string>" });
  assert.equal(await rl2.available(), false, "an app with that name but another bundle id does not count");
});

test("RAVE LIVE IPC: only the trusted shell, and any argument at all is refused", async () => {
  const SHELL = "file:///app/index.html";
  const handle = {};
  const ipcMain = { on() {}, handle: (c, f) => { handle[c] = f; } };
  const shellFrame = { url: SHELL };
  const shell = { mainFrame: shellFrame, isDestroyed: () => false };
  const ipc = createIpc({ ipcMain, getShell: () => shell, shellUrl: SHELL });
  const ex = fakeExec((file) => (file === "/usr/bin/mdfind" ? { stdout: "/Applications/RAVE LIVE.app\n" } : { stdout: "" }));
  createRaveLive({ platform: "darwin", execFile: ex.execFile }).register(ipc);
  const ok = { sender: shell, senderFrame: shellFrame };
  assert.deepEqual(await handle["ravelive:available"](ok), { ok: true, available: true });
  assert.deepEqual(await handle["ravelive:open"](ok, "-a", "Terminal"), { ok: false, error: "rejected" }, "no user strings reach open(1)");
  assert.deepEqual(await handle["ravelive:open"]({ sender: {}, senderFrame: shellFrame }), { ok: false, error: "rejected" }, "the SoundCloud view cannot call it");
  assert.ok(!ex.calls.some((c) => c[0] === "/usr/bin/open"), "nothing opened by the refused calls");
  assert.deepEqual(await handle["ravelive:open"](ok), { ok: true });
  assert.deepEqual(ex.calls.filter((c) => c[0] === "/usr/bin/open"), [["/usr/bin/open", ["-b", BUNDLE_ID]]]);
});

test("shell preload: the RAVE LIVE bridge passes no arguments and the menu event is allow-listed", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "shell", "preload.js"), "utf8");
  let api = null; const invokes = []; const ons = [];
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { invoke: (...a) => { invokes.push(a); return Promise.resolve(); }, on: (c) => ons.push(c), send() {}, removeListener() {} } };
  vm.runInNewContext(src, { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, process: { argv: [], platform: "darwin" }, String, Number, Object, Set, Array });
  api.openRaveLive("-a", "Terminal");
  api.raveLiveAvailable("x");
  assert.deepEqual(invokes, [["ravelive:open"], ["ravelive:available"]]);
  api.on("appReqRave", () => {});
  assert.deepEqual(ons, ["appReqRave"]);
});

test("bus: RaveMode / RaveLive are click-only actions with exactly one accepted value", () => {
  assert.ok(ACTIONS.has("RaveMode") && ACTIONS.has("RaveLive"));
  assert.deepEqual(parseBusMessage("RaveMode", "toggle"), { kind: "action", name: "RaveMode" });
  assert.deepEqual(parseBusMessage("RaveLive", "open"), { kind: "action", name: "RaveLive" });
  for (const [t, v] of [["RaveMode", "open"], ["RaveMode", ""], ["RaveLive", "open -a Terminal"], ["RaveLive", "toggle"]]) assert.equal(parseBusMessage(t, v), null, t + "=" + v);
  // the guest preload forwards them only with transient user activation (a real click)
  const src = fs.readFileSync(path.join(ROOT, "src", "guest", "preload.js"), "utf8");
  for (const active of [false, true]) {
    let bus = null; const sent = [];
    const win = {}; win.top = win;
    vm.runInNewContext(src, {
      require: () => ({ contextBridge: { exposeInMainWorld: (_n, a) => { bus = a; } }, ipcRenderer: { sendToHost: (...a) => sent.push(a) } }),
      window: win, location: { protocol: "https:", hostname: "soundcloud.com" }, navigator: { userActivation: { isActive: active } }, Date, String, Set, Object,
    });
    assert.equal(bus.send("RaveMode", "toggle"), active);
    assert.equal(bus.send("RaveLive", "open"), active);
    assert.equal(sent.length, active ? 2 : 0);
  }
});

function menuTemplate(platform) {
  const orig = Module._load;
  const real = Object.getOwnPropertyDescriptor(process, "platform");
  Module._load = function (req, ...a) { if (req === "electron") return { Menu: { buildFromTemplate: (t) => t }, app: { name: "BetterMusicMac" } }; return orig.call(this, req, ...a); };
  Object.defineProperty(process, "platform", { value: platform });
  try {
    delete require.cache[require.resolve("../src/main/menu")];
    const { buildMenu } = require("../src/main/menu");
    return buildMenu({ send() {}, toggleMini() {}, showMain() {}, state: { theme: "tunely-night", mini: false }, sleepSet() {} });
  } finally {
    Module._load = orig;
    Object.defineProperty(process, "platform", real);
    delete require.cache[require.resolve("../src/main/menu")];
  }
}
function accelerators(items, out = []) {
  for (const it of items) { if (it.accelerator) out.push([it.label, it.accelerator]); if (Array.isArray(it.submenu)) accelerators(it.submenu, out); }
  return out;
}
const norm = (a, mac) => a.replace(/CommandOrControl|CmdOrCtrl/g, mac ? "Cmd" : "Ctrl").replace(/Command/g, "Cmd").replace(/Option/g, "Alt").split("+").sort().join("+");

test("menu: Rave Mode has its own accelerator on every platform (no clash with any other menu item)", () => {
  for (const [platform, want] of [["darwin", "Cmd+Shift+V"], ["linux", "Ctrl+Alt+V"], ["win32", "Ctrl+Alt+V"]]) {
    const acc = accelerators(menuTemplate(platform));
    const rave = acc.find(([l]) => l === "Rave Mode");
    assert.ok(rave, platform + ": Rave Mode item");
    assert.equal(rave[1], want);
    const mac = platform === "darwin";
    const mine = norm(rave[1], mac);
    const others = acc.filter(([l]) => l !== "Rave Mode").map(([l, a]) => [l, norm(a, mac)]);
    assert.deepEqual(others.filter(([, a]) => a === mine), [], platform + ": clash");
    // the Edit role's Paste and Match Style: Cmd+Alt+Shift+V on macOS (Electron default), Ctrl+Shift+V on Windows/Linux
    assert.notEqual(mine, norm(mac ? "Cmd+Alt+Shift+V" : "Ctrl+Shift+V", mac));
  }
});

test("vendor bundle: committed plugins/rave-vendor.js is exactly what scripts/vendor-rave.js builds, MIT credit included", () => {
  const { build, OUT } = require("../scripts/vendor-rave");
  const text = fs.readFileSync(OUT, "utf8");
  assert.equal(text, build(), "stale: run node scripts/vendor-rave.js");
  assert.match(text, /Butterchurn 2\.6\.7 .* MIT License, Copyright \(c\) 2013-2018 Jordan Berg/);
  assert.match(text, /butterchurn-presets 2\.4\.7 .* MIT License/);
});

test("vendor bundle: loads under its own name even when the page defines AMD/CommonJS globals", () => {
  const text = fs.readFileSync(path.join(ROOT, "plugins", "rave-vendor.js"), "utf8");
  let amd = 0;
  const win = { define: Object.assign(() => { amd++; }, { amd: true }), module: { exports: {} }, exports: {} };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(text, win);
  assert.equal(amd, 0, "did not register through the page's AMD loader");
  assert.equal(win.butterchurn, undefined, "no stray global");
  const B = win.__tunelyButterchurn;
  assert.equal(typeof B.butterchurn.createVisualizer, "function");
  const { MILK_PRESETS } = require("../core/rave-presets");
  assert.ok(MILK_PRESETS.length >= 30 && MILK_PRESETS.length <= 60, "curated set size " + MILK_PRESETS.length);
  assert.deepEqual(JSON.parse(JSON.stringify(B.names)), MILK_PRESETS.slice());
  for (const n of B.names) assert.ok(B.presets[n] && B.presets[n].baseVals, n);
});

test("ported RAVE LIVE looks: licence header, four looks, each a complete GLSL look()", () => {
  const text = fs.readFileSync(path.join(ROOT, "plugins", "rave-looks.js"), "utf8");
  assert.ok(text.startsWith("// Ported from RAVE LIVE (Copyright (c) Jed Brown) by its author for BetterMusicMac.\n// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0\n"));
  const win = {}; win.window = win;
  vm.runInNewContext(text, win);
  const L = win.__tunelyRaveLooks;
  assert.match(L.common, /^#version 300 es/);
  assert.equal(L.looks.length, 4);
  for (const l of L.looks) { assert.match(l.id, /^rl-[a-z-]+$/); assert.match(l.body, /vec3 look\(vec2 p, float aspect\)/); }
});

test("asset allow-list serves the Rave plugin files (and still nothing else)", () => {
  const { readAsset } = require("../src/main/assets");
  for (const f of ["plugins/rave.js", "plugins/rave-looks.js", "plugins/rave-vendor.js"]) assert.ok(readAsset(ROOT, f).length > 1000, f);
  assert.throws(() => readAsset(ROOT, "node_modules/butterchurn/lib/butterchurn.min.js"));
  assert.throws(() => readAsset(ROOT, "scripts/vendor-rave.js"));
});
