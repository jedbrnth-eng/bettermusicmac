// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The ad blocker's page side (#55 cross-family review, P1). @ghostery/adblocker-electron registers its preload on the
// whole default session, so every top frame there asks the main process for hiding CSS and scriptlets: the SoundCloud
// view, the sign-in pages it shows (Google, YouTube's SetSID hop, Apple, Facebook), sign-in popups, and BetterMusicMac's own
// shell page. The review ran the 15 pinned lists: www.facebook.com/login.php got 48 scriptlets, accounts.youtube.com
// SetSID 2, every sign-in page and the shell got CSS. #51 keeps BetterMusicMac's code off sign-in pages; the blocker's code is
// BetterMusicMac's code too. Rule now: hiding CSS and scriptlets only for the SoundCloud view's own top page on
// https://(*.)soundcloud.com, judged from the frame the main process knows, never from the URL the page sends.
// Network side: Google's per-country sign-in hop (e.g. accounts.google.co.uk) must be as unfiltered as
// accounts.google.com (its play.google.com/log call was blocked).
// Offline: Electron is a stub that hands back what the real library registers; the lists are small stand-ins written
// for this test (not copies of upstream files) with one rule of each kind the review found.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");

const INJECT = "@ghostery/adblocker/inject-cosmetic-filters";
const OBSERVE = "@ghostery/adblocker/is-mutation-observer-enabled";

function load() {
  const handlers = {};
  const ipcMain = { handle(name, fn) { handlers[name] = fn; }, removeHandler(name) { delete handlers[name]; } };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === "electron" ? { ipcMain } : orig.call(this, req, ...rest); };
  for (const k of Object.keys(require.cache)) {
    if (/@ghostery[\\/]adblocker-electron[\\/]|src[\\/]main[\\/]blocker\.js$/.test(k)) delete require.cache[k];
  }
  let mod;
  try { mod = require("../src/main/blocker"); } finally { Module._load = orig; }
  return { mod, handlers };
}
const session = () => ({ registerPreloadScript: () => "p1", unregisterPreloadScript() {}, webRequest: { onBeforeRequest() {}, onHeadersReceived() {} } });
const sha = (s) => crypto.createHash("sha256").update(Buffer.from(s)).digest("hex");
const pin = (p, text) => ({ path: p, bytes: Buffer.byteLength(text), sha256: sha(text) });

const scriptlet = { name: "alert-buster.js", aliases: ["alert-buster"], body: "function(){ window.alert = function(){}; }", dependencies: [], executionWorld: "MAIN", requiresTrust: false };
const RESOURCES = JSON.stringify({ scriptlets: [scriptlet], redirects: [] });
const LIST = [
  "##.ad-banner",                               // generic hiding: every page whose DOM has the class
  "soundcloud.com##.pinned-ad",                 // SoundCloud's own page: must keep working
  "soundcloud.com##+js(alert-buster, benign)",
  "facebook.com##.fb-side-ad",                  // the review's sign-in pages, each with CSS and a scriptlet
  "facebook.com##+js(alert-buster)",
  "accounts.youtube.com##.yt-promo",
  "accounts.youtube.com##+js(alert-buster)",
  "accounts.google.com##.g-promo",
  "accounts.google.*##.country-promo",
  "||ads.example^",
  "||play.google.com/log",
].join("\n");
const COMMIT = "b".repeat(40);
const pins = {
  commit: COMMIT,
  resources: pin("packages/adblocker/assets/ublock-origin/resources.json", RESOURCES),
  lists: [pin("packages/adblocker/assets/easylist/easylist.txt", LIST)],
};

async function boot() {
  const { mod, handlers } = load();
  const bodies = { [mod.urlFor(pins, pins.resources)]: RESOURCES, [mod.urlFor(pins, pins.lists[0])]: LIST };
  const fetch = async (url) => new Response(bodies[url], { status: 200 });
  const st = await mod.createStarter()({ fetch, pins, session: session(), retryDelayMs: 0, log: () => {} });
  assert.equal(st.enabled, true);
  assert.equal(st.scriptlets, true);
  assert.equal(typeof handlers[INJECT], "function", "the library registered its cosmetic handler");
  return { st, inject: handlers[INJECT], observe: handlers[OBSERVE], mod };
}

/** One renderer asking, as @ghostery/adblocker-electron-preload does: first with no message, then with DOM features. */
function asker({ type, url, claimed = url, subframe = false, noFrame = false }) {
  const got = { css: [], js: [] };
  const frame = noFrame ? null : { url, parent: subframe ? { url: "https://soundcloud.com/discover" } : null };
  const sender = {
    getType: () => type, getURL: () => url, mainFrame: subframe || noFrame ? { url, parent: null } : frame,
    insertCSS: (css) => { got.css.push(css); return Promise.resolve("k"); },
    executeJavaScript: (js) => { got.js.push(js); return Promise.resolve(); },
    isDestroyed: () => false,
  };
  const event = { sender, senderFrame: frame, frameId: 1, processId: 7 };
  return {
    got,
    async run(inject) {
      await inject(event, claimed, undefined);
      await inject(event, claimed, { type: "features", classes: ["ad-banner", "fb-side-ad", "pinned-ad"], ids: [], hrefs: [], lifecycle: "DOMContentLoaded" });
      return got;
    },
  };
}
const allCss = (got) => got.css.join("\n");

