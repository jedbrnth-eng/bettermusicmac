"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { validateTemplate, renderTemplate, ensureSubdirs, DEFAULT_TEMPLATE } = require("../core/filename");
const prefs = require("../core/dl/prefs");

const F = { artist: "Forss", title: "Flickermood", album: "Soulhack", track: 3, year: "2003", id: "293", uploader: "forss" };

test("renderTemplate: default, folders, zero-padded track, empty fields leave no dangling dashes", () => {
  assert.deepEqual(renderTemplate(DEFAULT_TEMPLATE, F), ["Forss - Flickermood"]);
  assert.deepEqual(renderTemplate("{album}/{track} - {title}", F), ["Soulhack", "03 - Flickermood"]);
  assert.deepEqual(renderTemplate("{artist}/{album}/{year} {title}", F), ["Forss", "Soulhack", "2003 Flickermood"]);
  assert.deepEqual(renderTemplate("{track} - {title}", { ...F, track: 0 }), ["Flickermood"]);
  assert.deepEqual(renderTemplate("{artist} - {title}", { title: "Solo" }), ["Solo"]);
  assert.deepEqual(renderTemplate("{album}/{title}", { title: "x" }), ["x"], "an empty folder segment is dropped, not created as ''");
});

test("renderTemplate: hostile field values can never add folders or escape", () => {
  const evil = { artist: "../../..", title: "a/b\\c:..\u0000", album: "/etc" };
  for (const tpl of ["{artist} - {title}", "{album}/{title}", "{artist}/{album}/{title}"]) {
    const segs = renderTemplate(tpl, evil);
    assert.ok(segs.length <= 3);
    for (const s of segs) {
      assert.ok(s && !s.includes("/") && !s.includes("\\") && !s.includes("\u0000") && s !== "." && s !== "..", JSON.stringify(segs));
      assert.ok(!s.startsWith("."), s);
    }
  }
  assert.deepEqual(renderTemplate("{nope}", { title: "T", artist: "A" }), ["A - T"], "an invalid template falls back to the default");
});

test("validateTemplate: needs {title} or {id}, known fields only, max 2 folder levels, no dot folders", () => {
  assert.equal(validateTemplate("{artist} - {title}").ok, true);
  assert.equal(validateTemplate("{id}").ok, true);
  assert.match(validateTemplate("{artist}").error, /\{title\}/);
  assert.match(validateTemplate("{artist} {bogus} {title}").error, /unknown field \{bogus\}/);
  assert.match(validateTemplate("a/b/c/{title}").error, /folder levels/);
  assert.match(validateTemplate("../{title}").error, /not folder names/);
  assert.equal(validateTemplate("x".repeat(201) + "{title}").ok, false);
  assert.equal(validateTemplate(42).ok, false);
  assert.equal(validateTemplate("a\\{title}").ok, false);
});

test("ensureSubdirs creates nested plain folders and refuses a symlinked one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tpl-"));
  const out = ensureSubdirs(dir, ["Forss", "Soulhack"]);
  assert.equal(out, path.join(fs.realpathSync(dir), "Forss", "Soulhack"));
  assert.equal(ensureSubdirs(dir, ["Forss", "Soulhack"]), out, "reuses existing folders");
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "tpl-x-"));
  fs.symlinkSync(elsewhere, path.join(dir, "Link"));
  assert.throws(() => ensureSubdirs(dir, ["Link"]), /not a plain folder/);
  assert.equal(ensureSubdirs(dir, []), fs.realpathSync(dir));
});

// ---- prefs ----
test("prefs: defaults when missing/corrupt; round-trip; a bad saved template falls back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prefs-"));
  const file = path.join(dir, "dl-prefs.json");
  assert.deepEqual(prefs.load(fs, file), { ...prefs.DEFAULTS });
  fs.writeFileSync(file, "{not json");
  assert.equal(prefs.load(fs, file).template, DEFAULT_TEMPLATE);
  prefs.save(fs, file, { dir: dir, template: "{album}/{title}", setFolders: false });
  assert.deepEqual(prefs.load(fs, file), { version: 1, dir, template: "{album}/{title}", setFolders: false });
  fs.writeFileSync(file, JSON.stringify({ version: 1, dir: "relative/x", template: "{evil}", setFolders: "yes" }));
  assert.deepEqual(prefs.load(fs, file), { version: 1, dir: null, template: DEFAULT_TEMPLATE, setFolders: true });
});

test("prefs.validateDir: absolute, real, writable folders only; system folders and home root refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prefs-"));
  assert.deepEqual(prefs.validateDir(fs, dir), { ok: true, dir });
  for (const bad of ["", "relative", "/", "/System/Library", "/usr/local/x", "/Applications", "/Users", "a\0b", 7]) assert.equal(prefs.validateDir(fs, bad).ok, false, String(bad));
  assert.equal(prefs.validateDir(fs, "/Users/someone", { home: "/Users/someone" }).ok, false, "home itself");
  assert.match(prefs.validateDir(fs, path.join(dir, "missing")).error, /does not exist/);
  const created = prefs.validateDir(fs, path.join(dir, "Music", "Tunely"), { create: true });
  assert.equal(created.ok, true);
  assert.ok(fs.statSync(created.dir).isDirectory());
  fs.symlinkSync(dir, path.join(dir, "ln"));
  assert.match(prefs.validateDir(fs, path.join(dir, "ln")).error, /symlink/);
  fs.writeFileSync(path.join(dir, "f"), "x");
  assert.match(prefs.validateDir(fs, path.join(dir, "f")).error, /not a folder/);
});

test("prefs.effectiveDir falls back to the default (with a warning) when the saved folder vanished", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prefs-"));
  assert.deepEqual(prefs.effectiveDir(fs, { dir }, { defaultDir: "/d" }), { dir, isDefault: false, warning: null });
  const gone = prefs.effectiveDir(fs, { dir: path.join(dir, "gone") }, { defaultDir: "/d" });
  assert.equal(gone.dir, "/d");
  assert.match(gone.warning, /unavailable/);
  assert.deepEqual(prefs.effectiveDir(fs, { dir: null }, { defaultDir: "/d" }), { dir: "/d", isDefault: true, warning: null });
});

test("prefs.applyChange validates the template and never accepts a folder from the page", () => {
  const p = { ...prefs.DEFAULTS };
  assert.equal(prefs.applyChange(p, { template: "{album}/{title}" }).prefs.template, "{album}/{title}");
  assert.equal(prefs.applyChange(p, { template: "{x}" }).ok, false);
  const r = prefs.applyChange(p, { dir: "/etc", setFolders: false });
  assert.equal(r.prefs.dir, null, "dir is ignored here (folder changes go through the native picker)");
  assert.equal(r.prefs.setFolders, false);
  assert.equal(prefs.applyChange(p, null).ok, false);
});
