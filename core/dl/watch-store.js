// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Watch-folder persistence: the subscribed pages and the track URLs each one has already handled, so a
// restart neither forgets the watch nor re-bootstraps it (which would silently mark everything
// uploaded while the app was closed as seen). Same atomic-replace JSON file pattern as the manifest.

const path = require("node:path");

const VERSION = 1;
const MAX_SEEN = 1000; // feeds return the newest 10-50 tracks; older seen URLs can never come back

/** -> [{ url, kind, seen:string[], bootstrapped:boolean }]; missing/corrupt file -> []. */
function load(fs, file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || raw.version !== VERSION || !Array.isArray(raw.watches)) return [];
    return raw.watches
      .filter((w) => w && typeof w.url === "string" && typeof w.kind === "string")
      .map((w) => ({
        url: w.url,
        kind: w.kind,
        seen: Array.isArray(w.seen) ? w.seen.filter((s) => typeof s === "string") : [],
        bootstrapped: w.bootstrapped === true,
      }));
  } catch (_) { return []; }
}

/** Atomically write the watch list. `watches` is an iterable of { url, kind, seen:Set|array, bootstrapped }. */
function save(fs, file, watches) {
  const out = [];
  for (const w of watches) out.push({ url: w.url, kind: w.kind, seen: [...w.seen].slice(-MAX_SEEN), bootstrapped: !!w.bootstrapped });
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ version: VERSION, watches: out }));
  try { fs.chmodSync(tmp, 0o600); } catch (_) { /* best effort */ }
  fs.renameSync(tmp, file);
}

module.exports = { load, save, VERSION, MAX_SEEN };
