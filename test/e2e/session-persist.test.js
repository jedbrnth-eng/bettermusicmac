// End-to-end: launch the real app twice with a throwaway profile. The login cookie jar of the SoundCloud view must
// survive a relaunch, sign-in popups must share it, and the view must present a plain Chrome UA.
// Opens a BetterMusicMac window for a few seconds per phase. Run: npm run test:e2e
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron"); // path to the binary when required from Node
const HARNESS = path.join(__dirname, "harness.cjs");

function phase(profile, name, nonce) {
  const out = path.join(profile, `result-${name}.json`);
  const r = spawnSync(electron, [HARNESS, `--user-data-dir=${profile}`], {
    env: { ...process.env, E2E_PROFILE: profile, E2E_PHASE: name, E2E_OUT: out, E2E_NONCE: nonce },
    timeout: 60000, encoding: "utf8",
  });
  assert.ok(fs.existsSync(out), `phase ${name} wrote no result (status ${r.status}, signal ${r.signal})\n${(r.stderr || "").slice(-1500)}`);
  return JSON.parse(fs.readFileSync(out, "utf8"));
}

test("login cookie jar survives a relaunch; popups share it; Chrome UA in the view, honest UA in sign-in popups", { timeout: 150000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-"));
  try {
    const nonce = String(Date.now());
    const w = phase(profile, "write", nonce);
    assert.equal(w.error, undefined);
    assert.equal(w.guestUsesDefaultSession, true);
    assert.equal(w.persistent, true);
    assert.ok(w.storagePath && w.storagePath.startsWith(profile), w.storagePath);
    assert.equal(w.popupOpened, true, "SoundCloud view could not open a blank sign-in popup");
    assert.equal(w.popupSharesSession, true);
    assert.equal(w.popupNode, "undefined,undefined");
    assert.match(w.guestUA, /Chrome\/\d+\.0\.0\.0 Safari\/537\.36$/);
    assert.doesNotMatch(w.guestUA, /Electron|tunely/i);
    // Sign-in popups keep Electron's honest UA in the header AND in JS. A popup claiming to be Chrome is what Google
    // answers with "Couldn't sign you in: This browser or app may not be secure" (probe, 2026-10-29).
    assert.match(w.popupHeaderUA || "", / Electron\/\d+/, "popup navigation header UA");
    assert.match(w.popupUA || "", / Electron\/\d+/, "popup navigator.userAgent");
    assert.deepEqual(w.popupPrefs, { sandbox: true, contextIsolation: true, nodeIntegration: false });
    const r = phase(profile, "read", nonce);
    assert.equal(r.cookieValue, "dummy-" + nonce, "cookie did not survive the relaunch");
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
