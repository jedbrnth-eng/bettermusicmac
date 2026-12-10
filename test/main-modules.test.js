const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createIpc } = require("../src/main/ipc");
const { readAsset } = require("../src/main/assets");
const { fetchLyrics } = require("../src/main/lyrics");
const { createDiscord } = require("../src/main/discord");

const ROOT = path.join(__dirname, "..");
const SHELL = "file:///app/index.html";

function fakeIpc(shell) {
  const on = {}, handle = {};
  const ipcMain = { on: (c, f) => { on[c] = f; }, handle: (c, f) => { handle[c] = f; } };
  const ipc = createIpc({ ipcMain, getShell: () => shell, shellUrl: SHELL });
  return { ipc, on, handle };
}
const mkShell = () => { const f = { url: SHELL }; return { mainFrame: f, isDestroyed: () => false, _f: f }; };

test("ipc: only the shell's top frame on the exact shell URL is trusted", async () => {
  const shell = mkShell();
  const { ipc, on, handle } = fakeIpc(shell);
  const calls = [];
  ipc.on("x", (_e, a) => calls.push(a));
  ipc.handle("y", (_e, a) => ({ ok: true, a }));
  on.x({ sender: shell, senderFrame: shell._f }, 1);
  on.x({ sender: shell, senderFrame: shell._f }, 2);
  on.x({ sender: {}, senderFrame: shell._f }, "other webContents");
  on.x({ sender: shell, senderFrame: { url: SHELL } }, "subframe");
  on.x({ sender: shell, senderFrame: null }, "no frame");
  shell._f.url = "file:///etc/evil.html";
  on.x({ sender: shell, senderFrame: shell._f }, "navigated shell");
  shell._f.url = "https://soundcloud.com/";
  on.x({ sender: shell, senderFrame: shell._f }, "remote");
  assert.deepEqual(calls, [1, 2]);
  shell._f.url = SHELL + "#preferences";
  assert.deepEqual(await handle.y({ sender: shell, senderFrame: shell._f }, 7), { ok: true, a: 7 });
  assert.deepEqual(await handle.y({ sender: {}, senderFrame: shell._f }, 7), { ok: false, error: "rejected" });
});

test("ipc: a throwing handler never propagates", async () => {
  const shell = mkShell();
  const { ipc, on, handle } = fakeIpc(shell);
  ipc.on("boom", () => { throw new Error("x"); });
  ipc.handle("boom2", () => { throw new Error("detail"); });
  on.boom({ sender: shell, senderFrame: shell._f });
  const r = await handle.boom2({ sender: shell, senderFrame: shell._f });
  assert.equal(r.ok, false);
});

test("assets: only plugins/*.js and themes/*.css", () => {
  assert.match(readAsset(ROOT, "plugins/SCI.js"), /closebtn/);
  assert.ok(readAsset(ROOT, "themes/SCI.css").length > 0);
  for (const bad of ["../package.json", "plugins/../package.json", "plugins/../../etc/passwd", "/etc/passwd", "main.js", "plugins/SCI.js/", "plugins/", "themes/x.js", "plugins/x.css", "plugins\\SCI.js", "plugins/%2e%2e/x.js", "", null, 5, "plugins/nonexistent.js", "plugins/.hidden.js"]) {
    assert.throws(() => readAsset(ROOT, bad), undefined, String(bad));
  }
});

test("lyrics: ok / notfound / offline / empty, host pinned", async () => {
  const j = (o) => async () => ({ url: "https://lrclib.net/api/get", text: async () => JSON.stringify(o) });
  assert.deepEqual(await fetchLyrics("a", "t", j({ syncedLyrics: "[00:01.00] hi", plainLyrics: "hi" })), { status: "ok", synced: "[00:01.00] hi", plain: "hi", instrumental: false });
  assert.equal((await fetchLyrics("a", "t", j({ statusCode: 404 }))).status, "notfound");
  assert.equal((await fetchLyrics("a", "t", async () => { throw new Error("net"); })).status, "offline");
  assert.equal((await fetchLyrics("a", "  ", j({}))).status, "empty");
  assert.equal((await fetchLyrics("a", "t", async () => ({ url: "https://evil.example/", text: async () => "{}" }))).status, "error"); // a response from another host is refused (test/lyrics-fetch.test.js)
  let seen;
  await fetchLyrics("A&B", "T?x", async (u) => { seen = seen || u; return { url: u, text: async () => "{}" }; });
  assert.equal(seen, "https://lrclib.net/api/get?artist_name=A%26B&track_name=T%3Fx");
});

test("discord: disabled by default - no library load, no connect, no timers", () => {
  let loaded = 0;
  const d = createDiscord({ getTrack: () => null, version: "1", loadLib: () => { loaded++; throw new Error("must not load"); } });
  assert.equal(d.isEnabled(), false);
  d.setEnabled(false);
  d._tick();
  assert.equal(loaded, 0);
});

test("discord: enabling connects, sends presence from the snapshot, disabling clears", async () => {
  const events = {};
  const sent = [];
  let destroyed = 0, cleared = 0, logins = 0;
  class Client {
    constructor() { this.user = { setActivity: async (a) => sent.push(a), clearActivity: async () => { cleared++; } }; }
    on(e, f) { events[e] = f; }
    async login() { logins++; events.ready(); }
    async destroy() { destroyed++; }
  }
  const d = createDiscord({ getTrack: () => ({ playing: true, title: "T", artist: "A", cur: "0:01", dur: "1:00" }), version: "9", loadLib: () => ({ Client }), intervalMs: 5 });
  d.setEnabled(true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(logins, 1);
  assert.ok(sent.length >= 1);
  assert.equal(sent[0].details, "T "); // Discord needs 2+ characters
  assert.equal(sent[0].name, "BetterMusicMac");
  d.setEnabled(false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(cleared, 1);
  assert.equal(destroyed, 1);
});

test("discord: pausing clears the presence once, playing again sets it", async () => {
  const events = {};
  const calls = [];
  let track = { playing: true, title: "Song", artist: "A", cur: "0:01", dur: "1:00" };
  class Client {
    constructor() { this.user = { setActivity: async (a) => calls.push(["set", a.name, a.details]), clearActivity: async () => calls.push(["clear"]) }; }
    on(e, f) { events[e] = f; }
    async login() { events.ready(); }
    async destroy() {}
  }
  // minGapMs: 0 so the real-timer test runs in ms (the 4 s gap has its own tests in discord-rate-limit.test.js)
  const d = createDiscord({ getTrack: () => track, version: "9", loadLib: () => ({ Client }), intervalMs: 5, minGapMs: 0 });
  d.setEnabled(true);
  await new Promise((r) => setTimeout(r, 30));
  track = { ...track, playing: false };
  await new Promise((r) => setTimeout(r, 40));
  track = { ...track, playing: true };
  await new Promise((r) => setTimeout(r, 30));
  await d.close();
  assert.deepEqual(calls.slice(0, 3), [["set", "BetterMusicMac", "Song"], ["clear"], ["set", "BetterMusicMac", "Song"]]);
});

test("discord: failed connects back off and stop after disabling", async () => {
  let logins = 0;
  class Client { on() {} async login() { logins++; throw new Error("no discord"); } async destroy() {} }
  const d = createDiscord({ getTrack: () => null, version: "1", loadLib: () => ({ Client }), retryBaseMs: 30, retryMaxMs: 60 });
  d.setEnabled(true);
  await new Promise((r) => setTimeout(r, 200));
  d.setEnabled(false);
  const n = logins;
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(logins, n, "no retries after disabling");
  assert.ok(n >= 2 && n <= 8, "attempts: " + n);
});
