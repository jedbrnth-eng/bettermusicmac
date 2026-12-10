const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../core/cleaner");
const { REL } = require("../src/main/assets");

const ROOT = path.join(__dirname, "..");
const snip = (o = {}) => Object.assign({ kind: "track", policy: "SNIP", duration: 30000, full_duration: 234849,
  permalink_url: "https://soundcloud.com/octobersveryown/cold-shoulder", title: "Cold Shoulder",
  user: { username: "OctobersVeryOwn", permalink: "octobersveryown" }, publisher_metadata: { artist: "Drake" } }, o);

test("defaults: upsells, promoted and preview auto-skip on; previews dimmed; filters off", () => {
  assert.deepEqual(C.sanitize(undefined), { upsells: true, promoted: true, previews: "dim", skipPreviews: true,
    hideReposts: false, minSeconds: 0, maxMinutes: 0, clutter: false, mute: "" });
});

test("sanitize: stored strings, junk and out-of-range numbers", () => {
  const c = C.sanitize({ upsells: "false", promoted: false, previews: "nope", skipPreviews: "true", minSeconds: "45",
    maxMinutes: 99999, clutter: 1, mute: 123, evil: "x" });
  assert.equal(c.upsells, false);
  assert.equal(c.promoted, false);
  assert.equal(c.previews, "dim");
  assert.equal(c.skipPreviews, true);
  assert.equal(c.minSeconds, 45);
  assert.equal(c.maxMinutes, 1440);
  assert.equal(c.clutter, false, "only real booleans (or 'true'/'false') count");
  assert.equal(c.mute, "123", "LSDB turns an all-digit string into a number; it is a mute line again");
  assert.equal("evil" in c, false);
  assert.equal(C.sanitize({ minSeconds: -5, maxMinutes: "abc" }).minSeconds, 0);
  assert.equal(C.sanitize({ maxMinutes: "abc" }).maxMinutes, 0);
  for (const m of ["show", "dim", "hide"]) assert.equal(C.sanitize({ previews: m }).previews, m);
  assert.equal(C.sanitize({ mute: "x".repeat(50000) }).mute.length, 20000);
});

test("normalise: case, accents and punctuation", () => {
  assert.equal(C.normalise("  Beyoncé — HALO!! "), "beyonce halo");
  assert.equal(C.normalise("A$AP Rocky"), "a ap rocky");
  assert.equal(C.normalise(null), "");
});

test("parseMuteList: one per line, @username / profile URL = exact account, comments, dedupe", () => {
  const rules = C.parseMuteList("# my list\n@SomeUser\nhttps://soundcloud.com/octobersveryown/nokia\n\n  Type Beat \nnightcore, sped up\ntype beat\nsoundcloud.com/discover\n");
  assert.deepEqual(rules, [
    { kind: "user", value: "someuser" },
    { kind: "user", value: "octobersveryown" },
    { kind: "phrase", value: "type beat" },
    { kind: "phrase", value: "nightcore" },
    { kind: "phrase", value: "sped up" },
    { kind: "phrase", value: "soundcloud com discover" }, // a SoundCloud page is not an account: plain words
  ]);
  assert.deepEqual(C.parseMuteList(""), []);
  assert.deepEqual(C.parseMuteList(undefined), []);
  assert.deepEqual(C.parseMuteList("!!!\n@\n#only a comment"), []);
  assert.equal(C.parseMuteList(Array.from({ length: 900 }, (_, i) => "word" + i).join("\n")).length, 500, "capped");
});

test("matchMute: whole words in artist / account / title; @user only that exact account", () => {
  const t = { user: "octobersveryown", artist: "Drake", title: "Gimme a Hug (feat. Party Next Door)" };
  const m = (txt) => C.matchMute(t, C.parseMuteList(txt));
  assert.ok(m("drake"));
  assert.ok(m("DRAKE"));
  assert.ok(m("party next door"));
  assert.ok(m("octobersveryown"));
  assert.ok(m("@octobersveryown"));
  assert.equal(m("art"), null, "no substring matches inside words (party, artist)");
  assert.equal(m("drak"), null);
  assert.equal(m("@drake"), null, "@ means the account, not the display name");
  assert.equal(m(""), null);
  assert.ok(C.matchMute({ user: "lil-baby-4pf", artist: "", title: "" }, C.parseMuteList("lil baby")), "dashed account names count as words");
  assert.equal(C.matchMute(null, C.parseMuteList("x")), null);
});

