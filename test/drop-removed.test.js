"use strict";
// The listener-facing "drop" feature is gone: no "Drop in M:SS" countdown, no DROP / HYPE badges or heat ribbon on the
// player bar and waveform, no D shortcut, menu item or palette commands, no Crowd Pulse / drop countdown settings and no
// Drop Sync in Rave mode. What stays is the read-only comment collector for "Crowd Pulse for creators" and Rave mode's
// comment bubbles. Saved settings of the removed feature are ignored without errors.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const core = require("../core/crowd-pulse");
const creatorCore = require("../core/creator-pulse");
const { makeEnv: raveEnv } = require("./rave-env");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

function shellEnv({ settings = {}, url = "https://soundcloud.com/bonobo/mix" } = {}) {
  const wvL = {}, apiL = {}, execs = [], scripts = [];
  let present = false;
  const ctx = {
    settings,
    webview: { addEventListener: (t, fn) => { (wvL[t] = wvL[t] || []).push(fn); }, getURL: () => url, focus() {} },
    tunelyRequire: (id) => { if (id === "../core/creator-pulse") return creatorCore; assert.equal(id, "../core/crowd-pulse"); return core; },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(label === "pulse present" ? present : true); },
    addscript: (src) => { scripts.push(src); return Promise.resolve(); },
    changeSettings: (k, v) => { settings[k] = v; },
    tunelyApi: { on: (ch, fn) => { apiL[ch] = fn; } },
    document: { querySelector: () => null },
    console, Promise, JSON, String,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "crowd-pulse.js"), ctx);
  return { ctx, execs, scripts, settings, apiL, setPresent: (v) => { present = v; },
    domReady: async () => { for (const f of wvL["dom-ready"] || []) await f(); await new Promise((r) => setImmediate(r)); } };
}

test("shell: the comment collector is injected only while the creator card or comment bubbles need it", async () => {
  const def = shellEnv(); // defaults: creator card on, bubbles off
  await def.domReady();
  assert.deepEqual(def.execs.map(([l]) => l), ["pulse lib", "creator lib", "creator flag"]);
  assert.equal(def.execs[0][1], core.pageLibScript());
  assert.match(def.execs[2][1], /__tunelyCreatorOn = true/);
  assert.deepEqual(def.scripts, ["plugins/crowd-pulse.js"]);
  const bubbles = shellEnv({ settings: { creatorpulse: false, commentbubbles: true } });
  await bubbles.domReady();
  assert.deepEqual(bubbles.scripts, ["plugins/crowd-pulse.js"]);
  assert.match(bubbles.execs.at(-1)[1], /__tunelyCreatorOn = false/);
  const off = shellEnv({ settings: { creatorpulse: false, commentbubbles: false } });
  await off.domReady();
  assert.equal(off.execs.length + off.scripts.length, 0, "neither on: nothing injected, so no hook exists in the page");
  const elsewhere = shellEnv({ url: "https://accounts.google.com/x" });
  await elsewhere.domReady();
  assert.equal(elsewhere.execs.length, 0, "never into a sign-in provider page");
});

test("shell: saved settings of the removed feature are ignored (crowdpulse off / drop hint on change nothing, no throw)", async () => {
  const legacy = shellEnv({ settings: { crowdpulse: false, pulsedrophint: true } });
  await legacy.domReady();
  assert.deepEqual(legacy.scripts, ["plugins/crowd-pulse.js"], "the old master switch no longer gates the creator card");
  assert.ok(!legacy.execs.some(([l, c]) => /hint/i.test(l) || /Hint/.test(c)), "no drop-hint flag is sent to the page");
  const legacyOn = shellEnv({ settings: { crowdpulse: true, pulsedrophint: true, creatorpulse: false } });
  await legacyOn.domReady();
  assert.equal(legacyOn.scripts.length, 0, "crowdpulse: true alone turns nothing on");
});

test("shell: toggling the creator card off idles the collector; on wakes it (or injects after a reload)", async () => {
  const env = shellEnv({ settings: { creatorpulse: false } });
  await env.ctx.creatorPulseApply();
  assert.match(env.execs.at(-1)[1], /__tunelyPulseOn = false.*setEnabled\(false\)/);
  env.settings.creatorpulse = true;
  env.setPresent(true);
  await env.ctx.creatorPulseApply();
  assert.ok(env.execs.some(([l, c]) => l === "pulse on" && /setEnabled\(true\)/.test(c)));
  assert.match(env.execs.at(-1)[1], /setCreator\(true\)/);
  assert.equal(env.scripts.length, 0);
  env.setPresent(false);
  await env.ctx.creatorPulseApply();
  assert.deepEqual(env.scripts, ["plugins/crowd-pulse.js"]);
});

test("shell: no jump-to-peak command, palette entry or menu listener is left", () => {
  const env = shellEnv();
  for (const gone of ["tunelyCrowdPulseCommands", "crowdPulseNext", "crowdPulseApply", "crowdPulseHintApply"]) assert.equal(env.ctx[gone], undefined, gone);
  assert.deepEqual(Object.keys(env.apiL), [], "no appReqPulseNext listener");
  assert.doesNotMatch(read("app", "lib", "js", "palette.js"), /CrowdPulse|pulse-next|pulse-toggle/);
});

