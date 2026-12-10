// End-to-end: launch the real app with a throwaway profile, switch through the BetterMusicMac presets and check the layout at
// the minimum window size (test/e2e/shots-harness.cjs): no control leaves the window, every sidebar link is reachable,
// and a picture of each view is written. Opens a BetterMusicMac window for about a minute (muted). Run: npm run test:e2e
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron");
const HARNESS = path.join(__dirname, "shots-harness.cjs");
const THEMES = (process.env.SHOT_THEMES || "tunely-night,liquid-glass,liquid-glass-light,walnut,aluminium,graphite,tty").split(",");

test("minimum window size (720x480): nothing clipped in preferences, downloads panel or palette, in every preset", { timeout: 400000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-shots-"));
  try {
    const out = path.join(profile, "result.json");
    const r = spawnSync(electron, [HARNESS, `--user-data-dir=${profile}`], {
      env: { ...process.env, E2E_PROFILE: profile, E2E_OUT: out, SHOT_DIR: path.join(profile, "shots"), SHOT_THEMES: THEMES.join(","), SHOT_VIEWS: "min", SHOT_PLAY: "0" },
      timeout: 360000, encoding: "utf8",
    });
    assert.ok(fs.existsSync(out), `harness wrote no result (status ${r.status}, signal ${r.signal})\n${(r.stderr || "").slice(-1500)}`);
    const res = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(res.error, undefined, res.error);
    assert.deepEqual(res.minBounds && [res.minBounds.width, res.minBounds.height], [720, 480]);
    for (const id of THEMES) {
      const c = res.clipped[id];
      assert.ok(c, "no layout result for " + id);
      for (const area of ["preferences", "sidebar", "downloads", "palette"]) assert.deepEqual(c[area], [], `${id}: clipped in ${area}: ${JSON.stringify(c[area])}`);
    }
    // the shell really switched: tokens on <html>, glass flags, and the accent picker locks for Walnut / Aluminium
    const T = require("../../core/themes");
    for (const id of THEMES) {
      const sh = res.shell[id], want = T.resolve(id, T.DEFAULT_ACCENT);
      assert.equal(sh.bg.toLowerCase(), want.vars["--cx-bg"].toLowerCase(), id + " --cx-bg on <html>");
      assert.equal(sh.scheme, want.scheme, id);
      assert.equal(sh.glass, want.glass ? "on" : "off", id);
      // the picker offers every accent the preset would really show (violet on glass becomes Sea Glass, so it is not offered there)
      const offered = T.ACCENTS.filter((a) => want.accentLocked || a.id === T.DEFAULT_ACCENT || T.effectiveAccent(id, a.id).toLowerCase() !== T.effectiveAccent(id, T.DEFAULT_ACCENT).toLowerCase()).length;
      assert.equal(sh.dots, offered, id);
      assert.equal(sh.disabled, want.accentLocked ? offered : 0, id + " accent dots disabled");
      assert.equal(sh.note !== "", want.accentLocked, id + " accent note: " + sh.note);
      if (want.look === "clean" || want.look === "tty") assert.equal(sh.blur, "none", id + ": the opaque looks do not blur");
      else assert.match(sh.blur, /^blur\(\d+px\) saturate\(/, id + " preferences backdrop-filter: " + sh.blur);
    }
    assert.equal(res.shots.length, THEMES.length * 5);
    for (const f of res.shots) assert.ok(fs.statSync(f).size > 5000, "empty picture " + f);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
