"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tags = require("../core/dl/tags");
const id3 = require("../core/dl/id3");

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]);
const META = { title: "Flickermood \u2713 \u00fc", artist: "Forss", album: "Soulhack", albumArtist: "Forss", track: 3, trackTotal: 11, year: "2003-06-02T00:00:00Z", genre: "Electronic", url: "https://soundcloud.com/forss/flickermood", picture: { data: JPEG } };

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length, 0); h.write(type, 4, "latin1");
  return Buffer.concat([h, body]);
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b; };
/** Find the first box of `type` anywhere (naive scan, good enough for the fixtures). */
function find(buf, type) { const i = buf.indexOf(Buffer.from(type, "latin1")); return i < 4 ? null : { start: i - 4, size: buf.readUInt32BE(i - 4) }; }

test("ID3v2.3: every field round-trips through the reader (UTF-16), cover present, old tag replaced", () => {
  const old = Buffer.concat([Buffer.from("ID3"), Buffer.from([3, 0, 0, 0, 0, 0, 20]), Buffer.alloc(20), Buffer.from("AUDIO")]);
  const out = tags.tagMp3(old, META);
  assert.equal(out.toString("latin1", 0, 3), "ID3");
  assert.equal(out[3], 3, "version 2.3");
  assert.ok(out.subarray(out.length - 5).equals(Buffer.from("AUDIO")), "audio kept, old tag dropped");
  assert.equal(out.indexOf(Buffer.from("AUDIO")), out.length - 5);
  const r = id3.parse(out);
  assert.equal(r.title, META.title);
  assert.equal(r.artist, "Forss");
  assert.equal(r.album, "Soulhack");
  assert.equal(r.track, "3");
  assert.equal(r.genre, "Electronic");
  assert.equal(r.picture, true);
  assert.ok(out.includes(Buffer.from("TYER")) && out.includes(Buffer.from("2003", "utf16le")), "year frame");
  assert.ok(out.includes(Buffer.from("3/11", "utf16le")), "track/total");
  assert.ok(out.includes(Buffer.from("COMM")) && out.includes(Buffer.from(META.url, "utf16le")), "SoundCloud URL in the comment");
  assert.ok(out.includes(Buffer.from("WOAS" )) && out.includes(Buffer.from(META.url, "latin1")), "and as the source URL");
});

test("ID3: junk meta is capped/filtered, never throws; a non-image picture is dropped", () => {
  const out = tags.tagMp3(Buffer.from("AUDIO"), { title: "x".repeat(5000) + "\u0001", track: -4, year: "abcd", url: "https://evil.example/", picture: { data: Buffer.from("<html>") } });
  const r = id3.parse(out);
  assert.equal(r.title.length, 300);
  assert.equal(r.track, undefined);
  assert.equal(r.picture, undefined);
  assert.ok(!out.includes(Buffer.from("evil.example", "utf16le")) && !out.includes(Buffer.from("evil.example")), "only soundcloud.com URLs are written");
  assert.equal(tags.tagMp3(Buffer.alloc(0), META), null);
});

function plainM4a() {
  // ftyp, moov (with an old udta and a stco pointing into mdat), then mdat
  const ftyp = box("ftyp", Buffer.from("M4A \0\0\0\0isom", "latin1"));
  const mdatPayload = Buffer.from("SAMPLES!");
  const mkMoov = (off) => box("moov", box("mvhd", Buffer.alloc(20)),
    box("trak", box("mdia", box("minf", box("stbl", box("stco", u32(0), u32(1), u32(off)))))),
    box("udta", box("meta", Buffer.from("old encoder tag"))));
  const moovLen = mkMoov(0).length;
  const sampleOff = ftyp.length + moovLen + 8;
  return { buf: Buffer.concat([ftyp, mkMoov(sampleOff), box("mdat", mdatPayload)]), mdatPayload };
}

test("M4A: ilst written, old udta replaced, chunk offsets shifted so samples still resolve", () => {
  const { buf, mdatPayload } = plainM4a();
  const out = tags.tagM4a(buf, META);
  assert.ok(out);
  assert.ok(!out.includes(Buffer.from("old encoder tag")), "old udta gone");
  for (const t of ["\u00a9nam", "\u00a9ART", "\u00a9alb", "aART", "\u00a9day", "\u00a9gen", "\u00a9cmt", "trkn", "covr"]) assert.ok(out.includes(Buffer.from(t, "latin1")), t);
  assert.ok(out.includes(Buffer.from(META.title, "utf8")));
  assert.ok(out.includes(Buffer.from(META.url, "utf8")));
  const stco = find(out, "stco");
  const off = out.readUInt32BE(stco.start + 16);
  assert.ok(out.subarray(off, off + mdatPayload.length).equals(mdatPayload), "stco points at the samples after the move");
  const trkn = find(out, "trkn");
  assert.equal(out.readUInt16BE(trkn.start + 8 + 16 + 2), 3);
  assert.equal(out.readUInt16BE(trkn.start + 8 + 16 + 4), 11);
  const moov = find(out, "moov");
  assert.equal(moov.start + moov.size, find(out, "mdat").start, "moov size header is consistent");
});

test("M4A: fragmented (HLS fMP4) files are tagged; absolute fragment offsets and junk are refused", () => {
  const ftyp = box("ftyp", Buffer.from("iso5\0\0\0\0", "latin1"));
  const moov = box("moov", box("mvhd", Buffer.alloc(20)), box("mvex", box("trex", Buffer.alloc(24))));
  const frag = (flags) => box("moof", box("mfhd", Buffer.alloc(8)), box("traf", box("tfhd", u32(flags), u32(1))));
  const good = Buffer.concat([ftyp, moov, frag(0x020038), box("mdat", Buffer.from("A")), frag(0x020038), box("mdat", Buffer.from("B"))]);
  const out = tags.tagM4a(good, META);
  assert.ok(out && out.includes(Buffer.from("ilst")));
  assert.ok(out.subarray(out.length - 18).includes(Buffer.from("B")), "fragments carried over");
  assert.equal(tags.tagM4a(Buffer.concat([ftyp, moov, frag(0x000001), box("mdat", Buffer.from("A"))]), META), null, "base-data-offset");
  assert.equal(tags.tagM4a(Buffer.from("not an mp4 at all"), META), null);
  assert.equal(tags.tagM4a(Buffer.concat([ftyp, Buffer.from([0, 0, 0, 99, 0x6d, 0x6f])]), META), null, "truncated box");
});

test("tagFile rewrites in place via a temp file and reports unsupported layouts without touching the file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tags-"));
  const mp3 = path.join(dir, "a.mp3");
  fs.writeFileSync(mp3, "AUDIO");
  assert.deepEqual(tags.tagFile(fs, mp3, META), { ok: true });
  assert.equal(id3.parse(fs.readFileSync(mp3)).artist, "Forss");
  const bad = path.join(dir, "b.m4a");
  fs.writeFileSync(bad, "junk");
  assert.equal(tags.tagFile(fs, bad, META).ok, false);
  assert.equal(fs.readFileSync(bad, "utf8"), "junk");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a.mp3", "b.m4a"], "no temp files left behind");
});

test("pictureMime sniffs jpeg/png only", () => {
  assert.equal(tags.pictureMime(JPEG), "image/jpeg");
  assert.equal(tags.pictureMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), "image/png");
  assert.equal(tags.pictureMime(Buffer.from("GIF89a....")), null);
});
