// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Downloader preferences (main process): where files go and how they are named. Stored as JSON next to the
// other app data (userData/dl-prefs.json), like lastfm.json. Pure functions with fs injected, so tests need no
// Electron. The folder can only be changed to a preset or to a folder the user picked in the native dialog;
// either way it is validated here before it is saved or used.

const path = require("node:path");
const { validateTemplate, DEFAULT_TEMPLATE } = require("../filename");

const VERSION = 1;
const DEFAULTS = Object.freeze({ version: VERSION, dir: null, template: DEFAULT_TEMPLATE, setFolders: true });
// System locations nobody wants their music in (and that a confused click must not fill).
const FORBIDDEN = ["/", "/System", "/bin", "/sbin", "/usr", "/etc", "/dev", "/private", "/var", "/Library", "/Applications", "/Volumes", "/Users", "/tmp", "/opt", "/cores"];
// ...and whole trees that belong to the OS.
const SYSTEM_TREES = ["/System", "/bin", "/sbin", "/usr", "/etc", "/dev", "/Library", "/Applications"];

function load(fs, file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return { ...DEFAULTS };
    const t = validateTemplate(raw.template);
    return {
      version: VERSION,
      dir: typeof raw.dir === "string" && path.isAbsolute(raw.dir) && raw.dir.length < 1024 ? raw.dir : null,
      template: t.ok ? t.value : DEFAULT_TEMPLATE,
      setFolders: raw.setFolders !== false,
    };
  } catch (_) { return { ...DEFAULTS }; } // missing or corrupt: defaults
}

function save(fs, file, prefs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ version: VERSION, dir: prefs.dir || null, template: prefs.template, setFolders: prefs.setFolders !== false }));
  fs.renameSync(tmp, file);
}

/**
 * Is `p` a usable download folder? It must be absolute, not a system location or a bare home/volume root, a real
 * directory (not a symlink), and writable. `create: true` makes a missing folder (and parents) first: only used for
 * the ~/Music/Tunely preset. -> { ok:true, dir } | { ok:false, error }
 */
function validateDir(fs, p, { home = "", create = false } = {}) {
  if (typeof p !== "string" || !p || p.length > 1024 || p.includes("\0")) return { ok: false, error: "not a folder path" };
  if (!path.isAbsolute(p)) return { ok: false, error: "folder path must be absolute" };
  const dir = path.resolve(p);
  if (FORBIDDEN.includes(dir) || (home && path.resolve(home) === dir)) {
    return { ok: false, error: "pick a folder inside your home or on a drive, not " + dir };
  }
  if (SYSTEM_TREES.some((f) => dir.startsWith(f + "/"))) return { ok: false, error: "that is a system folder" };
  try {
    if (create) fs.mkdirSync(dir, { recursive: true });
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink()) return { ok: false, error: "that folder is a symlink; pick the real folder" };
    if (!st.isDirectory()) return { ok: false, error: "that is not a folder" };
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (err) {
    return { ok: false, error: err && err.code === "ENOENT" ? "that folder does not exist" : err && (err.code === "EACCES" || err.code === "EPERM") ? "BetterMusicMac cannot write to that folder" : "that folder cannot be used" };
  }
  return { ok: true, dir };
}

/** The folder downloads go to right now: the saved one if it still validates, else the app default. */
function effectiveDir(fs, prefs, { defaultDir, home }) {
  if (prefs && prefs.dir) {
    const v = validateDir(fs, prefs.dir, { home });
    if (v.ok) return { dir: v.dir, isDefault: false, warning: null };
    return { dir: defaultDir, isDefault: true, warning: "Saved download folder is unavailable (" + v.error + "); using the default" };
  }
  return { dir: defaultDir, isDefault: true, warning: null };
}

/** Apply a settings change from the shell (plain data, validated). Folder changes are NOT accepted here. */
function applyChange(prefs, change) {
  const next = { ...prefs };
  if (!change || typeof change !== "object") return { ok: false, error: "nothing to change", prefs };
  if ("template" in change) {
    const t = validateTemplate(change.template);
    if (!t.ok) return { ok: false, error: t.error, prefs };
    next.template = t.value;
  }
  if ("setFolders" in change) next.setFolders = change.setFolders === true;
  return { ok: true, prefs: next };
}

module.exports = { load, save, validateDir, effectiveDir, applyChange, DEFAULTS };
