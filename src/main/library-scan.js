// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Offline-library walk for the Downloads panel, off the main thread's critical path: fs.promises only (no sync
// calls), a hard cap on files (`max`, inclusive: never more than `max` records), a depth limit, and bounded
// read concurrency. Returns the { path, size, mtimeMs, head } records core/dl/library.js turns into entries.
const path = require("node:path");
const { AUDIO_EXT } = require("../../core/dl/library");

/**
 * @param {string} root
 * @param {{fsp: typeof import("fs").promises, max?: number, depth?: number, concurrency?: number, headBytes?: number}} o
 */
async function scanLibrary(root, { fsp, max = 400, depth = 2, concurrency = 8, headBytes = 65536 } = {}) {
  if (!fsp) throw new Error("scanLibrary needs fs.promises");
  const files = [];
  async function walk(dir, d) {
    if (d > depth || files.length >= max) return;
    let rows;
    try { rows = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const r of rows) {
      if (files.length >= max) return;
      const full = path.join(dir, r.name);
      if (r.isDirectory()) await walk(full, d + 1);
      else if (AUDIO_EXT.test(r.name)) files.push(full);
    }
  }
  await walk(root, 0);

  async function readOne(p) {
    let fh = null;
    try {
      fh = await fsp.open(p, "r");
      const st = await fh.stat();
      const head = Buffer.alloc(Math.min(headBytes, st.size));
      if (head.length) await fh.read(head, 0, head.length, 0);
      return { path: p, size: st.size, mtimeMs: st.mtimeMs, head };
    } catch (_) {
      return null; // unreadable file: skip
    } finally {
      if (fh) await fh.close().catch(() => {});
    }
  }

  const out = new Array(files.length).fill(null);
  let next = 0;
  const worker = async () => { while (next < files.length) { const i = next++; out[i] = await readOne(files[i]); } };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, files.length)) }, worker));
  return out.filter(Boolean);
}

module.exports = { scanLibrary };
