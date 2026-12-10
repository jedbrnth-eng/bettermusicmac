// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Library index for downloaded files. The walk (fs) happens in the engine; this module turns a list
// of { path, size, mtimeMs, head } records (head = first 64 KiB of the file for tag parsing) into the
// sorted, searchable entries the shell panel renders. Pure: inject fs/reads upstream.

const id3 = require("./id3");

const AUDIO_EXT = /\.(mp3|m4a|aac|opus|ogg|wav|flac|alac)$/i;

/** buildEntries(records) -> entries newest-first. record: { path, size, mtimeMs, head?:Buffer } */
function buildEntries(records) {
  const out = [];
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r.path !== "string" || !AUDIO_EXT.test(r.path)) continue;
    const tag = r.head ? id3.parse(r.head) : {};
    const fileBase = r.path.split("/").pop() || r.path;
    out.push({
      path: r.path,
      file: fileBase,
      title: (tag.title || fileBase.replace(AUDIO_EXT, "")).slice(0, 300),
      artist: (tag.artist || "").slice(0, 300),
      album: (tag.album || "").slice(0, 300),
      size: Number(r.size) || 0,
      mtimeMs: Number(r.mtimeMs) || 0,
      picture: !!tag.picture,
    });
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}

/** Filter by case-insensitive substring over title/artist/album. Pure, for the panel's search box. */
function search(entries, q) {
  const needle = String(q == null ? "" : q).trim().toLowerCase();
  if (!needle) return entries.slice();
  return entries.filter((e) =>
    `${e.title} ${e.artist} ${e.album}`.toLowerCase().includes(needle));
}

module.exports = { buildEntries, search, AUDIO_EXT };
