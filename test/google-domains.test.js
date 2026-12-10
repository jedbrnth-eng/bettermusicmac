// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Google sign-in look-alikes (#55 security review). core/urls.js trusted accounts.google. plus any two letters,
// co.<two letters> or com.<two letters>, so a link to accounts.google.co.ca opened inside BetterMusicMac, which has no address
// bar, looking like Google's sign-in page; 34 such names answer from servers that are not Google's. Now only Google's
// own domains count: Google's list https://www.google.com/supported_domains, fetched once and pinned in
// core/google-domains.json (nothing is fetched at run time). The ad blocker's sign-in exception uses the same set
// (test/blocker-cosmetics.test.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const LOOKALIKES = require("./google-lookalikes");

const FILE = path.join(__dirname, "..", "core", "google-domains.json");
const sha256 = (s) => crypto.createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

test("core/google-domains.json parses: Google's own list with its source and fetch date, line for line as fetched", () => {
  const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
  assert.equal(data.source, "https://www.google.com/supported_domains");
  assert.match(data.fetched, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.ok(!Number.isNaN(Date.parse(data.fetched)), "a real date");
  assert.ok(Array.isArray(data.domains) && data.domains.length >= 150, "Google lists about 190 domains");
  for (const d of data.domains) assert.match(d, /^\.google(?:\.[a-z]{2,3}){1,2}$/, d);
  assert.equal(new Set(data.domains).size, data.domains.length, "no name twice");
  // the body Google served, one name per line: the recorded hash proves nothing was added or dropped by hand
  assert.equal(sha256(data.domains.join("\n") + "\n"), data.sha256);
  for (const d of [".google.com", ".google.co.th", ".google.de", ".google.com.br", ".google.co.uk"]) assert.ok(data.domains.includes(d), d);
  for (const host of LOOKALIKES) assert.ok(!data.domains.includes(host.slice("accounts".length)), host + " is not Google's");
  // it ships inside the app (core/urls.js loads it when the app starts)
  const ignore = require("../forge.config.js").packagerConfig.ignore;
  assert.equal(ignore.some((r) => r.test("/core/google-domains.json")), false);
});

test("isInApp: Google's sign-in hosts on Google's own domains stay in-app (e.g. an accounts.google.co.uk hop)", () => {
  const { isInApp } = require("../core/urls");
  for (const host of ["accounts.google.com", "accounts.google.co.th", "accounts.google.de", "accounts.google.com.br", "accounts.google.co.uk"]) {
    assert.equal(isInApp("https://" + host + "/accounts/SetSID?ssdc=1"), true, host);
  }
});

test("isInApp: accounts.google.<x> off Google's list opens in the browser, not in BetterMusicMac", () => {
  const { isInApp } = require("../core/urls");
  for (const host of ["accounts.google.co.ca", "accounts.google.co.cn", "accounts.google.com.in", "accounts.google.co.my", ...LOOKALIKES]) {
    assert.equal(isInApp("https://" + host + "/accounts/SetSID"), false, host);
  }
  for (const host of ["accounts.google.co.th.evil.example", "accounts.google.evil.com", "accounts.google.com.evil.io",
    "www.google.co.th", "x.accounts.google.co.th", "accounts.google.co.th.", "accounts.google.zz", "accounts.google.co.xx"]) {
    assert.equal(isInApp("https://" + host + "/"), false, host);
  }
  assert.equal(isInApp("http://accounts.google.co.th/"), false, "https only");
});

test("isInApp: the pinned list is the rule: every accounts.google.<domain> on it is in-app", () => {
  const { isInApp } = require("../core/urls");
  const { domains } = JSON.parse(fs.readFileSync(FILE, "utf8"));
  for (const d of domains) assert.equal(isInApp("https://accounts" + d + "/accounts/SetSID"), true, d);
});
