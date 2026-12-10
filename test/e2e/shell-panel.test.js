// End-to-end: launch the real app with a throwaway profile and drive the shell's Downloads panel, sleep timer label,
// command palette and library scan (test/e2e/shell-harness.cjs). Opens a BetterMusicMac window for ~20 s. Run: npm run test:e2e
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron");
const HARNESS = path.join(__dirname, "shell-harness.cjs");

let result = null;
function run() {
  if (result) return result;
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-shell-"));
  try {
    const out = path.join(profile, "result.json");
    const r = spawnSync(electron, [HARNESS, `--user-data-dir=${profile}`], {
      env: { ...process.env, E2E_PROFILE: profile, E2E_OUT: out }, timeout: 90000, encoding: "utf8",
    });
    assert.ok(fs.existsSync(out), `harness wrote no result (status ${r.status}, signal ${r.signal})\n${(r.stderr || "").slice(-1500)}`);
    result = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(result.error, undefined, result.error);
    return result;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

test("sleep timer set from the menu before the panel opened: label shows it, counts down, turns off on expiry", { timeout: 120000 }, () => {
  const r = run();
  assert.match(r.sleepLabel1 || "", /^Sleep timer: 1[45]:\d\d left$/, "label after menu set: " + r.sleepLabel1);
  assert.notEqual(r.sleepLabel2, r.sleepLabel1, "label does not count down");
  assert.equal(r.sleepLabelAfterExpire, "Sleep timer: off");
});

test("page DlAdd: says Queued only when something was queued, otherwise the reason", { timeout: 120000 }, () => {
  const r = run();
  assert.deepEqual(r.dladdFirstToasts, ["Queued https://soundcloud.com/e2e-artist/e2e-track"]);
  for (const t of r.dladdRefusedToasts) assert.doesNotMatch(t, /^Queued/, "claimed Queued for a refused DlAdd: " + t);
  assert.ok(r.dladdRefusedToasts.includes("Could not queue: not a SoundCloud track or set URL"), JSON.stringify(r.dladdRefusedToasts));
});

test("Command Palette is a CmdOrCtrl+K menu item that opens the palette once", { timeout: 120000 }, () => {
  const r = run();
  assert.equal(r.paletteAccelerator, "CmdOrCtrl+K");
  assert.equal(r.paletteOpenedByMenu, true, "menu item did not open the palette while the webview had focus");
  assert.equal(r.paletteOpenAfterBoth, true, "document keydown + menu accelerator toggled twice");
});

test("queue rows update in place; no dead Remove on a downloading row", { timeout: 120000 }, () => {
  const r = run();
  assert.equal(r.rows.rowCount, 2);
  assert.equal(r.rows.sameRow, true, "row was torn down and rebuilt");
  assert.equal(r.rows.width, "60%");
  assert.ok(!r.rows.downloadingButtons.includes("Remove"), "Remove shown on a downloading row");
  assert.ok(r.rows.queuedButtons.includes("Remove"), "queued rows keep Remove");
  assert.ok(r.rows.downloadingButtons.includes("Cancel"), "downloading rows offer Cancel");
});

test("overlapping panel refreshes coalesce (one dl:list in flight)", { timeout: 120000 }, () => {
  const r = run();
  assert.ok(r.dlListCalls >= 1 && r.dlListCalls <= 3, "dl:list calls for 5 overlapping refreshes: " + r.dlListCalls);
});

test("library scan caps at 400 files", { timeout: 120000 }, () => {
  const r = run();
  assert.equal(r.libraryCount, 400);
});