test("trackPath: only /user/track links", () => {
  assert.equal(C.trackPath("/octobersveryown/nokia"), "/octobersveryown/nokia");
  assert.equal(C.trackPath("https://soundcloud.com/OctobersVeryOwn/NOKIA?in=x#t=1"), "/octobersveryown/nokia");
  assert.equal(C.trackPath("https://m.soundcloud.com/a/b/"), "/a/b");
  for (const no of ["/octobersveryown", "/octobersveryown/sets/x", "/octobersveryown/likes", "/discover/sets/x",
    "/search/sounds", "/charts/top", "https://example.com/a/b", "", null, "/you/library", "/a/b/c"]) {
    assert.equal(C.trackPath(no), "", String(no));
  }
});

test("trackFromApi + collectFromApi: preview policy, full duration, promoted and reposted stream items", () => {
  const t = C.trackFromApi(snip());
  assert.deepEqual(t, { path: "/octobersveryown/cold-shoulder", user: "octobersveryown", artist: "Drake",
    title: "Cold Shoulder", policy: "SNIP", durationMs: 234849, id: 0, commentCount: 0, userId: 0 });
  const withId = C.trackFromApi(snip({ id: 118680721, comment_count: 1687 }));
  assert.equal(withId.id, 118680721, "Crowd Pulse keys comments by track id");
  assert.equal(withId.commentCount, 1687);
  assert.equal(C.trackFromApi(snip({ user_id: 4242 })).userId, 4242, "Crowd Pulse for creators: uploader id");
  assert.equal(C.trackFromApi(snip({ user: { id: 4243, username: "x" } })).userId, 4243, "uploader id from the user object");
  assert.equal(C.trackFromApi(snip({ user_id: "4242" })).userId, 0, "a non-numeric uploader id is dropped");
  assert.equal(C.trackFromApi(snip({ id: "1; x", comment_count: -3 })).id, 0, "a non-numeric id is dropped");
  assert.equal(C.trackFromApi({ kind: "user", permalink_url: "https://soundcloud.com/a" }), null);
  assert.equal(C.trackFromApi({ kind: "track" }), null);
  const db = C.collectFromApi({ collection: [
    { type: "track", track: snip({ permalink_url: "https://soundcloud.com/a/original", policy: "ALLOW" }) },
    { type: "track-repost", track: snip({ permalink_url: "https://soundcloud.com/b/reposted", policy: "ALLOW" }) },
    { type: "track-promoted", promoter: { username: "x" }, track: snip({ permalink_url: "https://soundcloud.com/c/paid" }) },
    { urn: "soundcloud:promoted:123", track: snip({ permalink_url: "https://soundcloud.com/d/paid2" }) },
    { kind: "playlist", tracks: [snip({ permalink_url: "https://soundcloud.com/e/in-set" })] },
  ] });
  assert.deepEqual([...db.tracks.keys()].sort(), ["/a/original", "/b/reposted", "/c/paid", "/d/paid2", "/e/in-set"]);
  assert.deepEqual([...db.reposted], ["/b/reposted"]);
  assert.deepEqual([...db.promoted].sort(), ["/c/paid", "/d/paid2"]);
  assert.equal(db.tracks.get("/e/in-set").policy, "SNIP");
  // bounded: a huge response cannot grow the map without limit
  const big = { collection: Array.from({ length: 7000 }, (_, i) => snip({ permalink_url: "https://soundcloud.com/u/t" + i })) };
  assert.equal(C.collectFromApi(big).tracks.size, 6000);
  assert.doesNotThrow(() => C.collectFromApi(null));
  const cyc = { a: {} }; cyc.a.b = cyc;
  assert.doesNotThrow(() => C.collectFromApi(cyc));
});

