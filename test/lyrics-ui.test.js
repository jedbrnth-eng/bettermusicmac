"use strict";
// The lyrics view in the shell (app/lib/js/lyrics.js), loaded for real in a vm with a small fake DOM.
// Proves: NO request leaves while lyrics are off or the view is closed (default), the cache stops re-queries, lyric text
// is only ever set as text (an <img onerror> payload stays inert), honest states with retry, click-to-seek, copy,
// search again with an edited artist/title, per-track offset, size, alignment, auto-scroll, the mini-player line, the
// player-bar button state and the Cmd+K commands.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../core/lyrics");
const lrc = require("../core/lrc");
const time = require("../core/time");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const SRC = read("app", "lib", "js", "lyrics.js");
const IDS = ["lyricshowcase", "lyriccol", "lyrictrack", "lyricstate", "lyricoffset", "lyricsearch", "lyricsearchartist", "lyricsearchtitle", "lyricsprefoffset", "lyricspreftrack"];

function fakeEl(tag, id) {
  const cls = new Set(), own = {};
  const el = {
    tagName: String(tag).toUpperCase(), id: id || "", children: [], parentNode: null, dataset: {}, attrs: {}, style: { setProperty(k, v) { this[k] = v; } },
    hidden: false, value: "", disabled: false, _text: "", scrolled: 0, focused: 0,
    classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c), toggle: (c, on) => { const want = on === undefined ? !cls.has(c) : !!on; if (want) cls.add(c); else cls.delete(c); return want; } },
    get className() { return [...cls].join(" "); }, set className(v) { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this._text = String(v); this.children = []; },
    set innerHTML(_v) { throw new Error("innerHTML must never be used for lyrics"); },
    set outerHTML(_v) { throw new Error("outerHTML must never be used for lyrics"); },
    insertAdjacentHTML() { throw new Error("insertAdjacentHTML must never be used for lyrics"); },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    append(...cs) { for (const c of cs) this.appendChild(c); },
    replaceChildren(...cs) { this.children = []; this._text = ""; for (const c of cs) this.appendChild(c); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(t, fn) { (own[t] = own[t] || []).push(fn); },
    fire(t, e = {}) { const ev = Object.assign({ target: this, preventDefault() { ev.prevented = true; }, stopPropagation() {} }, e); for (const f of own[t] || []) f(ev); return ev; },
    closest(sel) { const m = /^\[data-lyrics\]$/.test(sel); for (let n = this; n; n = n.parentNode) if (m && n.dataset && n.dataset.lyrics) return n; return null; },
    scrollIntoView() { this.scrolled++; }, focus() { this.focused++; },
    querySelectorAll() { return []; },
  };
  return el;
}
const walk = (n, out = []) => { for (const c of n.children) { out.push(c); walk(c, out); } return out; };

function makeEnv({ settings = {}, replies = [], stored = {} } = {}) {
  const els = Object.fromEntries(IDS.map((id) => [id, fakeEl("div", id)]));
  els.lyricshowcase.classList.add("fadelyricshowcase");
  els.lyricsearch.hidden = true;
  const calls = [], extras = [], execs = [], reports = [], copied = [], saved = [], timers = [];
  const store = Object.assign({}, stored);
  let now = 1000000, tid = 0, pending = [];
  const ctx = {
    document: { getElementById: (id) => els[id] || null, createElement: (t) => fakeEl(t), querySelector: () => null },
    settings: Object.assign({}, settings),
    changeSettings: (k, v) => { ctx.settings[k] = v; saved.push([k, v]); },
    cursonginfo: { songtitle: "", songartist: "", songurl: "", songcurrentdur: "0:00", songstate: "playing" },
    tunelyApi: {
      lyrics: (artist, title, more) => {
        calls.push({ artist, title });
        extras.push(more);
        const r = replies.length ? replies.shift() : { status: "notfound" };
        if (r === "hang") return new Promise((res) => pending.push(res));
        return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
      },
      copyText: (t) => copied.push(t),
    },
    guestExec: (label, code) => { execs.push([label, code]); return Promise.resolve(true); },
    webview: { addEventListener() {} },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    tunelyRequire: (id) => ({ "../core/lyrics": core, "../core/lrc": lrc, "../core/time": time })[id] || assert.fail("unexpected module " + id),
    reportTrackNow: () => reports.push(ctx.tunelyLyrics.currentLine()),
    setInterval: (fn, ms) => { timers.push({ id: ++tid, fn, ms }); return tid; },
    clearInterval: (id) => { for (const t of timers) if (t.id === id) t.dead = true; },
    setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {},
    Date: { now: () => now }, console, Promise, JSON, Math, Number, String, Object, Array, Map, Set,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: "app/lib/js/lyrics.js" });
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const play = async (title, artist, url) => {
    ctx.cursonginfo.songtitle = title; ctx.cursonginfo.songartist = artist || ""; ctx.cursonginfo.songurl = url || "https://soundcloud.com/a/" + encodeURIComponent(title.toLowerCase().replace(/\W+/g, "-"));
    ctx.cursonginfo.songcurrentdur = "0:00";
    ctx.tunelyLyrics.trackChanged();
    await flush();
  };
  const tick = () => timers.filter((t) => !t.dead).forEach((t) => t.fn());
  return { ctx, els, calls, extras, execs, reports, copied, saved, store, timers, L: ctx.tunelyLyrics, flush, play, tick,
    at: (clock) => { ctx.cursonginfo.songcurrentdur = clock; tick(); },
    advance: (ms) => { now += ms; },
    resolvePending: (r) => { const p = pending; pending = []; p.forEach((f) => f(r)); },
    lines: () => els.lyriccol.children.filter((c) => c.classList.contains("lyricline")),
    live: () => timers.filter((t) => !t.dead).length };
}
const OK = { status: "ok", synced: "[00:05.00] first line\n[00:10.00] second line\n[00:20.00] third line", plain: "first line\nsecond line\nthird line", instrumental: false };

