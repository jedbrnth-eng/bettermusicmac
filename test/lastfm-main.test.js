const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const KEY_A = "a".repeat(32), SEC_A = "b".repeat(32), KEY_B = "c".repeat(32), SEC_B = "d".repeat(32);
const SHELL_URL = "file:///app/index.html";

// Load src/main/lastfm.js with mocked electron + cross-fetch.
function setup({ fetchImpl = () => json({}), encryption = false, seed } = {}) {
  const handlers = {}, listeners = {};
  const opened = [];
  const electron = {
    ipcMain: { handle: (n, f) => { handlers[n] = f; }, on: (n, f) => { listeners[n] = f; } },
    shell: { openExternal: (u) => opened.push(u) },
    safeStorage: { isEncryptionAvailable: () => encryption, encryptString: (v) => Buffer.from("E" + v), decryptString: (b) => b.toString().slice(1) },
  };
  const origLoad = Module._load;
  Module._load = function (req, ...rest) {
    if (req === "electron") return electron;
    if (req === "cross-fetch") return fetchImpl;
    return origLoad.call(this, req, ...rest);
  };
  const modPath = require.resolve("../src/main/lastfm");
  delete require.cache[modPath];
  let mod;
  try { mod = require(modPath); } finally { Module._load = origLoad; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-lfm-"));
  if (seed) seed(dir);
  const shell = { mainFrame: { url: SHELL_URL } };
  mod.init({ getShellContents: () => shell, userDataDir: dir, shellUrl: SHELL_URL, pollMs: 0 });
  const evt = (url = SHELL_URL) => { const e = { sender: shell, senderFrame: shell.mainFrame }; shell.mainFrame.url = url; return e; };
  return { handlers, listeners, opened, dir, evt };
}
const json = (o) => Promise.resolve({ json: () => Promise.resolve(o) });
const readCfg = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "lastfm.json"), "utf8"));

test("auth race: a stale getSession response after re-saving credentials is discarded", async () => {
  let releaseA;
  const gate = new Promise((r) => { releaseA = r; });
  let tokenCalls = 0;
  const fetchImpl = (url, opts) => {
    const u = String(url) + (opts && opts.body ? "?" + opts.body : "");
    if (u.includes("auth.gettoken")) return json({ token: "tok" + ++tokenCalls });
    if (u.includes("auth.getSession") && u.includes("tokA")) return json({ token: "x" });
    if (u.includes("auth.getSession") && u.includes("tok1")) return gate.then(() => ({ json: () => Promise.resolve({ session: { key: "OLDSESSION", name: "olduser" } }) }));
    return new Promise(() => {}); // B's polling never completes
  };
  const t = setup({ fetchImpl });
  assert.deepEqual(await t.handlers["lastfm:save"](t.evt(), { apiKey: KEY_A, secret: SEC_A }), { ok: true });
  await new Promise((r) => setTimeout(r, 20)); // A's poll is now holding the getSession response
  assert.deepEqual(await t.handlers["lastfm:save"](t.evt(), { apiKey: KEY_B, secret: SEC_B }), { ok: true });
  releaseA();
  await new Promise((r) => setTimeout(r, 20));
  const saved = readCfg(t.dir);
  assert.equal(saved.apiKey, KEY_B);
  assert.equal(saved.username, "", "old account must not be paired with new credentials");
  assert.ok(!JSON.stringify(saved).includes("OLDSESSION"));
  const cfg = await t.handlers["lastfm:get-config"](t.evt());
  assert.equal(cfg.authed, false);
});

test("trusted(): only the exact packaged shell URL is accepted", async () => {
  const t = setup({ fetchImpl: () => json({}) });
  assert.notEqual(await t.handlers["lastfm:get-config"](t.evt(SHELL_URL)), null);
  assert.equal(await t.handlers["lastfm:get-config"](t.evt("file:///tmp/evil.html")), null);
  assert.equal(await t.handlers["lastfm:get-config"](t.evt("file:///app/index.html.evil/x")), null);
  assert.equal(await t.handlers["lastfm:get-config"](t.evt("https://soundcloud.com/")), null);
});

test("trusted(): the shell's own #fragment (settings sidebar links navigate to #lastfm) is still the shell", async () => {
  const t = setup({ fetchImpl: () => json({}) });
  for (const frag of ["#lastfm", "#preferences", "#"]) {
    assert.notEqual(await t.handlers["lastfm:get-config"](t.evt(SHELL_URL + frag)), null, frag);
    const r = await t.handlers["lastfm:save"](t.evt(SHELL_URL + frag), { apiKey: KEY_A, secret: SEC_A });
    assert.notEqual(r.error, "rejected", frag);
  }
  assert.equal(await t.handlers["lastfm:get-config"](t.evt("file:///app/index.html?x=1#lastfm")), null);
});

const mode = (f) => fs.statSync(f).mode & 0o777;

test("credential file: an existing world-readable lastfm.json is tightened to 0600 on startup", () => {
  const t = setup({ seed: (d) => { fs.writeFileSync(path.join(d, "lastfm.json"), JSON.stringify({ apiKey: KEY_A, secret: "raw:" + SEC_A }), { mode: 0o644 }); fs.chmodSync(path.join(d, "lastfm.json"), 0o644); } });
  assert.equal(mode(path.join(t.dir, "lastfm.json")), 0o600);
});
test("credential file: saving keeps mode 0600 even over a pre-existing looser file", async () => {
  const t = setup({ seed: (d) => { fs.writeFileSync(path.join(d, "lastfm.json"), "{}", { mode: 0o666 }); fs.chmodSync(path.join(d, "lastfm.json"), 0o666); } });
  await t.handlers["lastfm:save"](t.evt(), { apiKey: KEY_A, secret: SEC_A });
  assert.equal(mode(path.join(t.dir, "lastfm.json")), 0o600);
  assert.deepEqual(fs.readdirSync(t.dir), ["lastfm.json"], "no stray temp file");
});
test("get-config tells the UI when the OS keychain is unavailable (secret stored unencrypted)", async () => {
  const plain = setup({ encryption: false });
  await plain.handlers["lastfm:save"](plain.evt(), { apiKey: KEY_A, secret: SEC_A });
  const c1 = await plain.handlers["lastfm:get-config"](plain.evt());
  assert.equal(c1.insecureStorage, true);
  const enc = setup({ encryption: true });
  await enc.handlers["lastfm:save"](enc.evt(), { apiKey: KEY_A, secret: SEC_A });
  const c2 = await enc.handlers["lastfm:get-config"](enc.evt());
  assert.equal(c2.insecureStorage, false);
  assert.match(fs.readFileSync(path.join(enc.dir, "lastfm.json"), "utf8"), /enc:/);
  assert.ok(!JSON.stringify(c2).includes(SEC_A));
});
