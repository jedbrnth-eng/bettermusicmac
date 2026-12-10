// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Presets taken out of the built-in Rave set after an owner review on a real screen. They must not come back
// through the curated list or the generated vendor bundle.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DROPPED = ["martin - fruit machine"]; // reads as a still image on a TV (owner review, 2026-11-23)

test("presets dropped on owner review are not in the curated list or the vendor bundle", () => {
  const { MILK_PRESETS } = require("../core/rave-presets");
  const vendor = fs.readFileSync(path.join(__dirname, "..", "plugins", "rave-vendor.js"), "utf8");
  for (const id of DROPPED) {
    assert.ok(!MILK_PRESETS.includes(id), "curated list still has: " + id);
    assert.ok(!vendor.includes(JSON.stringify(id)), "vendor bundle still ships: " + id);
  }
});