test("privacy: with the view closed (default) a track change sends NOTHING to LRCLIB; opening the view sends one request", async () => {
  const env = makeEnv({ replies: [OK] });
  await env.play("Bicep - Glue [Free Download]", "Feel My Bicep");
  await env.play("Four Tet - Baby", "Four Tet");
  await env.play("Overmono - So U Kno", "Overmono");
  assert.equal(env.calls.length, 0, "three track changes, lyrics closed: no request");
  assert.equal(env.live(), 0, "and nothing ticking");
  env.L.open();
  await env.flush();
  assert.deepEqual(env.calls, [{ artist: "Overmono", title: "So U Kno" }], "one request, for the playing track, cleaned");
  assert.equal(env.L.state().state, "synced");
});

test("privacy: lyrics off = no request ever, even with the view open or background fetching chosen", async () => {
  for (const settings of [{ lyricson: false }, { lyricson: false, lyricsonlyopen: false }, { lyricson: false, lyricsmini: true }]) {
    const env = makeEnv({ settings, replies: [OK] });
    await env.play("Bicep - Glue", "Bicep");
    env.L.open();
    await env.flush();
    env.L.act("retry");
    env.L.search("Bicep", "Glue");
    await env.play("Four Tet - Baby", "Four Tet");
    await env.flush();
    assert.equal(env.calls.length, 0, JSON.stringify(settings));
    assert.equal(env.L.state().state, "off");
    assert.match(env.els.lyriccol.textContent, /Lyrics are off/);
    assert.equal(env.L.currentLine(), "");
  }
});

test("privacy: turning lyrics off while a request is in flight drops its answer; closing the view stops fetching for the next track", async () => {
  const env = makeEnv({ replies: ["hang", OK] });
  await env.play("Bicep - Glue", "Bicep");
  env.L.open();
  await env.flush();
  assert.equal(env.calls.length, 1);
  env.ctx.settings.lyricson = false;
  env.L.prefsChanged();
  env.resolvePending(OK);
  await env.flush();
  assert.equal(env.L.state().state, "off");
  assert.equal(env.lines().length, 0, "the late answer is not shown");
  env.ctx.settings.lyricson = true;
  env.L.prefsChanged();
  await env.flush();
  assert.equal(env.calls.length, 2, "back on with the view open: asks again");
  env.L.close();
  await env.play("Four Tet - Baby", "Four Tet");
  assert.equal(env.calls.length, 2, "closed again: the next track is not looked up");
});

test("opt-in background fetching: 'only when open' off = each new track is looked up once, view closed", async () => {
  const env = makeEnv({ settings: { lyricsonlyopen: false }, replies: [OK, { status: "notfound" }] });
  await env.play("Bicep - Glue", "Bicep");
  assert.equal(env.calls.length, 1);
  await env.play("Four Tet - Baby", "Four Tet");
  assert.equal(env.calls.length, 2);
});

