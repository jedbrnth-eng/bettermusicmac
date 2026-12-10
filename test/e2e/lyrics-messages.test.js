// End-to-end: the Messages lyrics style in the real app with a throwaway profile, signed out, a public track playing
// muted (test/e2e/lyrics-messages-harness.cjs). LRCLIB is answered from canned made-up lines inside the harness.
// Checks: classic is the default, Messages is picked in Preferences and saved, the intro and a long pause show a typing
// indicator, a paused mid-line bubble is partly lit and holds still, seeks forward and back rebuild at once, playback
// pops new bubbles in (not with reduced motion), bubbles keep readable contrast in a dark and a light preset, Cmd+K goes
// back to lines, and only one lookup is ever made. Opens a BetterMusicMac window for about a minute and a half.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron");
const HARNESS = path.join(__dirname, "lyrics-messages-harness.cjs");

test("Messages lyrics style: thread, typing, partly lit words, freeze, seek rebuild, reduced motion, dark + light", { timeout: 400000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-lyrmsg-"));
  try {
    const out = path.join(profile, "result.json");
    const r = spawnSync(electron, [HARNESS, `--user-data-dir=${profile}`, "--use-mock-keychain"], {
      env: { ...process.env, E2E_PROFILE: profile, E2E_OUT: out, SHOT_DIR: process.env.SHOT_DIR || path.join(profile, "shots") },
      timeout: 360000, encoding: "utf8",
    });
    assert.ok(fs.existsSync(out), `harness wrote no result (status ${r.status}, signal ${r.signal})\n${(r.stderr || "").slice(-1500)}`);
    const res = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(res.error, undefined, res.error);
    const c = res.checks;
    assert.equal(res.playing, true, "the public track really plays (signed out, muted)");

    // ---- the setting ----
    assert.equal(c.defaultStyle.setting, "classic", "classic lines stay the default");
    assert.deepEqual(c.prefsSelect, { value: "classic", options: ["classic|Lines", "messages|Messages"] });
    assert.deepEqual(c.afterPick, { setting: "messages", stored: "messages" }, "picked in Preferences and saved");

    // ---- one lookup, ever: switching the style never asks again ----
    assert.equal(c.openCalls, 1);
    assert.equal(c.totalCalls, 1);

    // ---- intro: typing indicator, no bubble yet ----
    assert.equal(c.intro.lstyle, "messages");
    assert.equal(c.intro.lines, 0, "no classic lines under the thread");
    assert.equal(c.intro.n, 0);
    assert.equal(c.intro.typing, true);

    // ---- mid-line, paused: partly lit, and it holds still ----
    const partly = (s) => s.words > 0 && s.lit >= 1 && s.lit < s.words;
    assert.ok(partly(c.mid), `a partly lit bubble: ${c.mid.lit}/${c.mid.words} at ${c.mid.pos}`);
    assert.equal(c.mid.texts.at(-1), c.midExpected, "the newest bubble is the line at the playback position");
    assert.ok(c.mid.n >= 3 && c.mid.n <= 5, "earlier bubbles stay above it: " + c.mid.n);
    assert.equal(c.mid.ages.at(-1), "0");
    assert.deepEqual(c.mid.sides.slice(-2).sort(), ["in", "out"], "sides alternate");
    assert.equal(c.midLater.lit, c.mid.lit, "paused: the words do not move");
    assert.deepEqual(c.midLater.texts, c.mid.texts);
    assert.equal(c.mid.m.estimated, true, "LRCLIB lines: the word pace is an estimate");

    // ---- instrumental pause after a blank line ----
    assert.equal(c.gap.typing, true, "a 15 s pause shows the typing indicator");
    assert.equal(c.gap.lit, c.gap.words, "the last bubble before it is fully lit");

    // ---- seeks: the right bubble at once, at most five on screen, nothing replayed ----
    for (const [name, s, want] of [["forward", c.seekFwd, c.seekFwdExpected], ["back", c.seekBack, c.seekBackExpected]]) {
      assert.equal(s.texts.at(-1), want, name + ": the newest bubble is the line at the new position");
      assert.ok(s.n >= 1 && s.n <= 5, name + ": " + s.n + " bubbles");
      assert.equal(s.enter, 0, name + ": no bubble animated in after a seek");
    }

    // ---- playback: new bubbles pop in ----
    assert.equal(c.watch, true);
    assert.ok(c.playAdded.length >= 1, "a line change during playback added a bubble");
    assert.ok(c.playAdded.every((a) => a.enter && a.anim === "lyrpop"), JSON.stringify(c.playAdded));

    // ---- reduced motion: no pop, no bouncing dots; words still light ----
    assert.equal(c.reducedQuery, true);
    assert.ok(c.reducedAdded.length >= 1, "a bubble still arrives");
    assert.ok(c.reducedAdded.every((a) => !a.enter && a.anim === "none"), JSON.stringify(c.reducedAdded));
    assert.ok(c.reduced.lit >= 1);
    assert.equal(c.reducedDots, "none");
    assert.equal(c.motionDots, "lyrdot");

    // ---- dark and light presets: bubbles in the preset's colours, readable ----
    assert.ok(partly(c.light), `light: a partly lit bubble ${c.light.lit}/${c.light.words}`);
    assert.equal(c.light.texts.at(-1), c.lightExpected);
    assert.equal(c.lightIntro.typing, true);
    for (const [name, col] of [["dark", c.colorsDark], ["light", c.colorsLight]]) {
      for (const side of ["incoming", "outgoing"]) {
        const b = col[side];
        assert.ok(b, `${name} ${side} bubble on screen`);
        if (b.contrast != null) assert.ok(b.contrast >= 4.5, `${name} ${side}: text contrast ${b.contrast} (${b.fg} on ${b.bg})`);
      }
    }
    assert.notEqual(c.colorsDark.panel, c.colorsLight.panel, "the light preset really changed the view's colours");

    // ---- Cmd+K back to lines ----
    assert.deepEqual(c.palette, ["Lyrics: show as lines (now Messages)"]);
    assert.ok(c.backToLines.lines > 0, "classic lines again");
    assert.equal(c.backToLines.lstyle, "");
    assert.equal(c.backToLines.n, 0);
    assert.equal(c.backStored, "classic");

    for (const name of ["messages-dark-mid-song", "messages-light-mid-song", "messages-dark-intro-typing"]) assert.ok(res.shots[name] && fs.statSync(res.shots[name]).size > 5000, "picture " + name);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true }); // pictures are kept only when SHOT_DIR points somewhere else
  }
});
