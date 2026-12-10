// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The castlabs Electron package (installed from GitHub) does not download its own binary on
// `npm install`/`npm ci`, so `npm start` fails with "Electron failed to install correctly".
// Fetch it here, once, if it is missing. Never fails the install: print the manual command instead.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const dir = path.join(__dirname, "..", "node_modules", "electron");
const installer = path.join(dir, "install.js");
if (!fs.existsSync(installer)) process.exit(0); // not installed (e.g. production-only install)
if (fs.existsSync(path.join(dir, "path.txt")) && fs.existsSync(path.join(dir, "dist"))) process.exit(0);

const r = spawnSync(process.execPath, [installer], { cwd: dir, stdio: "inherit" });
if (r.status !== 0) console.warn("Could not download the Electron binary. Retry with: node node_modules/electron/install.js");