test("cache: replaying a track does not ask again, also after a restart; a miss is remembered too", async () => {
  const env = makeEnv({ replies: [OK, { status: "notfound" }] });
  env.L.open();
  await env.play("Bicep - Glue", "Bicep");
  await env.play("Nobody - Unknown", "Nobody");
  assert.equal(env.calls.length, 2);
  await env.play("Bicep - Glue", "Bicep");
  await env.play("Bicep - Glue (Free Download)", "Bicep", "https://soundcloud.com/other/upload");
  await env.play("Nobody - Unknown", "Nobody");
  assert.equal(env.calls.length, 2, "three replays, no new request");
  assert.equal(env.L.state().state, "notfound");
  const raw = env.store["tunely.lyrics.cache"];
  assert.ok(raw && raw.length < core.CACHE.maxBytes + 4096);
  const again = makeEnv({ stored: { "tunely.lyrics.cache": raw }, replies: [] });
  again.L.open();
  await again.play("Bicep - Glue", "Bicep");
  assert.equal(again.calls.length, 0, "served from the saved cache");
  assert.equal(again.lines().length, 3);
});

test("untrusted lyric text: an <img onerror> payload is shown as text and never parsed as HTML", async () => {
  const evil = '<img src=x onerror="alert(1)">';
  const env = makeEnv({ replies: [{ status: "ok", synced: "[00:01.00] " + evil + "\n[00:02.00] <script>alert(2)</script>", plain: evil }] });
  env.L.open();
  await env.play("Evil - Song", "Evil"); // the fake elements throw on innerHTML / outerHTML / insertAdjacentHTML
  const ls = env.lines();
  assert.equal(ls.length, 2);
  assert.equal(ls[0].textContent, evil, "the payload is the visible text, verbatim");
  assert.equal(ls[0].children.length, 0, "no element was created from it");
  assert.equal(walk(env.els.lyricshowcase).some((n) => n.tagName === "IMG" || n.tagName === "SCRIPT"), false);
  assert.doesNotMatch(SRC, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/);
  // the same holds for the track text typed back into the view and for the plain view
  env.ctx.settings.lyricsmode = "plain";
  env.L.prefsChanged();
  assert.equal(env.lines()[0].textContent, evil);
  await env.play('<b>x</b> - <img src=x onerror=alert(3)>', "u");
  assert.equal(walk(env.els.lyricshowcase).some((n) => n.tagName === "IMG" || n.tagName === "B"), false);
});

test("honest states: loading, no lyrics found, instrumental, offline and error with a retry that works", async () => {
  const env = makeEnv({ replies: ["hang", { status: "notfound" }, { status: "instrumental" }, { status: "offline" }, OK, { status: "error" }, new Error("ipc")] });
  env.L.open();
  assert.equal(env.L.state().state, "idle");
  assert.match(env.els.lyriccol.textContent, /Nothing playing/);
  await env.play("Bicep - Glue", "Bicep");
  assert.equal(env.L.state().state, "loading");
  assert.match(env.els.lyriccol.textContent, /Looking for lyrics/);
  assert.equal(env.els.lyrictrack.textContent, "Bicep \u2014 Glue");
  await env.play("Nobody - Unknown", "Nobody");
  assert.equal(env.L.state().state, "notfound");
  assert.match(env.els.lyriccol.textContent, /No lyrics found/);
  assert.equal(env.els.lyricsearch.hidden, false, "the search-again fields open by themselves");
  await env.play("Quiet - Strings", "Quiet");
  assert.equal(env.L.state().state, "instrumental");
  assert.match(env.els.lyriccol.textContent, /instrumental/i);
  await env.play("Far - Away", "Far");
  assert.equal(env.L.state().state, "offline");
  assert.match(env.els.lyriccol.textContent, /Could not reach LRCLIB/);
  const retry = walk(env.els.lyriccol).find((n) => n.dataset.lyrics === "retry");
  assert.ok(retry, "a retry button");
  assert.equal(retry.tagName, "BUTTON");
  env.L.act("retry");
  await env.flush();
  assert.equal(env.L.state().state, "synced", "retry asked again and showed the lyrics");
  assert.equal(env.calls.length, 5);
  await env.play("Busy - Server", "Busy");
  assert.equal(env.L.state().state, "error");
  assert.ok(walk(env.els.lyriccol).some((n) => n.dataset.lyrics === "retry"));
  await env.play("Broken - Bridge", "Broken");
  assert.equal(env.L.state().state, "error", "a failed IPC call is an error state, not a crash");
});

