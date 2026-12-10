const test = require("node:test");
const assert = require("node:assert/strict");
const { createIpc } = require("../src/main/ipc");
const { registerDownloadIpc } = require("../src/main/download-ipc");

// The Downloader used to end with "Saved to /Users/<you>/Library/Application Support/Tunely/Downloads/<file>": a raw
// path inside a folder Finder hides, with no way to open it, and no progress for long (HLS) tracks.

const SHELL = "file:///app/index.html";
function setup({ download, exists = () => true } = {}) {
  const on = {}, handle = {};
  const ipcMain = { on: (c, f) => { on[c] = f; }, handle: (c, f) => { handle[c] = f; } };
  const frame = { url: SHELL };
  const shell = { mainFrame: frame, isDestroyed: () => false };
  const shellIpc = createIpc({ ipcMain, getShell: () => shell, shellUrl: SHELL });
  const sent = [], revealed = [];
  registerDownloadIpc({
    shellIpc,
    downloader: { download },
    getDir: () => "/data/BetterMusicMac/Downloads",
    send: (ch, msg) => sent.push([ch, msg]),
    showItemInFolder: (p) => revealed.push(p),
    exists,
    mkdir: () => {},
  });
  const fromShell = { sender: shell, senderFrame: frame };
  const fromPage = { sender: {}, senderFrame: { url: "https://soundcloud.com/" } };
  return { on, handle, sent, revealed, fromShell, fromPage };
}

test("a finished download answers with the file name, not a raw absolute path, and can be shown in Finder", async () => {
  const t = setup({ download: async (_u, dir, onProgress) => { onProgress({ stage: "resolved", title: "Glitch" }); return { target: dir + "/Glitch.mp3", title: "Glitch" }; } });
  const r = await t.handle["download:start"](t.fromShell, "https://soundcloud.com/a/b");
  assert.deepEqual(r, { ok: true, name: "Glitch.mp3", title: "Glitch", quality: null });
  t.on["download:reveal"](t.fromShell);
  assert.deepEqual(t.revealed, ["/data/BetterMusicMac/Downloads/Glitch.mp3"]);
});

test("reveal only ever shows the last file this app downloaded; nothing before a download or if it was deleted", async () => {
  let present = true;
  const t = setup({ download: async (_u, dir) => ({ target: dir + "/x.m4a", title: "x" }), exists: () => present });
  t.on["download:reveal"](t.fromShell, "/etc/passwd"); // arguments are ignored
  assert.deepEqual(t.revealed, []);
  await t.handle["download:start"](t.fromShell, "https://soundcloud.com/a/b");
  present = false;
  t.on["download:reveal"](t.fromShell);
  assert.deepEqual(t.revealed, []);
  present = true;
  t.on["download:reveal"](t.fromShell, "/etc/passwd");
  assert.deepEqual(t.revealed, ["/data/BetterMusicMac/Downloads/x.m4a"]);
});

test("the SoundCloud page cannot start a download or reveal a file", async () => {
  let calls = 0;
  const t = setup({ download: async (_u, dir) => { calls++; return { target: dir + "/x.mp3", title: "x" }; } });
  assert.deepEqual(await t.handle["download:start"](t.fromPage, "https://soundcloud.com/a/b"), { ok: false, error: "rejected" });
  await t.handle["download:start"](t.fromShell, "https://soundcloud.com/a/b");
  t.on["download:reveal"](t.fromPage);
  assert.equal(calls, 1);
  assert.deepEqual(t.revealed, []);
});

test("progress: 'Downloading <title>' then a percentage for segmented streams", async () => {
  const t = setup({ download: async (_u, dir, p) => {
    p({ stage: "resolved", title: "Mix" });
    for (let i = 1; i <= 4; i++) p({ stage: "segment", done: i, total: 4 });
    return { target: dir + "/Mix.m4a", title: "Mix" };
  } });
  await t.handle["download:start"](t.fromShell, "https://soundcloud.com/a/b");
  assert.deepEqual(t.sent.map((s) => s[1]), ["Downloading Mix...", "Downloading Mix: 25%", "Downloading Mix: 50%", "Downloading Mix: 75%", "Downloading Mix: 100%"]);
  assert.ok(t.sent.every((s) => s[0] === "download:status"));
});

test("one download at a time; bad input and failures come back as plain messages", async () => {
  let release;
  const t = setup({ download: () => new Promise((res) => { release = () => res({ target: "/d/a.mp3", title: "a" }); }) });
  const first = t.handle["download:start"](t.fromShell, "https://soundcloud.com/a/b");
  assert.deepEqual(await t.handle["download:start"](t.fromShell, "https://soundcloud.com/a/c"), { ok: false, error: "A download is already running" });
  release();
  assert.equal((await first).ok, true);
  assert.deepEqual(await t.handle["download:start"](t.fromShell, 42), { ok: false, error: "Enter a SoundCloud track URL" });
  const bad = setup({ download: async () => { throw new Error("Could not reach SoundCloud (are you offline?)"); } });
  assert.deepEqual(await bad.handle["download:start"](bad.fromShell, "https://soundcloud.com/a/b"), { ok: false, error: "Could not reach SoundCloud (are you offline?)" });
});
