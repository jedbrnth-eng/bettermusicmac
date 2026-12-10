// Song showcase controls: the pure key map + page scripts (core/showcase-controls.js), the shell script that draws
// the controls (app/lib/js/showcase-controls.js) and its wiring. Idea from upstream BetterSoundCloud (MIT)
// src/renderer/showcase/Showcase.svelte @ 0d0bc32; our code.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const sc = require("../core/showcase-controls");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const key = (k, o = {}) => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, target: null, ...o });

test("keyAction: Space, arrows, - / + and M while the showcase is open", () => {
  assert.equal(sc.keyAction(key(" ")), "playpause");
  assert.equal(sc.keyAction(key("Spacebar")), "playpause");
  assert.equal(sc.keyAction(key("ArrowLeft")), "prev");
  assert.equal(sc.keyAction(key("ArrowRight")), "next");
  assert.equal(sc.keyAction(key("-")), "voldown");
  assert.equal(sc.keyAction(key("_", { shiftKey: true })), "voldown");
  assert.equal(sc.keyAction(key("+", { shiftKey: true })), "volup");
  assert.equal(sc.keyAction(key("=")), "volup");
  assert.equal(sc.keyAction(key("m")), "mute");
  assert.equal(sc.keyAction(key("M", { shiftKey: true })), "mute");
  for (const k of ["a", "ArrowUp", "ArrowDown", "Enter", "Tab", "s", "l", "]", "["]) assert.equal(sc.keyAction(key(k)), null, k);
});

test("keyAction: menu shortcuts (Cmd/Ctrl/Alt) pass through untouched", () => {
  for (const mod of ["metaKey", "ctrlKey", "altKey"]) {
    for (const k of [" ", "ArrowLeft", "ArrowRight", "-", "+", "=", "m"]) assert.equal(sc.keyAction(key(k, { [mod]: true })), null, mod + " " + k);
  }
  assert.equal(sc.keyAction(key("m", { isComposing: true })), null, "IME composition");
  assert.equal(sc.keyAction(key(" ", { repeat: true })), null, "a held Space does not toggle on and off");
  assert.equal(sc.keyAction(key("m", { repeat: true })), null);
  assert.equal(sc.keyAction(key("ArrowRight", { repeat: true })), null, "a held arrow does not skip through the queue");
  assert.equal(sc.keyAction(key("+", { repeat: true })), "volup", "volume may repeat");
  assert.equal(sc.keyAction(null), null);
  assert.equal(sc.keyAction({}), null);
});

test("keyAction: never takes keys from text fields", () => {
  const el = (tag, extra = {}) => ({ tagName: tag, isContentEditable: false, type: "", ...extra });
  for (const t of [el("INPUT", { type: "text" }), el("INPUT", { type: "url" }), el("INPUT", { type: "search" }), el("TEXTAREA"), el("SELECT"),
    el("DIV", { isContentEditable: true }), el("INPUT")]) {
    assert.equal(sc.isTextTarget(t), true, t.tagName + t.type);
    for (const k of [" ", "ArrowLeft", "-", "+", "m"]) assert.equal(sc.keyAction(key(k, { target: t })), null);
  }
  // a focused control of the showcase itself (its own buttons) still gets the keys; Space on a checkbox does not
  assert.equal(sc.isTextTarget(el("BUTTON")), false);
  assert.equal(sc.isTextTarget(el("INPUT", { type: "range" })), false);
  assert.equal(sc.isTextTarget(el("INPUT", { type: "checkbox" })), false);
  assert.equal(sc.keyAction(key("m", { target: el("BUTTON") })), "mute");
  assert.equal(sc.isTextTarget(null), false);
});

test("mediaOp: the ops of app.js's media-key path, which the media keys, tray and Playback menu use", () => {
  assert.equal(sc.mediaOp("playpause"), "play");
  assert.equal(sc.mediaOp("next"), "next");
  assert.equal(sc.mediaOp("prev"), "prev");
  assert.equal(sc.mediaOp("mute"), null);
  assert.equal(sc.mediaOp("__proto__"), null);
  const app = read("app/lib/js/app.js");
  for (const [ch, op] of [["appReqMediaPlayPause", "play"], ["appReqMediaNextTrack", "next"], ["appReqMediaPreviousTrack", "prev"]]) {
    assert.ok(app.includes(`tunelyApi.on("${ch}", () => tunelyMediaCommand("${op}"))`), ch);
  }
});