test("synced lines: the active one follows the position, click seeks there, auto-scroll can be switched off", async () => {
  const env = makeEnv({ replies: [OK] });
  env.L.open();
  await env.play("Bicep - Glue", "Bicep");
  const ls = env.lines();
  assert.equal(ls.length, 3);
  assert.ok(env.live() >= 1, "ticking while open and synced");
  env.at("0:03");
  assert.equal(ls.some((l) => l.classList.contains("lyricactive")), false);
  env.at("0:11");
  assert.equal(ls[1].classList.contains("lyricactive"), true);
  assert.equal(ls[0].classList.contains("lyricpassed"), true);
  assert.equal(ls[1].attrs["aria-current"], "true");
  assert.equal(ls[1].scrolled, 1, "auto-scroll brought it into view");
  assert.equal(env.L.state().line, 1);
  // click a line -> seek through Player+ in the page, with a plain number
  ls[2].fire("click");
  const seek = env.execs.find(([l]) => l === "lyrics seek");
  assert.ok(seek);
  assert.match(seek[1], /^window\.__tunelyPlayer \? window\.__tunelyPlayer\.exec\(\{"op":"seek","t":20\}\) : false$/);
  assert.equal(ls[2].attrs.role, "button");
  assert.equal(ls[2].attrs.tabindex, "0");
  ls[0].fire("keydown", { key: "Enter" });
  assert.equal(env.execs.filter(([l]) => l === "lyrics seek").length, 2, "keyboard works too");
  // auto-scroll off: the active line still changes, nothing scrolls
  env.ctx.settings.lyricsautoscroll = false;
  env.L.prefsChanged();
  const fresh = env.lines();
  env.at("0:21");
  assert.equal(fresh[2].classList.contains("lyricactive"), true);
  assert.equal(fresh[2].scrolled, 0);
  // closed: the ticker stops
  env.L.close();
  assert.equal(env.live(), 0);
});

test("synced vs plain preference with automatic fallback, and the view says which one it is showing", async () => {
  const env = makeEnv({ replies: [OK, { status: "ok", synced: "", plain: "only\nplain" }] });
  env.L.open();
  await env.play("Bicep - Glue", "Bicep");
  assert.equal(env.L.state().state, "synced");
  assert.match(env.els.lyricstate.textContent, /Synced/);
  env.ctx.settings.lyricsmode = "plain";
  env.L.prefsChanged();
  assert.equal(env.L.state().state, "plain");
  assert.equal(env.lines()[0].attrs.role, undefined, "plain lines are not seek buttons");
  assert.equal(env.calls.length, 1, "switching the preference does not ask again");
  env.ctx.settings.lyricsmode = "synced";
  env.L.prefsChanged();
  await env.play("Only - Plain", "Only");
  assert.equal(env.L.state().state, "plain");
  assert.match(env.els.lyricstate.textContent, /no synced lyrics/i);
});

test("per-track timing offset: 0.5 s nudges, remembered per track across restarts, reset; shown in the view and in Preferences", async () => {
  const env = makeEnv({ replies: [OK, OK] });
  env.L.open();
  await env.play("Bicep - Glue", "Bicep", "https://soundcloud.com/bicep/glue");
  env.L.act("offset-up"); env.L.act("offset-up");
  assert.equal(env.L.state().offset, 1);
  assert.equal(env.els.lyricoffset.textContent, "+1.0 s");
  assert.equal(env.els.lyricsprefoffset.textContent, "+1.0 s");
  env.at("0:09");
  assert.equal(env.lines()[1].classList.contains("lyricactive"), true, "+1 s: the 0:10 line shows at 0:09");
  env.lines()[1].fire("click");
  assert.match(env.execs.filter(([l]) => l === "lyrics seek").at(-1)[1], /"t":9\}/, "seek lands where that line now shows");
  await env.play("Four Tet - Baby", "Four Tet", "https://soundcloud.com/fourtet/baby");
  assert.equal(env.L.state().offset, 0, "another track starts at 0");
  env.L.act("offset-down");
  assert.equal(env.els.lyricoffset.textContent, "\u22120.5 s");
  const again = makeEnv({ stored: env.store, replies: [] });
  again.L.open();
  await again.play("Bicep - Glue", "Bicep", "https://soundcloud.com/bicep/glue");
  assert.equal(again.L.state().offset, 1, "remembered for that track");
  again.L.act("offset-reset");
  assert.equal(again.L.state().offset, 0);
  assert.equal(JSON.parse(again.store["tunely.lyrics.offsets"]).e["/bicep/glue"], undefined);
  const idle = makeEnv();
  idle.L.act("offset-up");
  assert.equal(idle.L.state().offset, 0, "nothing playing: nothing to nudge");
});

test("text size S/M/L/XL and alignment are applied from the preferences and the size buttons save the setting", async () => {
  const env = makeEnv({ settings: { lyricssize: "l", lyricsalign: "center" }, replies: [OK] });
  env.L.open();
  await env.play("Bicep - Glue", "Bicep");
  assert.equal(env.els.lyricshowcase.dataset.size, "l");
  assert.equal(env.els.lyricshowcase.dataset.align, "center");
  env.L.act("size-up");
  assert.equal(env.els.lyricshowcase.dataset.size, "xl");
  assert.deepEqual(env.saved.at(-1), ["lyricssize", "xl"]);
  env.L.act("size-up");
  assert.equal(env.els.lyricshowcase.dataset.size, "xl", "stops at XL");
  env.L.act("size-down"); env.L.act("size-down"); env.L.act("size-down"); env.L.act("size-down");
  assert.equal(env.els.lyricshowcase.dataset.size, "s");
  assert.equal(env.ctx.settings.lyricssize, "s");
  assert.equal(env.calls.length, 1, "restyling never refetches");
});

