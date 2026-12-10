// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// The licence story has to be the same everywhere a reader can meet it: package.json, LICENSE, the SPDX line at the
// top of every source file, the NOTICE that keeps upstream's MIT terms, and the README. Plus: files that were
// deleted on purpose stay deleted and unreferenced.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pkg = require("../package.json");
const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);

const SPDX = "PolyForm-Noncommercial-1.0.0"; // a valid SPDX id: https://spdx.org/licenses/PolyForm-Noncommercial-1.0.0.html
// The licence this project used for one day before the switch. Spelled in two halves so this file passes its own check.
const OLD = "G" + "PL";
const isBinary = (f) => /\.(png|icns|ico|jpg|gif)$/.test(f);

// ---- one licence, said the same way everywhere -----------------------------------------------------------------

test("package.json, the lockfile and LICENSE name the same licence: PolyForm Noncommercial 1.0.0, unedited text", () => {
  assert.equal(pkg.license, SPDX);
  assert.equal(JSON.parse(read("package-lock.json")).packages[""].license, SPDX);
  const lic = read("LICENSE");
  const lines = lic.split("\n");
  assert.equal(lines[0], "# PolyForm Noncommercial License 1.0.0", "LICENSE first line");
  assert.equal(lines[2], "<https://polyformproject.org/licenses/noncommercial/1.0.0>");
  // The unmodified file PolyForm-Noncommercial-1.0.0.md from https://github.com/polyformproject/polyform-licenses
  // (commit 9c032bcb6b44a68f90efddd1060cf71d4e6fd7ce), the source the licence's own page
  // https://polyformproject.org/licenses/noncommercial/1.0.0/ links to. Fetched 14 Nov 2026 with
  //   gh api repos/polyformproject/polyform-licenses/contents/PolyForm-Noncommercial-1.0.0.md -H 'Accept: application/vnd.github.raw'
  assert.equal(crypto.createHash("sha256").update(lic).digest("hex"), "c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5");
  // the licensor's notice lives next to the licence, never inside it
  assert.doesNotMatch(lic, /Jed Brown|BetterMusicMac/);
});

// Source files that must carry an SPDX line. themes/ and app/lib/css/ are style sheets with their own authors and
// are covered by THIRD-PARTY-NOTICES.md instead.
const isSource = (f) => /\.(js|sh|py)$/.test(f) && /^(main\.js$|forge\.config\.js$|core\/|src\/|plugins\/|scripts\/|app\/lib\/js\/)/.test(f) || f === "test/licence.test.js";
// Generated from two MIT packages; its header is the upstream MIT notice, not ours.
const VENDORED = new Set(["plugins/rave-vendor.js"]);
// Byte-for-byte BetterSoundCloud files stay under upstream's MIT terms.
const UNCHANGED_UPSTREAM = new Set(["app/lib/js/LSDB.js"]);
// Being rewritten in a separate change; it gets its header there. If it has one, it must agree like any other file.
const PENDING = new Set([]);
const spdxOf = (f) => {
  const m = read(f).split("\n").slice(0, 5).join("\n").match(/SPDX-License-Identifier: ([^\n*]+)/);
  return m ? m[1].trim() : null;
};

test("every source file has an SPDX line in its first five lines, and it agrees with package.json", () => {
  const files = tracked.filter((f) => isSource(f) && !VENDORED.has(f));
  assert.ok(files.length > 100, "found the source tree (" + files.length + " files)");
  const missing = [], wrong = [];
  for (const f of files) {
    const id = spdxOf(f);
    if (!id) { if (!PENDING.has(f)) missing.push(f); continue; }
    // "PolyForm-Noncommercial-1.0.0 AND MIT": a BetterSoundCloud (MIT) file that BetterMusicMac changed. "MIT" alone: an unchanged one.
    const ok = UNCHANGED_UPSTREAM.has(f) ? id === "MIT" : (id === pkg.license || id === pkg.license + " AND MIT");
    if (!ok) wrong.push(f + ": " + id);
  }
  assert.deepEqual(missing, [], "add `// SPDX-License-Identifier: " + SPDX + "` as the first line of each");
  assert.deepEqual(wrong, []);
});