test("volumeScript: SoundCloud's own volume (its Shift+arrow keys and its mute button), fixed code, reports the level", () => {
  const up = sc.volumeScript("volup"), down = sc.volumeScript("voldown"), mute = sc.volumeScript("mute");
  assert.match(up, /key:"ArrowUp"/);
  assert.match(up, /shiftKey:true/);
  assert.match(down, /key:"ArrowDown"/);
  assert.match(mute, /\.playControls__volume \.volume__button/);
  assert.equal(sc.volumeScript("playpause"), null);
  assert.equal(sc.volumeScript("x\");alert(1);//"), null);
  // run it against a tiny fake page
  const run = (code, page) => vm.runInNewContext(code, page);
  const fired = [];
  let clicked = 0;
  const vol = { className: "volume", classList: { contains: (c) => vol.className.split(" ").includes(c) } };
  const slider = { getAttribute: () => "0.7" };
  const page = {
    KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init); },
    document: {
      body: { dispatchEvent: (e) => { fired.push(e); return true; } },
      querySelector: (s) => ({ ".playControls__volume .volume": vol, ".playControls__volume .volume__sliderWrapper": slider, ".playControls__volume .volume__button": { click: () => { clicked++; vol.className = "volume muted"; } } })[s] || null,
    },
  };
  assert.deepEqual(JSON.parse(JSON.stringify(run(up, page))), { level: 0.7, muted: false });
  assert.equal(fired[0].type, "keydown");
  assert.equal(fired[0].key, "ArrowUp");
  assert.equal(fired[0].keyCode, 38);
  assert.equal(fired[0].bubbles, true);
  assert.deepEqual(JSON.parse(JSON.stringify(run(mute, page))), { level: 0.7, muted: true });
  assert.equal(clicked, 1);
  // nothing queued yet: no volume control on the page
  const empty = { ...page, document: { ...page.document, querySelector: () => null } };
  assert.equal(run(up, empty), null);
});

test("parseVolume / volumeLabel: page answers are re-checked", () => {
  assert.deepEqual(sc.parseVolume({ level: 0.5, muted: false }), { level: 0.5, muted: false });
  assert.deepEqual(sc.parseVolume({ level: 7, muted: 1 }), { level: 1, muted: true });
  assert.deepEqual(sc.parseVolume({ level: -1 }), { level: 0, muted: false });
  for (const bad of [null, undefined, "x", {}, { level: "0.5" }, { level: NaN }]) assert.equal(sc.parseVolume(bad), null);
  assert.equal(sc.volumeLabel({ level: 0.9, muted: false }), "Volume 90%");
  assert.equal(sc.volumeLabel({ level: 0.9, muted: true }), "Muted");
  assert.equal(sc.volumeLabel({ level: 0, muted: false }), "Muted");
  assert.equal(sc.volumeLabel(null), "Volume isn't available until something plays");
});

test("shell script: loaded after app.js, no HTML sinks, no Node, keys only while the showcase is open", () => {
  const html = read("app/index.html");
  assert.ok(html.indexOf("../core/showcase-controls.js") > -1);
  assert.ok(html.indexOf("../core/showcase-controls.js") < html.indexOf("lib/js/showcase-controls.js"));
  assert.ok(html.indexOf("lib/js/app.js") < html.indexOf("lib/js/showcase-controls.js"));
  assert.match(html, /href="lib\/css\/showcase-controls\.css"/);
  assert.match(html, /<div id="songshowcase" class="fadesongshowcase" tabindex="-1"/);
  const src = read("app/lib/js/showcase-controls.js").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML|document\.write|\beval\(|new Function/);
  assert.doesNotMatch(src, /(?<![\w.])require\(|\bprocess\.|ipcRenderer/);
  assert.match(src, /fadesongshowcase/, "checks the showcase is open");
  assert.match(src, /prefers-reduced-motion/);
  assert.match(src, /tunelyMediaCommand\(/, "play/skip go through app.js's media-key path");
  // app.js: the media keys, tray and menu use the same function
  const app = read("app/lib/js/app.js");
  assert.match(app, /function tunelyMediaCommand\(/);
  for (const ch of ["appReqMediaPlayPause", "appReqMediaNextTrack", "appReqMediaPreviousTrack"]) {
    assert.match(app, new RegExp(`tunelyApi\\.on\\("${ch}", \\(\\) => tunelyMediaCommand\\("`), ch);
  }
});

test("controls CSS: theme tokens only, hidden until the pointer moves, calm under Reduce Motion", () => {
  const css = read("app/lib/css/showcase-controls.css");
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(noComments, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, "no literal colours");
  assert.match(css, /\.sscctl\s*\{[^}]*opacity:\s*0/);
  assert.match(css, /\.sscctl\.sscshow\s*\{[^}]*opacity:\s*1/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.sscctl[\s\S]*transition:\s*none/);
});

test("docs: showcase keys in README, GUIDE and the in-app table", () => {
  for (const f of ["README.md", "docs/GUIDE.md"]) {
    const t = read(f);
    assert.match(t, /Song showcase.*`Space`.*`←` \/ `→`.*`-` \/ `\+`.*`M`/, f);
  }
  assert.match(read("app/index.html"), /Song showcase controls/);
});
