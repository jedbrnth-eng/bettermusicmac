// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The shell may ask the main process for the bundled plugin scripts and theme stylesheets it injects
// into the SoundCloud view. Only "plugins/<name>.js" and "themes/<name>.css" inside the app directory.
const fs = require("node:fs");
const path = require("node:path");

const REL = /^(plugins\/[A-Za-z0-9][A-Za-z0-9._-]*\.js|themes\/[A-Za-z0-9][A-Za-z0-9._-]*\.css)$/;

function readAsset(root, rel) {
  if (typeof rel !== "string" || !REL.test(rel) || rel.includes("..")) throw new Error("asset not allowed");
  const base = path.resolve(root);
  const full = path.resolve(base, rel);
  if (path.dirname(path.dirname(full)) !== base) throw new Error("asset not allowed");
  const st = fs.lstatSync(full);
  if (!st.isFile()) throw new Error("asset not allowed"); // lstat: no symlinks
  return fs.readFileSync(full, "utf8");
}

module.exports = { readAsset, REL };