test("copy: the lyric text goes to the clipboard through the shell API; nothing to copy = nothing sent", async () => {
  const env = makeEnv({ replies: [OK, { status: "notfound" }] });
  env.L.open();
  env.L.act("copy");
  assert.equal(env.copied.length, 0);
  await env.play("Bicep - Glue", "Bicep");
  env.L.act("copy");
  assert.deepEqual(env.copied, ["first line\nsecond line\nthird line"]);
  assert.match(env.els.lyricstate.textContent, /Copied/);
  await env.play("Nobody - Unknown", "Nobody");
  env.L.act("copy");
  assert.equal(env.copied.length, 1);
});

test("search again with an edited artist / title: prefilled with the cleaned guess, capped, used for this track only", async () => {
  const env = makeEnv({ replies: [{ status: "notfound" }, OK, { status: "notfound" }] });
  env.L.open();
  await env.play("PREMIERE: Bicep - Gluue (Original Mix) [Free Download]", "Mixmag");
  assert.deepEqual(env.calls[0], { artist: "Bicep", title: "Gluue" });
  assert.equal(env.els.lyricsearchartist.value, "Bicep");
  assert.equal(env.els.lyricsearchtitle.value, "Gluue");
  env.els.lyricsearchartist.value = "  Bicep ";
  env.els.lyricsearchtitle.value = "Glue" + "x".repeat(900);
  env.L.act("search-go");
  await env.flush();
  assert.equal(env.calls[1].artist, "Bicep");
  assert.equal(env.calls[1].title.length, core.MAX_FIELD, "typed text is capped before it is sent");
  assert.equal(env.L.state().state, "synced");
  assert.equal(env.els.lyricsearch.hidden, true, "found: the fields close");
  env.L.act("search");
  assert.equal(env.els.lyricsearch.hidden, false, "the toolbar button opens them again");
  env.els.lyricsearchtitle.value = "   ";
  env.L.act("search-go");
  await env.flush();
  assert.equal(env.calls.length, 2, "an empty title is not sent");
  await env.play("Four Tet - Baby", "Four Tet");
  assert.deepEqual(env.calls[2], { artist: "Four Tet", title: "Baby" }, "the next track uses its own title again");
});

test("mini-player line: off by default; on = the current synced line, pushed when it changes; never causes a fetch", async () => {
  const off = makeEnv({ replies: [OK] });
  off.L.open();
  await off.play("Bicep - Glue", "Bicep");
  off.at("0:11");
  assert.equal(off.L.currentLine(), "", "default off");
  assert.equal(off.reports.length, 0);
  const env = makeEnv({ settings: { lyricsmini: true }, replies: [OK, OK] });
  await env.play("Bicep - Glue", "Bicep");
  assert.equal(env.calls.length, 0, "mini line on, view closed, default privacy: still no request");
  assert.equal(env.L.currentLine(), "");
  env.L.open();
  await env.flush();
  env.at("0:06");
  assert.equal(env.L.currentLine(), "first line");
  assert.deepEqual(env.reports, ["first line"]);
  env.at("0:07");
  assert.equal(env.reports.length, 1, "same line: no extra push");
  env.L.close();
  assert.ok(env.live() >= 1, "lyrics loaded + mini line on: keeps following after the view closes");
  env.at("0:12");
  assert.equal(env.L.currentLine(), "second line");
  env.ctx.cursonginfo.songstate = "paused";
  assert.equal(env.L.currentLine(), "second line", "paused: the line stays");
  env.ctx.settings.lyricsmini = false;
  env.L.prefsChanged();
  assert.equal(env.L.currentLine(), "");
  assert.equal(env.live(), 0, "mini line off and view closed: nothing ticking");
  // a long line is capped for the small window
  const long = makeEnv({ settings: { lyricsmini: true }, replies: [{ status: "ok", synced: "[00:01.00] " + "la ".repeat(400), plain: "" }] });
  long.L.open();
  await long.play("Long - Line", "Long");
  long.at("0:02");
  assert.ok(long.L.currentLine().length <= 160);
});