test("the old licence is named nowhere except the third-party notes, and the vendored visualizer keeps its MIT notice", () => {
  // THIRD-PARTY-NOTICES.md may name it: FFmpeg inside Electron, and the note that no dependency uses it.
  const hits = [];
  for (const f of tracked) {
    if (isBinary(f) || f === "THIRD-PARTY-NOTICES.md") continue;
    read(f).split("\n").forEach((l, i) => { if (l.includes(OLD)) hits.push(f + ":" + (i + 1)); });
  }
  assert.deepEqual(hits, []);
  for (const l of read("THIRD-PARTY-NOTICES.md").split("\n")) {
    if (l.includes(OLD)) assert.match(l, /FFmpeg|RAVE LIVE|None of them is|No package/, "unexpected mention: " + l);
  }
  const head = read("plugins/rave-vendor.js").slice(0, 2000);
  assert.match(head, /MIT License, Copyright \(c\) 2013-2018 Jordan Berg/);
  assert.match(head, /Permission is hereby granted, free of charge/);
  assert.match(read("node_modules/butterchurn/LICENSE"), /Copyright \(c\) 2013-2018 Jordan Berg/, "the header quotes the package's own copyright line");
});

// ---- upstream's MIT notice is kept word for word ---------------------------------------------------------------

const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

// The line the licence's Notices clause tells everyone who passes the app on to keep.
const REQUIRED_NOTICE = "Required Notice: Copyright (c) 2026 Jed Brown (https://github.com/jedbrnth-eng)";

test("NOTICE keeps BetterSoundCloud's MIT copyright line and permission notice verbatim, and ships with the app", () => {
  const notice = read("NOTICE");
  assert.ok(notice.includes("MIT License\n\nCopyright (c) 2023 Alireza Karimi Jafari\n\n" + MIT_TEXT), "upstream LICENSE text, unchanged");
  assert.ok(notice.includes("PolyForm Noncommercial License 1.0.0") && notice.includes(SPDX));
  assert.ok(notice.includes("https://polyformproject.org/licenses/noncommercial/1.0.0"), "the URL the Notices clause asks for");
  assert.ok(notice.split("\n").includes(REQUIRED_NOTICE), "a plain-text line that begins with `Required Notice:`");
  assert.ok(notice.indexOf(REQUIRED_NOTICE) < notice.indexOf("MIT License"), "our notice is not mixed into upstream's");
  assert.match(notice, /https:\/\/github\.com\/AlirezaKJ\/BetterSoundCloud/);
  const cfg = require("../forge.config.js");
  assert.ok(cfg.packagerConfig.extraResource.includes("NOTICE"));
  assert.ok(!cfg.packagerConfig.ignore.some((r) => r.test("/NOTICE")), "NOTICE is inside the app too");
});

// ---- every package that ships is credited with the licence it declares ------------------------------------------

