// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The ad and tracker blocker (Ghostery's library), started once per app run.
//
// The library needs two kinds of input that are not in this repository: 14 filter lists, and resources.json, a file
// of JavaScript snippets ("scriptlets" and stand-in scripts) that filter rules can ask it to run inside a page. Left to
// itself the library downloads both from the tip of a moving branch, so whoever can change that branch can run code
// in the signed-in SoundCloud page. A list alone is enough: the text of a rule ends up inside the script.
//
// So nothing is used unless it is byte-for-byte the file this release was built against:
//   - every file is downloaded from ONE fixed commit of ghostery/adblocker on raw.githubusercontent.com (https, no
//     redirects followed), named in core/blocker-pins.json;
//   - the download is read through a size cap (the pinned size) and its SHA-256 is compared with the manifest;
//   - only bytes that pass go to the engine. A file that fails is dropped with one log line.
//   - if resources.json fails, no scriptlet rule and no stand-in script is loaded at all (hiding and blocking stay);
//   - if no list passes, or the machine is offline, there is no blocker this run and the app starts as usual.
// The lists therefore stay as they were at the pinned commit. To move them: `node scripts/pin-blocker.js <commit>`.
//
// The library's page side: its preload runs in every top frame of the session (the SoundCloud view, the sign-in pages
// the view shows, sign-in popups, BetterMusicMac's own shell page) and asks the main process for hiding CSS, scriptlets and
// whether to watch the page's DOM.
// Only the SoundCloud view's own top page on https://(*.)soundcloud.com is answered; the frame is judged from what the
// main process knows (event.senderFrame), never from the URL the page sends along. Everything else gets nothing, the
// same rule #51 applies to BetterMusicMac's own scripts (a sign-in page is left as its owner serves it).
const crypto = require("node:crypto");
const { ElectronBlocker, parseFilters, Config } = require("@ghostery/adblocker-electron");
const { BLOCKER_EXCEPTIONS } = require("../../core/blocker-allow");
const { isSoundCloudPage } = require("../../core/urls");

const SOURCE = "https://raw.githubusercontent.com/ghostery/adblocker/"; // + <commit>/<path>; never a branch name
const MAX_FILE_BYTES = 8 * 1024 * 1024; // the largest list is about 2 MB
const COMMIT_RE = /^[0-9a-f]{40}$/;
const PATH_RE = /^packages\/adblocker\/assets\/[a-z0-9-]+\/[a-z0-9.-]+$/; // no "..", no query, no other host
const SHA_RE = /^[0-9a-f]{64}$/;

const validFile = (f) => !!f && typeof f === "object" && typeof f.path === "string" && PATH_RE.test(f.path)
  && Number.isInteger(f.bytes) && f.bytes > 0 && f.bytes <= MAX_FILE_BYTES && typeof f.sha256 === "string" && SHA_RE.test(f.sha256);

// Returns a reason when the manifest could make the app ask for anything but a file of that one commit.
function pinsProblem(pins) {
  if (!pins || typeof pins !== "object") return "no manifest";
  if (typeof pins.commit !== "string" || !COMMIT_RE.test(pins.commit)) return "commit is not a full commit id";
  if (!validFile(pins.resources)) return "bad resources entry";
  if (!Array.isArray(pins.lists) || pins.lists.length === 0 || !pins.lists.every(validFile)) return "bad list entry";
  return null;
}

const urlFor = (pins, file) => SOURCE + pins.commit + "/" + file.path;

class Refused extends Error {} // an answer that will not get better by asking again

// Reads a response body, giving up as soon as it is longer than `max` bytes. The response's own "read it all as
// text" helper is never used: it has no cap.
async function readCapped(res, max) {
  const declared = res.headers && typeof res.headers.get === "function" ? Number(res.headers.get("content-length")) : NaN;
  if (declared > max) throw new Refused("declared " + declared + " bytes, larger than the " + max + " expected");
  const body = res.body;
  if (!body || typeof body[Symbol.asyncIterator] !== "function") throw new Refused("no readable body");
  const chunks = [];
  let size = 0;
  for await (const chunk of body) { // leaving the loop early closes the stream
    const buf = Buffer.from(chunk);
    size += buf.length;
    if (size > max) throw new Refused("larger than the " + max + " bytes expected");
    chunks.push(buf);
  }
  return Buffer.concat(chunks, size);
}

// One download attempt: the file's bytes, or a thrown reason.
async function download(fetch, url, max, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { redirect: "error", signal: ctl.signal });
    if (!res || res.status !== 200) throw new Error("HTTP " + (res && res.status));
    if (res.redirected || (res.url && res.url !== url)) throw new Refused("answered from another address");
    return await readCapped(res, max);
  } finally {
    clearTimeout(timer);
    ctl.abort(); // frees the connection when we stopped reading early
  }
}

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// The ONLY way file contents enter this module: returns the text of a pinned file, or null (with one log line).
async function fetchPinned(file, o) {
  const url = urlFor(o.pins, file);
  let reason = "";
  for (let attempt = 0; attempt <= o.retries; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, o.retryDelayMs));
    try {
      const buf = await download(o.fetch, url, file.bytes, o.timeoutMs);
      if (buf.length !== file.bytes) throw new Refused("got " + buf.length + " bytes, expected " + file.bytes);
      if (sha256(buf) !== file.sha256) throw new Refused("SHA-256 does not match the manifest");
      return buf.toString("utf8");
    } catch (e) {
      reason = String((e && e.message) || e).slice(0, 160);
      if (e instanceof Refused) break;
    }
  }
  o.dropped.push({ path: file.path, reason });
  o.log("adblocker: dropped " + file.path + ": " + reason);
  return null;
}

