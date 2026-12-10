// End-to-end: the left sidebar and the waveform colour in the real app (throwaway profile, signed out, muted, a public
// track playing), in both glass presets. Checks the layout at 1280x800 and at the minimum window 720x480, that a
// sidebar navigation keeps the music playing without reloading the page, that the Downloads and Stats panels open
// beside the sidebar, keyboard use, that the off switch gives the old layout back, and that the waveform's played part
// is no longer SoundCloud's orange while the comment-avatar canvas is left alone.
// Needs the network (soundcloud.com). Run: npm run test:e2e
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const electron = require("electron");
const { APP_NAME } = require("../../core/app-name");
const S = require("../../core/sidebar");
const HARNESS = path.join(__dirname, "sidebar-harness.cjs");
const THEMES = ["liquid-glass", "liquid-glass-light"];
const IDS = S.ITEMS.map((i) => i.id);
// A busy machine (other jobs at load 100+) can need longer: SIDE_MAX_MS raises the harness watchdog and these limits.
const HARNESS_MS = Math.max(330000, Number(process.env.SIDE_MAX_MS) || 0);
const SPAWN_MS = HARNESS_MS + 90000;

test("glass presets: sidebar layout (1280x800, 720x480), navigation keeps playing, panels beside it, keyboard, off switch; waveform follows the accent", { timeout: SPAWN_MS + 40000 }, () => {
  const profile = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "tunely-e2e-sidebar-"));
  try {
    const out = path.join(profile, "result.json");
    const r = spawnSync(electron, [HARNESS, `--user-data-dir=${profile}`], {
      env: { ...process.env, E2E_PROFILE: profile, E2E_OUT: out, SHOT_DIR: process.env.SIDE_SHOT_DIR || "", SIDE_THEMES: THEMES.join(","), SIDE_AVATARS: "1" },
      timeout: SPAWN_MS, encoding: "utf8",
    });
    assert.ok(fs.existsSync(out), `harness wrote no result (status ${r.status}, signal ${r.signal})\n${(r.stderr || "").slice(-1500)}`);
    const res = JSON.parse(fs.readFileSync(out, "utf8"));
    if (process.env.SIDE_KEEP_RESULT) fs.copyFileSync(out, process.env.SIDE_KEEP_RESULT);
    assert.equal(res.error, undefined, res.error);
    assert.equal(res.playing0, true, "a public track is playing");
    for (const id of THEMES) {
      const t = res.themes[id];
      assert.ok(t && t.wide, "no result for " + id);
      const W = t.wide.shell, G = t.wide.guest;

      // ---- 1280x800: a sidebar of ours on the left, the SoundCloud view beside it ----
      assert.equal(W.noNav, undefined, `${id}: the shell has no sidebar`);
      assert.equal(W.flag, "on", `${id}: on by default`);
      assert.ok(W.navShown && W.navOnTop, `${id}: the sidebar is visible and nothing lies over it`);
      assert.equal(W.vw, 1280, id);
      assert.equal(W.view.l, 208, `${id}: the view starts after the sidebar column`);
      assert.equal(W.view.r, W.vw, id);
      assert.ok(W.nav.l >= 8 && W.nav.r <= W.view.l && W.nav.t >= 8 && W.nav.b <= W.vh - 8, `${id}: the sidebar pane floats inside its column: ${JSON.stringify(W.nav)}`);
      assert.match(W.navBlur, /^blur\(\d+px\) saturate\(/, `${id}: glass: ${W.navBlur}`);
      assert.equal(W.name, APP_NAME, `${id}: the header shows the app's name`);
      assert.ok(W.nameShown, id);
      assert.deepEqual(W.items.map((i) => i.id), IDS, id);
      for (const it of W.items) {
        const want = S.getItem(it.id);
        assert.equal(it.tag, "BUTTON", `${id}/${it.id}: a real button`);
        assert.equal(it.type, "button");
        assert.equal(it.label, want.label, `${id}/${it.id}: aria-label`);
        assert.equal(it.text, want.label);
        assert.ok(it.labelShown && it.icon, `${id}/${it.id}: icon and label`);
        assert.ok(it.tab >= 0, `${id}/${it.id}: reachable with Tab`);
        assert.ok(it.rect.l >= W.nav.l && it.rect.r <= W.nav.r && it.rect.t >= W.nav.t && it.rect.b <= W.nav.b && it.rect.h >= 32, `${id}/${it.id}: inside the pane: ${JSON.stringify(it.rect)}`);
      }
      assert.deepEqual(W.active, [], `${id}: on a track page no item is marked`);
      // their header: only what the sidebar duplicates is gone; the rest is there, on one row, inside the view
      assert.deepEqual([G.logo, G.home, G.feed, G.library], [false, false, false, false], `${id}: logo, home, feed, library are in the sidebar now`);
      assert.deepEqual([G.back, G.forward, G.searchShown, G.signin, G.upload, G.more], [true, true, true, true, true, true], `${id}: back, forward, search, Sign in, Upload and the menu stay`);
      assert.ok(G.search.w >= 240, `${id}: the search field keeps a usable width (${G.search.w})`);
      assert.equal(G.headRows, 1, `${id}: the toolbar is one row`);
      assert.deepEqual(G.clipped, [], `${id}: toolbar controls cut off`);
      assert.ok(G.head.l >= 8 && G.cw - G.head.r >= 8, `${id}: the toolbar capsule keeps its inset (${G.head.l}..${G.head.r} of ${G.cw})`);
      // the view is narrower than the window now: the player bar must still have a progress line worth the name
      assert.ok(G.timeline && G.timeline.w >= 120, `${id}: the player bar's progress line is ${G.timeline && G.timeline.w} px wide at 1280`);
      assert.equal(G.iw + W.view.l <= W.vw, true);
      assert.match(W.cover, /^url\("https:\/\/[a-z0-9-]+\.sndcdn\.com\//, `${id}: the playing track's cover is behind the sidebar's glass: ${W.cover}`);
      assert.deepEqual(t.menu, { left: "308px", top: "50px" }, `${id}: the right-click menu opens under the pointer, not a sidebar's width to its left`);

      // ---- the waveform: played part in the preset's colour, avatars untouched ----
      const wf = t.waveform;
      assert.ok(wf, id + ": no waveform found");
      assert.equal(wf.canvases.length, 3, `${id}: SoundCloud's three canvases`);
      assert.deepEqual(wf.canvases.map((c) => c.avatars), [false, true, false], id);
      assert.match(wf.canvases[0].filter, /^url\("data:image\/svg\+xml,/, `${id}: bars are filtered: ${wf.canvases[0].filter}`);
      assert.match(wf.canvases[2].filter, /^url\("data:image\/svg\+xml,/, `${id}: time labels are filtered`);
      assert.equal(wf.canvases[1].filter, "none", `${id}: the comment-avatar canvas is not filtered`);
      assert.ok(wf.orangeShare < 0.002, `${id}: SoundCloud orange is still on the waveform (${wf.orangeShare} of the sampled pixels)`);

      // ---- navigation: SoundCloud's own router, the page is never reloaded, the music goes on ----
      const want = { home: /^\/discover/, feed: /^\/(feed|signin\?redirect_url=.*feed)/, library: /^\/(you\/library|signin\?redirect_url=.*library)/,
        likes: /^\/(you\/likes|signin\?redirect_url=.*likes)/, playlists: /^\/(you\/sets|signin\?redirect_url=.*sets)/ };
      for (const item of Object.keys(want)) {
        const s = t.items[item];
        assert.equal(s.clicked, true, `${id}/${item}`);
        assert.match(s.guest.path, want[item], `${id}/${item}: went to ${s.guest.path}`);
        assert.deepEqual(s.shell.active, [item], `${id}/${item}: the active item follows the URL`);
        assert.equal(s.shell.items.find((i) => i.id === item).current, "page", `${id}/${item}: aria-current`);
        assert.equal(s.guest.mark, 1, `${id}/${item}: the page was reloaded`);
        assert.equal(s.guest.playing, true, `${id}/${item}: playback stopped`);
      }
      assert.equal(t.afterNav.guest.mark, 1, id);
      assert.equal(t.afterNav.guest.playing, true, id);
      assert.ok(t.played.before >= 0 && t.played.after >= t.played.before + 10, `${id}: the track kept running through five navigations (${t.played.before}s -> ${t.played.after}s)`);
      assert.deepEqual(t.afterNav.shell.active, [], `${id}: back on the track page nothing is marked`);

      // ---- Downloads and Stats open beside the sidebar ----
      for (const [item, key] of [["downloads", "dl"], ["stats", "ui"]]) {
        const s = t.items[item].shell;
        assert.equal(s[key].open, true, `${id}: ${item} opened`);
        assert.equal(s[key].rect.l, s.view.l, `${id}: the ${item} panel starts where the view starts, not under the sidebar`);
        assert.equal(s[key].rect.r, s.vw, id);
        assert.ok(s.navShown && s.navOnTop, `${id}: the sidebar stays visible and on top next to ${item}`);
        assert.deepEqual(s.active, [item], `${id}: ${item} is the marked item while its panel is open`);
        assert.equal(t.items[item].guest.playing, true, id);
      }
      assert.ok(t.items.stats.heading && t.items.stats.heading.top >= -4 && t.items.stats.heading.top < 200, `${id}: Stats opens at the Listening Stats section: ${JSON.stringify(t.items.stats.heading)}`);
      assert.equal(t.downloadsClosed.shell.dl.open, false, `${id}: Downloads again closes it`);
      assert.deepEqual(t.downloadsClosed.shell.active, [], id);
      assert.equal(t.navFromPanel.shell.ui.open, false, `${id}: a route clicked while Stats is open closes the panel`);
      assert.deepEqual(t.navFromPanel.shell.active, ["home"], id);

      // ---- keyboard ----
      assert.equal(t.tab1.shell.focus.nav, "home", `${id}: the first Tab lands on Home: ${JSON.stringify(t.tab1.shell.focus)}`);
      assert.equal(t.tab1.shell.focus.visible, true, id);
      assert.match(t.tab1.shell.focus.outline, /^solid 2px$/, `${id}: a visible focus ring`);
      assert.equal(t.tab2.shell.focus.nav, "feed", `${id}: Tab moves down the list`);
      assert.match(t.enter.guest.path, want.feed, `${id}: Enter activates the focused item (${t.enter.guest.path})`);

      // ---- 720x480: an icon rail, nothing clipped ----
      const N = t.narrow.shell, NG = t.narrow.guest;
      assert.equal(N.vw, 720, id);
      assert.ok(N.vh <= 480, id);
      assert.equal(N.nav.w, 44, `${id}: the rail is 44 px`);
      assert.equal(N.view.l, 56, id);
      assert.equal(N.view.r, 720, id);
      assert.equal(N.nameShown, false, `${id}: no room for the name on the rail`);
      assert.ok(N.navScroll[0] <= N.navScroll[1] && N.navScroll[2] <= N.navScroll[3], `${id}: the rail does not need to scroll: ${N.navScroll}`);
      assert.equal(N.items.length, 7);
      for (const it of N.items) {
        assert.equal(it.labelShown, false, `${id}/${it.id}: label hidden on the rail`);
        assert.equal(it.label, S.getItem(it.id).label, `${id}/${it.id}: aria-label on the rail`);
        assert.equal(it.title, S.getItem(it.id).label, `${id}/${it.id}: tooltip on the rail`);
        assert.ok(it.rect.l >= N.nav.l && it.rect.r <= N.nav.r && it.rect.t >= N.nav.t && it.rect.b <= N.nav.b && it.rect.b <= N.vh && it.rect.w >= 32 && it.rect.h >= 32, `${id}/${it.id}: clipped on the rail: ${JSON.stringify(it.rect)} in ${JSON.stringify(N.nav)}`);
      }
      assert.equal(NG.headRows, 1, `${id}: at 720 px the toolbar keeps one row`);
      assert.deepEqual(NG.clipped, [], `${id}: toolbar controls cut off at 720 px`);
      assert.deepEqual([NG.searchShown, NG.signin, NG.more], [true, true, true], `${id}: search, Sign in and the menu stay at 720 px`);
      assert.ok(NG.head.l >= 0 && NG.head.r <= NG.iw, id);
      for (const [name, s, key] of [["Downloads", t.narrowDownloads.shell, "dl"], ["Stats", t.narrowStats.shell, "ui"]]) {
        assert.equal(s[key].open, true, `${id}: ${name} at 720 px`);
        assert.deepEqual([s[key].rect.l, s[key].rect.r], [56, 720], `${id}: ${name} beside the rail at 720 px`);
        assert.ok(s.navShown && s.navOnTop, id);
      }

      // ---- off: the layout from before the sidebar, exactly; on again: back ----
      const O = t.off.shell, OG = t.off.guest;
      assert.equal(t.offSaved, "false", `${id}: the choice is saved`);
      assert.equal(O.flag, "", id);
      assert.equal(O.navShown, false, `${id}: off hides the sidebar`);
      assert.deepEqual([O.view.l, O.view.t, O.view.r, O.view.b], [0, 0, O.vw, O.vh], `${id}: off: the view fills the window`);
      assert.deepEqual([OG.logo, OG.home, OG.feed, OG.library], [true, true, true, true], `${id}: off: SoundCloud's logo and nav icons are back`);
      assert.deepEqual([OG.head.l, OG.head.r], [12, OG.cw - 12], `${id}: off: the toolbar capsule is where the glass theme puts it (12 px in from each side of the page)`);
      assert.equal(OG.iw, G.iw + W.view.l, `${id}: off: the page has the whole width again`);
      assert.deepEqual(t.offMenu, { left: "100px", top: "50px" }, id);
      assert.deepEqual([t.offDownloads.shell.dl.rect.l, t.offDownloads.shell.dl.rect.r], [0, O.vw], `${id}: off: the Downloads panel covers the window as before`);
      assert.match(t.offWaveform.canvases[0].filter, /^url\(/, `${id}: the waveform colour does not depend on the sidebar`);
      assert.equal(t.onAgain.shell.flag, "on", id);
      assert.equal(t.onAgain.shell.view.l, 208, id);
      assert.equal(t.onAgain.guest.logo, false, id);
      assert.equal(t.stillPlaying, true, `${id}: still playing at the end`);
    }
    // waveforms outside the track page get the same rule (a profile's spotlight track)
    assert.ok(Array.isArray(res.list) && res.list.length >= 2, "no list waveform found: " + JSON.stringify(res.list));
    for (const c of res.list) assert.equal(/^url\(/.test(c.filter), !c.avatars, "list waveform canvas: " + JSON.stringify(c));
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
