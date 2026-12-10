// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Tagging entry point for downloaded audio. No native modules, no ffmpeg. The writers live next to their
// formats: core/dl/id3.js (ID3v2.3 for MP3, alongside the reader the library view uses) and core/dl/m4a.js
// (iTunes ilst for M4A). This file holds the shared meta cleaning and the in-place file rewrite.
// meta = { title, artist, album, albumArtist, track, trackTotal, year, genre, url, picture: { mime, data } }
// Every field is optional; untrusted strings are capped. Writers never throw on odd input: they return null
// when the file layout is something they cannot safely rewrite (the caller then keeps the untagged file).

const { cleanMeta, pictureMime } = require("./tagmeta");
const { tagMp3, buildId3v23, id3Length } = require("./id3");
const { tagM4a } = require("./m4a");

/** Pick the writer by extension. -> Buffer | null */
function tagBuffer(ext, buf, meta) {
  const e = String(ext || "").toLowerCase();
  if (e === ".mp3") return tagMp3(buf, meta);
  if (e === ".m4a" || e === ".mp4" || e === ".aac") return tagM4a(buf, meta);
  return null;
}

/**
 * Tag a file in place: read, rewrite in memory, write a sibling temp file (O_EXCL), rename over the original.
 * fs is injected. -> { ok:true } | { ok:false, reason }
 */
function tagFile(fs, file, meta, { maxBytes = 600 * 1024 * 1024 } = {}) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > maxBytes) return { ok: false, reason: "not a regular file or too large" };
    const ext = require("node:path").extname(file);
    const out = tagBuffer(ext, fs.readFileSync(file), meta);
    if (!out) return { ok: false, reason: "unsupported file layout" };
    const tmp = file + ".tunely-tag";
    const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o644);
    try {
      let off = 0;
      while (off < out.length) off += fs.writeSync(fd, out, off, out.length - off);
    } catch (err) { fs.closeSync(fd); try { fs.unlinkSync(tmp); } catch (_) { /* best effort */ } throw err; }
    fs.closeSync(fd);
    fs.renameSync(tmp, file);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: String((err && err.message) || err).slice(0, 200) };
  }
}

module.exports = { buildId3v23, tagMp3, tagM4a, tagBuffer, tagFile, pictureMime, cleanMeta, id3Length };
