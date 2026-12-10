// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Pure helpers for turning untrusted (remote) track titles into safe local file names.
const fs = require("node:fs");
const path = require("node:path");

const MAX_BYTES = 150;

function truncateBytes(s, max) {
  let out = "";
  for (const ch of s) {
    if (Buffer.byteLength(out + ch) > max) break;
    out += ch;
  }
  return out;
}

function clean(name) {
  let s = typeof name === "string" ? name : "";
  s = s.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
  s = s.replace(/[\\/:*?"<>|]/g, "_");
  s = s.replace(/\.{2,}/g, "_");
  s = s.trim().replace(/^\.+/, "").replace(/\.+$/, "").trim();
  s = truncateBytes(s, MAX_BYTES).trim();
  return !s || /^[_\s]+$/.test(s) ? "" : s;
}

/** Untrusted title -> a single safe path segment (never empty, no separators, no "..", no control chars).
 *  The fallback is sanitised the same way; if it is unusable too, "audio" is returned. */
function sanitizeFilename(name, fallback = "audio") {
  return clean(name) || clean(fallback) || "audio";
}

/** Join `name` onto `dir`; throw if the result would land outside `dir`. */
function resolveInside(dir, name) {
  const base = path.resolve(dir);
  const full = path.resolve(base, name);
  if (path.dirname(full) !== base) throw new Error("path escapes destination");
  return full;
}

/**
 * Create a NEW file inside `dir` and return { fd, target }. Refuses a symlinked destination directory,
 * opens with O_CREAT|O_EXCL|O_NOFOLLOW (never follows or overwrites an existing entry - including a
 * symlink - and picks "name (n).ext" instead).
 */
function openNewFile(dir, name, hooks = {}) {
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error("destination directory is a symlink");
  const base = fs.realpathSync(dir);
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
  for (let i = 0; i < 1000; i++) {
    const target = resolveInside(base, i === 0 ? name : `${stem} (${i})${ext}`);
    try {
      const fd = fs.openSync(target, flags, 0o644);
      if (hooks.afterOpen) hooks.afterOpen(target); // test seam: simulate a racing directory swap
      // Re-verify after the open: the fd must be the very file now at `target`, and the parent must
      // still be the directory we validated. Narrows (does not fully close) the check-then-open race.
      let ok = false;
      try {
        const a = fs.fstatSync(fd), b = fs.lstatSync(target);
        ok = a.dev === b.dev && a.ino === b.ino && fs.realpathSync(path.dirname(target)) === base;
      } catch (_) { ok = false; }
      if (!ok) { fs.closeSync(fd); throw new Error("destination changed while creating the file; aborted"); }
      return { fd, target };
    } catch (err) {
      if (err.code !== "EEXIST" && err.code !== "ELOOP") throw err;
    }
  }
  throw new Error("could not find a free file name");
}

// ---- file name templates (downloader) -------------------------------------------------------------
// "{artist} - {title}", "{album}/{track} - {title}" ... Every field value comes from SoundCloud (untrusted), so
// values are sanitised on their own (a "/" in a title can never create a folder) and then every rendered segment
// is sanitised again. At most MAX_SEGMENTS path segments (folders + file name).

const TEMPLATE_TOKENS = ["artist", "title", "album", "track", "year", "id", "uploader"];
const DEFAULT_TEMPLATE = "{artist} - {title}";
const MAX_SEGMENTS = 3;
const MAX_TEMPLATE = 200;

/** -> { ok:true, value } | { ok:false, error } */
function validateTemplate(t) {
  if (typeof t !== "string") return { ok: false, error: "template must be text" };
  const v = t.trim();
  if (!v) return { ok: false, error: "template is empty" };
  if (v.length > MAX_TEMPLATE) return { ok: false, error: "template is too long" };
  if (/[\u0000-\u001f\\]/.test(v)) return { ok: false, error: "template has a control character or a backslash" };
  const used = [...v.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
  const unknown = used.filter((n) => !TEMPLATE_TOKENS.includes(n));
  if (unknown.length) return { ok: false, error: "unknown field {" + unknown[0] + "}; use " + TEMPLATE_TOKENS.map((n) => "{" + n + "}").join(" ") };
  if (!used.includes("title") && !used.includes("id")) return { ok: false, error: "template needs {title} (or {id}) so files don't collide" };
  if (v.split("/").filter((s) => s.trim()).length > MAX_SEGMENTS) return { ok: false, error: "at most " + (MAX_SEGMENTS - 1) + " folder levels" };
  if (v.split("/").some((s) => /^\s*\.+\s*$/.test(s))) return { ok: false, error: "'.' and '..' are not folder names" };
  return { ok: true, value: v };
}

/**
 * Render a template into safe path segments (folders..., file stem). Never returns an empty list: a template that
 * renders to nothing falls back to the sanitised title. `fields`: { artist, title, album, track, year, id, uploader }.
 */
function renderTemplate(template, fields = {}) {
  const tv = validateTemplate(template);
  const tpl = tv.ok ? tv.value : DEFAULT_TEMPLATE;
  const value = (name) => {
    let v = fields[name];
    if (name === "track") { const n = Number(v); return Number.isInteger(n) && n > 0 ? String(n).padStart(2, "0") : ""; }
    if (v == null) return "";
    return clean(String(v)); // already safe: no separators, no control chars, no dot runs
  };
  const segs = tpl.split("/").map((s) => s.trim()).filter(Boolean).slice(0, MAX_SEGMENTS).map((seg) => {
    const raw = seg.replace(/\{([a-z]+)\}/g, (_m, n) => value(n));
    // tidy separators left dangling by empty fields: "- Title", "Artist - ", "01 -  - x"
    return clean(raw.replace(/\s*-\s*(?=-|$)/g, "").replace(/^\s*-\s*/, "").replace(/\s{2,}/g, " "));
  });
  const stem = segs.pop();
  const dirs = segs.filter(Boolean);
  return [...dirs, stem || sanitizeFilename(fields.title, fields.id ? String(fields.id) : "audio")];
}

/**
 * Create (or reuse) nested folders under `dir`, each a single sanitised segment, refusing symlinks at every
 * level. Returns the absolute path of the deepest folder.
 */
function ensureSubdirs(dir, segments) {
  let cur = fs.realpathSync(dir);
  for (const raw of segments || []) {
    const seg = sanitizeFilename(raw);
    const next = resolveInside(cur, seg);
    try { fs.mkdirSync(next); } catch (err) { if (err.code !== "EEXIST") throw err; }
    const st = fs.lstatSync(next);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("destination folder is not a plain folder: " + seg);
    cur = next;
  }
  return cur;
}

module.exports = { sanitizeFilename, resolveInside, openNewFile, validateTemplate, renderTemplate, ensureSubdirs, TEMPLATE_TOKENS, DEFAULT_TEMPLATE };
