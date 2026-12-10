// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// "Import login from BetterSoundCloud" (runs only when the user picks it from the menu).
//  - reads BetterSoundCloud's own cookie database, read-only, in place (no copy is written anywhere)
//  - gets the decryption key from the macOS keychain item "BetterSoundCloud Safe Storage" via /usr/bin/security
//    (macOS asks the user to allow it); the key stays in memory
//  - copies ONLY soundcloud.com cookies into BetterMusicMac's session
//  - never logs, prints or returns a cookie value or the key: the result is a count and a short status
const path = require("node:path");
const fs = require("node:fs");
const { execFile } = require("node:child_process");
const { deriveKey, decryptValue, isSoundCloudHost, toElectronCookie } = require("../../core/bsc-cookies");

const KEYCHAIN_SERVICE = "BetterSoundCloud Safe Storage";

/** Where BetterSoundCloud keeps its cookies (newer Electron: Network/Cookies; older: Cookies). */
function findCookieDb(appSupportDir) {
  const base = path.join(appSupportDir, "BetterSoundCloud");
  for (const p of [path.join(base, "Network", "Cookies"), path.join(base, "Cookies")]) {
    try { if (fs.statSync(p).isFile()) return p; } catch (_) { /* not there */ }
  }
  return null;
}

/** The keychain password, or null if the user denied access / the item does not exist. Never logged. */
function readKeychainPassword(run = execFile) {
  return new Promise((resolve) => {
    run("/usr/bin/security", ["find-generic-password", "-w", "-s", KEYCHAIN_SERVICE], { timeout: 120000 }, (err, stdout) => {
      if (err) return resolve(null);
      const pw = String(stdout || "").replace(/\n$/, "");
      resolve(pw || null);
    });
  });
}

/** Read the soundcloud.com rows (host_key, name, encrypted_value, ...) and the DB version, read-only. */
function readRows(dbPath, openDb) {
  const db = openDb(dbPath);
  try {
    let version = 0;
    try { const m = db.prepare("SELECT value FROM meta WHERE key = 'version'").get(); version = Number(m && m.value) || 0; } catch (_) { /* old DB */ }
    const stmt = db.prepare(
      "SELECT host_key, name, value, encrypted_value, path, expires_utc, has_expires, is_secure, is_httponly, samesite " +
      "FROM cookies WHERE host_key = 'soundcloud.com' OR host_key = '.soundcloud.com' OR host_key LIKE '%.soundcloud.com'",
    );
    if (stmt.setReadBigInts) stmt.setReadBigInts(true); // expires_utc (microseconds since 1601) is above 2^53
    const rows = stmt.all();
    return { version, rows: rows.filter((r) => isSoundCloudHost(r.host_key)) };
  } finally {
    db.close();
  }
}

function defaultOpenDb(p) {
  const { DatabaseSync } = require("node:sqlite");
  return new DatabaseSync(p, { readOnly: true });
}

/**
 * @param {{appSupportDir:string, cookies:{set:(c:object)=>Promise<void>}, getPassword?:()=>Promise<string|null>,
 *          openDb?:(p:string)=>any, now?:number}} o
 * @returns {Promise<{ok:boolean, imported:number, skipped:number, error?:string}>}
 */
async function importFromBetterSoundCloud(o) {
  const dbPath = findCookieDb(o.appSupportDir);
  if (!dbPath) return { ok: false, imported: 0, skipped: 0, error: "BetterSoundCloud's data was not found on this Mac." };
  let data;
  try {
    data = readRows(dbPath, o.openDb || defaultOpenDb);
  } catch (_) {
    return { ok: false, imported: 0, skipped: 0, error: "Could not read BetterSoundCloud's cookies. Quit BetterSoundCloud and try again." };
  }
  if (!data.rows.length) return { ok: false, imported: 0, skipped: 0, error: "BetterSoundCloud has no SoundCloud login to import. Sign in there first." };
  const needsKey = data.rows.some((r) => r.encrypted_value && r.encrypted_value.length);
  let key = null;
  if (needsKey) {
    const pw = await (o.getPassword || readKeychainPassword)();
    if (!pw) return { ok: false, imported: 0, skipped: 0, error: "Keychain access was not allowed, so nothing was imported." };
    key = deriveKey(pw);
  }
  let imported = 0, skipped = 0, undecryptable = 0;
  for (const row of data.rows) {
    let value;
    try {
      value = row.encrypted_value && row.encrypted_value.length ? decryptValue(row.encrypted_value, key, row.host_key, data.version) : String(row.value || "");
    } catch (_) { undecryptable++; continue; }
    const c = toElectronCookie(row, value, o.now);
    if (!c) { skipped++; continue; }
    try { await o.cookies.set(c); imported++; } catch (_) { skipped++; }
  }
  if (!imported && undecryptable) return { ok: false, imported: 0, skipped, error: "Could not decrypt BetterSoundCloud's cookies." };
  return { ok: imported > 0, imported, skipped: skipped + undecryptable, ...(imported ? {} : { error: "Nothing usable to import (the login may have expired)." }) };
}

module.exports = { importFromBetterSoundCloud, findCookieDb, readKeychainPassword, KEYCHAIN_SERVICE };
