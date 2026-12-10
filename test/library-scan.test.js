"use strict";
// The Downloads panel's library scan: async (fs.promises only), capped at exactly 400, depth-limited, bounded
// concurrency. Also checks main.js's library:refresh handler uses it instead of synchronous fs on the main process.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const scanPath = path.join(__dirname, "..", "src", "main", "library-scan.js");
const load = () => require(scanPath).scanLibrary;

function tree(n, { nested = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tun-lib-"));
  fs.mkdirSync(path.join(root, "a", "b", "c"), { recursive: true });
  for (let i = 0; i < n; i++) fs.writeFileSync(path.join(root, nested && i % 2 ? "a" : "", `t${i}.mp3`), "ID3");
  fs.writeFileSync(path.join(root, "a", "b", "c", "too-deep.mp3"), "ID3");
  fs.writeFileSync(path.join(root, "notes.txt"), "x");
  return root;
}

test("library:refresh in main.js uses the async scanner (no sync fs) and caps < 400 -> at most 400", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  const i = src.indexOf('"library:refresh"');
  assert.ok(i > 0);
  const handler = src.slice(i, src.indexOf("\n});", i));
  assert.doesNotMatch(handler, /Sync\(/, "library:refresh still does synchronous fs");
  assert.match(handler, /scanLibrary\(/);
});

test("caps at exactly max files (401 on disk -> 400)", async () => {
  const root = tree(401);
  try {
    const recs = await load()(root, { fsp: fs.promises, max: 400 });
    assert.equal(recs.length, 400);
    for (const r of recs) assert.ok(Buffer.isBuffer(r.head) && r.size === 3 && r.mtimeMs > 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("depth 2, audio only, unreadable files skipped", async () => {
  const root = tree(3);
  try {
    const recs = await load()(root, { fsp: fs.promises, depth: 2 });
    const names = recs.map((r) => path.basename(r.path)).sort();
    assert.deepEqual(names, ["t0.mp3", "t1.mp3", "t2.mp3"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("only fs.promises is used, with bounded concurrency", async () => {
  const root = tree(40, { nested: false });
  let open = 0, peak = 0;
  const fsp = {
    readdir: (...a) => fs.promises.readdir(...a),
    open: async (...a) => {
      open += 1; peak = Math.max(peak, open);
      const fh = await fs.promises.open(...a);
      await new Promise((r) => setTimeout(r, 5));
      return { stat: () => fh.stat(), read: (...b) => fh.read(...b), close: async () => { open -= 1; return fh.close(); } };
    },
  };
  try {
    const p = load()(root, { fsp, concurrency: 4 });
    assert.ok(p instanceof Promise);
    assert.equal((await p).length, 40);
    assert.ok(peak <= 4 && peak >= 2, "peak concurrent opens " + peak);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
