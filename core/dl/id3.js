// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Minimal ID3v2 tag reader for the downloads folder (library view), and the ID3v2.3 writer the built-in
// downloader uses to tag MP3s (title, artist, album, album artist, track n/total, year, genre, cover, SoundCloud URL). Reads exactly the frames our
// writers (yt-dlp / ffmpeg postprocessing) emit: TIT2 TPE1 TALB TRCK TCON + APIC presence.
// Supports text encodings ISO-8859-1 (0), UTF-16 with BOM (1) and UTF-8 (3). Never throws on junk.

const TEXT_FRAMES = { TIT2: "title", TPE1: "artist", TALB: "album", TRCK: "track", TCON: "genre" };

function decodeText(enc, bytes) {
  const b = Buffer.from(bytes);
  if (enc === 0) return b.toString("latin1");
  if (enc === 3) return b.toString("utf8");
  if (enc === 1) {
    let s = b;
    if (b[0] === 0xff && b[1] === 0xfe) s = b.subarray(2); // little-endian BOM
    else if (b[0] === 0xfe && b[1] === 0xff) s = Buffer.from(b.subarray(2)).swap16(); // big-endian
    return s.toString("utf16le");
  }
  return "";
}

/** parse(buf) -> { title?, artist?, album?, track?, genre?, picture?:bool } (all strings, <= 300 chars). */
function parse(buf) {
  const out = {};
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 10 || buf.toString("latin1", 0, 3) !== "ID3") return out;
    const major = buf[3];
    const flags = buf[5];
    if (major < 3 || major > 4) return out;
    if (flags & 0x80) return out; // unsynchronisation: our writers never set it; refuse rather than misread
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    let p = 10;
    const end = Math.min(buf.length, 10 + size);
    while (p + 10 <= end) {
      const id = buf.toString("latin1", p, p + 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const fsz = buf.readUInt32BE(p + 4);
      if (fsz <= 0 || p + 10 + fsz > end) break;
      const body = buf.subarray(p + 10, p + 10 + fsz);
      if (TEXT_FRAMES[id]) {
        const val = decodeText(body[0], body.subarray(1))
          .split("\u0000")[0].trim().slice(0, 300);
        if (val) out[TEXT_FRAMES[id]] = val;
      } else if (id === "APIC") {
        out.picture = true;
      }
      p += 10 + fsz;
    }
    if (out.track) out.track = out.track.split("/")[0].trim();
  } catch (_) { /* any junk: return what we managed to read */ }
  return out;
}

// ---- writer (ID3v2.3) --------------------------------------------------------------------------
const { cleanMeta } = require("./tagmeta");


const synchsafe = (n) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
const utf16 = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, "utf16le")]);

function frame(id, body) {
  const h = Buffer.alloc(10);
  h.write(id, 0, "latin1");
  h.writeUInt32BE(body.length, 4); // v2.3: plain 32-bit size (not synchsafe)
  return Buffer.concat([h, body]);
}
const textFrame = (id, s) => frame(id, Buffer.concat([Buffer.from([1]), utf16(s)]));

/** -> Buffer holding a complete ID3v2.3 tag (header + frames + a little padding). */
function buildId3v23(meta) {
  const m = cleanMeta(meta);
  const frames = [];
  if (m.title) frames.push(textFrame("TIT2", m.title));
  if (m.artist) frames.push(textFrame("TPE1", m.artist));
  if (m.album) frames.push(textFrame("TALB", m.album));
  if (m.albumArtist) frames.push(textFrame("TPE2", m.albumArtist));
  if (m.track) frames.push(textFrame("TRCK", m.trackTotal ? `${m.track}/${m.trackTotal}` : String(m.track)));
  if (m.year) frames.push(textFrame("TYER", m.year));
  if (m.genre) frames.push(textFrame("TCON", m.genre));
  if (m.url) {
    // COMM: encoding, language, empty UTF-16 description (BOM + 00 00 terminator), text
    frames.push(frame("COMM", Buffer.concat([Buffer.from([1]), Buffer.from("eng", "latin1"), utf16(""), Buffer.from([0, 0]), utf16(m.url)])));
    frames.push(frame("WOAS", Buffer.from(m.url, "latin1"))); // official audio source webpage
  }
  if (m.picture) {
    // APIC: latin1 encoding, MIME\0, type 3 (front cover), empty description\0, data
    frames.push(frame("APIC", Buffer.concat([Buffer.from([0]), Buffer.from(m.picture.mime + "\0", "latin1"), Buffer.from([3, 0]), m.picture.data])));
  }
  const body = Buffer.concat([...frames, Buffer.alloc(256)]);
  return Buffer.concat([Buffer.from("ID3", "latin1"), Buffer.from([3, 0, 0]), synchsafe(body.length), body]);
}

/** Length of a leading ID3v2 tag (0 when there is none). */
function id3Length(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10 || buf.toString("latin1", 0, 3) !== "ID3") return 0;
  if ([buf[6], buf[7], buf[8], buf[9]].some((b) => b & 0x80)) return 0;
  const size = (buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9];
  const footer = buf[5] & 0x10 ? 10 : 0;
  return Math.min(buf.length, 10 + size + footer);
}

/** MP3 bytes -> MP3 bytes with our ID3v2.3 tag in front (existing ID3v2 tags replaced). */
function tagMp3(buf, meta) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  return Buffer.concat([buildId3v23(meta), buf.subarray(id3Length(buf))]);
}

module.exports = { parse, buildId3v23, tagMp3, id3Length };
