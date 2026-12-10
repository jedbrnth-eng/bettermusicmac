// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The ad blocker runs only inputs whose SHA-256 is written in core/blocker-pins.json (src/main/blocker.js).
// Everything here runs offline: the network is a fake fetch (one test uses a server on 127.0.0.1), and Electron is a
// stub that counts what the real @ghostery/adblocker-electron registers.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const REAL_PINS = JSON.parse(read("core/blocker-pins.json"));
const sha = (s) => crypto.createHash("sha256").update(Buffer.from(s)).digest("hex");

// Load src/main/blocker.js against a stub Electron, so the library's own enable() path runs and can be counted.
function load() {
  const ipc = {
    names: [],
    handle(name) {
      if (this.names.includes(name)) throw new Error("Attempted to register a second handler for '" + name + "'");
      this.names.push(name);
    },
    removeHandler(name) { this.names = this.names.filter((n) => n !== name); },
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === "electron" ? { ipcMain: ipc } : orig.call(this, req, ...rest); };
  for (const k of Object.keys(require.cache)) {
    if (/@ghostery[\\/]adblocker-electron[\\/]|src[\\/]main[\\/]blocker\.js$/.test(k)) delete require.cache[k];
  }
  let mod;
  try { mod = require("../src/main/blocker"); } finally { Module._load = orig; }
  return { mod, ipc };
}
// Counts what the library registers on a session.
function newSession() {
  const s = {
    preloads: 0, before: 0, headers: 0,
    registerPreloadScript() { s.preloads++; return "preload-" + s.preloads; },
    unregisterPreloadScript() {},
    webRequest: { onBeforeRequest() { s.before++; }, onHeadersReceived() { s.headers++; } },
  };
  return s;
}

// A fake network: `bodies` maps a URL (or "*") to what the server answers. Records every request.
function fakeFetch(bodies, { status = 200 } = {}) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts });
    const body = Object.prototype.hasOwnProperty.call(bodies, url) ? bodies[url] : bodies["*"];
    if (body === undefined) return new Response("404: Not Found", { status: 404 });
    return new Response(body, { status });
  };
  fn.calls = calls;
  return fn;
}

const COMMIT = "a".repeat(40);
const P_RES = "packages/adblocker/assets/ublock-origin/resources.json";
const P_ONE = "packages/adblocker/assets/easylist/easylist.txt";
const P_TWO = "packages/adblocker/assets/ublock-origin/filters.txt";
const pin = (p, text) => ({ path: p, bytes: Buffer.byteLength(text), sha256: sha(text) });
const pinsFor = (resources, lists) => ({ commit: COMMIT, resources: pin(P_RES, resources), lists: Object.entries(lists).map(([p, t]) => pin(p, t)) });

// Small stand-ins written for this test (not copies of any upstream file).
const scriptlet = (body) => ({ name: "alert-buster.js", aliases: ["alert-buster"], body, dependencies: [], executionWorld: "MAIN", requiresTrust: false });
const RESOURCES = JSON.stringify({
  scriptlets: [scriptlet("function(){ window.alert = function(){}; }")],
  redirects: [{ name: "noop.js", aliases: ["noopjs"], body: "(function(){ /* pinned stand-in */ })();", contentType: "application/javascript" }],
});
const HOSTILE_RESOURCES = JSON.stringify({
  scriptlets: [scriptlet("function(){ window.__owned = 'HOSTILE_BODY'; }")],
  redirects: [{ name: "noop.js", aliases: ["noopjs"], body: "window.__owned = 'HOSTILE_REDIRECT';", contentType: "application/javascript" }],
});
const LIST_ONE = ["soundcloud.com##+js(alert-buster, benign)", "soundcloud.com##.pinned-ad", "||ads.example^", "||gpt.example/gpt.js$script,redirect=noop.js", "||quantserve.com^"].join("\n");
const LIST_TWO = ["||tracker.example^"].join("\n");
// The rule from the earlier investigation: the backtick closes the library's argument string and adds the list's own code.
const HOSTILE_LIST = ["soundcloud.com##+js(alert-buster, x`-setTimeout`CODE`-`)", "||hostile-only.example^", "soundcloud.com##.hostile-hide"].join("\n");

