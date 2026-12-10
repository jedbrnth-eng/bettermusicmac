// Comment bubbles wiring outside the page: the setting (default OFF), its markup + ui hook, the shell side (flag + cleaner
// injected at dom-ready only while on; off forgets the text in the page), palette entry, script order.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const clean = require("../core/comment-clean");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

function shellEnv({ on = false, url = "https://soundcloud.com/bonobo/mix" } = {}) {
  const wvL = {}, execs = [], saved = [];
  const settings = { commentbubbles: on, crowdpulse: true };
  const ctx = {
    settings,
    webview: { addEventListener: (t, fn) => { (wvL[t] = wvL[t] || []).push(fn); }, getURL: () => url },
    tunelyRequire: (id) => { assert.equal(id, "../core/comment-clean"); return clean; },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(true); },
    changeSettings: (k, v) => { settings[k] = v; saved.push([k, v]); },
    document: { querySelector: () => null },
    console, Promise, JSON, String,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "comment-bubbles.js"), ctx);
  return { ctx, execs, saved, settings, domReady: async () => { for (const f of wvL["dom-ready"] || []) await f(); } };
}

test("settings: Comment bubbles defaults OFF and persists; toggle markup says what it does; ui hook present", () => {
  const s = read("app", "lib", "js", "settings.js");
  assert.match(s, /commentbubbles: dbResolve\("settings\.commentbubbles", false\)/);
  assert.match(s, /dbSetItem\("settings\.commentbubbles", settings\.commentbubbles\)/);
  const html = read("app", "index.html");
  assert.match(html, /<div class="name">Comment bubbles in Rave mode<\/div>/);
  assert.match(html, /<input name="commentbubbles" type="checkbox">/);
  assert.ok(!/<input name="commentbubbles" type="checkbox" checked/.test(html), "unchecked in the markup");
  assert.match(html, /Off by default/);
  assert.ok(html.indexOf('src="../core/comment-clean.js"') < html.indexOf('src="lib/js/comment-bubbles.js"'), "core before the shell file");
  assert.ok(html.indexOf('src="lib/js/comment-bubbles.js"') < html.indexOf('src="lib/js/palette.js"'));
  const ui = read("app", "lib", "js", "ui.js");
  assert.match(ui, /this\.name == "commentbubbles"[\s\S]{0,140}commentBubblesApply\(this\.checked\)/);
  assert.match(read("app", "lib", "js", "palette.js"), /tunelyCommentBubblesCommands/);
});

test("shell: off (default) -> nothing injected at dom-ready; on -> the cleaner + flag; never outside SoundCloud", async () => {
  const off = shellEnv();
  await off.domReady();
  assert.equal(off.execs.length, 0);
  const on = shellEnv({ on: true });
  await on.domReady();
  assert.deepEqual(on.execs, [["bubbles on", clean.pageScript(true)]]);
  const elsewhere = shellEnv({ on: true, url: "https://accounts.google.com/x" });
  await elsewhere.domReady();
  assert.equal(elsewhere.execs.length, 0);
});

test("shell: toggle on/off tells the page; off forgets the text; palette toggles + persists", async () => {
  const env = shellEnv();
  await env.ctx.commentBubblesApply(true);
  assert.equal(env.execs.at(-1)[1], clean.pageScript(true));
  await env.ctx.commentBubblesApply(false);
  assert.equal(env.execs.at(-1)[1], clean.pageScript(false));
  assert.match(env.execs.at(-1)[1], /dropText/);
  const cmds = env.ctx.tunelyCommentBubblesCommands();
  assert.match(cmds[0].label, /now off/);
  await cmds[0].run();
  assert.deepEqual(env.saved.at(-1), ["commentbubbles", true]);
  assert.match(env.ctx.tunelyCommentBubblesCommands()[0].label, /now on/);
});

test("no innerHTML and no network in the new page-side code", () => {
  for (const f of [["core", "comment-clean.js"], ["app", "lib", "js", "comment-bubbles.js"]]) {
    const src = read(...f);
    assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(src), f.join("/"));
    assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket/.test(src), f.join("/"));
  }
  const rave = read("plugins", "rave.js");
  const block = rave.slice(rave.indexOf("// ================= Comment bubbles wiring"), rave.indexOf("// ================= frame loop"));
  assert.ok(block.length > 1000 && !/innerHTML/.test(block));
});
