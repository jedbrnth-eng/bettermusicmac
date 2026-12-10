// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Pure-JS M4A/MP4 tag writer: an iTunes-style moov/udta/meta/ilst box (replacing any existing moov/udta).
// Handles plain MP4 (chunk offsets shifted) and SoundCloud's fragmented HLS fMP4; refuses layouts with absolute
// fragment offsets. Returns null instead of throwing when it cannot rewrite safely.
const { cleanMeta } = require("./tagmeta");

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length, 0);
  h.write(type, 4, "latin1");
  return Buffer.concat([h, body]);
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; };
const dataBox = (typeCode, payload) => box("data", u32(typeCode), u32(0), payload);
const textItem = (type, s) => box(type, dataBox(1, Buffer.from(s, "utf8")));

function buildIlst(meta) {
  const m = cleanMeta(meta);
  const items = [];
  const C = "\u00a9";
  if (m.title) items.push(textItem(C + "nam", m.title));
  if (m.artist) items.push(textItem(C + "ART", m.artist));
  if (m.album) items.push(textItem(C + "alb", m.album));
  if (m.albumArtist) items.push(textItem("aART", m.albumArtist));
  if (m.year) items.push(textItem(C + "day", m.year));
  if (m.genre) items.push(textItem(C + "gen", m.genre));
  if (m.url) items.push(textItem(C + "cmt", m.url));
  if (m.track) {
    const v = Buffer.alloc(8);
    v.writeUInt16BE(m.track, 2);
    v.writeUInt16BE(m.trackTotal || 0, 4);
    items.push(box("trkn", dataBox(0, v)));
  }
  if (m.picture) items.push(box("covr", dataBox(m.picture.mime === "image/png" ? 14 : 13, m.picture.data)));
  const hdlr = box("hdlr", u32(0), u32(0), Buffer.from("mdirappl", "latin1"), u32(0), u32(0), Buffer.from([0]));
  // box types are latin1 ("\u00a9nam" -> A9 6E 61 6D), so the header write above is byte-exact
  return box("udta", box("meta", u32(0), hdlr, box("ilst", ...items)));
}

/** Top-level/child box list of buf[start,end): [{ type, start, size, header }] or null when malformed. */
function boxes(buf, start, end) {
  const out = [];
  let p = start;
  while (p < end) {
    if (p + 8 > end) return null;
    let size = buf.readUInt32BE(p);
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) return null;
      const big = buf.readBigUInt64BE(p + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(big);
      header = 16;
    } else if (size === 0) size = end - p;
    if (size < header || p + size > end) return null;
    out.push({ type: buf.toString("latin1", p + 4, p + 8), start: p, size, header });
    p += size;
  }
  return out;
}

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "moof", "traf", "mvex", "edts", "mfra"]);
function findAll(buf, start, end, type, acc = []) {
  const list = boxes(buf, start, end);
  if (!list) return null;
  for (const b of list) {
    if (b.type === type) acc.push(b);
    if (CONTAINERS.has(b.type) && !findAll(buf, b.start + b.header, b.start + b.size, type, acc)) return null;
  }
  return acc;
}

/**
 * M4A bytes -> M4A bytes with our ilst (existing moov/udta replaced), or null when the layout is unsafe to
 * rewrite: no moov, 64-bit-size moov, absolute fragment offsets (tfhd base-data-offset) or an mfra index.
 * Growing moov shifts every byte after it, so chunk offsets (stco/co64) that point past moov are moved too.
 */
function tagM4a(buf, meta) {
  if (!Buffer.isBuffer(buf)) return null;
  const top = boxes(buf, 0, buf.length);
  if (!top || !top.length || top[0].type !== "ftyp") return null;
  const moov = top.find((b) => b.type === "moov");
  if (!moov || moov.header !== 8 || top.some((b) => b.type === "mfra")) return null;
  for (const t of findAll(buf, 0, buf.length, "tfhd") || [null]) {
    if (t === null) return null; // malformed somewhere
    if (buf.readUInt32BE(t.start + 8) & 0x000001) return null; // base-data-offset-present: absolute offsets
  }
  const kids = boxes(buf, moov.start + 8, moov.start + moov.size);
  if (!kids) return null;
  const udta = buildIlst(meta);
  const kept = kids.filter((k) => k.type !== "udta").map((k) => Buffer.from(buf.subarray(k.start, k.start + k.size)));
  const newMoov = box("moov", ...kept, udta);
  const delta = newMoov.length - moov.size;
  const moovEnd = moov.start + moov.size;
  // patch chunk offsets inside the NEW moov (they are absolute file offsets)
  for (const s of findAll(newMoov, 8, newMoov.length, "stco") || []) {
    const n = newMoov.readUInt32BE(s.start + 12);
    for (let i = 0; i < n; i++) {
      const at = s.start + 16 + i * 4;
      if (at + 4 > s.start + s.size) return null;
      const v = newMoov.readUInt32BE(at);
      if (v >= moovEnd) { if (v + delta > 0xffffffff) return null; newMoov.writeUInt32BE(v + delta, at); }
    }
  }
  for (const s of findAll(newMoov, 8, newMoov.length, "co64") || []) {
    const n = newMoov.readUInt32BE(s.start + 12);
    for (let i = 0; i < n; i++) {
      const at = s.start + 16 + i * 8;
      if (at + 8 > s.start + s.size) return null;
      const v = newMoov.readBigUInt64BE(at);
      if (v >= BigInt(moovEnd)) newMoov.writeBigUInt64BE(v + BigInt(delta), at);
    }
  }
  return Buffer.concat([buf.subarray(0, moov.start), newMoov, buf.subarray(moovEnd)]);
}

module.exports = { tagM4a, buildIlst };