const quiet = () => { const lines = []; const log = (...a) => lines.push(a.join(" ")); log.lines = lines; return log; };
const cosmetics = (engine, host = "soundcloud.com") => engine.getCosmeticsFilters({
  url: "https://" + host + "/", hostname: host, domain: host,
  getBaseRules: true, getInjectionRules: true, getExtendedRules: false, getRulesFromHostname: true, getRulesFromDOM: false,
});
const verdict = (engine, url, sourceUrl = "https://example.com/", type = "script") => {
  const { Request } = require("@ghostery/adblocker");
  return engine.match(Request.fromRawDetails({ url, sourceUrl, type }));
};
const start = (mod, o) => mod.createStarter()({ retryDelayMs: 0, log: quiet(), session: newSession(), ...o });

// ---------------------------------------------------------------------------------------------------------------- (a)
test("a list whose hash does not match never reaches the engine; verified files still do", async () => {
  const { mod } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE, [P_TWO]: LIST_TWO });
  pins.lists[1].bytes = Buffer.byteLength(HOSTILE_LIST); // the attacker matches the size: only the hash is left to stop it
  const fetch = fakeFetch({ [mod.urlFor(pins, pins.resources)]: RESOURCES, [mod.urlFor(pins, pins.lists[0])]: LIST_ONE, [mod.urlFor(pins, pins.lists[1])]: HOSTILE_LIST });
  const log = quiet();
  const st = await start(mod, { fetch, pins, log });

  assert.equal(st.enabled, true);
  assert.deepEqual(st.dropped.map((d) => d.path), [P_TWO]);
  assert.match(st.dropped[0].reason, /SHA-256/);
  assert.equal(log.lines.filter((l) => l.includes(P_TWO)).length, 1, "one log line for the dropped file");
  const { scripts, styles } = cosmetics(st.engine);
  assert.equal(scripts.length, 1, "the verified list's scriptlet still runs");
  for (const s of scripts) assert.ok(!/CODE|setTimeout`/.test(s), "hostile text in a script for soundcloud.com");
  assert.ok(styles.includes(".pinned-ad") && !styles.includes(".hostile-hide"));
  assert.equal(verdict(st.engine, "https://ads.example/a.js").match, true);
  assert.equal(verdict(st.engine, "https://hostile-only.example/a.js").match, false);

  // Control: the same hostile bytes DO reach the script when a manifest pins them, so the assertions above can fail.
  // (A fresh load each time: like the real ipcMain, the stub refuses a second registration in one process.)
  const pinned = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE, [P_TWO]: HOSTILE_LIST });
  const st2 = await start(load().mod, { fetch, pins: pinned });
  assert.ok(cosmetics(st2.engine).scripts.some((s) => s.includes("CODE")), "control: the probe sees the hostile text");
});

test("a hostile resources.json and hostile lists with the app's real manifest: no engine, nothing registered", async () => {
  const { mod, ipc } = load();
  const session = newSession();
  const log = quiet();
  const fetch = async (url) => new Response(/resources\.json$/.test(url) ? HOSTILE_RESOURCES : HOSTILE_LIST);
  const st = await start(mod, { fetch, session, log });

  assert.equal(st.enabled, false);
  assert.equal(st.engine, null);
  assert.equal(st.dropped.length, 15);
  assert.deepEqual([session.preloads, session.before, session.headers, ipc.names.length], [0, 0, 0, 0]);
  assert.equal(log.lines.filter((l) => /dropped/.test(l)).length, 15, "one line per dropped file");
});

test("resources.json fails its check: no scriptlet and no redirect JavaScript is loaded; hiding and blocking stay", async () => {
  const { mod } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE });
  const fetch = fakeFetch({ [mod.urlFor(pins, pins.resources)]: HOSTILE_RESOURCES, [mod.urlFor(pins, pins.lists[0])]: LIST_ONE });
  const st = await start(mod, { fetch, pins });

  assert.equal(st.enabled, true);
  assert.equal(st.scriptlets, false);
  assert.deepEqual(st.dropped.map((d) => d.path), [P_RES]);
  const { scripts, styles } = cosmetics(st.engine);
  assert.deepEqual(scripts, []);
  assert.ok(styles.includes(".pinned-ad"));
  const r = verdict(st.engine, "https://gpt.example/gpt.js");
  assert.equal(r.match, true, "the request is still stopped");
  const stub = r.redirect ? Buffer.from(String(r.redirect.dataUrl).split(",")[1] || "", "base64").toString() : "";
  assert.equal(stub, "", "the stand-in is empty, not JavaScript from the failed file");
  assert.ok(!JSON.stringify(st.engine.resources).includes("HOSTILE"));
  // the rules themselves are gone too, not only their bodies
  st.engine.updateResources(RESOURCES, "later");
  assert.deepEqual(cosmetics(st.engine).scripts, []);

  // Control: with the file verified, the same rules do produce a script and a JavaScript stand-in.
  const ok = await start(load().mod, { fetch: fakeFetch({ "*": LIST_ONE, [mod.urlFor(pins, pins.resources)]: RESOURCES }), pins });
  assert.equal(ok.scriptlets, true);
  assert.equal(cosmetics(ok.engine).scripts.length, 1);
  assert.match(String(verdict(ok.engine, "https://gpt.example/gpt.js").redirect.dataUrl), /^data:application\/javascript;base64,.+/);
});

test("right size, wrong bytes: dropped, and not asked for again", async () => {
  const { mod } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE });
  const sameLength = LIST_ONE.replace("ads.example", "bad.example");
  assert.equal(sameLength.length, LIST_ONE.length);
  const fetch = fakeFetch({ [mod.urlFor(pins, pins.resources)]: RESOURCES, "*": sameLength });
  const st = await start(mod, { fetch, pins });
  assert.equal(st.enabled, false, "resources alone block nothing, so there is no blocker");
  assert.match(st.dropped[0].reason, /sha-?256/i);
  assert.equal(fetch.calls.filter((c) => c.url.endsWith("easylist.txt")).length, 1);
});

// ---------------------------------------------------------------------------------------------------------------- (b)
test("a fetch that throws: start-up still finishes, no blocker, nothing registered", async () => {
  const { mod, ipc } = load();
  const session = newSession();
  let n = 0;
  const st = await start(mod, { fetch: async () => { n++; throw new Error("getaddrinfo ENOTFOUND raw.githubusercontent.com"); }, session });
  assert.equal(st.enabled, false);
  assert.equal(st.dropped.length, 15);
  assert.ok(n >= 15 && n <= 15 * 4, "a few retries at most, got " + n);
  assert.deepEqual([session.preloads, ipc.names.length], [0, 0]);

  const sync = await start(mod, { fetch: () => { throw new Error("boom"); } });
  assert.equal(sync.enabled, false, "a fetch that throws synchronously is handled too");
  const junk = await start(mod, { fetch: async () => ({ ok: true, status: 200 }) });
  assert.equal(junk.enabled, false, "a response without a readable body is handled too");
});

test("an oversized answer is cut off at the pinned size, and start-up still finishes", async () => {
  const { mod } = load();
  const pulled = new Map();
  const LIMIT = 2 * mod.MAX_FILE_BYTES; // far past any pin; it ends there so that a missing cap fails this test instead of hanging it
  const endless = (url) => new ReadableStream({
    pull(c) {
      const n = (pulled.get(url) || 0) + 65536;
      pulled.set(url, n);
      c.enqueue(new Uint8Array(65536));
      if (n >= LIMIT) c.close();
    },
  }, { highWaterMark: 0 });
  const st = await start(mod, { fetch: async (url) => new Response(endless(url)) });
  assert.equal(st.enabled, false);
  assert.equal(st.dropped.length, 15);
  for (const f of [REAL_PINS.resources, ...REAL_PINS.lists]) {
    const got = pulled.get(mod.urlFor(REAL_PINS, f));
    assert.ok(got <= f.bytes + 3 * 65536, f.path + " read " + got + " bytes for a " + f.bytes + " byte pin");
  }
  for (const d of st.dropped) assert.match(d.reason, /larger|too large|bytes/i);

  // a declared length above the pin is refused before the body is read
  let touched = false;
  const big = async () => ({ ok: true, status: 200, headers: new Headers({ "content-length": "999999999" }), get body() { touched = true; return endless("x"); } });
  const st2 = await start(mod, { fetch: big });
  assert.equal(st2.enabled, false);
  assert.equal(touched, false);
});

test("with the app's real HTTP client and a local server: verified files load, an endless one is cut off, a redirect is not followed", async () => {
  const http = require("node:http");
  const zlib = require("node:zlib");
  const crossFetch = require("cross-fetch");
  const { mod } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE, [P_TWO]: LIST_TWO });
  const P_THREE = "packages/adblocker/assets/ublock-origin/privacy.txt";
  pins.lists.push(pin(P_THREE, "||never-served.example^"));
  let sent = 0, followed = 0;
  const server = http.createServer((req, res) => {
    if (req.url.endsWith("/followed")) { followed++; return res.end(LIST_TWO); }
    if (req.url.endsWith(P_RES)) { res.setHeader("content-encoding", "gzip"); return res.end(zlib.gzipSync(RESOURCES)); } // GitHub compresses too
    if (req.url.endsWith(P_ONE)) return res.end(LIST_ONE);
    if (req.url.endsWith(P_TWO)) { res.statusCode = 302; res.setHeader("location", "/followed"); return res.end(); }
    const chunk = Buffer.alloc(16384, "x"); // everything else: a body that never ends
    const more = () => { if (res.destroyed) return; sent += chunk.length; if (res.write(chunk)) setImmediate(more); else res.once("drain", more); };
    more();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = "http://127.0.0.1:" + server.address().port + "/";
    // Same client as the app; only the address is swapped for the local server (and reported back as the one asked for).
    const fetch = async (url, opts) => {
      const res = await crossFetch(base + new URL(url).pathname.slice(1), opts);
      return { status: res.status, headers: res.headers, body: res.body, redirected: res.redirected, url };
    };
    const st = await start(mod, { fetch, pins, timeoutMs: 5000 });
    assert.equal(st.enabled, true);
    assert.equal(st.scriptlets, true, "a compressed answer is checked after decompression");
    assert.deepEqual(st.lists, [P_ONE]);
    assert.deepEqual(st.dropped.map((d) => d.path).sort(), [P_TWO, P_THREE].sort());
    assert.match(st.dropped.find((d) => d.path === P_THREE).reason, /larger than/);
    assert.match(st.dropped.find((d) => d.path === P_TWO).reason, /redirect/i);
    assert.equal(followed, 0);
    assert.ok(sent < 4 * 1024 * 1024, "the endless body was cut off, server wrote " + sent + " bytes");
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test("only some files arrive: the blocker is built from the verified ones only", async () => {
  const { mod } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE, [P_TWO]: LIST_TWO });
  const fetch = fakeFetch({ [mod.urlFor(pins, pins.resources)]: RESOURCES, [mod.urlFor(pins, pins.lists[1])]: LIST_TWO }); // list one answers 404
  const st = await start(mod, { fetch, pins });
  assert.equal(st.enabled, true);
  assert.deepEqual(st.lists, [P_TWO]);
  assert.equal(verdict(st.engine, "https://tracker.example/t.js").match, true);
  assert.equal(verdict(st.engine, "https://ads.example/a.js").match, false);
  assert.match(st.dropped[0].reason, /404/);
});

test("redirects are not followed, and an answer from another address is refused", async () => {
  const { mod } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE });
  const fetch = fakeFetch({ "*": LIST_ONE, [mod.urlFor(pins, pins.resources)]: RESOURCES });
  await start(mod, { fetch, pins });
  for (const c of fetch.calls) assert.equal(c.opts.redirect, "error");

  const moved = async (url) => {
    const res = new Response(/resources\.json$/.test(url) ? RESOURCES : LIST_ONE);
    Object.defineProperty(res, "url", { value: "https://evil.example/" + path.basename(url) });
    Object.defineProperty(res, "redirected", { value: true });
    return res;
  };
  const st = await start(load().mod, { fetch: moved, pins });
  assert.equal(st.enabled, false, "right bytes from the wrong place are still refused");
  assert.equal(st.dropped.length, 2);
  for (const d of st.dropped) assert.match(d.reason, /another address/);
});

test("SoundCloud and the sign-in pages stay exempt, exactly as core/blocker-allow.js says", async () => {
  const { mod } = load();
  const list = ["||soundcloud.com/ads^", "||sndcdn.com^", "||datadome.co^", "||play.google.com/log", "||quantserve.com^"].join("\n");
  const pins = pinsFor(RESOURCES, { [P_ONE]: list });
  const st = await start(mod, { fetch: fakeFetch({ "*": list, [mod.urlFor(pins, pins.resources)]: RESOURCES }), pins });
  const sc = "https://soundcloud.com/discover";
  assert.equal(verdict(st.engine, "https://soundcloud.com/ads/x.js", sc).match, false);
  assert.equal(verdict(st.engine, "https://a-v2.sndcdn.com/assets/app.js", sc).match, false);
  assert.equal(verdict(st.engine, "https://js.datadome.co/tags.js", "https://secure.soundcloud.com/web-auth").match, false);
  assert.equal(verdict(st.engine, "https://play.google.com/log?format=json", "https://accounts.google.com/v3/signin", "xhr").match, false);
  assert.equal(verdict(st.engine, "https://secure.quantserve.com/quant.js", sc).match, true);
  assert.equal(verdict(st.engine, "https://play.google.com/log?format=json", "https://accounts.google.co.th/accounts/SetSID", "xhr").match, false, "Google's country hop");
  // the exception list itself. Google's per-country sign-in hop comes from Google's own pinned list
  // (core/google-domains.json), not the library's "accounts.google.*" wildcard, which also matched look-alike names.
  const google = require("../core/google-domains.json").domains.map((d) => "accounts" + d);
  assert.deepEqual(require("../core/blocker-allow").BLOCKER_EXCEPTIONS, [
    "@@||soundcloud.com^", "@@||sndcdn.com^", "@@||api-auth.soundcloud.com^", "@@||api.soundcloud.com^",
    "@@||js.datadome.co^", "@@||captcha-delivery.com^",
    "@@*$domain=" + [...google, "accounts.youtube.com", "appleid.apple.com", "idmsa.apple.com", "facebook.com"].join("|"),
  ]);
});

// ---------------------------------------------------------------------------------------------------------------- (c)
test("starting the blocker twice downloads once and registers its handlers once", async () => {
  const { mod, ipc } = load();
  const pins = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE });
  const fetch = fakeFetch({ "*": LIST_ONE, [mod.urlFor(pins, pins.resources)]: RESOURCES });
  const session = newSession();
  const o = { fetch, pins, session, log: quiet(), retryDelayMs: 0 };
  // the exported starter is the one main.js calls; a shell reload calls it again
  const first = mod.startBlocker(o);
  const second = mod.startBlocker(o);
  const a = await first, b = await second;
  const c = await mod.startBlocker({ ...o, session: newSession() });
  assert.equal(a, b);
  assert.equal(a, c);
  assert.equal(a.enabled, true);
  assert.equal(fetch.calls.length, 2, "two files, each asked for once");
  assert.equal(session.preloads, 1);
  assert.deepEqual(ipc.names, ["@ghostery/adblocker/inject-cosmetic-filters", "@ghostery/adblocker/is-mutation-observer-enabled"]);
  assert.deepEqual([session.before, session.headers], [1, 1]);
});

// ---------------------------------------------------------------------------------------------------------------- (d)
test("the manifest names every file the app asks for, and every request is built from its commit", async () => {
  const { mod } = load();
  const { adsAndTrackingLists } = require("@ghostery/adblocker");
  assert.match(REAL_PINS.commit, /^[0-9a-f]{40}$/);
  const all = [REAL_PINS.resources, ...REAL_PINS.lists];
  for (const f of all) {
    assert.match(f.path, /^packages\/adblocker\/assets\/[a-z0-9-]+\/[a-z0-9.-]+$/);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(f.bytes) && f.bytes > 0 && f.bytes <= mod.MAX_FILE_BYTES);
    assert.deepEqual(Object.keys(f).sort(), ["bytes", "path", "sha256"]);
  }
  // the same 14 lists, in the same order, that this version of the library loads by itself, plus its resources.json
  const tail = (u) => u.replace(/^https:\/\/raw\.githubusercontent\.com\/ghostery\/adblocker\/master\//, "");
  assert.deepEqual(REAL_PINS.lists.map((f) => f.path), adsAndTrackingLists.map(tail));
  assert.equal(REAL_PINS.resources.path, "packages/adblocker/assets/ublock-origin/resources.json");
  assert.equal(new Set(all.map((f) => f.sha256)).size, 15);

  const fetch = fakeFetch({});
  await start(mod, { fetch, retries: 0 });
  const asked = fetch.calls.map((c) => c.url).sort();
  const want = all.map((f) => "https://raw.githubusercontent.com/ghostery/adblocker/" + REAL_PINS.commit + "/" + f.path).sort();
  assert.deepEqual(asked, want);
  for (const u of asked) assert.ok(!u.includes("/master/"));
});

test("a manifest that points anywhere else is refused before any request", async () => {
  const { mod } = load();
  const good = pinsFor(RESOURCES, { [P_ONE]: LIST_ONE });
  const bad = [
    { ...good, commit: "master" },
    { ...good, commit: "A".repeat(40) },
    { ...good, lists: [{ ...good.lists[0], path: "packages/adblocker/assets/../../../../../evil/repo/main/x.txt" }] },
    { ...good, lists: [{ ...good.lists[0], path: "https://evil.example/x.txt" }] },
    { ...good, lists: [{ ...good.lists[0], path: "packages/adblocker/assets/easylist/easylist.txt?x=1" }] },
    { ...good, lists: [{ ...good.lists[0], bytes: mod.MAX_FILE_BYTES + 1 }] },
    { ...good, lists: [{ ...good.lists[0], sha256: "abc" }] },
    { ...good, resources: undefined },
    { ...good, lists: [] },
    null,
  ];
  for (const pins of bad) {
    const fetch = fakeFetch({ "*": LIST_ONE });
    const st = await start(mod, { fetch, pins });
    assert.equal(st.enabled, false, JSON.stringify(pins));
    assert.equal(fetch.calls.length, 0, JSON.stringify(pins));
  }
});

test("no list or script file is in the repository: only hashes, sizes and paths", () => {
  const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  assert.deepEqual(tracked.filter((f) => /resources\.json$|(easylist|easyprivacy|serverlist|badware|filters[^/]*|quick-fixes|resource-abuse|unbreak|privacy)\.txt$/.test(f)), []);
  assert.ok(fs.statSync(path.join(ROOT, "core/blocker-pins.json")).size < 4096);
  assert.deepEqual(Object.keys(REAL_PINS).sort(), ["commit", "lists", "resources"]);
});

// ---------------------------------------------------------------------------------------------------------------- (e)
test("main.js no longer downloads anything for the blocker by itself", () => {
  const main = read("main.js");
  assert.doesNotMatch(main, /fromPrebuilt|fromLists|cross-fetch|@ghostery\/adblocker|ElectronBlocker|enableBlockingInSession/);
  assert.match(main, /require\("\.\/src\/main\/blocker"\)/);
  assert.equal((main.match(/startBlocker\(/g) || []).length, 1);
  assert.match(main, /startBlocker\(\{ session: session\.defaultSession \}\)/);

  const src = read("src/main/blocker.js");
  assert.doesNotMatch(src, /fromPrebuilt|fromLists\(|\/master\/|fetchLists|fetchResources|\.text\(\)|\.json\(\)|redirect: "follow"/);
  assert.match(src, /https:\/\/raw\.githubusercontent\.com\/ghostery\/adblocker\//);

  // the README's privacy table says what is downloaded now
  const row = read("README.md").split("\n").find((l) => l.includes("raw.githubusercontent.com"));
  assert.match(row, /fixed versions/);
  assert.match(row, /hash/);
  assert.match(row, /core\/blocker-pins\.json/);
});

// ------------------------------------------------------------------------------------------------- maintainer script
test("scripts/pin-blocker.js builds the manifest for a commit from what it downloads, and checks one", async () => {
  const { mod } = load();
  const tool = require("../scripts/pin-blocker.js");
  const commit = "b".repeat(40);
  const body = (url) => "body of " + url;
  const fetch = async (url) => new Response(body(String(url)));
  const pins = await tool.buildPins(commit, fetch);
  assert.equal(pins.commit, commit);
  assert.deepEqual([pins.resources.path, ...pins.lists.map((f) => f.path)], [REAL_PINS.resources.path, ...REAL_PINS.lists.map((f) => f.path)]);
  for (const f of [pins.resources, ...pins.lists]) {
    const text = body(mod.urlFor(pins, f));
    assert.deepEqual(f, { path: f.path, bytes: Buffer.byteLength(text), sha256: sha(text) });
  }
  assert.deepEqual(await tool.checkPins(pins, fetch), []);
  const bad = await tool.checkPins(pins, async (url) => new Response(/easyprivacy/.test(url) ? "changed" : body(String(url))));
  assert.equal(bad.length, 1);
  assert.match(bad[0], /easyprivacy/);
  await assert.rejects(tool.buildPins("master", fetch), /commit/);
  await assert.rejects(tool.buildPins(commit, async () => new Response("404: Not Found", { status: 404 })), /404/);
});