test("player-bar Lyrics button: the page is told open / closed / off (fixed JSON), and a click toggles", async () => {
  const env = makeEnv({ replies: [OK] });
  const btn = () => env.execs.filter(([l]) => l === "lyrics button").at(-1)[1];
  env.L.pushButton();
  assert.match(btn(), /^window\.__tunelyLyricsState = \{"open":false,"on":true\}; window\.__tunelyLyricsBtn \? window\.__tunelyLyricsBtn\(window\.__tunelyLyricsState\) : false$/);
  env.L.toggle();
  assert.equal(env.L.isOpen(), true);
  assert.equal(env.els.lyricshowcase.classList.contains("fadelyricshowcase"), false);
  assert.equal(env.els.lyricshowcase.attrs["aria-hidden"], "false");
  assert.match(btn(), /"open":true,"on":true/);
  env.L.toggle();
  assert.equal(env.L.isOpen(), false);
  assert.match(btn(), /"open":false/);
  env.ctx.settings.lyricson = false;
  env.L.prefsChanged();
  assert.match(btn(), /"on":false/);
  assert.equal(typeof env.ctx.lyricshowcaseopen, "function");
  assert.equal(typeof env.ctx.lyricshowcasecls, "function");
  assert.equal(typeof env.ctx.lyricsToggle, "function");
});

test("Cmd+K commands: toggle lyrics, size up / down, offset earlier / later / reset; labels show the current state", async () => {
  const env = makeEnv({ replies: [OK] });
  const cmds = () => env.ctx.tunelyLyricsCommands();
  const ids = cmds().map((c) => c.id);
  for (const id of ["lyrics-toggle", "lyrics-size-up", "lyrics-size-down", "lyrics-offset-up", "lyrics-offset-down", "lyrics-offset-reset", "lyrics-copy", "settings-lyrics"]) assert.ok(ids.includes(id), id);
  for (const c of cmds()) { assert.equal(typeof c.label, "string"); assert.equal(typeof c.keywords, "string"); assert.equal(typeof c.run, "function"); }
  const run = (id) => cmds().find((c) => c.id === id).run();
  assert.match(cmds().find((c) => c.id === "lyrics-toggle").label, /Show lyrics/);
  run("lyrics-toggle");
  assert.equal(env.L.isOpen(), true);
  assert.match(cmds().find((c) => c.id === "lyrics-toggle").label, /Hide lyrics/);
  await env.play("Bicep - Glue", "Bicep");
  run("lyrics-size-up");
  assert.equal(env.ctx.settings.lyricssize, "l");
  assert.match(cmds().find((c) => c.id === "lyrics-size-up").label, /now L/);
  run("lyrics-size-down");
  assert.equal(env.ctx.settings.lyricssize, "m");
  run("lyrics-offset-up");
  assert.equal(env.L.state().offset, 0.5);
  assert.match(cmds().find((c) => c.id === "lyrics-offset-up").label, /\+0\.5 s/);
  run("lyrics-offset-down"); run("lyrics-offset-down");
  assert.equal(env.L.state().offset, -0.5);
  run("lyrics-offset-reset");
  assert.equal(env.L.state().offset, 0);
  assert.match(read("app", "lib", "js", "palette.js"), /tunelyLyricsCommands/);
});

test("toolbar clicks are delegated by data-lyrics name; unknown names do nothing", async () => {
  const env = makeEnv({ replies: [OK] });
  env.L.open();
  await env.play("Bicep - Glue", "Bicep");
  const b = fakeEl("button"); b.dataset.lyrics = "size-up";
  const icon = fakeEl("span"); b.appendChild(icon);
  env.els.lyricshowcase.fire("click", { target: icon });
  assert.equal(env.ctx.settings.lyricssize, "l");
  const bad = fakeEl("button"); bad.dataset.lyrics = "constructor";
  env.els.lyricshowcase.fire("click", { target: bad });
  const x = fakeEl("button"); x.dataset.lyrics = "close";
  env.els.lyricshowcase.fire("click", { target: x });
  assert.equal(env.L.isOpen(), false);
  // Escape closes; Enter in the search fields searches
  env.L.open();
  env.els.lyricshowcase.fire("keydown", { key: "Escape", target: env.els.lyriccol });
  assert.equal(env.L.isOpen(), false);
});

// ---- closing the view or turning lyrics off stops the lookup in the main process too (review finding) ----------

function wireRealFetcher(env) {
  const { createLookups } = require("../src/main/lyrics");
  const net = [], waiting = [];
  const lookups = createLookups((u) => { net.push(new URL(u).pathname + " open=" + env.L.state().open + " on=" + (env.ctx.settings.lyricson !== false)); return new Promise((ok) => waiting.push(ok)); });
  env.ctx.tunelyApi.lyrics = (artist, title) => lookups.get(artist, title);
  env.ctx.tunelyApi.lyricsCancel = () => lookups.cancel();
  const miss = { url: "https://lrclib.net/api/get", status: 404, text: async () => "{}" };
  return { net, answer: (r = miss) => waiting.shift()(r) };
}