test("control: the SoundCloud view's own page still gets its hiding CSS and its scriptlet", async () => {
  const { inject } = await boot();
  for (const url of ["https://soundcloud.com/discover", "https://m.soundcloud.com/forss/flickermood"]) {
    const got = await asker({ type: "webview", url }).run(inject);
    assert.match(allCss(got), /\.pinned-ad/, url + ": site rule");
    assert.match(allCss(got), /\.ad-banner/, url + ": generic rule from the page's classes");
    assert.equal(got.js.length, 1, url + ": the scriptlet for soundcloud.com runs");
  }
});

const SIGN_IN = [
  "https://www.facebook.com/login.php",
  "https://accounts.youtube.com/accounts/SetSID",
  "https://accounts.google.com/v3/signin/identifier?flowName=GlifWebSignIn",
  "https://accounts.google.co.th/accounts/SetSID",
  "https://appleid.apple.com/auth/authorize?client_id=x",
  "https://soundcloud.com.evil.example/discover",
  "http://soundcloud.com/discover",
];
for (const url of SIGN_IN) {
  test("the SoundCloud view on " + url + ": no hiding CSS, no scriptlet", async () => {
    const { inject } = await boot();
    const got = await asker({ type: "webview", url }).run(inject);
    assert.deepEqual(got, { css: [], js: [] });
  });
}

test("BetterMusicMac's own shell page and the sign-in popups get nothing", async () => {
  const { inject } = await boot();
  const shellPage = await asker({ type: "window", url: "file:///Applications/BetterMusicMac.app/Contents/Resources/app/app/index.html" }).run(inject);
  assert.deepEqual(shellPage, { css: [], js: [] }, "shell");
  for (const url of ["https://www.facebook.com/login.php", "https://accounts.google.com/v3/signin/identifier", "https://soundcloud.com/discover"]) {
    assert.deepEqual(await asker({ type: "window", url }).run(inject), { css: [], js: [] }, "popup " + url);
  }
});

test("the URL the page sends is not believed: the main process's own view of the frame decides", async () => {
  const { inject } = await boot();
  // a sign-in page that claims to be SoundCloud
  const liar = await asker({ type: "webview", url: "https://www.facebook.com/login.php", claimed: "https://soundcloud.com/discover" }).run(inject);
  assert.deepEqual(liar, { css: [], js: [] });
  // SoundCloud's page whose message names another site still gets SoundCloud's rules, not that site's
  const sc = await asker({ type: "webview", url: "https://soundcloud.com/discover", claimed: "https://www.facebook.com/login.php" }).run(inject);
  assert.match(allCss(sc), /\.pinned-ad/);
  assert.doesNotMatch(allCss(sc), /\.fb-side-ad/);
  // a frame inside the page, or a frame that is gone, never asks for the top page
  assert.deepEqual(await asker({ type: "webview", url: "https://soundcloud.com/discover", subframe: true }).run(inject), { css: [], js: [] });
  assert.deepEqual(await asker({ type: "webview", url: "https://soundcloud.com/discover", noFrame: true }).run(inject), { css: [], js: [] });
});

// Review finding: the frame must be the view's CURRENT top frame, as src/main/ipc.js checks the shell.
// A SoundCloud frame the view has just left for a sign-in page can still ask; "no parent" let it through, the library
// then called the view's insertCSS / executeJavaScript, the view's guard (src/main/view-guard.js) refused, and the
// library, which does not catch, left unhandled promise rejections in main (a probe counted 7).
function staleFrame() {
  const got = { css: [], js: [] };
  const old = { url: "https://soundcloud.com/signin", parent: null }; // the frame that sent the request
  const now = "https://accounts.google.com/v3/signin/identifier";     // what the view shows by the time it is answered
  const view = {
    getType: () => "webview", getURL: () => now, mainFrame: { url: now, parent: null }, isDestroyed: () => false,
    insertCSS: (css) => { got.css.push(css); return Promise.resolve("k"); },
    executeJavaScript: (js) => { got.js.push(js); return Promise.resolve(); },
  };
  require("../src/main/view-guard").onlyOnSoundCloud(view);
  return { got, event: { sender: view, senderFrame: old, frameId: 1, processId: 7 } };
}

test("a SoundCloud frame the view already left for a sign-in page gets nothing, and main is left no unhandled rejection", async () => {
  const { inject, mod } = await boot();
  const { got, event } = staleFrame();
  const rejections = [];
  const onRej = (e) => rejections.push(String((e && e.message) || e));
  process.on("unhandledRejection", onRej);
  try {
    await inject(event, "https://soundcloud.com/signin", undefined);
    await inject(event, "https://soundcloud.com/signin", { type: "features", classes: ["ad-banner", "pinned-ad"], ids: [], hrefs: [], lifecycle: "DOMContentLoaded" });
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    process.off("unhandledRejection", onRej);
  }
  assert.deepEqual(rejections, []);
  assert.deepEqual(got, { css: [], js: [] });
  assert.equal(mod.cosmeticsAllowed(event), false, "not the view's current top frame");
});

