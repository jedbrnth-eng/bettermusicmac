"use strict";
// Vibe search wiring: script order in the shell, the Cmd+K entry, the dom-ready hook, and the shell panel driven
// against a fake SoundCloud view (search -> ranked list, "nothing usable", play, queue-to-length, BPM cache).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../core/vibe-search");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("index.html: core/vibe-search.js -> lib/js/vibe-search.js -> palette.js", () => {
  const html = read("app", "index.html");
  const shim = html.indexOf('src="lib/js/shim.js"'), lib = html.indexOf('src="../core/vibe-search.js"');
  const sh = html.indexOf('src="lib/js/vibe-search.js"'), pal = html.indexOf('src="lib/js/palette.js"');
  assert.ok(shim >= 0 && lib > shim && sh > lib && pal > sh);
  assert.match(read("app", "lib", "js", "palette.js"), /tunelyVibeCommands/);
  assert.match(read("app", "lib", "css", "downloads.css"), /#vibepanel \{[\s\S]*position: fixed/);
});

test("shell file: no HTML sinks, no network of its own", () => {
  const src = read("app", "lib", "js", "vibe-search.js");
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML|\bfetch\(|XMLHttpRequest|eval\(/);
});

// ---- tiny fake DOM ----
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.l = {}; this._t = ""; this.attrs = {}; this.style = {}; this.disabled = false;
    const cls = new Set(); this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) };
    Object.defineProperty(this, "className", { set: (v) => { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); }, get: () => [...cls].join(" ") }); }
  append(...k) { for (const c of k) this.appendChild(c); }
  appendChild(c) { this.children.push(c); c.parent = this; return c; }
  addEventListener(t, f) { (this.l[t] = this.l[t] || []).push(f); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  focus() {}
  set textContent(v) { this._t = String(v); this.children = []; }
  get textContent() { return this._t + this.children.map((c) => c.textContent).join(""); }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  click() { for (const f of this.l.click || []) f({ target: this, preventDefault() {} }); }
}

const API = (u, t, title, sec, extra) => Object.assign({ kind: "track", policy: "ALLOW", permalink_url: `https://soundcloud.com/${u}/${t}`,
  title, duration: sec * 1000, user: { username: u }, genre: "", tag_list: "" }, extra);
const RESULTS = { collection: [
  API("sunny", "pop", "Happy Pop", 200, { genre: "Pop" }),
  API("nox", "a", "Dark Minimal A", 1700, { genre: "Minimal" }),
  API("nox", "b", "Dark Minimal B", 1600, { genre: "Minimal" }),
  API("kern", "c", "Dark Tunnel", 420, { genre: "Techno", tag_list: "minimal" }),
] };

