"use strict";
// [dl-1101] Downloader settings IPC, the Download What's Playing menu item, the shell allow-list and main.js wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { registerDlSettingsIpc } = require("../src/main/dl-settings-ipc");

function fakeIpc() { const handle = {}; return { handle, shellIpc: { handle: (ch, fn) => { handle[ch] = fn; }, on: () => {} } }; }

function setup(pick = async () => null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dlset-"));
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const defaultDir = path.join(root, "userData", "Downloads");
  fs.mkdirSync(defaultDir, { recursive: true });
  const configured = [];
  const t = fakeIpc();
  const api = registerDlSettingsIpc({ shellIpc: t.shellIpc, fs, prefsFile: path.join(root, "userData", "dl-prefs.json"), defaultDir, home, engine: { configure: (o) => configured.push(o) }, pickFolder: pick });
  return { ...t, api, root, home, defaultDir, configured };
}

test("defaults: the current folder stays the app's Downloads folder; the engine is configured at start", async () => {
  const s = setup();
  const v = await s.handle["dl:prefs"]();
  assert.equal(v.dir, s.defaultDir);
  assert.equal(v.isDefault, true);
  assert.equal(v.template, "{artist} - {title}");
  assert.equal(v.example, "Forss - Flickermood.m4a");
  assert.deepEqual(s.configured[0], { downloadsDir: s.defaultDir, pathPattern: "{artist} - {title}", setFolders: true });
});

test("Music/Tunely preset is created under home, persisted, and survives a restart", async () => {
  const s = setup();
  const r = await s.handle["dl:folder-preset"](null, "music");
  assert.equal(r.ok, true);
  assert.equal(r.dir, path.join(s.home, "Music", "Tunely"));
  assert.ok(fs.statSync(r.dir).isDirectory());
  assert.equal(s.configured.at(-1).downloadsDir, r.dir);
  // "restart": a new registration reading the same prefs file
  const t = fakeIpc();
  const again = registerDlSettingsIpc({ shellIpc: t.shellIpc, fs, prefsFile: path.join(s.root, "userData", "dl-prefs.json"), defaultDir: s.defaultDir, home: s.home, engine: { configure: () => {} }, pickFolder: async () => null });
  assert.equal(again.currentDir(), r.dir);
  assert.equal((await s.handle["dl:folder-preset"](null, "default")).dir, s.defaultDir);
  assert.equal((await s.handle["dl:folder-preset"](null, "/etc")).ok, false);
});

test("picker: a valid folder is saved; a system folder, a cancel and a vanished folder are handled", async () => {
  let next = null;
  const s = setup(async () => next);
  next = path.join(s.root, "Mine");
  fs.mkdirSync(next);
  assert.equal((await s.handle["dl:choose-folder"]()).dir, next);
  next = "/System/Library";
  const bad = await s.handle["dl:choose-folder"]();
  assert.equal(bad.ok, false);
  assert.match(bad.error, /system folder/);
  assert.equal(bad.dir, path.join(s.root, "Mine"), "unchanged");
  next = null;
  assert.equal((await s.handle["dl:choose-folder"]()).cancelled, true);
  fs.rmdirSync(path.join(s.root, "Mine"));
  const v = await s.handle["dl:prefs"]();
  assert.equal(v.dir, s.defaultDir, "falls back to the default when the chosen folder is gone");
  assert.match(v.warning, /unavailable/);
});

test("template changes are validated; the page can't smuggle a folder through prefs-set", async () => {
  const s = setup();
  const ok = await s.handle["dl:prefs-set"](null, { template: "{album}/{track} - {title}" });
  assert.equal(ok.ok, true);
  assert.equal(ok.example, "Soulhack/03 - Flickermood.m4a");
  assert.equal(s.configured.at(-1).pathPattern, "{album}/{track} - {title}");
  const bad = await s.handle["dl:prefs-set"](null, { template: "{artist}" });
  assert.equal(bad.ok, false);
  assert.equal(bad.template, "{album}/{track} - {title}");
  const sneaky = await s.handle["dl:prefs-set"](null, { dir: "/etc", setFolders: false });
  assert.equal(sneaky.dir, s.defaultDir);
  assert.equal(sneaky.setFolders, false);
});

test("menu: Download What's Playing is Cmd/Ctrl+Shift+D and no accelerator is used twice", () => {
  const orig = Module._load;
  Module._load = function (req) { return req === "electron" ? { Menu: { buildFromTemplate: (t) => t }, app: { name: "BetterMusicMac" } } : orig.apply(this, arguments); };
  let tpl;
  try {
    delete require.cache[require.resolve("../src/main/menu")];
    const calls = [];
    tpl = require("../src/main/menu").buildMenu({ send: (c) => calls.push(c), toggleMini: () => {}, showMain: () => {}, state: { theme: "", mini: false }, sleepSet: () => {}, downloadPlaying: () => calls.push("playing") });
    const all = [];
    const walk = (items) => { for (const i of items) { if (i.accelerator) all.push(i); if (Array.isArray(i.submenu)) walk(i.submenu); } };
    walk(tpl);
    const item = all.find((i) => i.label === "Download What's Playing");
    assert.equal(item.accelerator, "CmdOrCtrl+Shift+D");
    item.click();
    assert.deepEqual(calls, ["playing"]);
    const accels = all.map((i) => i.accelerator);
    assert.equal(new Set(accels).size, accels.length, accels.join(", "));
  } finally { Module._load = orig; delete require.cache[require.resolve("../src/main/menu")]; }
});

test("shell preload allows the new event and exposes only shaped calls", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "shell", "preload.js"), "utf8");
  assert.match(src, /"appReqDlPlaying"/);
  for (const ch of ["dl:prefs", "dl:prefs-set", "dl:folder-preset", "dl:choose-folder", "dl:play", "dl:reveal-known"]) assert.ok(src.includes(`"${ch}"`), ch);
  assert.match(src, /dlFolderPreset: \(name\) => ipcRenderer\.invoke\("dl:folder-preset", name === "music" \? "music" : "default"\)/, "only the two presets reach main");
  assert.doesNotMatch(src, /dlChooseFolder: \(\w+\)/, "the page cannot pass a path to the picker");
});
