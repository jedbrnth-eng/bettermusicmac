// SoundCloud's sign-out loop: the pure detector (core/sign-out-loop.js) and the order main acts in
// (src/main/sign-out-loop.js). Ported from upstream BetterSoundCloud (MIT) src/shared/sign-out-loop.ts @ 3f3d6f2
// and src/main/sign-out-loop.ts @ e01d65a.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SIGN_OUT_LOOP, SIGN_IN_COOKIES, isLogoutUrl, noteLogout } = require("../core/sign-out-loop");
const { watchSignOutLoop } = require("../src/main/sign-out-loop");

test("isLogoutUrl: only https://soundcloud.com/logout", () => {
  for (const u of ["https://soundcloud.com/logout", "https://soundcloud.com/logout?x=1", "https://soundcloud.com/logout#a"]) {
    assert.equal(isLogoutUrl(u), true, u);
  }
  for (const u of ["http://soundcloud.com/logout", "https://m.soundcloud.com/logout", "https://soundcloud.com/logout/",
    "https://soundcloud.com/logouts", "https://soundcloud.com/discover", "https://evil.example/logout",
    "https://soundcloud.com.evil.example/logout", "about:blank", "", null, undefined, 5, "not a url"]) {
    assert.equal(isLogoutUrl(u), false, String(u));
  }
});

test("noteLogout: three trips within 30 s are a loop, fewer or slower are not", () => {
  assert.deepEqual(SIGN_OUT_LOOP, { count: 3, withinMs: 30000 });
  let r = noteLogout([], 0);
  assert.deepEqual(r, { trips: [0], loop: false });
  r = noteLogout(r.trips, 2600);
  assert.equal(r.loop, false);
  r = noteLogout(r.trips, 5200);
  assert.equal(r.loop, true);
  assert.deepEqual(r.trips, [0, 2600, 5200]);
  // One sign-out now and then (the user's own) never adds up to a loop.
  let t = [];
  for (const now of [0, 31000, 62000, 93000]) { r = noteLogout(t, now); t = r.trips; assert.equal(r.loop, false, String(now)); }
  // Exactly 30 s apart drops the oldest.
  assert.deepEqual(noteLogout([0, 15000], 30000), { trips: [15000, 30000], loop: false });
  // Bad input is treated as an empty history.
  assert.deepEqual(noteLogout(null, 10), { trips: [10], loop: false });
  assert.deepEqual(noteLogout([1, "x", NaN, 2], 10).trips, [1, 2, 10]);
});

test("sign-in cookies are the three SoundCloud sign-in cookies, nothing else", () => {
  assert.deepEqual(SIGN_IN_COOKIES.map((c) => `${c.host}/${c.name}`),
    ["soundcloud.com/oauth_token", "soundcloud.com/oauth_refresh_token", "api-auth.soundcloud.com/_soundcloud_session"]);
});

function fakeGuest() {
  const log = [];
  const listeners = {};
  const g = {
    destroyed: false,
    log,
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
    prependOnceListener: (ev, fn) => { const once = (...a) => { listeners[ev] = listeners[ev].filter((f) => f !== once); fn(...a); }; (listeners[ev] = listeners[ev] || []).unshift(once); },
    emit: (ev, ...a) => { for (const f of [...(listeners[ev] || [])]) f({}, ...a); },
    isDestroyed: () => g.destroyed,
    loadURL: async (u) => { log.push(`load ${u}`); },
    navigationHistory: { clear: () => log.push("history cleared") },
    session: { cookies: {
      remove: async (url, name) => { log.push(`remove ${url} ${name}`); },
      flushStore: async () => { log.push("flush"); },
    } },
  };
  return g;
}
const tick = () => new Promise((r) => setImmediate(r));

test("watchSignOutLoop: leaves the page, then clears the sign-in, then opens signed out with no history", async () => {
  const g = fakeGuest();
  let now = 1000;
  const warned = [];
  watchSignOutLoop(g, { startUrl: () => "https://soundcloud.com/discover", now: () => now, log: (m) => warned.push(m) });
  g.emit("did-navigate", "https://soundcloud.com/discover");
  g.emit("did-navigate", "https://soundcloud.com/logout"); now += 2600;
  g.emit("did-navigate", "https://soundcloud.com/logout"); now += 2600;
  await tick();
  assert.deepEqual(g.log, [], "two trips are not a loop");
  g.emit("did-navigate", "https://soundcloud.com/logout");
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(g.log, [
    "load about:blank",
    "remove https://soundcloud.com/ oauth_token",
    "remove https://soundcloud.com/ oauth_refresh_token",
    "remove https://api-auth.soundcloud.com/ _soundcloud_session",
    "flush",
    "load https://soundcloud.com/discover",
  ]);
  assert.equal(warned.length, 1);
  g.emit("did-navigate", "https://soundcloud.com/discover");
  assert.equal(g.log.at(-1), "history cleared");
  // Starts again from an empty list: one more /logout is not a loop.
  g.log.length = 0;
  g.emit("did-navigate", "https://soundcloud.com/logout");
  await tick();
  assert.deepEqual(g.log, []);
});

test("watchSignOutLoop: a view closed mid-way is left alone; failures never throw", async () => {
  const g = fakeGuest();
  g.loadURL = async (u) => { g.log.push(`load ${u}`); g.destroyed = true; };
  let now = 0;
  watchSignOutLoop(g, { startUrl: () => "https://soundcloud.com/discover", now: () => now++, log: () => {} });
  for (let i = 0; i < 3; i++) g.emit("did-navigate", "https://soundcloud.com/logout");
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(g.log, ["load about:blank"]);

  const h = fakeGuest();
  h.loadURL = async () => { throw new Error("aborted"); };
  h.session.cookies.remove = async () => { throw new Error("x"); };
  h.session.cookies.flushStore = async () => { throw new Error("y"); };
  watchSignOutLoop(h, { startUrl: () => "https://soundcloud.com/discover", now: () => 0, log: () => {} });
  for (let i = 0; i < 3; i++) h.emit("did-navigate", "https://soundcloud.com/logout");
  for (let i = 0; i < 10; i++) await tick();
});

test("main.js watches the SoundCloud view (role guest) for the loop", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.match(main, /require\("\.\/src\/main\/sign-out-loop"\)/);
  const guestBlock = main.slice(main.indexOf('if (role === "guest") {'), main.indexOf("} else {", main.indexOf('if (role === "guest") {')));
  assert.match(guestBlock, /watchSignOutLoop\(contents/);
});
