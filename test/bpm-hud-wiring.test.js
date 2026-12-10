// BPM and key HUD wiring outside the page: settings default (OFF), the settings markup, script order in the shell,
// the toggle handler, the Cmd+K palette entry, and the shell side (inject only when on, live on/off).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../core/bpm-key");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("settings: bpmhud defaults to OFF and is saved", () => {
  const src = read("app", "lib", "js", "settings.js");
  assert.match(src, /bpmhud: dbResolve\("settings\.bpmhud", false\)/);
  assert.match(src, /dbSetItem\("settings\.bpmhud", settings\.bpmhud\)/);
});

test("index.html: a bpmhud toggle, and core/bpm-key.js loads before the shell file that tunelyRequire()s it", () => {
  const html = read("app", "index.html");
  assert.match(html, /<input name="bpmhud" type="checkbox">/);
  const shim = html.indexOf('src="lib/js/shim.js"'), lib = html.indexOf('src="../core/bpm-key.js"'), sh = html.indexOf('src="lib/js/bpm-hud.js"');
  assert.ok(shim >= 0 && lib > shim && sh > lib, "shim -> core/bpm-key -> lib/js/bpm-hud");
  assert.match(html, /BPM and key in the player bar/);
});

test("ui.js toggle calls bpmHudApply; palette lists the BPM command", () => {
  assert.match(read("app", "lib", "js", "ui.js"), /this\.name == "bpmhud"[\s\S]{0,120}bpmHudApply\(this\.checked\)/);
  assert.match(read("app", "lib", "js", "palette.js"), /tunelyBpmHudCommands/);
});

function shellEnv({ on = false, url = "https://soundcloud.com/artist/track", present = false } = {}) {
  const wvL = {}, execs = [], scripts = [], saved = [];
  const settings = { bpmhud: on };
  const ctx = {
    settings,
    webview: { addEventListener: (t, fn) => { (wvL[t] = wvL[t] || []).push(fn); }, getURL: () => url },
    tunelyRequire: (id) => { assert.equal(id, "../core/bpm-key"); return core; },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(label === "bpm present" ? present : true); },
    addscript: (src) => { scripts.push(src); return Promise.resolve(); },
    changeSettings: (k, v) => { settings[k] = v; saved.push([k, v]); },
    document: { querySelector: () => null },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "bpm-hud.js"), ctx);
  return { ctx, execs, scripts, saved, fire: async (t) => { for (const f of wvL[t] || []) await f(); } };
}

test("shell: off = nothing injected at dom-ready; on = library (flag on) then the plugin", async () => {
  const off = shellEnv({ on: false });
  await off.fire("dom-ready");
  assert.deepEqual(off.execs, []); assert.deepEqual(off.scripts, []);
  const on = shellEnv({ on: true });
  await on.fire("dom-ready");
  assert.equal(on.execs[0][0], "bpm lib");
  assert.match(on.execs[0][1], /window\.__tunelyBpmOn = true/);
  assert.deepEqual(on.scripts, ["plugins/bpm-hud.js"]);
  const elsewhere = shellEnv({ on: true, url: "https://example.com/" });
  await elsewhere.fire("dom-ready");
  assert.deepEqual(elsewhere.execs, [], "only on soundcloud.com");
});

test("shell: live toggle — off stops the page side, on wakes an existing plugin or injects it", async () => {
  const a = shellEnv({ on: true });
  await a.ctx.bpmHudApply(false);
  assert.equal(a.execs[0][0], "bpm off");
  assert.match(a.execs[0][1], /setEnabled\(false\)/);
  const b = shellEnv({ on: true, present: true });
  await b.ctx.bpmHudApply(true);
  assert.deepEqual(b.execs.map((e) => e[0]), ["bpm present", "bpm on"]);
  assert.deepEqual(b.scripts, []);
  const c = shellEnv({ on: true, present: false });
  await c.ctx.bpmHudApply(true);
  assert.deepEqual(c.execs.map((e) => e[0]), ["bpm present", "bpm lib"]);
  assert.deepEqual(c.scripts, ["plugins/bpm-hud.js"]);
  const cmds = c.ctx.tunelyBpmHudCommands();
  assert.equal(cmds.length, 1);
  assert.match(cmds[0].label, /now on/);
  await cmds[0].run();
  assert.deepEqual(c.saved, [["bpmhud", false]]);
});
