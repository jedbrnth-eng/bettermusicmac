// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Pure helpers for "Import login from BetterSoundCloud": decrypt a Chromium/Electron macOS cookie value and turn a
// cookie row into an Electron cookies.set() detail. No I/O here (see src/main/bsc-import.js). Nothing here logs.
const crypto = require("node:crypto");

// Chromium on macOS: key = PBKDF2-SHA1(keychain password, "saltysalt", 1003 iterations, 16 bytes),
// value = "v10" + AES-128-CBC(IV = 16 spaces). Cookie DBs of version >= 24 prefix the plaintext with SHA-256(host_key).
const SALT = "saltysalt";
const ITERATIONS = 1003;
const IV = Buffer.alloc(16, " ");
const CHROME_EPOCH_OFFSET_S = 11644473600; // seconds between 1601-01-01 and 1970-01-01

function deriveKey(password) {
  if (typeof password !== "string" || !password) throw new Error("no key");
  return crypto.pbkdf2Sync(password, SALT, ITERATIONS, 16, "sha1");
}

/** Decrypt one encrypted_value. Returns the cookie value string; throws a generic Error (never containing data). */
function decryptValue(encrypted, key, hostKey, dbVersion) {
  const buf = Buffer.from(encrypted || []);
  if (buf.length < 3 || buf.subarray(0, 3).toString("latin1") !== "v10") throw new Error("unsupported cookie encryption");
  let plain;
  try {
    const d = crypto.createDecipheriv("aes-128-cbc", key, IV);
    plain = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
  } catch (_) {
    throw new Error("could not decrypt (wrong key?)");
  }
  if (Number(dbVersion) >= 24) {
    const digest = crypto.createHash("sha256").update(String(hostKey)).digest();
    if (plain.length < 32 || !plain.subarray(0, 32).equals(digest)) throw new Error("could not decrypt (wrong key?)");
    plain = plain.subarray(32);
  }
  return plain.toString("utf8");
}

/** Only SoundCloud's own cookies: soundcloud.com and its subdomains, nothing that merely contains the name. */
function isSoundCloudHost(hostKey) {
  const h = String(hostKey || "").toLowerCase().replace(/^\./, "");
  return h === "soundcloud.com" || h.endsWith(".soundcloud.com");
}

const SAME_SITE = { "-1": "unspecified", 0: "no_restriction", 1: "lax", 2: "strict" };

/** Chromium expires_utc (microseconds since 1601) -> Unix seconds, or undefined for a session cookie. */
function chromeTimeToUnix(expiresUtc, hasExpires) {
  let us;
  try { us = BigInt(expiresUtc); } catch (_) { return undefined; } // sqlite gives a BigInt (value is above 2^53)
  if (!Number(hasExpires) || us <= 0n) return undefined;
  return Number(us / 1000000n) - CHROME_EPOCH_OFFSET_S;
}

/**
 * A cookie row ({host_key, name, path, is_secure, is_httponly, samesite, expires_utc, has_expires}) + its plain value
 * -> the details object for Electron's session.cookies.set(). Returns null for an expired cookie.
 */
function toElectronCookie(row, value, nowS = Date.now() / 1000) {
  const host = String(row.host_key);
  const bare = host.replace(/^\./, "");
  const expirationDate = chromeTimeToUnix(row.expires_utc, row.has_expires);
  if (expirationDate !== undefined && expirationDate <= nowS) return null;
  const c = {
    url: `https://${bare}${row.path && String(row.path).startsWith("/") ? row.path : "/"}`,
    name: String(row.name),
    value,
    path: row.path || "/",
    secure: !!Number(row.is_secure),
    httpOnly: !!Number(row.is_httponly),
    sameSite: SAME_SITE[String(row.samesite)] || "unspecified",
  };
  if (host.startsWith(".")) c.domain = host; // domain cookie; host-only cookies get no domain
  if (expirationDate !== undefined) c.expirationDate = expirationDate;
  return c;
}

module.exports = { deriveKey, decryptValue, isSoundCloudHost, chromeTimeToUnix, toElectronCookie };
