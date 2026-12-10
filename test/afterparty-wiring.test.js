"use strict";
// Afterparty wiring outside the page: settings defaults (OFF, 01:00, 60), settings markup and script order, the ui.js
// toggle, the palette entry, and the shell side (off = nothing written into the page; state changes pushed once).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../core/afterparty");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("settings: afterparty OFF by default, 01:00 for 60 min, all saved", () => {
  const src = read("app", "lib", "js", "settings.js");
  assert.match(src, /afterparty: dbResolve\("settings\.afterparty", false\)/);
  assert.match(src, /afterpartystart: dbResolve\("settings\.afterpartystart", "01:00"\)/);
  assert.match(src, /afterpartymin: dbResolve\("settings\.afterpartymin", 60\)/);
  for (const k of ["afterparty", "afterpartystart", "afterpartymin"]) assert.match(src, new RegExp(`dbSetItem\\("settings\\.${k}", settings\\.${k}\\)`));
});

test("index.html: toggle + time + minutes inputs; core/afterparty.js loads after the shim, before the shell file", () => {
  const html = read("app", "index.html");
  assert.match(html, /<input name="afterparty" type="checkbox">/);
  assert.match(html, /<input type="time" name="afterpartystart">/);
  assert.match(html, /<input type="number" min="0" max="720" name="afterpartymin">/);
  const shim = html.indexOf('src="lib/js/shim.js"'), lib = html.indexOf('src="../core/afterparty.js"'), sh = html.indexOf('src="lib/js/afterparty.js"');
  assert.ok(shim >= 0 && lib > shim && sh > lib, "shim -> core/afterparty -> lib/js/afterparty");
  assert.ok(sh > html.indexOf('src="lib/js/ui.js"'), "after ui.js (settings + changeSettings exist)");
});

test("ui.js toggle calls afterpartyApply; palette lists the Afterparty command", () => {
  assert.match(read("app", "lib", "js", "ui.js"), /this\.name == "afterparty"[\s\S]{0,120}afterpartyApply\(this\.checked\)/);
  assert.match(read("app", "lib", "js", "palette.js"), /tunelyAfterpartyCommands/);
});

function shellEnv({ settings = {}, url = "https://soundcloud.com/artist/track", nowMs = new Date(2026, 10, 7, 12, 0).getTime() } = {}) {
  const wvL = {}, execs = [], saved = [], intervals = [];
  const st = Object.assign({ afterparty: false, afterpartystart: "01:00", afterpartymin: 60 }, settings);
  const inputs = { afterpartystart: { value: "", l: {}, addEventListener(t, f) { this.l[t] = f; } }, afterpartymin: { value: "", l: {}, addEventListener(t, f) { this.l[t] = f; } } };
  const status = { textContent: "" };
  let clock = nowMs;
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock); } static now() { return clock; } }
  const ctx = {
    settings: st, Date: FakeDate,
    webview: { addEventListener: (t, fn) => { (wvL[t] = wvL[t] || []).push(fn); }, getURL: () => url },
    tunelyRequire: (id) => { assert.equal(id, "../core/afterparty"); return core; },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(true); },
    changeSettings: (k, v) => { st[k] = v; saved.push([k, v]); },
    setInterval: (fn, ms) => { intervals.push({ fn, ms, live: true }); return intervals.length; },
    clearInterval: (id) => { if (intervals[id - 1]) intervals[id - 1].live = false; },
    document: {
      querySelector: (sel) => {
        const m = /name='(afterparty\w+)'/.exec(sel);
        if (m && inputs[m[1]]) return inputs[m[1]];
        return sel === "#afterparty-status" ? status : null;
      },
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "afterparty.js"), ctx);
  const flags = () => execs.filter((e) => e[0] === "afterparty").map((e) => JSON.parse(e[1].slice(e[1].indexOf("{"), e[1].lastIndexOf("}") + 1)));
  return {
    ctx, execs, saved, inputs, status, intervals, flags,
    setNow: (ms) => { clock = ms; },
    fire: async (t) => { for (const f of wvL[t] || []) await f(); },
    tick: async () => { for (const i of intervals) if (i.live) await i.fn(); },
  };
}