function env({ results = RESULTS, onSC = true, bpmhud = false, rows = true, store = {} } = {}) {
  const body = new El("body");
  const wvL = {}, gexec = [], loads = [];
  // a fake SoundCloud page: the vibe db (fed with the real collectSearch), rows with play/more buttons
  const page = { db: core.createSearchDb(), path: "/discover", played: [], nextUp: [], bpm: null, origin: 1 };
  const runPage = (code) => {
    if (code.includes("__tunelyVibeLib")) return true;
    if (code.includes("window.__tunelyVibeDb ? window.__tunelyVibeDb.seq")) return page.db.seq;
    if (code === "performance.timeOrigin") return page.origin;
    if (code.includes("headerSearch__input")) {
      if (!page.headerBox) return false;
      const q = JSON.parse(/set\.call\(i, ("[^"]*")\)/.exec(code)[1]);
      page.path = "/search?q=" + encodeURIComponent(q); page.headerSubmits = (page.headerSubmits || 0) + 1;
      if (results) page.db.add(core.normalise(q), core.collectSearch(results), 1);
      return true;
    }
    if (code.includes("a[href^='/search/sounds?q=']")) {
      if (!page.tracksTab) return false;
      const q = new URL("https://soundcloud.com" + page.path).searchParams.get("q");
      page.path = "/search/sounds?q=" + encodeURIComponent(q); page.tabClicks = (page.tabClicks || 0) + 1;
      page.db.add(core.normalise(q), core.collectSearch({ collection: [API("deep", "extra", "Dark Minimal Extra", 300, { genre: "Minimal" })] }), 2, "tracks");
      return true;
    }
    if (code === "location.pathname") return new URL("https://soundcloud.com" + page.path).pathname;
    if (code.startsWith("({ p: location.pathname")) { const u = new URL("https://soundcloud.com" + page.path); return { p: u.pathname, q: u.searchParams.get("q") }; }
    if (code.includes('document.createElement("a")')) {
      const href = /a\.href = "([^"]+)"/.exec(code)[1];
      const u = new URL(href);
      if (page.reloadNext) {
        page.reloadNext = false;
        // SoundCloud reloads a link to the route already open; the fresh document's search answer is missed
        page.origin++; page.db = core.createSearchDb(); page.path = u.pathname + u.search; page.navs = (page.navs || 0) + 1;
        return page.path;
      }
      page.path = u.pathname + u.search;
      page.navs = (page.navs || 0) + 1;
      if (/^\/search(\/sounds)?$/.test(u.pathname) && results) page.db.add(core.normalise(u.searchParams.get("q")), core.collectSearch(results), 1);
      return page.path;
    }
    if (code.startsWith("location.pathname")) return page.path;
    if (code.includes("d.searches.has(")) {
      const u = new URL("https://soundcloud.com" + page.path);
      const want = JSON.parse(/d\.searches\.has\(("[^"]*")\)/.exec(code)[1]);
      return { path: u.pathname, q: u.searchParams.get("q"), has: page.db.searches.has(want) };
    }
    if (code.includes("d.results(")) {
      const m = /d\.results\(("[^"]*"), (\d+)\)/.exec(code);
      const r = page.db.results(JSON.parse(m[1]), Number(m[2]));
      return r ? JSON.parse(JSON.stringify(r)) : null;
    }
    if (code.includes("const want =")) {
      const want = JSON.parse(/const want = ("[^"]*")/.exec(code)[1]);
      if (!rows) return "norow";
      if (code.includes(".sc-button-play")) { page.played.push(want); return "ok"; }
      if (code.includes("addToNextUp")) { page.nextUp.push(want); return "ok"; }
    }
    if (code.includes("__tunelyBpm")) return page.bpm;
    return null;
  };
  const storage = Object.assign({}, store);
  const settings = { bpmhud };
  const intervals = [];
  const ctx = {
    console: { warn() {}, log() {} }, JSON, Object, Array, Number, String, Promise, Date, URL, Math,
    settings,
    setTimeout: (f) => { Promise.resolve().then(f); return 1; },
    setInterval: (f, ms) => { intervals.push([f, ms]); return 2; },
    localStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    document: { createElement: (t) => new El(t), body },
    webview: {
      addEventListener: (t, fn) => { (wvL[t] = wvL[t] || []).push(fn); },
      getURL: () => (onSC ? "https://soundcloud.com" + page.path : "https://example.com/"),
      executeJavaScript: (code, gesture) => { new vm.Script(code); gexec.push([code, gesture]); // every guest script must parse
        return Promise.resolve(runPage(code)); },
      loadURL: (u) => loads.push(u),
    },
    // the real app.js guestExec: refuses off soundcloud.com, else executeJavaScript (as a user gesture on request)
    guestExec: (label, code, opts) => (onSC ? ctx.webview.executeJavaScript(code, !!(opts && opts.userGesture)) : Promise.resolve(undefined)),
    tunelyRequire: (id) => { assert.equal(id, "../core/vibe-search"); return core; },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read("app", "lib", "js", "vibe-search.js"), ctx);
  const panel = () => body.children.find((c) => c.attrs && c === body.children[0]);
  const texts = () => body.all().filter((e) => e.tagName === "li").map((li) => li.children[0].textContent);
  const status = () => body.all().find((e) => e.className === "vibestatus").textContent;
  const queueBtn = () => body.all().find((e) => e.tagName === "button" && /^Queue all/.test(e._t));
  return { ctx, page, gexec, loads, storage, intervals, panel, texts, status, queueBtn, fire: async (t) => { for (const f of wvL[t] || []) await f(); } };
}

test("palette entry opens the vibe panel; dom-ready installs the read-only hook only on SoundCloud", async () => {
  const e = env();
  const cmds = e.ctx.tunelyVibeCommands();
  assert.equal(cmds.length, 1);
  assert.match(cmds[0].label, /^Vibe search/);
  const filter = require("../core/palette").filter;
  assert.equal(filter(cmds, "vibe")[0].id, "vibe-search");
  cmds[0].run();
  assert.equal(e.ctx.tunelyVibe.state().open, true);
  let injected = 0;
  e.ctx.guestExec = (l, code) => { if (code.includes("__tunelyVibeLib")) injected++; return Promise.resolve(true); };
  await e.fire("dom-ready");
  assert.equal(injected, 1);
  const off = env({ onSC: false });
  let n = 0; off.ctx.guestExec = () => { n++; return Promise.resolve(true); };
  await off.fire("dom-ready");
  assert.equal(n, 0);
});

test("search: words go to SoundCloud's search page in-page; ranked list shows BPM ? and a queue-to-length button", async () => {
  const e = env();
  e.ctx.tunelyVibe.open();
  const res = await e.ctx.tunelyVibe.search("dark minimal ~125 BPM 1 hour");
  assert.equal(e.page.path, "/search/sounds?q=dark%20minimal");
  assert.deepEqual(e.loads, []); // in-page, no reload
  assert.equal(res.how, "spa");
  const rows = e.texts();
  assert.equal(rows.length, 4);
  assert.match(rows[0], /^1\. Dark Minimal A/);
  assert.match(rows[rows.length - 1], /Happy Pop/);
  assert.ok(rows.every((r) => /BPM \?/.test(r)));
  assert.match(e.status(), /dark minimal · 120-130 BPM · ~1:00:00 — 4 tracks from SoundCloud search "dark minimal", BPM known for 0/);
  assert.match(e.queueBtn()._t, /^Queue all to ~1:00:00 \(2 tracks, 55:00\)$/); // 1700+1600 = 3300 s, +420 would pass 3960? no: 3720 ok
});

test("search: nothing usable -> says so; no words -> asks for one; never a reload loop", async () => {
  const e = env({ results: { collection: [] } });
  e.ctx.tunelyVibe.open();
  await e.ctx.tunelyVibe.search("zzqqx 125 bpm");
  assert.match(e.status(), /returned nothing usable for "zzqqx"/);
  assert.equal(e.texts().length, 0);
  assert.equal(e.queueBtn()._t, "Queue all");
  assert.equal(e.queueBtn().disabled, true);
  const slow = env({ results: null }); // the page never got an answer
  slow.ctx.tunelyVibe.open();
  const r = await slow.ctx.tunelyVibe.search("dark minimal");
  assert.equal(r.timeout, true);
  assert.match(slow.status(), /didn't answer within 30 s/);
  const w = env();
  w.ctx.tunelyVibe.open();
  assert.equal(await w.ctx.tunelyVibe.search("125 bpm 1 hour"), null);
  assert.match(w.status(), /Add at least one genre or mood word/);
});

test("not on SoundCloud: the search page is loaded normally", async () => {
  const e = env({ onSC: false });
  e.ctx.tunelyVibe.open();
  await e.ctx.tunelyVibe.search("dark minimal").catch(() => null);
  assert.deepEqual(e.loads, ["https://soundcloud.com/search/sounds?q=dark%20minimal"]);
  assert.deepEqual(e.gexec, [], "no script (user gesture or not) reached a page that is not SoundCloud");
});

test("queue all: plays the first planned track and adds the rest to Next up in order (user-gesture clicks)", async () => {
  const e = env();
  e.ctx.tunelyVibe.open();
  await e.ctx.tunelyVibe.search("dark minimal 1 hour");
  const r = await e.ctx.tunelyVibe.queueAll();
  const plan = e.ctx.tunelyVibe.state().last.plan.items.map((t) => t.path);
  assert.deepEqual(e.page.played, [plan[0]]);
  assert.deepEqual(e.page.nextUp, plan.slice(1));
  assert.equal(r.added, plan.length - 1);
  assert.match(e.status(), /^Playing "Dark Minimal A" \+ \d+ in Next up/);
  const clicks = e.gexec.filter(([c]) => c.includes("const want ="));
  assert.ok(clicks.length >= plan.length, "row clicks went to the page: " + clicks.length);
  assert.ok(clicks.every(([, g]) => g === true), "every row click is a user gesture");
});

test("BPM cache: HUD readings are stored only while the HUD is on, and rank the list", async () => {
  const off = env({ bpmhud: false });
  off.page.bpm = { path: "/kern/c", bpm: 125 };
  await off.intervals[0][0]();
  assert.equal(off.storage["tunely.vibe.bpm"], undefined);
  const on = env({ bpmhud: true });
  on.page.bpm = { path: "/kern/c", bpm: 125 };
  await on.intervals[0][0]();
  assert.equal(on.storage["tunely.vibe.bpm"], '{"/kern/c":125}');
  on.ctx.tunelyVibe.open();
  await on.ctx.tunelyVibe.search("dark minimal ~125 bpm");
  const rows = on.texts();
  assert.ok(rows.some((r) => /Dark Tunnel.*BPM 125/.test(r)));
  assert.equal(rows.filter((r) => /BPM \?/.test(r)).length, 3);
  assert.match(on.status(), /BPM known for 1/);
  // a stored junk cache is cleaned, not trusted
  const junk = env({ store: { "tunely.vibe.bpm": '{"/kern/c":"fast","x":1}' } });
  junk.ctx.tunelyVibe.open();
  await junk.ctx.tunelyVibe.search("dark minimal ~125 bpm");
  assert.equal(junk.ctx.tunelyVibe.state().bpmKnown, 0);
});

test("searching the page you're on: no reload click; after a reload, the Everything tab for the same words", async () => {
  const e = env();
  e.ctx.tunelyVibe.open();
  await e.ctx.tunelyVibe.search("dark minimal 1 hour");
  assert.equal(e.page.navs, 1);
  const again = await e.ctx.tunelyVibe.search("dark minimal ~125 bpm 1 hour");
  assert.equal(again.how, "same");
  assert.equal(e.page.navs, 1); // SoundCloud reloads a link to the page it is on: never click one
  assert.equal(e.texts().length, 4);
  // the page reloaded (fresh hook, empty db) while still showing that search
  e.page.db = core.createSearchDb();
  const r = await e.ctx.tunelyVibe.search("dark minimal");
  assert.equal(e.page.path, "/search?q=dark%20minimal");
  assert.equal(r.how, "spa");
  assert.equal(e.texts().length, 4);
});

test("a new search from a search page goes to the other search tab (in-page); a reload is detected and healed once", async () => {
  const e = env();
  e.ctx.tunelyVibe.open();
  await e.ctx.tunelyVibe.search("dark minimal");
  assert.equal(e.page.path, "/search/sounds?q=dark%20minimal");
  const r = await e.ctx.tunelyVibe.search("acid techno");
  assert.equal(e.page.path, "/search?q=acid%20techno"); // not /search/sounds again (that reloads)
  assert.equal(r.how, "spa");
  // the measured reload: the link click reloads the document and its search answer is missed -> one retry, other tab
  const f = env();
  f.page.reloadNext = true;
  f.ctx.tunelyVibe.open();
  const res = await f.ctx.tunelyVibe.search("dark minimal");
  assert.equal(res.how, "spa-retry");
  assert.equal(f.page.navs, 2);
  assert.equal(f.texts().length, 4);
});

test("a new search clears the old list and the old queue label at once", async () => {
  const e = env();
  e.ctx.tunelyVibe.open();
  await e.ctx.tunelyVibe.search("dark minimal 1 hour");
  assert.match(e.queueBtn()._t, /to ~1:00:00/);
  e.page.db.add = () => {}; // the next answer never arrives
  const p = e.ctx.tunelyVibe.search("acid techno 20 min");
  assert.equal(e.queueBtn()._t, "Queue all");
  assert.equal(e.texts().length, 0);
  await p;
});

test("SoundCloud's own header search box is used first (in-page, like the user typing); no link click then", async () => {
  const e = env();
  e.page.headerBox = true;
  e.ctx.tunelyVibe.open();
  const r = await e.ctx.tunelyVibe.search("dark minimal ~125 bpm 1 hour");
  assert.equal(r.how, "spa");
  assert.equal(e.page.path, "/search?q=dark%20minimal");
  assert.equal(e.page.headerSubmits, 1);
  assert.equal(e.page.navs, undefined);
  assert.equal(e.texts().length, 4);
  const h = e.gexec.find(([c]) => c.includes("headerSearch__input"));
  assert.equal(h[1], true); // as a user gesture
});

test("header search then SoundCloud's own Tracks tab (in-page): waits for the tracks answer and merges both", async () => {
  const e = env();
  e.page.headerBox = true; e.page.tracksTab = true;
  e.ctx.tunelyVibe.open();
  const r = await e.ctx.tunelyVibe.search("dark minimal 1 hour");
  assert.equal(r.how, "spa-tracks");
  assert.equal(e.page.path, "/search/sounds?q=dark%20minimal");
  assert.equal(e.page.tabClicks, 1);
  assert.equal(e.texts().length, 5); // 4 from Everything + 1 only the Tracks tab had
  assert.ok(e.texts().some((t) => /Dark Minimal Extra/.test(t)));
});
