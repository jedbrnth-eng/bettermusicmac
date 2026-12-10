const test = require("node:test");
const assert = require("node:assert/strict");
const cfg = require("../forge.config.js");

test("packaging excludes tests, docs, scripts and old build output but keeps app code", () => {
  const ign = cfg.packagerConfig.ignore;
  const hit = (p) => ign.some((r) => r.test(p));
  for (const p of ["/test/x.test.js", "/docs/screenshots/a.png", "/scripts/make-dmg.sh", "/dist/BetterMusicMac-darwin-arm64", "/out/x", "/.git/config", "/package-lock.json"]) assert.ok(hit(p), p);
  for (const p of ["/main.js", "/package.json", "/app/index.html", "/core/time.js", "/src/shell/preload.js", "/src/guest/preload.js", "/src/main/bsc-import.js", "/core/bsc-cookies.js", "/plugins/SCI.js", "/themes/SCI.css", "/node_modules/ace-builds/src-min-noconflict/ace.js", "/LICENSE"]) assert.ok(!hit(p), p);
});

test("packaging ships an allowlist at the root: no cookies, notes, agent or placeholder files", () => {
  const ign = cfg.packagerConfig.ignore;
  const hit = (p) => ign.some((r) => r.test(p));
  for (const p of ["/cookies.json", "/cookies.txt", "/notes.txt", "/AGENTS.md", "/TRADEMARKS.md", "/.env", "/secrets.json", "/anything-new.js"]) assert.ok(hit(p), p);
  for (const p of ["/NOTICE", "/THIRD-PARTY-NOTICES.md", "/themes/tunely-base.css", "/node_modules/electron-squirrel-startup/index.js"]) assert.ok(!hit(p), p);
});

test("cookies.json is a development convenience only: never loaded by a packaged app", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "main.js"), "utf8");
  assert.match(src, /if \(!app\.isPackaged && fs\.existsSync\(cookiesPath\)\)/);
});
