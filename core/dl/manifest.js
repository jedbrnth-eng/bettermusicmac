// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Download manifest: remembers what we already downloaded so playlists can be re-synced without
// refetching, and so watch-folders never download a track twice. JSON file, atomic replace, mode 600.
// Key is the canonical SoundCloud URL (what we can key on before yt-dlp resolves an id).

const { canonicalUrl } = require("./scurl");

const VERSION = 1;

function load(fs, file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (raw && raw.version === VERSION && raw.items && typeof raw.items === "object") return raw;
  } catch (_) { /* missing or corrupt: start fresh (never trust partial JSON) */ }
  return { version: VERSION, items: {} };
}

function save(fs, file, data) {
  const tmp = `${file}.tmp`;
  fs.mkdirSync(require("node:path").dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data));
  try { fs.chmodSync(tmp, 0o600); } catch (_) { /* best effort */ }
  fs.renameSync(tmp, file);
}

/** Record a finished download. Returns true when this was new, false when already known. */
function add(data, url, entry) {
  const key = canonicalUrl(url);
  if (!key) return false;
  if (data.items[key]) return false;
  data.items[key] = { file: String(entry.file || ""), size: Number(entry.size) || 0, addedAt: Number(entry.addedAt) || 0 };
  return true;
}

function has(data, url) {
  const key = canonicalUrl(url);
  return !!key && !!data.items[key];
}

/** Drop entries whose file no longer exists (user cleaned up the folder by hand). Returns count removed.
 *  `exists` is injected (path -> bool) so this stays testable. */
function prune(fs, data, exists) {
  let removed = 0;
  for (const key of Object.keys(data.items)) {
    const f = data.items[key] && data.items[key].file;
    if (!f || !exists(f)) { delete data.items[key]; removed += 1; }
  }
  return removed;
}

module.exports = { load, save, add, has, prune, VERSION };
