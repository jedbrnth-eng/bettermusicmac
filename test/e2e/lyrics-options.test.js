// End-to-end: the real app with a throwaway profile, signed out, a public track playing muted
// (test/e2e/lyrics-harness.cjs). Checks that the listener-facing drop feature is gone from the player bar, that the
// Lyrics button, view, preferences and mini-player line work for real, that NOTHING is sent to LRCLIB while the view is
// closed or lyrics are off, and that the player bar clips or covers nothing down to the minimum window size.
// LRCLIB itself is answered from a canned table inside the harness; every request the app would have made is recorded.
// Opens a BetterMusicMac window for about a minute and a half. Run: npm run test:e2e
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron");
const HARNESS = path.join(__dirname, "lyrics-harness.cjs");

test("player bar without the drop feature; Lyrics button, view, preferences, mini-player line; no request while closed or off", { timeout: 400000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-lyrics-"));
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

    // ---- the drop feature is gone from the bar ----
    for (const [name, bar] of [["1280", c.bar], ["1280 lyrics open", c.barOpen], ["1000", c.midBar], ["720", c.minBar], ["720 lyrics open", c.minBarOpen]]) {
      assert.ok(bar && bar.bar, name + ": player bar found");
      assert.equal(bar.dropText, false, name + ": no 'Drop in' / DROP / HYPE text in the bar");
      assert.equal(bar.pulseNodes, 0, name + ": no heat ribbon or peak badges anywhere in the page");
      // ---- layout: nothing in the bar leaves the window, hangs out of the bar or sits on a neighbour ----
      assert.deepEqual(bar.itemsOutside, [], name + ": bar controls outside the window");
      assert.deepEqual(bar.oursOutsideBar, [], name + ": BetterMusicMac controls outside the bar's box (they would cover page text)");
      assert.deepEqual(bar.overlaps, [], name + ": bar controls overlapping");
      assert.equal(bar.elementsOverflow, 0, name + ": the bar's row overflows by " + bar.elementsOverflow + " px");
      assert.ok(bar.lyricBtn && bar.lyricBtn.w >= 24, name + ": Lyrics button visible");
    }
    assert.equal(c.bar.pulseApi, "comments,creator,isEnabled,setCreator,setEnabled,used", "the collector's page API has no peaks / next / hint");
    assert.deepEqual([c.minBounds.width, c.minBounds.height], [720, 480]);

    // ---- privacy: ~15 s of playback with the view closed = zero requests; opening = exactly one ----
    assert.equal(c.closedCalls, 0, "requests to LRCLIB while the lyrics view was closed: " + JSON.stringify(res.lrclibCalls.slice(0, c.closedCalls)));
    assert.equal(c.closedState.state, "closed");
    assert.equal(c.openCalls, 1);
    const first = new URL(res.lrclibCalls[0]);
    assert.equal(first.origin + first.pathname, "https://lrclib.net/api/get");
    assert.deepEqual([...first.searchParams.keys()].filter((k) => k !== "duration").sort(), ["artist_name", "track_name"]);
    // the track's length goes too, in whole seconds, once the player knows it (src/main/lyrics.js)
    if (first.searchParams.has("duration")) assert.match(first.searchParams.get("duration"), /^[1-9]\d{0,5}$/);
    assert.equal(first.searchParams.get("track_name"), c.openState.query.title);
    for (const u of res.lrclibCalls) assert.ok(u.startsWith("https://lrclib.net/api/"), u);
    assert.deepEqual(c.replay, { before: 1, after: 1, state: "synced" }, "replaying the track is served from the cache");
    assert.equal(c.off.calls, 0, "lyrics off: opening, searching and a track change send nothing");
    assert.equal(c.off.state, "off");
    assert.match(c.off.text, /Lyrics are off/);

    // ---- the button shows the state and stays clickable; the view sits above the bar ----
    assert.equal(c.bar.lyricBtn.pressed, "false");
    assert.equal(c.bar.lyricBtn.label, "Lyrics");
    // the word needs a view wider than 1180 px (themes/SCI.css). With the sidebar of the glass presets the view of a
    // 1280 px window is 1072 px, so there the button is its icon alone, with its title and aria-pressed
    assert.equal(c.bar.lyricBtn.labelShown, c.bar.vw > 1180, `the word is shown exactly when there is room (view ${c.bar.vw} px)`);
    assert.equal(c.bar.vw, 1280 - 208, "the view beside the sidebar");
    assert.equal(c.bar.lyricBtn.labelShown, false, "1280 px window with the sidebar: the icon alone");
    // the other branch: a window wide enough that the view passes 1180 px shows the word
    assert.ok(c.wideBar && c.wideBar.vw > 1180, `the wide window's view is over 1180 px (was ${c.wideBar && c.wideBar.vw})`);
    assert.equal(c.wideBar.lyricBtn.labelShown, true, "wide view: the word Lyrics is shown");
    assert.equal(c.wideBar.lyricBtn.label, "Lyrics");
    assert.deepEqual(c.wideBar.overlaps, [], "wide view: nothing in the bar overlaps");
    assert.match(String(c.bar.lyricBtn.title), /lyrics/i);
    assert.equal(c.barOpen.lyricBtn.pressed, "true");
    assert.match(c.barOpen.lyricBtn.cls, /tunely-lyrics-open/);
    assert.equal(c.buttonReachable.inLyrics, false, "the lyrics sheet does not cover the bar's Lyrics button");
    assert.equal(c.buttonReachable.tag, "WEBVIEW");
    // the sheet covers the page all around the bar (nothing of the page peeks out beside a floating bar) and leaves the bar itself open
    for (const [name, cut] of [["1280", c.cut], ["720", c.minCut]]) {
      assert.equal(cut.cut, "1", name + ": the bar was measured and cut out of the sheet");
      assert.equal(cut.inside, "webview", name + ": the bar's centre is the page, not the sheet");
      assert.equal(cut.leftEnd, "webview", name + ": the bar's left end is open");
      assert.equal(cut.rightEnd, "webview", name + ": the bar's right end is open");
      for (const side of ["above", "below", "left", "right"]) assert.ok(cut[side] === "lyrics" || cut[side] === "n/a", `${name}: ${side} of the bar is covered by the sheet (${cut[side]})`);
    }
    assert.equal(c.closedByButton.open, false, "a second click on the bar button closes the view");
    assert.equal(c.closedByButton.bar.pressed, "false");
    assert.match(c.off.bar.cls, /tunely-lyrics-off/);

    // ---- the view ----
    assert.equal(c.openState.state, "synced");
    assert.equal(c.view.lines, 60);
    assert.ok(c.view.active, "a line is marked active while playing");
    assert.equal(c.view.stateText, "Synced");
    assert.ok(Math.abs(c.seek.after - c.seek.want) < 6 && c.seek.before < 60, `click a line seeks there: ${c.seek.before} -> ${c.seek.after} (want ~${c.seek.want})`);
    assert.equal(c.afterTools.st.size, "l");
    assert.equal(c.afterTools.size, "26px");
    assert.equal(c.afterTools.saved, "l");
    assert.equal(c.afterTools.offset, "+0.5 s");
    assert.match(c.afterTools.stored, /"o":0\.5/);
    assert.equal(c.notfound.st.state, "notfound");
    assert.match(c.notfound.text, /No lyrics found/);
    assert.equal(c.notfound.searchShown, true);
    assert.equal(c.notfoundCalls.length, 2);
    assert.deepEqual(c.offline, { st: "offline", retry: true });
    assert.equal(c.retry, "synced", "Try again works once the network is back");
    assert.deepEqual(c.minView.bad, [], "lyrics view controls inside a 720 px window");
    // theme tokens really reach the view (computed colours = the preset's tokens)
    const hex = (h) => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
    assert.equal(c.view.lineColor, hex(c.view.tokens.muted));
    assert.equal(c.view.activeColor, hex(c.view.tokens.text));

    // ---- preferences ----
    assert.deepEqual({ on: c.prefs.on, onlyopen: c.prefs.onlyopen, mode: c.prefs.mode, size: c.prefs.size, align: c.prefs.align, autoscroll: c.prefs.autoscroll, mini: c.prefs.mini },
      { on: true, onlyopen: true, mode: "synced", size: "m", align: "left", autoscroll: true, mini: false }, "defaults shown in Preferences > Lyrics");
    assert.equal(c.prefs.track, "Forss \u2014 Flickermood");
    assert.deepEqual(c.prefsAfter, { mini: true, align: "center", dataAlign: "center", savedMini: "true" });

    // ---- mini-player line ----
    assert.ok(c.mini, "mini-player opened");
    assert.ok(c.mini.lyric.length > 0 && c.mini.lyricHidden === false, "the mini-player shows a lyric line");
    assert.equal(c.mini.overflow, 0, "the card keeps its size");
    assert.ok(c.mini.lyricRect.r <= c.mini.w && c.mini.lyricRect.b <= c.mini.h);

    // ---- palette ----
    for (const id of ["lyrics-toggle", "lyrics-size-up", "lyrics-size-down", "lyrics-offset-up", "lyrics-offset-down", "lyrics-offset-reset"]) assert.ok(c.palette.some((x) => x.startsWith(id + " | ")), id);
    assert.deepEqual(c.paletteGone, [], "no Crowd Pulse / drop / peak command is left");
    for (const name of ["player-bar", "lyrics-synced", "lyrics-notfound", "preferences-lyrics", "mini-lyric", "min-player-bar"]) assert.ok(res.shots[name] && fs.statSync(res.shots[name]).size > 5000, "picture " + name);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true }); // pictures are kept only when SHOT_DIR points somewhere else
  }
});
