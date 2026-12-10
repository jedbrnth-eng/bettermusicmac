// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Downloader settings IPC (main process): download folder + file name template. Shell-only (sender-validated
// createIpc), plain data in and out.
//  - dl:prefs              -> { dir, isDefault, defaultDir, musicDir, template, setFolders, warning, example }
//  - dl:prefs-set  change  -> { ok, error?, ...prefs }   change = { template?, setFolders? } (never a folder)
//  - dl:folder-preset name -> "default" | "music" (~/Music/Tunely, created if missing)
//  - dl:choose-folder      -> native folder picker; the folder the user picks is validated before it is saved
// The page can never name a folder: folders come from a preset or the OS dialog.
const path = require("node:path");
const prefsMod = require("../../core/dl/prefs");
const { renderTemplate } = require("../../core/filename");

const EXAMPLE = { artist: "Forss", title: "Flickermood", album: "Soulhack", track: 3, year: "2003", id: "293", uploader: "forss" };

function registerDlSettingsIpc({ shellIpc, fs, prefsFile, defaultDir, home, engine, pickFolder, onChange = () => {} }) {
  const musicDir = path.join(home, "Music", "Tunely");
  let prefs = prefsMod.load(fs, prefsFile);

  function view() {
    const eff = prefsMod.effectiveDir(fs, prefs, { defaultDir, home });
    return {
      dir: eff.dir, isDefault: eff.isDefault, warning: eff.warning, defaultDir, musicDir,
      template: prefs.template, setFolders: prefs.setFolders,
      example: renderTemplate(prefs.template, EXAMPLE).join("/") + ".m4a",
    };
  }
  function apply() {
    const v = view();
    try { fs.mkdirSync(v.dir, { recursive: true }); } catch (_) { /* surfaced on the next download */ }
    engine.configure({ downloadsDir: v.dir, pathPattern: prefs.template, setFolders: prefs.setFolders });
    onChange(v);
    return v;
  }
  function persist(next) {
    prefs = next;
    try { prefsMod.save(fs, prefsFile, prefs); } catch (err) { return { ok: false, error: "could not save settings: " + ((err && err.message) || err) }; }
    return { ok: true, ...apply() };
  }

  shellIpc.handle("dl:prefs", () => view());
  shellIpc.handle("dl:prefs-set", (_e, change) => {
    const r = prefsMod.applyChange(prefs, change);
    if (!r.ok) return { ok: false, error: r.error, ...view() };
    return persist(r.prefs);
  });
  shellIpc.handle("dl:folder-preset", (_e, name) => {
    if (name === "default") return persist({ ...prefs, dir: null });
    if (name === "music") {
      const v = prefsMod.validateDir(fs, musicDir, { home, create: true });
      return v.ok ? persist({ ...prefs, dir: v.dir }) : { ok: false, error: v.error, ...view() };
    }
    return { ok: false, error: "unknown folder preset", ...view() };
  });
  shellIpc.handle("dl:choose-folder", async () => {
    const picked = await pickFolder(view().dir);
    if (!picked) return { ok: false, cancelled: true, ...view() };
    const v = prefsMod.validateDir(fs, picked, { home });
    return v.ok ? persist({ ...prefs, dir: v.dir }) : { ok: false, error: v.error, ...view() };
  });

  apply();
  return { currentDir: () => view().dir, view };
}

module.exports = { registerDlSettingsIpc };