test("settings: no Crowd Pulse / drop countdown keys are read, written or shown; the creator card and bubbles toggles stay", () => {
  const s = read("app", "lib", "js", "settings.js");
  assert.doesNotMatch(s, /settings\.crowdpulse|settings\.pulsedrophint/);
  assert.match(s, /creatorpulse: dbResolve\("settings\.creatorpulse", true\)/);
  assert.match(s, /dbSetItem\("settings\.creatorpulse", settings\.creatorpulse\)/);
  const html = read("app", "index.html");
  assert.doesNotMatch(html, /name="crowdpulse"|name="pulsedrophint"/);
  assert.doesNotMatch(html, /Drop in \d|DROP, ID\?, HYPE|comment peak|Drop Sync/);
  assert.match(html, /<input name="creatorpulse" type="checkbox">/);
  assert.match(html, /<input name="commentbubbles" type="checkbox">/);
  assert.ok(html.indexOf('src="../core/crowd-pulse.js"') < html.indexOf('src="lib/js/crowd-pulse.js"'));
  assert.ok(html.indexOf('src="../core/creator-pulse.js"') < html.indexOf('src="lib/js/crowd-pulse.js"'));
  const ui = read("app", "lib", "js", "ui.js");
  assert.doesNotMatch(ui, /"crowdpulse"|"pulsedrophint"/);
  assert.match(ui, /this\.name == "creatorpulse"[\s\S]{0,140}creatorPulseApply\(/);
});

test("settings.js: a profile that still has the removed keys saved loads cleanly and never writes them back", () => {
  const store = { "settings.crowdpulse": "false", "settings.pulsedrophint": "true", "settings.creatorpulse": "false" };
  const written = {};
  const ctx = {
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); written[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    tunelyRequire: (id) => require(path.join(ROOT, "app", id)),
    console, JSON,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "LSDB.js") + "\n" + read("app", "lib", "js", "settings.js") + "\n;this.__s = settings; this.__save = updateLS;", ctx);
  assert.equal("crowdpulse" in ctx.__s, false);
  assert.equal("pulsedrophint" in ctx.__s, false);
  assert.equal(ctx.__s.creatorpulse, false, "a kept setting next to them is still read");
  ctx.__save();
  assert.equal("settings.crowdpulse" in written || "settings.pulsedrophint" in written, false);
});

test("shell preload + Playback menu: the jump-to-peak channel and menu item are gone", () => {
  const src = read("src", "shell", "preload.js");
  let api = null; const ons = [];
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { invoke: () => Promise.resolve(), on: (c) => ons.push(c), send() {}, removeListener() {} } };
  vm.runInNewContext(src, { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, process: { argv: [], platform: "darwin" }, String, Number, Object, Set, Array });
  try { api.on("appReqPulseNext", () => {}); } catch (_) { /* refusing loudly is fine too */ }
  assert.deepEqual(ons, [], "appReqPulseNext is not allow-listed any more");
  const orig = Module._load;
  Module._load = function (req, ...a) { if (req === "electron") return { Menu: { buildFromTemplate: (t) => t }, app: { name: "BetterMusicMac" } }; return orig.call(this, req, ...a); };
  try {
    delete require.cache[require.resolve("../src/main/menu")];
    const tpl = require("../src/main/menu").buildMenu({ send() {}, toggleMini() {}, showMain() {}, state: { theme: "tunely-night", mini: false }, sleepSet() {} });
    const pb = tpl.find((m) => m.label === "Playback");
    assert.equal(pb.submenu.some((i) => /Crowd Peak|Drop/i.test(i.label || "")), false);
    assert.ok(pb.submenu.some((i) => i.label === "Lyrics"), "the Lyrics item is still there");
  } finally {
    Module._load = orig;
    delete require.cache[require.resolve("../src/main/menu")];
  }
});

test("Rave mode: no drop countdown element, no Drop Sync state, D is not taken, no planner in the API", () => {
  const env = raveEnv({ saved: { preset: "md:M0", auto: true }, pulse: {} });
  env.api().open({});
  env.advance(5000);
  const walk = (n, out = []) => { for (const c of n.children || []) { out.push(c); walk(c, out); } return out; };
  const nodes = walk(env.win.document.documentElement);
  assert.equal(nodes.some((n) => n.id === "tunely-rave-drop"), false);
  assert.equal(nodes.some((n) => /DROP IN/i.test(n.textContent || "")), false);
  assert.equal("drop" in env.api().state(), false);
  for (const gone of ["planDrop", "dropBlendSeconds", "dropCountdown", "dropRamp", "DROP_RAMP"]) assert.equal(gone in env.api().util, false, gone);
  assert.equal(env.key("d").prevented, false, "D passes through to the page");
  env.advance(60000);
  assert.equal(env.api().stats().events.some((e) => /drop/.test(e.why || "")), false);
  env.api().close();
});

test("sources: no drop countdown, badge or heat-ribbon code is left in the page plugins", () => {
  const plugin = read("plugins", "crowd-pulse.js");
  assert.doesNotMatch(plugin, /"Drop in "|heatGradient|__ribbon|__peak|__hint|setHint|keydown|playbackTimeline__progressWrapper|fullHero__waveform/);
  const rave = read("plugins", "rave.js");
  assert.doesNotMatch(rave, /DROP IN|planDrop|dropPlan|dropPending|tunely-rave-drop|\.peaks\(\)|\.next\(\)/);
  assert.equal(typeof core.nextPeak, "undefined");
});
