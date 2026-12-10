// End-to-end: the Liquid Glass presets float the player bar as a capsule over the SoundCloud page. This launches the
// real app (throwaway profile, signed out, muted), plays a public track and checks, at 1280x800 and at the minimum
// window size 720x480, that the capsule never covers page content: at the very end of the page nothing of the page
// column is under it, a link focused with the keyboard is scrolled clear of it, and nothing starts under the toolbar
// capsule at the top. Needs the network (soundcloud.com). Run: npm run test:e2e
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron");
const HARNESS = path.join(__dirname, "shots-harness.cjs");
const THEMES = ["liquid-glass", "liquid-glass-light"];
const SIZES = ["1280x800", "720x480"];

test("glass presets: the floating player capsule and the toolbar never cover page content (1280x800 and 720x480)", { timeout: 420000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-capsule-"));
  try {
    const out = path.join(profile, "result.json");
    const r = spawnSync(electron, [HARNESS, `--user-data-dir=${profile}`], {
      env: { ...process.env, E2E_PROFILE: profile, E2E_OUT: out, SHOT_DIR: path.join(profile, "shots"), SHOT_THEMES: THEMES.join(","), SHOT_VIEWS: "capsule", SHOT_PLAY: "1", SHOT_PLAY_MS: "2000", SHOT_SIZE: SIZES[0],
        // a public track with few comments, so the page has an end (comments load as you scroll)
        SHOT_URL: process.env.SHOT_URL || "https://soundcloud.com/forss/using-splashes" },
      timeout: 380000, encoding: "utf8",
    });
    assert.ok(fs.existsSync(out), `harness wrote no result (status ${r.status}, signal ${r.signal})\n${(r.stderr || "").slice(-1500)}`);
    const res = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(res.error, undefined, res.error);
    assert.equal(res.playbarVisible, true, "the player bar is on screen (a public track is playing)");
    for (const id of THEMES) for (const size of SIZES) {
      const key = `${id}@${size}`, c = res.capsule && res.capsule[key];
      assert.ok(c && !c.error, `no measurement for ${key}: ${c && c.error}`);
      assert.equal(c.atEnd, true, `${key}: the page was scrolled to its end`);
      // a capsule: inset from the window edges and fully rounded
      assert.ok(c.barLeft >= 8 && c.vw - c.barRight >= 8 && c.vh - c.barBottom >= 8, `${key}: bar is inset (${c.barLeft}..${c.barRight} of ${c.vw}, bottom ${c.barBottom} of ${c.vh})`);
      assert.ok(parseFloat(c.barRadius) >= (c.barBottom - c.barTop) / 2 - 0.5, `${key}: bar radius ${c.barRadius} is not a full capsule for a ${c.barBottom - c.barTop}px bar`);
      assert.deepEqual(c.under, [], `${key}: page content under the player capsule (bar top ${c.barTop})`);
      assert.ok(c.focus && c.focus.clear, `${key}: a focused link is scrolled under the capsule: ${JSON.stringify(c.focus)} (bar top ${c.barTop})`);
      assert.ok(parseFloat(c.scrollPadding) >= c.vh - c.barTop, `${key}: scroll-padding-bottom ${c.scrollPadding} is less than the capsule zone ${c.vh - c.barTop}px`);
      // the toolbar capsule at the top
      assert.ok(c.headLeft >= 8 && c.vw - c.headRight >= 8, `${key}: toolbar is inset (${c.headLeft}..${c.headRight} of ${c.vw})`);
      assert.ok(parseFloat(c.headRadius) >= 20, `${key}: toolbar radius ${c.headRadius}`);
      assert.deepEqual(c.underHead, [], `${key}: page content starts under the toolbar (bottom ${c.headBottom})`);
    }
    assert.equal(res.shots.length, THEMES.length * SIZES.length);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