test("shell: setting off = nothing written into the page at dom-ready or on ticks, even inside the window", async () => {
  const e = shellEnv({ nowMs: new Date(2026, 10, 7, 1, 30).getTime() });
  await e.fire("dom-ready");
  await e.tick();
  assert.deepEqual(e.execs, []);
  assert.equal(e.intervals.filter((i) => i.live).length, 0, "no timer while off");
  assert.equal(e.status.textContent, "Off");
  assert.equal(e.inputs.afterpartystart.value, "01:00");
  assert.equal(e.inputs.afterpartymin.value, "60");
});

test("shell: on + inside the window -> flag on at dom-ready; the window ends -> one flag off on the next tick", async () => {
  const e = shellEnv({ settings: { afterparty: true }, nowMs: new Date(2026, 10, 7, 1, 30).getTime() });
  await e.fire("dom-ready");
  assert.deepEqual(e.flags().map((f) => f.on), [true]);
  assert.equal(e.flags()[0].rampSec, 30);
  assert.match(e.status.textContent, /On until 02:00/);
  await e.tick();
  assert.equal(e.flags().length, 1, "no repeat while nothing changes");
  e.setNow(new Date(2026, 10, 7, 2, 0).getTime());
  await e.tick();
  assert.deepEqual(e.flags().map((f) => f.on), [true, false]);
  assert.match(e.status.textContent, /Next: 01:00 for 60 min/);
  await e.tick();
  assert.equal(e.flags().length, 2);
});

test("shell: toggling off mid-window sends off; on again sends on; the start/length inputs are sanitised and saved", async () => {
  const e = shellEnv({ settings: { afterparty: true }, nowMs: new Date(2026, 10, 7, 1, 30).getTime() });
  await e.fire("dom-ready");
  e.ctx.settings.afterparty = false; await e.ctx.afterpartyApply(false);
  e.ctx.settings.afterparty = true; await e.ctx.afterpartyApply(true);
  assert.deepEqual(e.flags().map((f) => f.on), [true, false, true]);
  e.inputs.afterpartymin.value = "0"; await e.inputs.afterpartymin.l.change();
  assert.deepEqual(e.saved.at(-1), ["afterpartymin", 0]);
  assert.equal(e.flags().at(-1).on, false, "length 0 -> off");
  e.inputs.afterpartymin.value = "5000"; await e.inputs.afterpartymin.l.change();
  assert.equal(e.inputs.afterpartymin.value, "720");
  e.inputs.afterpartystart.value = "nonsense"; await e.inputs.afterpartystart.l.change();
  assert.deepEqual(e.saved.at(-1), ["afterpartystart", "01:00"]);
  e.inputs.afterpartystart.value = "13:00"; await e.inputs.afterpartystart.l.change();
  assert.match(e.status.textContent, /On until|Next: 13:00/);
});

test("shell: test hook forces the window (with a short ramp) and hands back to the clock; not on other sites", async () => {
  const e = shellEnv({ nowMs: new Date(2026, 10, 7, 12, 0).getTime() });
  await e.ctx.tunelyAfterpartyTest.force(true, { rampSec: 2 });
  assert.deepEqual(e.flags().map((f) => [f.on, f.rampSec]), [[true, 2]]);
  assert.equal(e.ctx.tunelyAfterpartyTest.state().status, "On now (forced)");
  await e.ctx.tunelyAfterpartyTest.force(null);
  assert.deepEqual(e.flags().map((f) => f.on), [true, false], "back to the clock (setting off) -> off");
  const other = shellEnv({ url: "https://example.com/", settings: { afterparty: true }, nowMs: new Date(2026, 10, 7, 1, 30).getTime() });
  await other.fire("dom-ready");
  assert.deepEqual(other.execs, [], "only on soundcloud.com");
  const cmds = e.ctx.tunelyAfterpartyCommands();
  assert.match(cmds[0].label, /Afterparty mode \(now off, 01:00 for 60 min\)/);
  await cmds[0].run();
  assert.deepEqual(e.saved.at(-1), ["afterparty", true]);
});