test("privacy: closing the view while the exact match is pending sends no fallback search; reopening asks again", async () => {
  const env = makeEnv();
  const w = wireRealFetcher(env);
  await env.play("Bicep - Glue", "Bicep");
  env.L.open();
  await env.flush();
  assert.deepEqual(w.net, ["/api/get open=true on=true"]);
  env.L.close();
  w.answer(); // LRCLIB says 404 after the view closed
  await env.flush();
  assert.deepEqual(w.net, ["/api/get open=true on=true"], "nothing leaves while closed");
  assert.equal(env.L.state().state, "closed");
  assert.equal(env.store[Object.keys(env.store).find((k) => /cache/i.test(k))] || "", "", "a cancelled lookup is not cached as 'not found'");
  env.L.open();
  await env.flush();
  assert.equal(w.net.length, 2, "reopened: a fresh lookup");
  assert.equal(env.L.state().state, "loading");
});

test("privacy: turning lyrics off while the exact match is pending sends no fallback search", async () => {
  const env = makeEnv();
  const w = wireRealFetcher(env);
  await env.play("Bicep - Glue", "Bicep");
  env.L.open();
  await env.flush();
  env.ctx.settings.lyricson = false;
  env.L.prefsChanged();
  w.answer();
  await env.flush();
  assert.deepEqual(w.net, ["/api/get open=true on=true"]);
  assert.equal(env.L.state().state, "off");
});

test("with background lookups chosen (only-while-open off), closing the view does not cancel", async () => {
  const env = makeEnv({ settings: { lyricsonlyopen: false } });
  const w = wireRealFetcher(env);
  await env.play("Bicep - Glue", "Bicep");
  env.L.open();
  await env.flush();
  const before = w.net.length; // the track change already asked in the background; opening asked again
  env.L.close();
  for (let i = 0; i < before; i++) w.answer();
  await env.flush();
  assert.equal(w.net.length, before + 1);
  assert.equal(w.net[before], "/api/search open=false on=true", "the user asked for lookups while closed, so the fallback still runs");
});

test("privacy: a pending lookup that was replaced without a new request (cached track, cleared track) is stopped too", async () => {
  const hit = { url: "https://lrclib.net/api/get", status: 200, text: async () => JSON.stringify({ plainLyrics: "la la" }) };
  for (const replaceWith of ["cached track", "cached search", "no track"]) {
    const env = makeEnv();
    const w = wireRealFetcher(env);
    await env.play("Bicep - Glue", "Bicep");
    env.L.open();
    await env.flush();
    w.answer(hit); // Glue is now cached
    await env.flush();
    assert.equal(env.L.state().state, "plain", replaceWith);
    await env.play("Overmono - So U Kno", "Overmono"); // its exact match stays pending
    assert.equal(w.net.length, 2);
    if (replaceWith === "cached track") await env.play("Bicep - Glue", "Bicep");
    else if (replaceWith === "cached search") { env.L.search("Bicep", "Glue"); await env.flush(); }
    else await env.play("", "", "");
    env.L.close();
    w.answer(); // the old lookup's 404 arrives now
    await env.flush();
    assert.equal(w.net.length, 2, replaceWith + ": no fallback search for the replaced track: " + w.net.join(" | "));
  }
});


// ---- ideas ported from BetterSoundCloud 0.9 (MIT, upstream commit cc4f029) ----

test("lookup: the track's length and up to 3 more candidate names go with the request; a typed search is loose", async () => {
  const env = makeEnv({ replies: [OK, OK] });
  env.ctx.cursonginfo.songduration = "3:20";
  await env.play("[Premiere] Four Tet \u2013 Baby feat. Ellie Goulding", "XLR8R");
  env.L.open();
  await env.flush();
  assert.deepEqual(env.calls, [{ artist: "Four Tet", title: "Baby" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(env.extras[0])), { duration: 200, loose: false, alts: [
    { artist: "Four Tet", title: "Baby feat. Ellie Goulding" }, { artist: "XLR8R", title: "Four Tet - Baby" }, { artist: "XLR8R", title: "Four Tet - Baby feat. Ellie Goulding" }] });
  env.L.search("Four Tet", "Baby (feat. Ellie Goulding)");
  await env.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(env.extras[1])), { duration: 200, loose: true, alts: [{ artist: "Four Tet", title: "Baby" }] });
  const unknown = makeEnv({ replies: [OK] });
  unknown.ctx.cursonginfo.songduration = "";
  await unknown.play("Bicep - Glue", "Bicep");
  unknown.L.open();
  await unknown.flush();
  assert.equal(unknown.extras[0].duration, 0, "length unknown: none is sent");
});

