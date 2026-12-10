"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { parse } = require("../core/dl/id3");

function frame(id, body) {
  const head = Buffer.alloc(10);
  head.write(id, 0, "latin1");
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
}
function textField(enc, text) {
  const s = enc === 1 ? "\uFEFF" + text : text;
  return Buffer.concat([Buffer.from([enc]), Buffer.from(s, enc === 0 ? "latin1" : enc === 1 ? "utf16le" : "utf8")]);
}
function tag(frames, flags = 0) {
  const body = Buffer.concat(frames);
  const head = Buffer.alloc(10);
  head.write("ID3", 0, "latin1");
  head[3] = 4; head[5] = flags;
  head[6] = (body.length >> 21) & 0x7f; head[7] = (body.length >> 14) & 0x7f;
  head[8] = (body.length >> 7) & 0x7f; head[9] = body.length & 0x7f;
  return Buffer.concat([head, body]);
}

test("reads latin1 and utf8 text frames, splits track numbers", () => {
  const buf = tag([
    frame("TIT2", textField(0, "Red Shift")),
    frame("TPE1", textField(3, "Solar:kings ✦")),
    frame("TALB", textField(3, "Warp Chamber")),
    frame("TRCK", textField(0, "03/12")),
  ]);
  assert.deepEqual(parse(buf), { title: "Red Shift", artist: "Solar:kings ✦", album: "Warp Chamber", track: "03" });
});

test("utf-16 with BOM decodes", () => {
  const buf = tag([frame("TIT2", textField(1, "Ünïcode Tïtle"))]);
  assert.strictEqual(parse(buf).title, "Ünïcode Tïtle");
});

test("APIC sets picture, junk never throws, unsync refuses", () => {
  const withPic = tag([frame("APIC", Buffer.from([3, 0, 0, 0, 'j', 'p', 'g', 0, 0xFF, 0xD8]))]);
  assert.strictEqual(parse(withPic).picture, true);
  assert.deepEqual(parse(Buffer.from("RIFFxxxx")), {});
  assert.deepEqual(parse(tag([frame("TIT2", textField(0, "x"))], 0x80)), {});
  assert.deepEqual(parse(null), {});
});
