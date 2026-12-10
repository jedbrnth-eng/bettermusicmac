// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Shared, pure tag-meta cleaning for the tag writers (core/dl/id3.js, core/dl/m4a.js). Untrusted values from
// SoundCloud are capped/filtered here once.

const MAX_TEXT = 300;
const MAX_PICTURE = 3 * 1024 * 1024;

const txt = (v) => (v == null ? "" : String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, MAX_TEXT));
const posInt = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0; };
const yearOf = (v) => { const m = /^(\d{4})/.exec(String(v == null ? "" : v)); return m && Number(m[1]) > 1800 && Number(m[1]) < 2200 ? m[1] : ""; };

/** jpeg/png magic sniffing: the picture bytes come from the network. -> "image/jpeg" | "image/png" | null */
function pictureMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8 || buf.length > MAX_PICTURE) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

function cleanMeta(meta) {
  const m = meta && typeof meta === "object" ? meta : {};
  const pic = m.picture && Buffer.isBuffer(m.picture.data) && pictureMime(m.picture.data) ? { mime: pictureMime(m.picture.data), data: m.picture.data } : null;
  const track = posInt(m.track);
  const url = /^https:\/\/soundcloud\.com\/[^\s]{1,400}$/.test(String(m.url || "")) ? String(m.url) : "";
  return {
    title: txt(m.title), artist: txt(m.artist), album: txt(m.album), albumArtist: txt(m.albumArtist),
    track, trackTotal: track ? posInt(m.trackTotal) : 0, year: yearOf(m.year), genre: txt(m.genre), url, picture: pic,
  };
}


module.exports = { cleanMeta, pictureMime };
