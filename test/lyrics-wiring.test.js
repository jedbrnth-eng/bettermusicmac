"use strict";
// Lyrics options, the wiring: settings keys, the Preferences section, the view markup, script order, the one place a
// lyrics request is made from, the mini-player line end to end, the player-bar button, and theme tokens only in CSS.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const html = read("app", "index.html");

test("settings: seven lyrics keys with privacy-first defaults, all persisted", () => {
  const s = read("app", "lib", "js", "settings.js");
  const want = { lyricson: "true", lyricsonlyopen: "true", lyricsmode: '"synced"', lyricssize: '"m"', lyricsalign: '"left"', lyricsautoscroll: "true", lyricsmini: "false" };
  for (const [k, d] of Object.entries(want)) {
    assert.ok(s.includes(`${k}: dbResolve("settings.${k}", ${d})`), k + " default");
    assert.ok(s.includes(`dbSetItem("settings.${k}", settings.${k});`), k + " saved");
  }
});

test("Preferences has a Lyrics section with every option, a sidebar link and the per-track offset controls", () => {
  const start = html.indexOf('<h4 id="lyrics">Lyrics</h4>');
  assert.ok(start > 0, "section heading");
  const sec = html.slice(start, html.indexOf("<h4 ", start + 10));
  for (const name of ["lyricson", "lyricsonlyopen", "lyricsautoscroll", "lyricsmini"]) assert.match(sec, new RegExp(`<input name="${name}" type="checkbox">`), name);
  assert.match(sec, /<select name="lyricsmode">\s*<option value="synced">[^<]+<\/option>\s*<option value="plain">[^<]+<\/option>/);
  assert.match(sec, /<select name="lyricssize">\s*<option value="s">[^<]+<\/option>\s*<option value="m">[^<]+<\/option>\s*<option value="l">[^<]+<\/option>\s*<option value="xl">[^<]+<\/option>/);
  assert.match(sec, /<select name="lyricsalign">\s*<option value="left">[^<]+<\/option>\s*<option value="center">[^<]+<\/option>/);
  for (const a of ["offset-down", "offset-up", "offset-reset"]) assert.match(sec, new RegExp(`data-lyrics="${a}"`), a);
  assert.match(sec, /id="lyricsprefoffset"/);
  assert.match(sec, /id="lyricspreftrack"/);
  assert.match(sec, /LRCLIB/, "says where the request goes");
  assert.match(sec, /artist and title/i, "says what is sent");
  assert.match(html, /<a href="#lyrics" class="side-btn">/);
  assert.ok(html.indexOf('<a href="#lyrics"') > html.indexOf('<a href="#preferences"') && html.indexOf('<a href="#lyrics"') < html.indexOf('<a href="#cleaner"'), "right under Preferences");
  // toggles and selects are picked up by ui.js's generic handlers, which tell the lyrics view
  const ui = read("app", "lib", "js", "ui.js");
  assert.match(ui, /lyricsPrefsChanged/);
});

test("the lyrics view: dialog markup with toolbar, search-again fields and no inline handlers", () => {
  const start = html.indexOf('<div id="lyricshowcase"');
  const view = html.slice(start, html.indexOf('<div id="songshowcase"'));
  assert.match(view, /role="dialog"/);
  assert.match(view, /aria-label="Lyrics"/);
  for (const id of ["lyriccol", "lyrictrack", "lyricstate", "lyricoffset", "lyricsearch", "lyricsearchartist", "lyricsearchtitle"]) assert.match(view, new RegExp(`id="${id}"`), id);
  for (const a of ["offset-down", "offset-up", "offset-reset", "size-down", "size-up", "copy", "search", "search-go", "close"]) assert.match(view, new RegExp(`data-lyrics="${a}"`), a);
  assert.match(view, /<input[^>]*id="lyricsearchartist"[^>]*maxlength="200"/);
  assert.match(view, /<input[^>]*id="lyricsearchtitle"[^>]*maxlength="200"/);
  assert.doesNotMatch(view, /\son[a-z]+=/, "no inline event handlers (CSP)");
  for (const b of view.match(/<button[^>]*>/g) || []) assert.match(b, /type="button"/, b);
  for (const b of view.match(/<button[^>]*data-lyrics="(?:offset|size|copy|search"|close)[^>]*>/g) || []) assert.match(b, /(title|aria-label)="/, "icon-ish buttons are labelled: " + b);
});

