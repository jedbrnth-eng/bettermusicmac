// "Import login from BetterSoundCloud": tested against a SYNTHETIC cookie DB and a synthetic keychain password
// (never the real BetterSoundCloud profile or keychain).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { deriveKey, decryptValue, isSoundCloudHost, toElectronCookie, chromeTimeToUnix } = require("../core/bsc-cookies");
const { importFromBetterSoundCloud, readKeychainPassword, KEYCHAIN_SERVICE } = require("../src/main/bsc-import");

const PW = "synthetic-test-password";
const toChrome = (unixS) => (BigInt(unixS) + 11644473600n) * 1000000n; // > 2^53, like real Chromium values
function encrypt(value, host, version, pw = PW) {
  let plain = Buffer.from(value, "utf8");
  if (version >= 24) plain = Buffer.concat([crypto.createHash("sha256").update(host).digest(), plain]);
  const c = crypto.createCipheriv("aes-128-cbc", deriveKey(pw), Buffer.alloc(16, " "));
  return Buffer.concat([Buffer.from("v10"), c.update(plain), c.final()]);
}

function makeProfile(version, rows) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-bsc-"));
  fs.mkdirSync(path.join(dir, "BetterSoundCloud"));
  const db = new DatabaseSync(path.join(dir, "BetterSoundCloud", "Cookies"));
  db.exec("CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT); CREATE TABLE cookies(host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, has_expires INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER)");
  db.prepare("INSERT INTO meta VALUES ('version', ?)").run(String(version));
  const ins = db.prepare("INSERT INTO cookies VALUES (?,?,?,?,?,?,?,?,?,?)");
  for (const r of rows) ins.run(r.host, r.name, "", encrypt(r.value, r.host, version, r.pw), r.path || "/", r.exp ? toChrome(r.exp) : 0, r.exp ? 1 : 0, 1, r.httpOnly ? 1 : 0, r.samesite ?? -1);
  db.close();
  return dir;
}

const FUTURE = Math.floor(Date.now() / 1000) + 86400 * 30;
const ROWS = [
  { host: ".soundcloud.com", name: "oauth_token", value: "SYNTH-TOKEN-1", exp: FUTURE, httpOnly: true, samesite: 1 },
  { host: "secure.soundcloud.com", name: "sc_session", value: "SYNTH-2" },
  { host: ".soundcloud.com", name: "old", value: "SYNTH-EXPIRED", exp: Math.floor(Date.now() / 1000) - 60 },
  { host: ".google.com", name: "SID", value: "SYNTH-GOOGLE", exp: FUTURE },
  { host: "evilsoundcloud.com", name: "x", value: "SYNTH-EVIL1", exp: FUTURE },
  { host: ".soundcloud.com.evil.io", name: "y", value: "SYNTH-EVIL2", exp: FUTURE },
];

function capture() {
  const set = [];
  return { set, cookies: { set: async (c) => { set.push(c); } } };
}

// Every console method is spied on: no cookie value or key may ever be printed.
function spyConsole() {
  const out = [];
  const orig = {};
  for (const m of ["log", "warn", "error", "info", "debug"]) { orig[m] = console[m]; console[m] = (...a) => out.push(a.join(" ")); }
  return { out, restore: () => Object.assign(console, orig) };
}