/** May this hiding-CSS / scriptlet / DOM-watch request be answered? Only for the SoundCloud view's top frame on
 *  SoundCloud: the frame that asks must be the view's CURRENT top frame, as src/main/ipc.js checks the shell. A
 *  SoundCloud frame the view has just left for a sign-in page can still ask; answering it reached the view's guard,
 *  which refuses, and the library (which does not catch) left unhandled rejections in main. */
function cosmeticsAllowed(event) {
  try {
    const wc = event && event.sender, frame = event && event.senderFrame;
    if (!wc || typeof wc.getType !== "function" || wc.getType() !== "webview") return false; // shell, popups
    if (!frame || frame !== wc.mainFrame) return false; // a frame inside the page, one that is gone, or one the view left
    return isSoundCloudPage(frame.url) && isSoundCloudPage(wc.getURL());
  } catch (_) {
    return false; // a frame disposed while we asked
  }
}

// The library looks its handlers up on the engine for every request (BlockingContext), so this wraps every answer.
// Its preload also asks whether to watch the page's DOM (a MutationObserver that keeps sending the page's class names
// and ids to main): same rule, so no observer runs on a sign-in page, a sign-in popup or BetterMusicMac's own window.
function gateCosmetics(engine) {
  const answer = engine.onInjectCosmeticFilters;
  engine.onInjectCosmeticFilters = async (event, _claimedUrl, msg) => {
    if (!cosmeticsAllowed(event)) return undefined;
    return answer(event, event.senderFrame.url, msg);
  };
  const observe = engine.onIsMutationObserverEnabled;
  engine.onIsMutationObserverEnabled = async (event) => (cosmeticsAllowed(event) ? observe(event) : false);
  return engine;
}

function buildEngine(listText, resources, exceptions) {
  let engine;
  if (resources !== null) {
    engine = ElectronBlocker.parse(listText); // library defaults, as before
    engine.updateResources(resources.text, resources.sha256);
  } else {
    // No verified JavaScript: drop every rule that injects a script. With no resources loaded the library also has
    // no scriptlet bodies, and answers redirect rules with an empty stand-in.
    const config = new Config();
    const parsed = parseFilters(listText, config);
    engine = new ElectronBlocker({
      networkFilters: parsed.networkFilters,
      cosmeticFilters: parsed.cosmeticFilters.filter((f) => !f.isScriptInject()),
      preprocessors: parsed.preprocessors,
      config,
    });
  }
  engine.updateFromDiff({ added: exceptions }); // core/blocker-allow.js: SoundCloud and the sign-in pages
  return gateCosmetics(engine);
}

async function run({ fetch, session, pins, log = console.warn, retries = 2, retryDelayMs = 500, timeoutMs = 60000 } = {}) {
  const status = { enabled: false, engine: null, commit: null, lists: [], scriptlets: false, dropped: [] };
  try {
    if (pins === undefined) pins = require("../../core/blocker-pins.json");
    if (fetch === undefined) fetch = require("cross-fetch");
    const problem = pinsProblem(pins);
    if (problem) throw new Error("manifest refused (" + problem + ")");
    status.commit = pins.commit;
    const o = { fetch, pins, log, retries, retryDelayMs, timeoutMs, dropped: status.dropped };
    const [resourcesText, ...texts] = await Promise.all([pins.resources, ...pins.lists].map((f) => fetchPinned(f, o)));
    const verified = pins.lists.map((f, i) => ({ path: f.path, text: texts[i] })).filter((l) => l.text !== null);
    if (verified.length === 0) throw new Error("no filter list passed its check");
    const resources = resourcesText === null ? null : { text: resourcesText, sha256: pins.resources.sha256 };
    const engine = buildEngine(verified.map((l) => l.text).join("\n"), resources, BLOCKER_EXCEPTIONS);
    engine.enableBlockingInSession(session);
    Object.assign(status, { enabled: true, engine, lists: verified.map((l) => l.path), scriptlets: resources !== null });
  } catch (e) {
    log("adblocker unavailable: " + String((e && e.message) || e));
  }
  return status;
}

// A starter runs at most once: later calls (the shell page reloading, for one) get the first run's result, so the
// lists are not downloaded again and the library's preload script and IPC handlers are registered a single time.
function createStarter() {
  let started = null;
  return function startBlocker(options) {
    if (started === null) started = run(options);
    return started;
  };
}

module.exports = { startBlocker: createStarter(), createStarter, urlFor, pinsProblem, readCapped, cosmeticsAllowed, MAX_FILE_BYTES };
