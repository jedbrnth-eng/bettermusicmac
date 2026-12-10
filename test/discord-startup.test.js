// Discord presence must come back after a restart: the shell hands the saved setting to the main process at start-up,
// not only when the toggle changes (bug 2026-11-04: enabled in Settings, nothing on Discord after a relaunch).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const UI = fs.readFileSync(path.join(__dirname, "..", "app", "lib", "js", "ui.js"), "utf8");

test("ui.js sends the saved Discord setting at start-up, at top level (not inside a handler)", () => {
  const lines = UI.split("\n");
  const i = lines.findIndex((l) => l === "tunelyApi.setDiscord(settings.discordrpc === true);");
  assert.ok(i !== -1, "top-level start-up call is missing");
  const sync = lines.findIndex((l) => l === "syncsettingsui();");
  assert.ok(sync !== -1 && sync < i, "runs after the settings UI is synced");
});