test("classify: promoted > muted > repost > length > preview; previews follow show/dim/hide", () => {
  const base = { path: "/u/t", user: "u", artist: "Someone", title: "Song", policy: "ALLOW", durationMs: 200000 };
  const cfg = C.sanitize({});
  const rules = C.parseMuteList("someone else");
  assert.deepEqual(C.classify(base, cfg, rules, {}), { action: null, reason: "" });
  assert.equal(C.classify({ ...base, promoted: true }, cfg, rules).reason, "promoted");
  assert.equal(C.classify({ ...base, promoted: true }, C.sanitize({ promoted: false }), rules).action, null);
  assert.equal(C.classify(base, cfg, C.parseMuteList("someone")).reason, "muted");
  assert.equal(C.classify({ ...base, policy: "SNIP" }, cfg, rules).action, "dim");
  assert.equal(C.classify({ ...base, policy: "SNIP" }, C.sanitize({ previews: "hide" }), rules).action, "hide");
  assert.equal(C.classify({ ...base, policy: "SNIP" }, C.sanitize({ previews: "show" }), rules).action, null);
  // reposts only on the Stream feed, only when switched on
  assert.equal(C.classify({ ...base, repost: true }, cfg, rules, { stream: true }).action, null);
  assert.equal(C.classify({ ...base, repost: true }, C.sanitize({ hideReposts: true }), rules, { stream: true }).reason, "repost");
  assert.equal(C.classify({ ...base, repost: true }, C.sanitize({ hideReposts: true }), rules, { stream: false }).action, null);
  // length filters use the real (full) length, not the 30 s preview; unknown length is never hidden
  const len = C.sanitize({ minSeconds: 60, maxMinutes: 10 });
  assert.equal(C.classify({ ...base, durationMs: 45000 }, len, []).reason, "short");
  assert.equal(C.classify({ ...base, durationMs: 11 * 60000 }, len, []).reason, "long");
  assert.equal(C.classify({ ...base, durationMs: 0 }, len, []).action, null);
  assert.equal(C.classify(C.trackFromApi(snip()), len, []).reason, "preview", "a 3:54 song with a 30 s preview is not 'short'");
  assert.deepEqual(C.classify(null, cfg, []), { action: null, reason: "" });
});

test("skipReason: muted always; previews only with auto-skip on", () => {
  const t = C.trackFromApi(snip());
  assert.equal(C.skipReason(t, C.sanitize({}), []), "preview");
  assert.equal(C.skipReason(t, C.sanitize({ skipPreviews: false }), []), "");
  assert.equal(C.skipReason(t, C.sanitize({ skipPreviews: false }), C.parseMuteList("drake")), "muted");
  assert.equal(C.skipReason({ ...t, policy: "ALLOW" }, C.sanitize({}), []), "");
  assert.equal(C.skipReason(null, C.sanitize({}), []), "");
});

test("skip guard: a track the user just picked plays; a queue of previews cannot spin forever", () => {
  const g = C.createSkipGuard({ max: 3, windowMs: 10000, pickMs: 4000 });
  g.userPicked("/u/mine", 1000);
  assert.equal(g.allow("/u/mine", 2000), false, "user's own pick");
  assert.equal(g.allow("/u/a", 2100), true);
  assert.equal(g.allow("/u/b", 2200), true);
  assert.equal(g.allow("/u/c", 2300), true);
  assert.equal(g.allow("/u/d", 2400), false, "limit reached");
  assert.equal(g.allow("/u/e", 12500), true, "window moved on");
  assert.equal(g.allow("/u/mine", 20000), true, "the pick expires");
});

test("isUpsellControl: upgrade nags yes, normal header controls no", () => {
  for (const [t, h] of [["Try Go+", ""], ["Try Artist Pro", ""], ["Upgrade", ""], ["Upgrade now", ""], ["Get Next Pro", ""],
    ["Start free trial", ""], ["Get the app", ""], ["", "/pro"], ["", "/go"], ["", "/gopro?ref=t"], ["For Artists", "https://checkout.soundcloud.com/artist"]]) {
    assert.equal(C.isUpsellControl(t, h), true, t + " " + h);
  }
  for (const [t, h] of [["Sign in", "/signin"], ["Create account", "/signup"], ["Upload", "/upload"], ["Home", "/discover"],
    ["Feed", "/feed"], ["Library", "/you/library"], ["Upgrade your setup with these sample packs and more", "/someone/track"],
    ["Go+ is great", "/someone/go-is-great"], ["", "/goran/track"]]) {
    assert.equal(C.isUpsellControl(t, h), false, t + " " + h);
  }
});

