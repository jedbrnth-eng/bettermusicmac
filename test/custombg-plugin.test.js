// Loads the REAL plugins/custombg.js in a vm with a tiny fake DOM. Guards the 2026-11-04 bug: the backdrop was a
// fixed layer with z-index:auto (the code set the no-op `style.zindex`), so it painted over every part of the page
// that is not itself positioned and washed the whole track page out under the cover art.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PLUGIN = fs.readFileSync(path.join(__dirname, "..", "plugins", "custombg.js"), "utf8");

function el(tag) {
  return {
    tag, style: {}, children: [], attrs: {}, className: "",
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    prepend(c) { this.children.unshift(c); },
  };
}

function makeEnv({ withContent = true, withApp = true } = {}) {
  const app = el("div");
  const content = el("div");
  const body = el("body");
  const classes = new Set();
  body.classList = { contains: (c) => classes.has(c) };
  let iframe = null;
  const intervals = [];
  const subs = []; // subscribers of the shared page watcher (plugins/page-watch.js): run at once, then per page change
  const document = {
    body,
    createElement: (t) => el(t),
    querySelector: (s) => (s === "#app" ? (withApp ? app : null) : s === "#app .l-content" ? (withContent ? content : null)
      : s === "iframe.webiIframe" ? iframe : null),
  };
  const ctx = { document, console, setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    __tunelyPage: { onChange(fn) { subs.push(fn); fn(); return () => {}; } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  const setIframe = (w, h) => { iframe = w == null ? null : { getBoundingClientRect: () => ({ width: w, height: h }) }; };
  return { ctx, app, content, body, intervals, classes, setIframe, run: () => vm.runInContext(PLUGIN, ctx), subs, tick: () => subs.forEach((f) => f()) };
}

test("backdrop sits behind the page: z-index -1 in an isolated host, never catches clicks", () => {
  const env = makeEnv();
  env.run();
  const bg = env.app.children[0];
  assert.equal(bg.className, "custombg");
  assert.equal(bg.style.position, "fixed");
  assert.equal(bg.style.zIndex, "-1");
  assert.equal(bg.style.pointerEvents, "none");
  assert.equal(env.app.style.isolation, "isolate");
  assert.equal(bg.attrs["aria-hidden"], "true");
  assert.equal("zindex" in bg.style, false, "the old no-op typo is gone");
});

test("no l-content (newer SoundCloud layout) or no #app: no throw, backdrop still behind", () => {
  const a = makeEnv({ withContent: false });
  assert.doesNotThrow(() => a.run());
  assert.equal(a.app.children[0].style.zIndex, "-1");
  const b = makeEnv({ withApp: false, withContent: false });
  assert.doesNotThrow(() => b.run());
  assert.equal(b.body.children[0].style.zIndex, "-1");
  assert.equal(b.body.style.isolation, "isolate");
});

test("injected twice in one document: one backdrop", () => {
  const env = makeEnv();
  env.run();
  env.run();
  assert.equal(env.app.children.length, 1);
  assert.equal(env.subs.length, 1, "one page-change subscription");
  assert.equal(env.intervals.length, 0, "no timer: it follows page changes");
});

test("cover follows the playing track, upsized; nothing until a cover exists; non-https ignored", () => {
  const env = makeEnv();
  env.run();
  const bg = env.app.children[0];
  assert.doesNotThrow(() => env.tick()); // the cover variable does not exist yet: the old code threw on every tick
  assert.equal(bg.style.backgroundImage || "", "");
  env.ctx.songinfocursongcoverurl = "https://i1.sndcdn.com/artworks-abc-t50x50.jpg";
  env.tick();
  const shown = () => bg.children.filter((c) => c.className === "custombg-art" && c.style.opacity === "1");
  assert.equal(shown().length, 1);
  assert.equal(shown()[0].style.backgroundImage, 'url("https://i1.sndcdn.com/artworks-abc-t500x500.jpg")');
  env.ctx.songinfocursongcoverurl = 'javascript:alert(1)"';
  env.tick();
  assert.equal(shown().length, 0, "nothing shown for a cover that is not https");
});

test("track change cross-fades: the new cover fades in on the other layer over 800 ms, the veil stays on top", () => {
  const env = makeEnv();
  env.run();
  const bg = env.app.children[0];
  const art = bg.children.filter((c) => c.className === "custombg-art");
  assert.equal(art.length, 2, "two art layers");
  assert.equal(bg.children[bg.children.length - 1].className, "bgblurrer", "the veil is the top layer");
  for (const l of art) assert.match(l.style.transition, /^opacity 800ms /);
  env.ctx.songinfocursongcoverurl = "https://i1.sndcdn.com/artworks-one-t50x50.jpg";
  env.tick();
  const first = art.find((l) => l.style.opacity === "1");
  assert.ok(first && /artworks-one/.test(first.style.backgroundImage));
  env.ctx.songinfocursongcoverurl = "https://i1.sndcdn.com/artworks-two-t50x50.jpg";
  env.tick();
  const second = art.find((l) => l.style.opacity === "1");
  assert.ok(second && second !== first, "the other layer is now the visible one");
  assert.match(second.style.backgroundImage, /artworks-two/);
  assert.equal(first.style.opacity, "0", "the old cover fades out");
  assert.match(first.style.backgroundImage, /artworks-one/, "and keeps its picture while it does");
  env.tick();
  assert.equal(art.filter((l) => l.style.opacity === "1").length, 1, "same cover again: nothing changes");
});

test("Reduce Motion: the cover swaps without a fade", () => {
  const env = makeEnv();
  env.ctx.matchMedia = (q) => ({ matches: /reduced-motion/.test(q) });
  env.run();
  for (const l of env.app.children[0].children.filter((c) => c.className === "custombg-art")) assert.equal(l.style.transition, "none");
});

test("SoundCloud's full-page iframe layout (signed-in track pages): backdrop hidden, back when it goes", () => {
  const env = makeEnv();
  env.run();
  const bg = env.app.children[0];
  env.tick();
  assert.equal(bg.style.display, "");
  env.classes.add("crossfade-iframe-active");
  env.tick();
  assert.equal(bg.style.display, "none", "body.crossfade-iframe-active");
  env.classes.delete("crossfade-iframe-active");
  env.setIframe(1455, 642);
  env.tick();
  assert.equal(bg.style.display, "none", "visible iframe.webiIframe");
  env.setIframe(0, 0);
  env.tick();
  assert.equal(bg.style.display, "", "iframe present but collapsed: old layout, backdrop back");
});
