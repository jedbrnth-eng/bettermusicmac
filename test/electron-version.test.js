const test = require("node:test");
const assert = require("node:assert/strict");
const pkg = require("../package.json");
const lock = require("../package-lock.json");

// castlabs supports the three newest stable majors (43, 44 and 45 when this was written); 42.x stopped
// getting security fixes when 45 shipped. The app has no auto-update, so the pin is an exact tag and
// package.json and the lock must agree on it. Check the castlabs wiki's "Supported versions" table
// before every release and move the pin when this major drops off it.
test("electron is pinned to castlabs 45.5.0 in package.json and the lockfile", () => {
  assert.equal(pkg.devDependencies.electron, "github:castlabs/electron-releases#v45.5.0+wvcus");
  assert.equal(lock.packages["node_modules/electron"].version, "45.5.0+wvcus");
  assert.match(lock.packages["node_modules/electron"].resolved, /castlabs\/electron-releases\.git#8e5ec3a25bf03b02c8bb6a67712b7982e9affaca$/);
  assert.equal(lock.packages[""].devDependencies.electron, pkg.devDependencies.electron);
});

// THIRD-PARTY-NOTICES.md ships inside the app and says which Electron build is in it.
test("THIRD-PARTY-NOTICES.md names the Electron version in the lockfile", () => {
  const version = lock.packages["node_modules/electron"].version;
  const notices = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "THIRD-PARTY-NOTICES.md"), "utf8");
  assert.ok(notices.includes(`(https://github.com/castlabs/electron-releases) ${version} |`), "the Runtime table names " + version);
  assert.ok(notices.includes(`| electron | ${version} |`), "the package table names " + version);
});