test("THIRD-PARTY-NOTICES lists every package the app installs for runtime, with the licence that package declares", () => {
  const notices = read("THIRD-PARTY-NOTICES.md");
  const lock = JSON.parse(read("package-lock.json")).packages;
  // Licences read as allowing the package to be passed on inside this app. MPL-2.0 stays MPL for its own files.
  const SHIP_OK = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Apache-2.0", "MPL-2.0"]);
  assert.match(notices, /\| Package \| Version \| Licence \| May be redistributed with this app \| Source \|/);
  let n = 0;
  for (const [loc, meta] of Object.entries(lock)) {
    if (!loc || meta.dev || meta.link) continue; // "" is BetterMusicMac itself; dev: build tools that never ship
    const name = loc.replace(/^.*node_modules\//, "");
    const declared = JSON.parse(read(loc + "/package.json")).license;
    assert.ok(SHIP_OK.has(declared), `${name}: ${declared} is not on the list of licences checked as fine to ship`);
    const row = notices.split("\n").find((l) => l.startsWith("| " + name + " |"));
    assert.ok(row, "no row for " + name);
    assert.ok(row.includes("| " + declared + " |"), `${name}: notices row should say ${declared}`);
    assert.match(row.split("|")[4], /^ (yes|no|unclear)\b/, name + ": redistribution column says yes, no or unclear");
    if (declared === "MPL-2.0") assert.match(row.split("|")[4], /stays MPL-2\.0/, name);
    n++;
  }
  assert.ok(n >= 40, "runtime packages checked: " + n);
});

test("README: licence badge, a Credits section, and a plain-words Licence section that does not call the app open source", () => {
  const readme = read("README.md");
  assert.match(readme, /badge\/license-PolyForm%20Noncommercial%201\.0\.0-/);
  assert.doesNotMatch(readme, /license-MIT|\*\*MIT licence\.\*\*/);
  assert.match(readme, /^## Credits$/m);
  assert.match(readme, /^## Licence$/m);
  const credits = readme.slice(readme.indexOf("\n## Credits\n"), readme.indexOf("\n## Licence\n"));
  for (const who of ["BetterSoundCloud", "Alireza Karimi Jafari", "castlabs", "Electron", "Ghostery", "Butterchurn", "butterchurn-presets",
    "Ace", "@xhayper/discord-rpc", "cross-fetch", "Material", "LRCLIB", "Last.fm", "Discord", "Contributors"]) assert.ok(credits.includes(who), "Credits names " + who);
  const licence = readme.slice(readme.indexOf("\n## Licence\n"));
  assert.ok(licence.includes("PolyForm Noncommercial License 1.0.0") && licence.includes(SPDX));
  assert.match(licence, /free to use, modify and share/i);
  assert.match(licence, /noncommercial/i);
  assert.match(licence, /sell/i);
  assert.match(licence, /permission/i);
  assert.match(licence, /contributions? (are )?welcome/i);
  assert.match(licence, /source-available/i);
  assert.ok(licence.split("\n").includes(REQUIRED_NOTICE), "README repeats the Required Notice line");
  assert.match(licence, /\[TRADEMARKS\.md\]\(TRADEMARKS\.md\)/);
});

test("nothing calls the app open source or free software", () => {
  // The licence limits commercial use, so it does not meet the Open Source Definition. "Source-available" is the honest word.
  const claim = new RegExp(["open.?" + "source", "FO" + "SS", "free " + "software", "lib" + "re"].join("|"), "i");
  const hits = [];
  for (const f of tracked) {
    if (isBinary(f) || f === "package-lock.json" || f === "LICENSE" || f === "test/licence.test.js" || /^(themes|app\/lib\/css)\//.test(f)) continue;
    read(f).split("\n").forEach((l, i) => { if (claim.test(l)) hits.push(f + ":" + (i + 1) + ": " + l.trim().slice(0, 120)); });
  }
  // The only allowed mentions say that the app is NOT open source.
  assert.deepEqual(hits.filter((h) => !/\bnot\b[^.]*open.source/i.test(h)), []);
  assert.doesNotMatch(pkg.description + " " + pkg.keywords.join(" "), claim);
});

test("CONTRIBUTING: contributions come in under the project's licence, with a sign-off, and say why", () => {
  const c = read("CONTRIBUTING.md");
  assert.ok(c.includes(SPDX));
  assert.doesNotMatch(c, /MIT licence\]\(LICENSE\)/);
  assert.match(c, /Signed-off-by: /);
  assert.match(c, /git commit -s/);
  assert.match(c, /developercertificate\.org/);
  assert.match(c, /licensed under (the project's|BetterMusicMac's) licence/i);
  assert.match(c, /other terms/i);
  assert.match(c, /commercial (exception|licence)/i, "says why the sign-off is asked for");
});

test("TRADEMARKS.md: name and logo are outside the code licence; the name is filled in, no placeholder left", () => {
  const t = read("TRADEMARKS.md");
  assert.match(t, /not covered by/i);
  assert.match(t, /different name/i);
  assert.match(t, /icon|logo/i);
  assert.match(t, /a fork of/i);
  assert.match(t, /"BetterMusicMac"/);
  for (const f of tracked) if (!isBinary(f) && f !== "test/licence.test.js") assert.ok(!read(f).includes("<APP NAME>") && !read(f).includes("PLACEHOLDER (new name"), f);
  assert.ok(tracked.includes("TRADEMARKS.md"), "TRADEMARKS.md is committed");
});

test("the About text and the app's copyright string name the licence the same way", () => {
  const about = read("app/index.html");
  assert.match(about, /PolyForm Noncommercial License 1\.0\.0/);
  assert.match(about, /noncommercial/);
  assert.ok(require("../forge.config.js").packagerConfig.appCopyright.includes(SPDX));
});

// ---- deleted on purpose ----------------------------------------------------------------------------------------

test("the SoundCloud logo file and the upstream demo screenshot are gone and nothing refers to them", () => {
  const gone = ["app/lib/assets/sc-icon-nobg.png", "app/lib/assets/readme/demo.png"];
  for (const f of gone) {
    assert.ok(!fs.existsSync(path.join(ROOT, f)), f + " still exists");
    assert.ok(!tracked.includes(f), f + " is still tracked");
  }
  assert.ok(!fs.existsSync(path.join(ROOT, "app/lib/assets/readme")), "empty readme asset folder is gone too");
  const needles = ["sc-icon-nobg", "assets/readme", "demo.png"];
  for (const f of tracked) {
    if (f === "test/licence.test.js" || isBinary(f)) continue;
    const text = read(f);
    for (const n of needles) assert.ok(!text.includes(n), f + " mentions " + n);
  }
});

// ---- nothing personal in the tree -------------------------------------------------------------------------------

test("no personal paths, mail domains or agent tooling paths in any tracked text file", () => {
  const bad = new RegExp(["icl" + "oud", "/Users/" + "jedbrn", "\\." + "hermes"].join("|"), "i");
  for (const f of tracked) {
    if (/\.(png|icns|ico|jpg|gif)$/.test(f)) continue;
    const hit = read(f).split("\n").find((l) => bad.test(l));
    assert.equal(hit, undefined, f + ": " + hit);
  }
});
