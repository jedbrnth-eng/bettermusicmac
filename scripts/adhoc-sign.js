// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Ad-hoc sign the packaged macOS app.
// Why: Electron ships with an ad-hoc signature. Packaging then renames the app and rewrites Info.plist, and the fuses
// plugin edits the framework binary, so the bundle's seal no longer matches ("invalid Info.plist (plist or signature
// have been modified)"). A downloaded copy with a broken seal is reported by macOS as damaged instead of getting the
// normal "Open Anyway" choice. Re-sealing with the ad-hoc identity ("-") needs no Apple account and no certificate.
// This is NOT a Developer ID signature and NOT notarisation: Gatekeeper still warns on first launch (see README).
const { execFileSync } = require("node:child_process");

/**
 * @param {string} appPath  path to BetterMusicMac.app
 * @param {{platform?: string, run?: (cmd: string, args: string[]) => void}} [o]
 * @returns {boolean} true when the bundle was signed and verified; false when not on macOS
 */
function adhocSign(appPath, { platform = process.platform, run = (cmd, args) => { execFileSync(cmd, args, { stdio: "inherit" }); } } = {}) {
  if (platform !== "darwin") return false;
  run("codesign", ["--force", "--deep", "--sign", "-", appPath]);
  run("codesign", ["--verify", "--deep", "--strict", appPath]); // throws if the seal is still broken
  return true;
}

module.exports = { adhocSign };

if (require.main === module) {
  const target = process.argv[2];
  if (!target) { console.error("usage: node scripts/adhoc-sign.js path/to/BetterMusicMac.app"); process.exit(2); }
  console.log(adhocSign(target) ? "ad-hoc signed: " + target : "not macOS: nothing to sign");
}