test("scripts: core/lrc -> core/lyrics -> lib/js/lyrics, before the palette; only lyrics.js asks for lyrics", () => {
  const at = (s) => { const i = html.indexOf(`src="${s}"`); assert.ok(i > 0, s); return i; };
  assert.ok(at("../core/lrc.js") < at("../core/lyrics.js"));
  assert.ok(at("../core/lyrics.js") < at("lib/js/lyrics.js"));
  assert.ok(at("lib/js/settings.js") < at("lib/js/lyrics.js"));
  assert.ok(at("lib/js/lyrics.js") < at("lib/js/palette.js"));
  const dir = path.join(ROOT, "app", "lib", "js");
  const callers = fs.readdirSync(dir).filter((f) => f.endsWith(".js") && /tunelyApi\.lyrics\(/.test(fs.readFileSync(path.join(dir, f), "utf8")));
  assert.deepEqual(callers, ["lyrics.js"], "one call site, behind core.shouldFetch");
  const view = read("app", "lib", "js", "lyrics.js");
  assert.equal((view.match(/tunelyApi\.lyrics\(/g) || []).length, 1);
  assert.ok(view.indexOf("core.shouldFetch(p, open)") > 0 && view.indexOf("core.shouldFetch(p, open)") < view.indexOf("tunelyApi.lyrics("), "the privacy check sits before the request");
  const app = read("app", "lib", "js", "app.js");
  assert.doesNotMatch(app, /updatelyricshowcase|LRCLIB|setLyricMessage/, "the old always-fetch code is gone");
  assert.match(app, /tunelyLyrics\.trackChanged\(\)/);
  assert.match(app, /case "UIActivateLyricShowCase": lyricsToggle\(\); break;/, "the player-bar button toggles");
  assert.match(app, /tunelyApi\.on\("appReqLyrics", \(\) => lyricsToggle\(\)\)/, "so does the menu item / Cmd+Shift+L");
  // the length, the extra candidate names and the loose flag ride along; src/main/lyrics.js checks every one again
  assert.match(read("main.js"), /shellIpc\.handle\("lyrics:get", \(_e, p\) => lyricLookups\.get\(p && p\.artist, p && p\.title, p\)\)/);
  // and the shell can stop a lookup it no longer wants (view closed, lyrics off): no arguments cross the bridge
  assert.match(read("main.js"), /shellIpc\.on\("lyrics:cancel", \(\) => lyricLookups\.cancel\(\)\)/);
  assert.match(read("src", "shell", "preload.js"), /lyricsCancel: \(\) => ipcRenderer\.send\("lyrics:cancel"\)/);
  assert.match(read("src", "shell", "preload.js"), /lyrics: \(artist, title, more\) => ipcRenderer\.invoke\("lyrics:get", Object\.assign\(lyricsMore\(more\), \{ artist: str\(artist, 200\), title: str\(title, 200\) \}\)\)/);
});

test("mini-player line: shell -> preload (capped) -> main (capped, plain string) -> mini window (textContent)", () => {
  assert.match(read("app", "lib", "js", "app.js"), /lyric: typeof tunelyLyrics !== "undefined" \? tunelyLyrics\.currentLine\(\) : ""/);
  // preload: only a capped string goes over IPC
  const src = read("src", "shell", "preload.js");
  let api = null; const sent = [];
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { invoke: () => Promise.resolve(), on() {}, send: (c, v) => sent.push([c, v]), removeListener() {} } };
  vm.runInNewContext(src, { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, process: { argv: [], platform: "darwin" }, String, Number, Object, Set, Array, JSON });
  api.reportTrack({ title: "T", artist: "A", lyric: "x".repeat(999) });
  assert.equal(sent.at(-1)[0], "tunely-track");
  assert.equal(sent.at(-1)[1].lyric.length, 200);
  api.reportTrack({ title: "T", artist: "A", lyric: { toString() { return "<b>"; } } });
  assert.equal(sent.at(-1)[1].lyric, "", "not a string = no line");
  assert.match(read("main.js"), /lyric: typeof t\.lyric === "string" \? t\.lyric\.replace\(\/\[\\u0000-\\u001f\\u007f\]\/g, " "\)\.slice\(0, 200\) : ""/);
  // mini window: the line is text, shown only when there is one
  const els = {};
  const mk = (id) => (els[id] = els[id] || { id, style: { setProperty() {} }, dataset: {}, _text: "", title: "", hidden: false, children: [],
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, setAttribute() {}, removeAttribute() {}, firstElementChild: { setAttribute() {} },
    get textContent() { return this._text; }, set textContent(v) { this._text = String(v); },
    set innerHTML(_v) { throw new Error("innerHTML in the mini-player"); } });
  let onTrack = null;
  const ctx = { document: { getElementById: mk, documentElement: mk("html") }, window: { tunelyMini: { cmd() {}, onTrack: (f) => { onTrack = f; } } }, JSON, Object, String, Math, RegExp };
  vm.runInNewContext(read("src", "mini", "mini.js"), ctx);
  const evil = '<img src=x onerror="alert(1)">';
  onTrack({ title: "Glue", artist: "Bicep", playing: true, lyric: evil });
  assert.equal(els.lyric.textContent, evil, "shown verbatim as text");
  assert.equal(els.lyric.hidden, false);
  assert.equal(els.artist.hidden, true, "the lyric line takes the artist line's place while one is showing");
  onTrack({ title: "Glue", artist: "Bicep", playing: true, lyric: "" });
  assert.equal(els.lyric.hidden, true);
  assert.equal(els.artist.hidden, false);
  assert.equal(els.artist.textContent, "Bicep");
  onTrack({ title: "", artist: "", lyric: "stale" });
  assert.equal(els.lyric.hidden, true, "nothing playing: no line");
  assert.match(read("src", "mini", "mini.html"), /<div class="lyric" id="lyric" hidden><\/div>/);
});

test("player-bar Lyrics button (plugins/SCI.js): a labelled toggle that shows its state and can be re-told", () => {
  const sci = read("plugins", "SCI.js");
  assert.match(sci, /lyricbtn\.setAttribute\("role", "button"\)/);
  assert.match(sci, /lyricbtn\.setAttribute\("aria-pressed", /);
  assert.match(sci, /lyriclabel\.textContent = "Lyrics"/);
  assert.match(sci, /window\.__tunelyLyricsBtn = /);
  assert.match(sci, /window\.__tunelyLyricsState/);
  // run just that block against a fake element
  const m = /\/\/ ---- Lyrics button state ----[\s\S]*?\/\/ ---- end Lyrics button state ----/.exec(sci);
  assert.ok(m, "marked block");
  const cls = new Set(), attrs = {};
  const lyricbtn = { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) }, setAttribute: (k, v) => { attrs[k] = String(v); } };
  const win = { __tunelyLyricsState: { open: true, on: true } };
  vm.runInNewContext(m[0], { window: win, lyricbtn });
  assert.equal(attrs["aria-pressed"], "true", "a state set before the plugin loaded is picked up");
  assert.equal(cls.has("tunely-lyrics-open"), true);
  win.__tunelyLyricsBtn({ open: false, on: false });
  assert.equal(attrs["aria-pressed"], "false");
  assert.equal(cls.has("tunely-lyrics-open"), false);
  assert.equal(cls.has("tunely-lyrics-off"), true);
  assert.match(attrs.title, /off/i);
  win.__tunelyLyricsBtn("junk");
  assert.equal(attrs["aria-pressed"], "false", "junk = closed, on");
  assert.equal(cls.has("tunely-lyrics-off"), false);
});

