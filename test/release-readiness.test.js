// Release readiness: what a first public release promises a brand-new user, checked against the repo itself.
// Packaging (ad-hoc signature, what ships), licence and notices, and README claims that have a number or a file behind them.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const cfg = require("../forge.config.js");
const pkg = require("../package.json");

// ---- packaging -------------------------------------------------------------------------------------------------

test("ad-hoc signing: codesign re-seals then verifies the bundle on macOS, and does nothing elsewhere", () => {
  const { adhocSign } = require("../scripts/adhoc-sign.js");
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args]); };
  assert.equal(adhocSign("/x/BetterMusicMac.app", { platform: "darwin", run }), true);
  assert.deepEqual(calls, [
    ["codesign", "--force", "--deep", "--sign", "-", "/x/BetterMusicMac.app"],
    ["codesign", "--verify", "--deep", "--strict", "/x/BetterMusicMac.app"],
  ]);
  calls.length = 0;
  assert.equal(adhocSign("/x/BetterMusicMac", { platform: "linux", run }), false);
  assert.equal(adhocSign("/x/BetterMusicMac", { platform: "win32", run }), false);
  assert.deepEqual(calls, []);
});

test("forge re-seals the packaged macOS app after packaging (Electron's own ad-hoc seal breaks when Info.plist is rewritten)", async () => {
  assert.equal(typeof (cfg.hooks && cfg.hooks.postPackage), "function", "forge.config.js hooks.postPackage");
  const signed = [];
  const sign = (p) => { signed.push(p); return true; };
  await cfg.hooks.postPackage({ packagerConfig: { name: "BetterMusicMac" } }, { platform: "darwin", arch: "arm64", outputPaths: ["/out/BetterMusicMac-darwin-arm64"] }, sign);
  assert.deepEqual(signed, [path.join("/out/BetterMusicMac-darwin-arm64", "BetterMusicMac.app")]);
  signed.length = 0;
  await cfg.hooks.postPackage({ packagerConfig: { name: "BetterMusicMac" } }, { platform: "win32", arch: "x64", outputPaths: ["/out/BetterMusicMac-win32-x64"] }, sign);
  assert.deepEqual(signed, [], "only macOS bundles are signed");
  // a real Developer ID signature (osxSign) must never be replaced by an ad-hoc one
  await cfg.hooks.postPackage({ packagerConfig: { name: "BetterMusicMac", osxSign: {} } }, { platform: "darwin", arch: "arm64", outputPaths: ["/out/a"] }, sign);
  assert.deepEqual(signed, []);
});

