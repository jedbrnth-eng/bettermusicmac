"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { buildEntries, search } = require("../core/dl/library");

test("entries come from audio files only, newest first, tags preferred over filenames", () => {
  // a minimal valid ID3v2.4 tag: frame TIT2 "Tagged"
  const body = Buffer.concat([Buffer.from("TIT2", "latin1"), Buffer.alloc(4), Buffer.alloc(2), Buffer.from([3]), Buffer.from("Tagged", "utf8")]);
  body.writeUInt32BE(body.length - 10, 4);
  const head = Buffer.concat([Buffer.from("ID3\x04\x00\x00"), Buffer.from([0, 0, 0, body.length])]);
  const recs = [
    { path: "/d/a.mp3", size: 10, mtimeMs: 100, head: Buffer.from("nonsense-not-id3") },
    { path: "/d/b.m4a", size: 20, mtimeMs: 300, head: Buffer.concat([head, body]) },
    { path: "/d/notes.txt", size: 5, mtimeMs: 400 },
  ];
  const es = buildEntries(recs);
  assert.strictEqual(es.length, 2, "txt skipped");
  assert.strictEqual(es[0].path, "/d/b.m4a", "newest first");
  assert.strictEqual(es[0].title, "Tagged", "tag beats filename");
  assert.strictEqual(es[1].title, "a", "filename without a tag");
});

test("search filters case-insensitively over title/artist/album", () => {
  const es = [
    { title: "Alpha", artist: "One", album: "" },
    { title: "Beta", artist: "Two", album: "Alpha Sessions" },
  ];
  assert.strictEqual(search(es, "").length, 2);
  assert.strictEqual(search(es, "alpha").length, 2);
  assert.strictEqual(search(es, "one").length, 1);
  assert.strictEqual(search(es, "zzz").length, 0);
});
