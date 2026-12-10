"use strict";
// No bundled style sheet may make a network request. A url() or @import that points anywhere but a data: URI is a
// request to someone else's server each time the rule applies: it tells that server the user's IP address and, for
// state-dependent rules (volume level, liked / followed), what the user is doing; and whoever owns the address can
// change or remove the file. The Darkcloud theme used to load its 31 icons from a branch of another repository.
//
// Covers every .css file that ships: the themes injected into the SoundCloud page and the app's own windows.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const DIRS = ["themes", "app/lib/css", "src/mini", "src/ravewin"];
const FILES = DIRS.flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith(".css")).sort().map((f) => d + "/" + f));

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
// url("…") | url('…') | url(bare). A quoted argument may contain parentheses and the other quote (SVG data URIs do).
const URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']*))\s*\)/gi;
function urls(css) {
  const out = [];
  let m;
  URL_RE.lastIndex = 0;
  while ((m = URL_RE.exec(css))) out.push((m[1] ?? m[2] ?? m[3]).trim());
  return out;
}
const short = (u) => (u.length > 90 ? u.slice(0, 90) + "…" : u);

test("the list of bundled style sheets is the one this test was written for", () => {
  // every .css in the tree outside node_modules must be in one of the four folders above, or it escapes the check
  const found = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git" || e.name === "out" || e.name === "dist") continue;
      const rel = dir ? dir + "/" + e.name : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".css")) found.push(rel);
    }
  })("");
  assert.deepEqual(found.sort(), [...FILES].sort());
  assert.ok(FILES.length >= 19, "found " + FILES.length + " style sheets");
});

for (const file of FILES) {
  test(file + " makes no network request: no url() other than data:, no @import", () => {
    const live = stripComments(fs.readFileSync(path.join(ROOT, file), "utf8"));
    const remote = urls(live).filter((u) => !/^data:/i.test(u));
    assert.deepEqual(remote.map(short), [], "url() that is not a data: URI");
    assert.doesNotMatch(live, /@import\b/i, "@import");
    // nothing url-like may be left once the data: URIs are taken out (an url( form the parser above does not know,
    // or an address handed to image-set() / src: as a bare string)
    const rest = live.replace(URL_RE, "");
    assert.doesNotMatch(rest, /url\(/i, "an url( the parser did not understand");
    assert.doesNotMatch(rest, /(?:https?|ftp|wss?):\/\//i, "an address outside a data: URI");
    assert.doesNotMatch(rest, /["'(\s]\/\/[a-z0-9]/i, "a protocol-relative address");
  });
}

test("the comment stripper and the url() parser see what a browser sees", () => {
  const sample = [
    `/* a{background:url("https://commented.invalid/a.png")} */`,
    `a{background:url("https://x.invalid/1.png")}`,
    `b{background:url('https://x.invalid/2.png')}`,
    `c{background:url(https://x.invalid/3.png)}`,
    `d{background:URL( "//x.invalid/4.png" )}`,
    `e{background:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><path d='M0 0(1)'/></svg>")}`,
  ].join("\n");
  assert.deepEqual(urls(stripComments(sample)).filter((u) => !/^data:/i.test(u)),
    ["https://x.invalid/1.png", "https://x.invalid/2.png", "https://x.invalid/3.png", "//x.invalid/4.png"]);
});

test("Darkcloud carries its 31 icons itself, as real PNG files", () => {
  const live = stripComments(fs.readFileSync(path.join(ROOT, "themes/darkCloud.css"), "utf8"));
  const all = urls(live);
  assert.equal(all.length, 35, "35 rules use an icon, as before");
  assert.equal(new Set(all).size, 31, "31 different icons, as before");
  for (const u of new Set(all)) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(u);
    assert.ok(m, "a base64 PNG data URI: " + short(u));
    const bytes = Buffer.from(m[1], "base64");
    assert.equal(bytes.toString("base64"), m[1], "clean base64");
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "PNG signature");
    assert.equal(bytes.subarray(12, 16).toString("latin1"), "IHDR", "PNG header chunk");
    assert.equal(bytes.subarray(-8, -4).toString("latin1"), "IEND", "PNG end chunk: the file is whole");
  }
});

test("the notices file says where the Darkcloud icons came from, pinned to a commit", () => {
  const notices = fs.readFileSync(path.join(ROOT, "THIRD-PARTY-NOTICES.md"), "utf8");
  const row = notices.split("\n").find((l) => /^\| Darkcloud \|/.test(l));
  assert.ok(row, "the Darkcloud row");
  assert.match(row, /AlirezaKJ\/BetterSoundCloud/);
  assert.match(row, /\b[0-9a-f]{40}\b/, "a full commit SHA, not a branch name");
  assert.match(row, /MIT/);
});