test("the package ships the licence and notices, and leaves out docs, build config and the unused Ace builds", () => {
  const ign = cfg.packagerConfig.ignore;
  const hit = (p) => ign.some((r) => r.test(p));
  for (const p of ["/LICENSE", "/NOTICE", "/THIRD-PARTY-NOTICES.md", "/node_modules/ace-builds/src-min-noconflict/ace.js",
    "/node_modules/ace-builds/src-min-noconflict/worker-css.js", "/node_modules/ace-builds/LICENSE", "/node_modules/ace-builds/package.json"]) assert.ok(!hit(p), "ships " + p);
  for (const p of ["/README.md", "/CHANGELOG.md", "/CONTRIBUTING.md", "/SECURITY.md", "/forge.config.js", "/.git/config", "/.github/workflows/ci.yml", "/.npmrc", "/.vscode/settings.json",
    "/node_modules/ace-builds/src/ace.js", "/node_modules/ace-builds/src-min/ace.js", "/node_modules/ace-builds/src-noconflict/ace.js"]) assert.ok(hit(p), "leaves out " + p);
  assert.deepEqual(cfg.packagerConfig.extraResource, ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.md"], "readable copies in Contents/Resources");
  // the shell loads Ace only from src-min-noconflict; if that ever changes, the ignore list above is wrong
  const aceRefs = [...read("app/index.html").matchAll(/node_modules\/ace-builds\/([\w-]+)\//g)].map((m) => m[1]);
  assert.ok(aceRefs.length > 0);
  assert.deepEqual([...new Set(aceRefs)], ["src-min-noconflict"]);
});

// ---- licence and notices ---------------------------------------------------------------------------------------

test("LICENSE is the PolyForm Noncommercial 1.0.0 text; NOTICE keeps BetterMusicMac's and the upstream BetterSoundCloud copyright lines", () => {
  assert.match(read("LICENSE"), /^# PolyForm Noncommercial License 1\.0\.0\n/);
  const notice = read("NOTICE");
  assert.match(notice, /Copyright \(c\) 2023 Alireza Karimi Jafari/);
  assert.match(notice, /Copyright \(c\) 2026 Jed Brown/);
});

test("THIRD-PARTY-NOTICES names every runtime dependency, the bundled visualizer code and every third-party theme author", () => {
  const notices = read("THIRD-PARTY-NOTICES.md");
  for (const dep of Object.keys(pkg.dependencies)) assert.ok(notices.includes(dep), "runtime dependency " + dep);
  for (const name of ["BetterSoundCloud", "Butterchurn", "butterchurn-presets", "RAVE LIVE", "castlabs", "Widevine", "Material"]) assert.ok(notices.includes(name), name);
  const { THEMES } = require("../core/themes.js");
  for (const name of ["Glisse", "Kelvin Zhang", "Darkcloud", "MateusRosolem"]) assert.ok(notices.includes(name), name);
  for (const t of THEMES) {
    if (t.author === "BetterMusicMac" || t.author === "SoundCloud") continue;
    assert.ok(notices.includes(t.name), "theme " + t.name);
    for (const who of String(t.author).split(/\s+w\/\s+/)) assert.ok(notices.includes(who), "theme author " + who);
  }
});

// ---- README claims with a number or a file behind them ---------------------------------------------------------

test("README: disclaimer, first-launch steps for an unsigned app, and the Node version Electron needs", () => {
  const readme = read("README.md");
  assert.match(readme, /Not affiliated with SoundCloud/i);
  assert.match(readme, /xattr -dr com\.apple\.quarantine/);
  assert.match(readme, /Open Anyway/);
  const need = require("../node_modules/electron/package.json").engines.node.replace(/[^\d.]/g, ""); // ">= 22.12.0" -> "22.12.0"
  const [maj, min] = need.split(".");
  assert.ok(readme.includes(`Node.js](https://nodejs.org) ${maj}.${min}`), `README asks for Node ${maj}.${min} or newer (electron engines: ${need})`);
});

test("README: the Rave preset and look counts match the code", () => {
  const readme = read("README.md");
  const { MILK_PRESETS } = require("../core/rave-presets.js");
  assert.ok(readme.includes(`**${MILK_PRESETS.length} MilkDrop presets**`), `README says ${MILK_PRESETS.length} MilkDrop presets`);
  const looks = (read("plugins/rave-looks.js").match(/id: "rl-/g) || []).length;
  assert.ok(readme.includes(`**${looks} looks ported from`), `README says ${looks} RAVE LIVE looks`);
});

test("README, CHANGELOG and the release notes link only to files that exist, and carry no personal paths", () => {
  for (const f of ["README.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "NOTICE", "THIRD-PARTY-NOTICES.md", "docs/RELEASE_NOTES_DRAFT.md"]) {
    const text = read(f);
    assert.doesNotMatch(text, /\/Users\/[a-z]/i, f + " has a personal path");
    for (const m of text.matchAll(/\]\((?!https?:|mailto:|#)([^)\s#]+)(#[^)]*)?\)/g)) {
      assert.ok(fs.existsSync(path.join(ROOT, path.dirname(f), m[1])), `${f} links to missing ${m[1]}`);
    }
  }
});

test("CHANGELOG has an entry for the version in package.json; package.json points at the public repo", () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  const log = read("CHANGELOG.md");
  assert.ok(log.includes(pkg.version), "CHANGELOG mentions " + pkg.version);
  assert.equal(pkg.repository && pkg.repository.url, "git+https://github.com/jedbrnth-eng/enhanced-soundcloud-mac.git");
  assert.equal(pkg.bugs && pkg.bugs.url, "https://github.com/jedbrnth-eng/enhanced-soundcloud-mac/issues");
  assert.equal(pkg.homepage, "https://github.com/jedbrnth-eng/enhanced-soundcloud-mac#readme");
  assert.equal(pkg.license, "PolyForm-Noncommercial-1.0.0");
});
