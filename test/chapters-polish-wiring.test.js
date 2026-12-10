// Mix chapters polish, outside the page: Playback menu items (no accelerators: a plain `.` / `,` keeps typing),
// the shell preload allow-list, the shell handlers and the Cmd+K palette entry for the chapter list.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const C = require("../core/chapters");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

function menuTemplate() {
  const orig = Module._load;
  Module._load = function (req, ...a) { if (req === "electron") return { Menu: { buildFromTemplate: (t) => t }, app: { name: "BetterMusicMac" } }; return orig.call(this, req, ...a); };
  try {
    delete require.cache[require.resolve("../src/main/menu")];
    const sent = [];
    let shown = 0;
    const tpl = require("../src/main/menu").buildMenu({ send: (...c) => sent.push(c), toggleMini() {}, showMain() { shown++; }, state: { theme: "tunely-night", mini: false }, sleepSet() {} });
    return { tpl, sent, shown: () => shown };
  } finally {
    Module._load = orig;
    delete require.cache[require.resolve("../src/main/menu")];
  }
}

test("Playback menu: Next / Previous Chapter and Chapter List send appReqChapter with NO accelerators", () => {
  const { tpl, sent, shown } = menuTemplate();
  const pb = tpl.find((m) => m.label === "Playback").submenu;
  const want = [["Next Chapter (.)", "next"], ["Previous Chapter (,)", "prev"], ["Chapter List…", "list"]];
  for (const [label, cmd] of want) {
    const item = pb.find((i) => i.label === label);
    assert.ok(item, label);
    assert.equal(item.accelerator, undefined, label + ": a menu accelerator would eat '.'/',' while typing");
    item.click();
    assert.deepEqual(sent.at(-1), ["appReqChapter", cmd]);
  }
  assert.equal(shown(), 3, "each brings the main window forward");
  // nothing else in the whole menu binds a bare . or ,
  const walk = (items, out = []) => { for (const i of items || []) { if (i.accelerator) out.push(i.accelerator); walk(i.submenu, out); } return out; };
  for (const acc of walk(tpl)) assert.ok(!/^(?:\.|,|Shift\+[.,])$/.test(acc), acc);
});

test("shell preload: appReqChapter is allow-listed", () => {
  const src = read("src", "shell", "preload.js");
  let api = null; const ons = [];
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { invoke: () => Promise.resolve(), on: (c) => ons.push(c), send() {}, removeListener() {} } };
  vm.runInNewContext(src, { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, process: { argv: [], platform: "darwin" }, String, Number, Object, Set, Array });
  api.on("appReqChapter", () => {});
  assert.deepEqual(ons, ["appReqChapter"]);
});

function shellEnv({ on = true } = {}) {
  const execs = [], listeners = {};
  let focused = 0;
  const ctx = {
    webview: { addEventListener() {}, getURL: () => "https://soundcloud.com/expertsonly/experts-only-radio-061", focus() { focused++; } },
    settings: { mixchapters: on }, cursonginfo: {},
    tunelyRequire: () => C,
    tunelyApi: { on: (ch, fn) => { listeners[ch] = fn; } },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(true); },
    addscript: () => Promise.resolve(), changeSettings() {}, document: { querySelector: () => null },
    console, Promise, JSON, String,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "chapters.js"), ctx);
  return { ctx, execs, listeners, focused: () => focused };
}

test("shell: appReqChapter next / prev / list run the page API; anything else is ignored; off = nothing", async () => {
  const env = shellEnv();
  const fn = env.listeners.appReqChapter;
  assert.equal(typeof fn, "function");
  await fn("next"); assert.match(env.execs.at(-1)[1], /__tunelyChapters\.next\(\)/);
  await fn("prev"); assert.match(env.execs.at(-1)[1], /__tunelyChapters\.prev\(\)/);
  await fn("list"); assert.match(env.execs.at(-1)[1], /__tunelyChapters\.toggleList\(\)/);
  assert.ok(env.focused() >= 3, "the page gets focus so the next '.' / Esc goes to it");
  const n = env.execs.length;
  for (const bad of ["x", "next()", null, 1, { toString: () => "next" }]) await fn(bad);
  assert.equal(env.execs.length, n, "only the three fixed commands; nothing interpolated");
  const off = shellEnv({ on: false });
  await off.listeners.appReqChapter("next");
  assert.equal(off.execs.length, 0);
});

test("palette: next (.) / previous (,) / chapter list / toggle", async () => {
  const env = shellEnv();
  const cmds = env.ctx.tunelyChaptersCommands();
  assert.deepEqual([...cmds.map((c) => c.id)], ["chapters-next", "chapters-prev", "chapters-list", "chapters-toggle"]);
  assert.match(cmds[0].label, /\(\.\)$/);
  assert.match(cmds[1].label, /\(,\)$/);
  await cmds[2].run();
  assert.match(env.execs.at(-1)[1], /toggleList\(\)/);
});