test("the state line credits the LRCLIB record, and says when the timing was for another length of the track", async () => {
  const env = makeEnv({ replies: [Object.assign({}, OK, { match: { artist: "Bicep", track: "Glue" } }), { status: "ok", synced: "", plain: "one\ntwo", otherEdit: true, match: { artist: "Bicep", track: "Apricots (Extended)" } }] });
  await env.play("Bicep - Glue", "Bicep");
  env.L.open();
  await env.flush();
  assert.match(env.els.lyricstate.textContent, /^Synced \u00b7 LRCLIB: \u201cGlue\u201d by Bicep$/);
  await env.play("Bicep - Apricots", "Bicep");
  assert.match(env.els.lyricstate.textContent, /Plain text \(the timed lyrics are for a different length of this track\)/);
  assert.match(env.els.lyricstate.textContent, /Apricots \(Extended\)/);
});

test("an empty timed line is drawn as an instrumental break, not a blank row", async () => {
  const env = makeEnv({ replies: [{ status: "ok", synced: "[00:05.00] one\n[00:08.00]\n[00:12.00] two", plain: "", instrumental: false }] });
  await env.play("Bicep - Glue", "Bicep");
  env.L.open();
  await env.flush();
  const gap = env.lines()[1];
  assert.ok(gap.classList.contains("lyricgap"));
  assert.equal(gap.textContent, "\u266a");
  assert.equal(gap.getAttribute("aria-label"), "Instrumental break");
});

test("line clock: when the next line starts before the next 250 ms check, one timer lights it on time", async () => {
  const env = makeEnv({ replies: [OK] });
  const once = [];
  env.ctx.setTimeout = (fn, ms) => { once.push({ fn, ms, dead: false }); return once.length; };
  env.ctx.clearTimeout = (id) => { if (once[id - 1]) once[id - 1].dead = true; };
  const live = () => once.filter((x) => !x.dead);
  const fire = (x) => { x.dead = true; env.advance(x.ms); x.fn(); };
  await env.play("Bicep - Glue", "Bicep");
  env.ctx.playerPlus = { last: { hasMedia: true, t: 4.85, paused: false, rate: 1 } };
  env.ctx.cursonginfo.songcurrentdur = "0:04";
  env.L.open();
  await env.flush();
  env.tick();
  assert.equal(env.L.state().line, -1, "not yet");
  assert.equal(live().length, 1, "one timer for the next line, not one per check");
  assert.ok(live()[0].ms >= 150 && live()[0].ms <= 170, "aimed at the line's start: " + live()[0].ms);
  fire(live()[0]);
  assert.equal(env.L.state().line, 0, "lit when it starts, not up to 250 ms later");
  env.tick();
  assert.equal(live().length, 0, "far from the next line: the 250 ms check is enough");
  env.ctx.playerPlus = { last: { hasMedia: true, t: 9.9, paused: false, rate: 1 } };
  env.ctx.cursonginfo.songcurrentdur = "0:09";
  env.tick();
  assert.equal(live().length, 1);
  env.L.close();
  assert.equal(live().length, 0, "closing the view leaves no timer behind");
  const paused = makeEnv({ replies: [OK] });
  const p2 = [];
  paused.ctx.setTimeout = (fn, ms) => { p2.push(ms); return p2.length; };
  await paused.play("Bicep - Glue", "Bicep");
  paused.ctx.playerPlus = { last: { hasMedia: true, t: 4.9, paused: true, rate: 1 } };
  paused.ctx.cursonginfo.songcurrentdur = "0:04";
  paused.L.open();
  await paused.flush();
  paused.tick();
  assert.equal(p2.length, 0, "paused: the clock is not running, no timer");
});


test("position runs on from when Player+ received its state, not from when the lyrics first looked at it", async () => {
  const env = makeEnv({ replies: [OK] });
  await env.play("Bicep - Glue", "Bicep");
  env.ctx.cursonginfo.songcurrentdur = "0:10";
  env.ctx.playerPlus = { last: { hasMedia: true, t: 10, paused: false, rate: 1 }, lastAt: env.ctx.Date.now() - 200 };
  assert.ok(Math.abs(env.L.position() - 10.2) < 1e-9, "200 ms since the push: " + env.L.position());
  env.ctx.playerPlus = { last: { hasMedia: true, t: 10, paused: false, rate: 1 } };
  assert.equal(env.L.position(), 10, "an older Player+ without lastAt: from when it was first seen, as before");
});