// Review finding (b): the library's preload also asks whether to watch the page's DOM (a MutationObserver that keeps sending
// the page's class names and ids to main). Same rule as the CSS and scriptlets: only the SoundCloud view's own page.
test("the library watches the DOM (MutationObserver) only on the SoundCloud view's own top page", async () => {
  const { observe } = await boot();
  assert.equal(typeof observe, "function", "the library registered its MutationObserver question");
  const ask = (o) => {
    const frame = o.noFrame ? null : { url: o.url, parent: o.subframe ? { url: "https://soundcloud.com/discover" } : null };
    const sender = { getType: () => o.type, getURL: () => o.url, mainFrame: o.subframe || o.noFrame ? { url: o.url, parent: null } : frame };
    return observe({ sender, senderFrame: frame, frameId: 1, processId: 7 });
  };
  assert.equal(await ask({ type: "webview", url: "https://soundcloud.com/discover" }), true, "SoundCloud's page keeps it");
  for (const url of SIGN_IN) assert.equal(await ask({ type: "webview", url }), false, url);
  assert.equal(await ask({ type: "window", url: "file:///Applications/BetterMusicMac.app/Contents/Resources/app/app/index.html" }), false, "shell");
  assert.equal(await ask({ type: "window", url: "https://accounts.google.com/o/oauth2/auth" }), false, "sign-in popup");
  assert.equal(await ask({ type: "webview", url: "https://soundcloud.com/discover", subframe: true }), false, "frame inside the page");
  assert.equal(await ask({ type: "webview", url: "https://soundcloud.com/discover", noFrame: true }), false, "frame gone");
  assert.equal(await observe(staleFrame().event), false, "frame the view already left");
});

test("network: Google's per-country sign-in hop is exempt like accounts.google.com; look-alikes and SoundCloud are not", async () => {
  const { st } = await boot();
  const { Request } = require("@ghostery/adblocker");
  const blocked = (sourceUrl, url = "https://play.google.com/log?format=json&hasfast=true") =>
    st.engine.match(Request.fromRawDetails({ url, sourceUrl, type: "xhr" })).match;
  for (const host of ["accounts.google.com", "accounts.google.co.th", "accounts.google.de", "accounts.google.com.br", "accounts.google.co.uk"]) {
    assert.equal(blocked("https://" + host + "/accounts/SetSID"), false, host);
  }
  assert.equal(blocked("https://accounts.google.co.th.evil.example/"), true, "look-alike host");
  assert.equal(blocked("https://www.google.co.th/"), true, "not a sign-in host");
  assert.equal(blocked("https://soundcloud.com/discover"), true, "SoundCloud's own pages stay filtered");
  assert.equal(blocked("https://soundcloud.com/discover", "https://ads.example/a.js"), true, "ad blocking still works");
});

// #55 security review: the exception named "accounts.google.*", which the library reads as accounts.google under ANY
// public suffix, so look-alike names on other people's servers (accounts.google.com.in, .com.ro, .ax, .hm ...) were
// left unfiltered too. Now it names Google's own domains only, from the list the in-app check uses (test/google-domains).
const LOOKALIKES = require("./google-lookalikes");
test("network: accounts.google.<x> off Google's own list is filtered like any other site", async () => {
  const { st } = await boot();
  const { Request } = require("@ghostery/adblocker");
  const blocked = (sourceUrl, url = "https://play.google.com/log?format=json&hasfast=true") =>
    st.engine.match(Request.fromRawDetails({ url, sourceUrl, type: "xhr" })).match;
  for (const host of ["accounts.google.co.ca", "accounts.google.co.cn", "accounts.google.com.in", "accounts.google.co.my", ...LOOKALIKES,
    "accounts.google.co.th.evil.example", "accounts.google.evil.com"]) {
    assert.equal(blocked("https://" + host + "/accounts/SetSID"), true, host);
    assert.equal(blocked("https://" + host + "/", "https://ads.example/a.js"), true, host + ": an ad request");
  }
});

test("network: the sign-in exception is one explicit list of in-app hosts, Google's taken from the pinned list, no wildcard", () => {
  const { BLOCKER_EXCEPTIONS } = require("../core/blocker-allow");
  const { isInApp } = require("../core/urls");
  const rules = BLOCKER_EXCEPTIONS.filter((r) => r.startsWith("@@*$domain="));
  assert.equal(rules.length, 1);
  const names = rules[0].slice("@@*$domain=".length).split("|");
  assert.deepEqual(names.filter((n) => n.includes("*")), [], "no name.* wildcard");
  for (const n of names) assert.equal(isInApp("https://" + n + "/"), true, n + ": exempt from the blocker, so it must be an in-app host");
  const google = require("../core/google-domains.json").domains.map((d) => "accounts" + d);
  assert.deepEqual(names.filter((n) => /(^|\.)google\./.test(n)), google, "exactly Google's list, in its order");
});
