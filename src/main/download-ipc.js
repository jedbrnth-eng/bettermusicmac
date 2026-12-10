// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Downloader IPC for the shell (main process). Only the shell page can reach it (sender-validated createIpc).
//  - download:start  url -> { ok, name, title } | { ok:false, error }. One download at a time. The answer carries the
//                    file NAME, not the absolute path; progress goes to the shell as "download:status" text.
//  - download:reveal (no arguments) shows the last file THIS app downloaded in Finder / the file manager, if it still
//                    exists. The page cannot name a path, so it cannot make the app reveal anything else.
const fs = require("node:fs");
const path = require("node:path");

function registerDownloadIpc({ shellIpc, downloader, getDir, getOptions = () => ({}), send, showItemInFolder, exists = fs.existsSync, mkdir = (d) => fs.mkdirSync(d, { recursive: true }) }) {
  let downloading = false;
  let last = null;

  shellIpc.handle("download:start", async (_e, url) => {
    if (downloading) return { ok: false, error: "A download is already running" };
    if (typeof url !== "string" || url.length > 2000) return { ok: false, error: "Enter a SoundCloud track URL" };
    downloading = true;
    try {
      const dir = getDir();
      mkdir(dir);
      let title = "";
      let lastPct = -1;
      const r = await downloader.download(url, dir, (p) => {
        if (p.stage === "resolved") { title = String(p.title || "").slice(0, 200); send("download:status", `Downloading ${title}...`); }
        else if (p.stage === "segment" && p.total > 0) {
          const pct = Math.min(100, Math.floor((p.done / p.total) * 100));
          if (pct !== lastPct) { lastPct = pct; send("download:status", `Downloading ${title}: ${pct}%`); }
        }
      }, getOptions());
      last = r.target;
      return { ok: true, name: path.basename(r.target), title: r.title, quality: r.quality || null };
    } catch (err) {
      // a human sentence (Go+ preview, not found, offline) instead of a rejected invoke
      return { ok: false, error: String((err && err.message) || err).slice(0, 300) };
    } finally { downloading = false; }
  });

  shellIpc.on("download:reveal", () => {
    if (last && exists(last)) showItemInFolder(last);
  });
}

module.exports = { registerDownloadIpc };