test("spec(): plain JSON data (sanitized config + parsed rules) for the page", () => {
  const s = C.spec({ mute: "@x\nfoo", previews: "hide", junk: () => 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.equal(s.cfg.previews, "hide");
  assert.deepEqual(s.rules, [{ kind: "user", value: "x" }, { kind: "phrase", value: "foo" }]);
});

// ---- the page library is the same source, evaluated on its own ----

function fakeWindow() {
  const listeners = [];
  class XHR {
    open(m, u) { this.url = u; this.responseType = ""; return "opened"; }
    addEventListener(ev, fn) { if (ev === "load") listeners.push([this, fn]); }
  }
  const responses = new Map();
  const win = {
    XMLHttpRequest: XHR,
    fetch: async (u) => { const body = responses.get(String(u)); return { url: u, clone() { return { json: async () => body }; }, json: async () => body }; },
    __sc_hydration: [{ hydratable: "sound", data: snip({ permalink_url: "https://soundcloud.com/octobersveryown/nokia" }) }],
  };
  const fireXhr = (xhr, body) => { xhr.responseText = JSON.stringify(body); for (const [x, fn] of listeners) if (x === xhr) fn.call(x); };
  return { win, responses, fireXhr };
}

test("page library: factory source evaluates standalone (it is injected as text) and matches the module", () => {
  const ctx = vm.createContext({});
  vm.runInContext(C.pageLibScript(), Object.assign(ctx, { window: ctx }));
  const lib = ctx.window.__tunelyCleanerLib;
  assert.ok(lib && typeof lib.classify === "function");
  assert.equal(lib.trackPath("/a/b"), "/a/b");
  assert.deepEqual(JSON.parse(JSON.stringify(lib.parseMuteList("@x\ny"))), C.parseMuteList("@x\ny"));
  assert.equal(typeof ctx.window.__tunelyCleanerDb, "object", "hook installed by the same script");
  // running it twice (reload of a plugin, double dom-ready) keeps the first library and hook
  const first = ctx.window.__tunelyCleanerLib;
  vm.runInContext(C.pageLibScript(), ctx);
  assert.equal(ctx.window.__tunelyCleanerLib, first);
});

test("api-v2 hook: reads hydration, XHR and fetch responses; passes requests through; ignores other hosts", async () => {
  const { win, responses, fireXhr } = fakeWindow();
  const db = C.installHook(win);
  assert.equal(C.installHook(win), db, "installed once");
  assert.equal(db.tracks.get("/octobersveryown/nokia").policy, "SNIP", "server-rendered page data");

  const x = new win.XMLHttpRequest();
  assert.equal(x.open("GET", "https://api-v2.soundcloud.com/search/tracks?q=drake"), "opened", "original open() still runs");
  fireXhr(x, { collection: [snip()] });
  assert.ok(db.tracks.has("/octobersveryown/cold-shoulder"));

  const other = new win.XMLHttpRequest();
  other.open("GET", "https://evil.example/api-v2.soundcloud.com/");
  fireXhr(other, { collection: [snip({ permalink_url: "https://soundcloud.com/evil/x" })] });
  assert.equal(db.tracks.has("/evil/x"), false);

  responses.set("https://api-v2.soundcloud.com/stream", { collection: [{ type: "track-repost", track: snip({ permalink_url: "https://soundcloud.com/r/p" }) }] });
  const r = await win.fetch("https://api-v2.soundcloud.com/stream");
  assert.equal(typeof r.json, "function", "the page gets the original response");
  await new Promise((res) => setImmediate(res));
  assert.ok(db.reposted.has("/r/p"));
  assert.ok(db.version >= 3);

  const bad = new win.XMLHttpRequest();
  bad.open("GET", "https://api-v2.soundcloud.com/x");
  assert.doesNotThrow(() => { bad.responseText = "not json"; fireXhr(bad, undefined); });
  assert.equal(C.installHook(null), null);
});

test("plugin + assets: the shell may read them, and the plugin does nothing without the library", () => {
  assert.ok(REL.test("plugins/cleaner.js"));
  assert.ok(REL.test("themes/cleaner.css"));
  const src = fs.readFileSync(path.join(ROOT, "plugins", "cleaner.js"), "utf8");
  const win = {};
  const ctx = vm.createContext({ window: win, document: {} });
  assert.doesNotThrow(() => vm.runInContext(src, ctx));
  assert.equal(win.__tunelyCleaner, undefined);
  const css = fs.readFileSync(path.join(ROOT, "themes", "cleaner.css"), "utf8");
  assert.match(css, /\[data-tunely-hide\]\s*{\s*display:\s*none !important;/);
});

test("shell panel: sandbox rules (no Node, no HTML sinks), loaded after core/cleaner.js, every toggle has a setting", () => {
  const panel = fs.readFileSync(path.join(ROOT, "app", "lib", "js", "cleaner-panel.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(panel, /(?<![\w.])require\(/);
  assert.doesNotMatch(panel, /\b(ipcRenderer|__dirname|process\.|Buffer\.|child_process)\b/);
  assert.doesNotMatch(panel, /\.(innerHTML|outerHTML)\s*[+]?=|insertAdjacentHTML|document\.write/);
  const html = fs.readFileSync(path.join(ROOT, "app", "index.html"), "utf8");
  const at = (src) => html.indexOf(`<script src="${src}"></script>`);
  assert.ok(at("../core/cleaner.js") > at("lib/js/shim.js") && at("lib/js/shim.js") > 0);
  assert.ok(at("lib/js/cleaner-panel.js") > at("../core/cleaner.js"));
  assert.ok(at("lib/js/cleaner-panel.js") > at("lib/js/ui.js"), "after the shell globals it uses (webview, guestExec, readfile)");
  const keys = [...html.matchAll(/data-cleaner="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(keys)].sort(), Object.keys(C.DEFAULTS).sort());
});

test("Cmd+K palette picks up the Cleaner commands", () => {
  const pal = fs.readFileSync(path.join(ROOT, "app", "lib", "js", "palette.js"), "utf8");
  assert.match(pal, /window\.tunelyCleanerCommands\(\)/);
  const panel = fs.readFileSync(path.join(ROOT, "app", "lib", "js", "cleaner-panel.js"), "utf8");
  for (const id of ["cleaner-settings", "cleaner-upsells", "cleaner-promoted", "cleaner-skip", "cleaner-mute-playing"]) assert.match(panel, new RegExp(`id: "${id}"`));
});

test("trackFromApi keeps a timestamped description for Mix chapters (capped); a slimmer copy does not erase it", () => {
  const desc = "Tracklist\n1. A - One 00:00:07\n2. B - Two 00:03:41";
  assert.equal(C.trackFromApi(snip({ description: desc })).description, desc);
  assert.equal("description" in C.trackFromApi(snip({ description: "no clock here" })), false, "no tracklist: not kept");
  assert.equal("description" in C.trackFromApi(snip({ description: 42 })), false);
  assert.equal(C.trackFromApi(snip({ description: "0:00 x ".repeat(5000) })).description.length, 20000);
  const db = C.collectFromApi({ collection: [snip({ description: desc })] });
  C.collectFromApi({ collection: [snip({ title: "Cold Shoulder (slim)" })] }, db);
  const t = db.tracks.get("/octobersveryown/cold-shoulder");
  assert.equal(t.title, "Cold Shoulder (slim)");
  assert.equal(t.description, desc, "kept from the fuller response");
  C.collectFromApi({ collection: [snip({ description: "" })] }, db);
  assert.equal(db.tracks.get("/octobersveryown/cold-shoulder").description, undefined, "an explicit new description wins");
});