test("lyrics CSS uses the theme tokens only: no hard-coded colours, no legacy palette variables", () => {
  const block = (css, name) => { const m = new RegExp("/\\* ==== " + name + " ==== \\*/([\\s\\S]*?)/\\* ==== end " + name + " ==== \\*/").exec(css); assert.ok(m, name + " block"); return m[1]; };
  const parts = [
    ["ui.css lyrics view", block(read("app", "lib", "css", "ui.css"), "lyrics view")],
    ["ui.css lyrics preferences", block(read("app", "lib", "css", "ui.css"), "lyrics preferences")],
    ["mini.css lyric line", block(read("src", "mini", "mini.css"), "lyric line")],
    ["tunely-base.css lyrics button", block(read("themes", "tunely-base.css"), "lyrics button")],
  ];
  for (const [name, css] of parts) {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(bare, /#[0-9a-f]{3,8}\b/i, name + ": hex colour");
    assert.doesNotMatch(bare, /\b(?:rgb|rgba|hsl|hsla|oklch|lab)\(/i, name + ": colour function with literal values");
    assert.doesNotMatch(bare, /:\s*(?:white|black|red|orange|violet|purple|blue|green|gr[ae]y|yellow|pink)\b/i, name + ": named colour");
    assert.doesNotMatch(bare, /var\(--(?:\d{2,3}|rgba\d|primary-color|tunely-accent)\)/, name + ": legacy palette variable");
    assert.match(bare, /var\(--cx-/, name + ": uses the tokens");
    for (const v of bare.match(/var\(--cx-[a-z-]+/g) || []) assert.match(v, /^var\(--cx-(?:bg|raise|text|muted|accent|accent-ink|on-accent|progress|line|well|hover|glass|glass-strong|glass-filter|edge|shadow|rim|rim-low|focus|faint|selected|pressed|line-strong|r-control|r-pill|r-chip|type-[a-z]+|font-ui)$/, name + ": unknown token " + v);
  }
  // the old lyric rules with the legacy palette are gone
  const ui = read("app", "lib", "css", "ui.css").replace(/\/\* ==== lyrics view ==== \*\/[\s\S]*?\/\* ==== end lyrics view ==== \*\//, "");
  assert.doesNotMatch(ui, /#lyricshowcase[^{]*\{[^}]*var\(--(?:\d{2,3}|rgba\d)\)/);
  // reduced motion: no scale / smooth transitions on the lines
  assert.match(read("app", "lib", "css", "ui.css"), /prefers-reduced-motion: reduce[\s\S]{0,300}#lyricshowcase/);
});


test("shell preload: the lookup's length, extra names and loose flag are plain, capped data", async () => {
  const vm = require("node:vm");
  let api = null; const sent = [];
  const electron = { contextBridge: { exposeInMainWorld: (_n, a) => { api = a; } }, ipcRenderer: { invoke: (ch, p) => { sent.push([ch, p]); return Promise.resolve(); }, on() {}, send() {}, removeListener() {} } };
  vm.runInNewContext(read("src", "shell", "preload.js"), { require: (m) => { if (m === "electron") return electron; throw new Error(m); }, process: { argv: [], platform: "darwin" }, String, Number, Object, Set, Array });
  api.lyrics("a", "t");
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0])), ["lyrics:get", { duration: 0, alts: [], loose: false, artist: "a", title: "t" }], "an older caller: nothing extra");
  api.lyrics("a".repeat(500), "t", { duration: 200.7, loose: true, alts: [{ artist: "b", title: "u", evil: 1 }, "x", null, { artist: { toString() { return "z"; } }, title: 5 }, { artist: "c", title: "v" }, { artist: "d", title: "w" }, { artist: "e", title: "y" }], extra: "no" });
  const p = JSON.parse(JSON.stringify(sent[1][1]));
  assert.equal(p.artist.length, 200);
  assert.deepEqual(Object.keys(p).sort(), ["alts", "artist", "duration", "loose", "title"]);
  assert.equal(p.duration, 200.7);
  assert.equal(p.loose, true);
  assert.deepEqual(p.alts, [{ artist: "b", title: "u" }, { artist: "c", title: "v" }, { artist: "d", title: "w" }], "objects with two strings only, at most 3");
  for (const d of [-1, NaN, "200", 1e9, Infinity]) { api.lyrics("a", "t", { duration: d }); assert.equal(sent[sent.length - 1][1].duration, 0, String(d)); }
});
