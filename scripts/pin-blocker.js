#!/usr/bin/env node
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Writes core/blocker-pins.json: the commit of ghostery/adblocker the ad blocker's inputs come from, and the path,
// size and SHA-256 of each file (the 14 filter lists and resources.json). The app downloads these files at start and
// uses a file only if it matches this manifest (src/main/blocker.js). The files themselves are never added to this
// repository: they keep their own licences (copyleft ones among them), which are not this project's.
//
//   node scripts/pin-blocker.js <40-character commit id>   download that commit's files and write the manifest
//   node scripts/pin-blocker.js --check                    download again and compare with the committed manifest
//
// How to move the lists forward (they change only when this is done and a new version of the app ships):
//   1. Pick a commit of https://github.com/ghostery/adblocker, best the one tagged for the installed
//      @ghostery/adblocker version or a later one on its main branch. Use the full id, never a branch name.
//   2. node scripts/pin-blocker.js <commit>
//   3. Look at the diff of core/blocker-pins.json, run `npm test`, start the app once and play a track.
//   4. Commit core/blocker-pins.json.
// Both modes need the network, so neither runs in `npm test`.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const OUT = path.join(__dirname, "..", "core", "blocker-pins.json");
const RESOURCES_PATH = "packages/adblocker/assets/ublock-origin/resources.json";
const BRANCH_PREFIX = "https://raw.githubusercontent.com/ghostery/adblocker/master/";

// The lists the library would load by itself ("ads and tracking"), as paths inside its repository.
function listPaths() {
  const { adsAndTrackingLists } = require("@ghostery/adblocker");
  return adsAndTrackingLists.map((u) => {
    if (!u.startsWith(BRANCH_PREFIX)) throw new Error("unexpected list address in @ghostery/adblocker: " + u);
    return u.slice(BRANCH_PREFIX.length);
  });
}

async function get(fetch, url, max) {
  const { readCapped } = require("../src/main/blocker");
  const res = await fetch(url, { redirect: "error" });
  if (res.status !== 200) throw new Error("HTTP " + res.status + " for " + url);
  return readCapped(res, max);
}

async function buildPins(commit, fetch = globalThis.fetch) {
  const { urlFor, pinsProblem, MAX_FILE_BYTES } = require("../src/main/blocker");
  if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error("give the full 40-character commit id, not a branch or tag");
  const entry = async (p) => {
    const buf = await get(fetch, urlFor({ commit }, { path: p }), MAX_FILE_BYTES);
    return { path: p, bytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
  };
  const [resources, ...lists] = await Promise.all([RESOURCES_PATH, ...listPaths()].map(entry));
  const pins = { commit, resources, lists };
  const problem = pinsProblem(pins);
  if (problem) throw new Error("the app would refuse this manifest: " + problem);
  return pins;
}

// Returns one line per file that no longer matches the manifest (empty when all match).
async function checkPins(pins, fetch = globalThis.fetch) {
  const { urlFor, pinsProblem } = require("../src/main/blocker");
  const problem = pinsProblem(pins);
  if (problem) return ["manifest: " + problem];
  const bad = [];
  await Promise.all([pins.resources, ...pins.lists].map(async (f) => {
    try {
      const buf = await get(fetch, urlFor(pins, f), f.bytes);
      const sum = crypto.createHash("sha256").update(buf).digest("hex");
      if (buf.length !== f.bytes || sum !== f.sha256) bad.push(f.path + ": got " + buf.length + " bytes, sha256 " + sum);
    } catch (e) { bad.push(f.path + ": " + e.message); }
  }));
  return bad.sort();
}

async function main(argv) {
  const arg = argv[0];
  if (arg === "--check") {
    const pins = JSON.parse(fs.readFileSync(OUT, "utf8"));
    const bad = await checkPins(pins);
    for (const line of bad) console.error("MISMATCH " + line);
    console.log(bad.length ? bad.length + " file(s) do not match core/blocker-pins.json" : "all " + (pins.lists.length + 1) + " files match core/blocker-pins.json at " + pins.commit);
    return bad.length ? 1 : 0;
  }
  if (!arg) { console.error("usage: node scripts/pin-blocker.js <commit> | --check"); return 2; }
  const pins = await buildPins(arg);
  fs.writeFileSync(OUT, JSON.stringify(pins, null, 2) + "\n");
  const total = pins.lists.reduce((n, f) => n + f.bytes, pins.resources.bytes);
  console.log("wrote core/blocker-pins.json: " + (pins.lists.length + 1) + " files, " + total + " bytes, commit " + pins.commit);
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(1); });

module.exports = { buildPins, checkPins, listPaths };
