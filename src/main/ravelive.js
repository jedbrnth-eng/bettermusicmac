// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// "Open in RAVE LIVE" (Rave mode): hand the visuals over to the native RAVE LIVE app (github.com/jedbrnth-eng/rave-live), which captures system audio
// itself. Not installed (or not macOS): "Get RAVE LIVE" opens its download page in the browser instead.
// The shell can only ask two fixed questions: is it installed, and open it. No argument from the page or the shell
// reaches a process or a URL: the bundle id and the download URL are constants, execFile is used without a shell, and
// calls that pass any argument at all are refused.
const BUNDLE_ID = "io.github.jedbrnth-eng.ravelive";
const RELEASES_URL = "https://github.com/jedbrnth-eng/rave-live/releases/latest";
const MDFIND = "/usr/bin/mdfind";
const OPEN = "/usr/bin/open";
const QUERY = "kMDItemCFBundleIdentifier == '" + BUNDLE_ID + "'";

/**
 * @param {{ platform?: string, execFile: Function, readFile?: (p:string)=>string, homedir?: string, now?: ()=>number,
 *   openExternal?: (url:string)=>Promise<void> }} deps  openExternal = Electron's shell.openExternal (injected for tests)
 */
function createRaveLive(deps) {
  const platform = deps.platform || process.platform;
  const execFile = deps.execFile;
  const readFile = deps.readFile || (() => "");
  const home = deps.homedir || "";
  const now = deps.now || Date.now;
  const openExternal = typeof deps.openExternal === "function" ? deps.openExternal : null;
  let cache = null, cacheAt = 0;

  const run = (file, args) => new Promise((resolve) => {
    try {
      execFile(file, args, { timeout: 4000, windowsHide: true }, (err, stdout) => resolve({ err, stdout: String(stdout || "") }));
    } catch (err) { resolve({ err, stdout: "" }); }
  });

  // Spotlight first; if indexing is off, the two standard install places (Info.plist must name the same bundle id).
  function fixedPathHit() {
    for (const dir of ["/Applications", home ? home + "/Applications" : ""]) {
      if (!dir) continue;
      try { if (readFile(dir + "/RAVE LIVE.app/Contents/Info.plist").includes("<string>" + BUNDLE_ID + "</string>")) return true; } catch (_) { /* not there */ }
    }
    return false;
  }
  async function available() {
    if (platform !== "darwin") return false;
    if (cache !== null && now() - cacheAt < 30000) return cache;
    const r = await run(MDFIND, [QUERY]);
    const hit = !r.err && r.stdout.split("\n").some((l) => /\.app$/.test(l.trim()));
    cache = hit || fixedPathHit();
    cacheAt = now();
    return cache;
  }
  // not installed: the GitHub releases page (fixed constant; nothing from the caller is part of it)
  async function getIt() {
    if (!openExternal) return { ok: false, error: "RAVE LIVE is not installed" };
    try { await openExternal(RELEASES_URL); } catch (_) { return { ok: false, error: "could not open the RAVE LIVE download page" }; }
    return { ok: true, opened: "download" };
  }
  async function open() {
    if (!(await available())) return getIt();
    const r = await run(OPEN, ["-b", BUNDLE_ID]);
    if (r.err) { cache = null; return { ok: false, error: "could not open RAVE LIVE" }; }
    return { ok: true };
  }
  /** Wire the two channels onto the sender-validated shell IPC (src/main/ipc.js). */
  function register(shellIpc) {
    shellIpc.handle("ravelive:available", async (_e, ...args) => (args.length ? { ok: false, error: "rejected" } : { ok: true, available: await available() }));
    shellIpc.handle("ravelive:open", async (_e, ...args) => (args.length ? { ok: false, error: "rejected" } : open()));
  }
  return { available, open, register };
}

module.exports = { createRaveLive, BUNDLE_ID, RELEASES_URL };
