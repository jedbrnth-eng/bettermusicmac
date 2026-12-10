const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { sanitizeFilename, resolveInside } = require("../core/filename");

test("sanitizeFilename keeps normal titles", () => {
  assert.equal(sanitizeFilename("My Song - Remix (2024)"), "My Song - Remix (2024)");
});
test("sanitizeFilename neutralises traversal", () => {
  const out = sanitizeFilename("../x");
  assert.ok(!out.includes("/") && !out.includes(".."), out);
  assert.ok(out.length > 0);
  assert.ok(!sanitizeFilename("..\\..\\evil").match(/[\\/]|\.\./));
  assert.ok(!sanitizeFilename("..").includes(".."));
});
test("sanitizeFilename strips slashes and control chars", () => {
  assert.equal(sanitizeFilename("a/b\\c"), "a_b_c");
  assert.equal(sanitizeFilename("a\u0000b\nc\u007f"), "abc");
});
test("sanitizeFilename falls back for empty/non-string", () => {
  assert.equal(sanitizeFilename(""), "audio");
  assert.equal(sanitizeFilename("   "), "audio");
  assert.equal(sanitizeFilename(undefined), "audio");
  assert.equal(sanitizeFilename("///"), "audio");
  assert.equal(sanitizeFilename("..."), "audio");
});
test("sanitizeFilename caps very long names (bytes)", () => {
  const out = sanitizeFilename("a".repeat(1000));
  assert.ok(Buffer.byteLength(out) <= 150);
  const u = sanitizeFilename("日".repeat(500));
  assert.ok(Buffer.byteLength(u) <= 150);
  assert.ok(!u.includes("\ufffd"));
});
test("sanitizeFilename keeps unicode", () => {
  assert.equal(sanitizeFilename("夜に駆ける – ÅÄÖ 🎵"), "夜に駆ける – ÅÄÖ 🎵");
});
test("resolveInside rejects escapes", () => {
  const d = path.resolve("/tmp/dl");
  assert.equal(resolveInside(d, "a.mp3"), path.join(d, "a.mp3"));
  assert.throws(() => resolveInside(d, "../a.mp3"));
  assert.throws(() => resolveInside(d, "/etc/passwd"));
});

// ---- round-2 QA: fallback sanitising + symlink-safe file creation ----
const fs = require("node:fs");
const os = require("node:os");
const { openNewFile } = require("../core/filename");

test("sanitizeFilename sanitises its fallback argument", () => {
  for (const fb of ["../outside", "..", "a/b\\c", "", "\u0000", 5]) {
    const out = sanitizeFilename("", fb);
    assert.ok(out.length > 0 && !/[\\/]|\.\./.test(out) && !/[\u0000-\u001f]/.test(out), JSON.stringify([fb, out]));
  }
  assert.equal(sanitizeFilename("ok", "../x"), "ok");
});

function scratch() { return fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-")); }

test("openNewFile creates a new file and returns its path", () => {
  const dir = scratch();
  const { fd, target } = openNewFile(dir, "a.mp3");
  fs.closeSync(fd);
  assert.equal(path.basename(target), "a.mp3");
  assert.ok(fs.existsSync(target));
});
test("openNewFile never follows a pre-existing symlink at the target", () => {
  const dir = scratch(), outside = path.join(scratch(), "victim.txt");
  fs.writeFileSync(outside, "ORIGINAL");
  fs.symlinkSync(outside, path.join(dir, "track.mp3"));
  const { fd, target } = openNewFile(dir, "track.mp3");
  fs.writeSync(fd, "NEW"); fs.closeSync(fd);
  assert.equal(fs.readFileSync(outside, "utf8"), "ORIGINAL");
  assert.notEqual(path.basename(target), "track.mp3");
  assert.equal(fs.readFileSync(target, "utf8"), "NEW");
});
test("openNewFile does not overwrite an existing regular file", () => {
  const dir = scratch();
  fs.writeFileSync(path.join(dir, "t.mp3"), "KEEP");
  const { fd, target } = openNewFile(dir, "t.mp3");
  fs.closeSync(fd);
  assert.equal(fs.readFileSync(path.join(dir, "t.mp3"), "utf8"), "KEEP");
  assert.notEqual(target, path.join(dir, "t.mp3"));
});
test("openNewFile refuses a destination directory that is a symlink", () => {
  const real = scratch(), parent = scratch(), link = path.join(parent, "Downloads");
  fs.symlinkSync(real, link);
  assert.throws(() => openNewFile(link, "x.mp3"), /symlink/i);
  assert.deepEqual(fs.readdirSync(real), []);
});
test("openNewFile rejects names that escape the directory", () => {
  assert.throws(() => openNewFile(scratch(), "../x.mp3"), /escapes/);
});
test("openNewFile detects the destination directory being swapped for a symlink between check and open", () => {
  const dir = scratch(), elsewhere = scratch();
  assert.throws(() => openNewFile(dir, "x.mp3", {
    afterOpen: () => { fs.renameSync(dir, dir + ".moved"); fs.symlinkSync(elsewhere, dir); },
  }), /changed|swapped/i);
  assert.deepEqual(fs.readdirSync(elsewhere), [], "nothing may land in the attacker's directory");
});
test("openNewFile: a normal create passes the post-open verification", () => {
  const { fd } = openNewFile(scratch(), "ok.mp3", { afterOpen: () => {} });
  fs.closeSync(fd);
});