for (const version of [23, 24]) {
  test(`BSC import (DB v${version}): only live soundcloud.com cookies, decrypted, nothing printed`, async () => {
    const dir = makeProfile(version, ROWS);
    const spy = spyConsole();
    try {
      const { set, cookies } = capture();
      let asked = 0;
      const r = await importFromBetterSoundCloud({ appSupportDir: dir, cookies, getPassword: async () => { asked++; return PW; } });
      assert.equal(asked, 1);
      assert.deepEqual({ ok: r.ok, imported: r.imported, skipped: r.skipped }, { ok: true, imported: 2, skipped: 1 });
      assert.deepEqual(set.map((c) => c.name).sort(), ["oauth_token", "sc_session"]);
      const tok = set.find((c) => c.name === "oauth_token");
      assert.equal(tok.value, "SYNTH-TOKEN-1");
      assert.equal(tok.domain, ".soundcloud.com");
      assert.equal(tok.url, "https://soundcloud.com/");
      assert.equal(tok.httpOnly, true);
      assert.equal(tok.secure, true);
      assert.equal(tok.sameSite, "lax");
      assert.equal(tok.expirationDate, FUTURE);
      const sess = set.find((c) => c.name === "sc_session");
      assert.equal(sess.domain, undefined, "host-only cookie stays host-only");
      assert.equal(sess.url, "https://secure.soundcloud.com/");
      assert.equal(sess.expirationDate, undefined);
      // the result object carries no values
      assert.doesNotMatch(JSON.stringify(r), /SYNTH|synthetic/);
    } finally {
      spy.restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.deepEqual(spy.out, [], "import printed something");
  });
}

test("BSC import: wrong keychain password imports nothing and leaks nothing", async () => {
  const dir = makeProfile(24, ROWS);
  try {
    const { set, cookies } = capture();
    const r = await importFromBetterSoundCloud({ appSupportDir: dir, cookies, getPassword: async () => "wrong" });
    assert.equal(r.ok, false);
    assert.equal(set.length, 0);
    assert.match(r.error, /decrypt/);
    assert.doesNotMatch(JSON.stringify(r), /SYNTH|synthetic|wrong/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("BSC import: keychain denied, no profile, or no SoundCloud cookies -> clear message, nothing set", async () => {
  const dir = makeProfile(24, ROWS);
  const empty = makeProfile(24, [ROWS[3]]);
  const none = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-bsc-none-"));
  try {
    for (const [d, pw, re] of [[dir, null, /Keychain/], [none, PW, /not found/], [empty, PW, /no SoundCloud login/]]) {
      const { set, cookies } = capture();
      let asked = 0;
      const r = await importFromBetterSoundCloud({ appSupportDir: d, cookies, getPassword: async () => { asked++; return pw; } });
      assert.equal(r.ok, false); assert.match(r.error, re); assert.equal(set.length, 0);
      if (d !== dir) assert.equal(asked, 0, "keychain must not be touched when there is nothing to import");
    }
  } finally { for (const d of [dir, empty, none]) fs.rmSync(d, { recursive: true, force: true }); }
});

test("BSC import opens the cookie DB read-only and writes nothing next to it", async () => {
  const dir = makeProfile(24, ROWS);
  const db = path.join(dir, "BetterSoundCloud", "Cookies");
  try {
    const before = { list: fs.readdirSync(path.dirname(db)).sort(), hash: crypto.createHash("sha256").update(fs.readFileSync(db)).digest("hex") };
    const { cookies } = capture();
    await importFromBetterSoundCloud({ appSupportDir: dir, cookies, getPassword: async () => PW });
    assert.deepEqual(fs.readdirSync(path.dirname(db)).sort(), before.list);
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(db)).digest("hex"), before.hash);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("keychain read: /usr/bin/security with fixed args, no shell, trailing newline stripped, errors -> null", async () => {
  let call;
  const ok = await readKeychainPassword((file, args, opts, cb) => { call = { file, args, opts }; cb(null, "pw\n"); });
  assert.equal(ok, "pw");
  assert.equal(call.file, "/usr/bin/security");
  assert.deepEqual(call.args, ["find-generic-password", "-w", "-s", KEYCHAIN_SERVICE]);
  assert.equal(KEYCHAIN_SERVICE, "BetterSoundCloud Safe Storage");
  assert.equal(call.opts.shell, undefined);
  assert.equal(await readKeychainPassword((f, a, o, cb) => cb(new Error("User canceled"))), null);
});

test("bsc-cookies helpers", () => {
  for (const h of ["soundcloud.com", ".soundcloud.com", "secure.soundcloud.com", "api-auth.soundcloud.com"]) assert.ok(isSoundCloudHost(h), h);
  for (const h of ["evilsoundcloud.com", ".soundcloud.com.evil.io", "google.com", "", "soundcloud.co"]) assert.ok(!isSoundCloudHost(h), h);
  assert.equal(chromeTimeToUnix(toChrome(1700000000), 1), 1700000000);
  assert.equal(chromeTimeToUnix("0", 0), undefined);
  assert.throws(() => decryptValue(Buffer.from("v11xxxx"), deriveKey(PW), "x", 24), /unsupported/);
  assert.equal(toElectronCookie({ host_key: ".soundcloud.com", name: "a", path: "/", expires_utc: toChrome(100), has_expires: 1 }, "v"), null);
  assert.throws(() => deriveKey(""), /no key/);
});
