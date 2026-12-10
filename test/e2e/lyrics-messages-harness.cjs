"use strict";
// The Messages lyrics style in the real app: runs the real main.js inside Electron with a throwaway profile (signed out,
// a public track, muted), picks Messages in Preferences > Lyrics the way a user does, and drives the real lyrics view
// through SoundCloud's own player: intro (typing indicator), mid-line (a partly lit bubble, paused = frozen), a long
// instrumental pause, seeks forward and back (rebuilt at once, nothing replayed), playback across a line (the new
// bubble pops in), the same with prefers-reduced-motion (no pop), a dark and a light preset, and back to lines.
// LRCLIB is answered from a canned table of made-up demo lines (not this track's lyrics); every request is recorded.
// The window goes to a secondary display when there is one. Not a test file: run by test/e2e/lyrics-messages.test.js,
// or by hand:
//   E2E_PROFILE=$(mktemp -d) E2E_OUT=/tmp/msg.json SHOT_DIR=/tmp/msg-shots npx electron test/e2e/lyrics-messages-harness.cjs --use-mock-keychain
const path = require("node:path");
const fs = require("node:fs");
const { app, shell, globalShortcut, webContents, BrowserWindow, screen } = require("electron");
const REPO = path.join(__dirname, "..", "..");
app.setPath("userData", process.env.E2E_PROFILE);
shell.openExternal = async () => {};
shell.openPath = async () => "";
globalShortcut.register = () => true;
BrowserWindow.prototype.loadFile = function (f, o) { return this.webContents.loadFile(path.isAbsolute(f) ? f : path.join(REPO, f), o); };

// ---- LRCLIB stand-in: made-up lines with a 7 s intro and a 15 s instrumental pause (blank line at 0:35) ----
const pad = (n) => String(n).padStart(2, "0");
const stamp = (t) => `[${pad(Math.floor(t / 60))}:${pad(Math.floor(t % 60))}.${pad(Math.round((t % 1) * 100))}]`;
const WORDS = ["Hello from a made-up demo line", "Each line arrives as a bubble", "Words light up as they come", "The pace of the words is estimated",
  "Older bubbles drift up and fade", "Seeking rebuilds the thread at once", "These are not this track's lyrics", "Pause and the words hold still"];
const LINES = [];
for (let t = 7, i = 0; t < 300; t += 4) {
  if (t === 35) { LINES.push([35, ""]); t = 46; continue; } // the singing stops at 0:35; the next line is 0:50
  LINES.push([t, WORDS[i++ % WORDS.length]]);
}
const SYNCED = LINES.map(([t, w]) => stamp(t) + (w ? " " + w : "")).join("\n");
const lrclib = { calls: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://lrclib.net/")) return realFetch(url, init);
  lrclib.calls.push(u);
  return { url: u, status: 200, text: async () => JSON.stringify({ instrumental: false, syncedLyrics: SYNCED, plainLyrics: SYNCED.replace(/\[[^\]]*\] ?/g, "") }) };
};

require(path.join(REPO, "main.js"));

const DIR = process.env.SHOT_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { shots: {}, notes: [], checks: {}, lines: LINES };
const finish = () => { out.lrclibCalls = lrclib.calls.slice(); fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(out, null, 1)); app.quit(); };

app.whenReady().then(async () => {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    let guest, shellWc;
    for (let i = 0; i < 120 && !(guest && shellWc); i++) {
      await sleep(250);
      const all = webContents.getAllWebContents();
      guest = all.find((w) => w.getType() === "webview");
      shellWc = all.find((w) => w.getType() === "window" && /app\/index\.html$/.test(w.getURL()));
    }
    if (!shellWc || !guest) { out.error = "no shell/guest"; return finish(); }
    guest.setAudioMuted(true);
    const HIDE = ".commentPopover, .waveformCommentsNode, .commentPlaceholder { visibility: hidden !important; }"; // no other people in the pictures
    guest.on("dom-ready", () => guest.insertCSS(HIDE).catch(() => {}));
    guest.insertCSS(HIDE).catch(() => {});
    const win = BrowserWindow.fromWebContents(shellWc);
    // a secondary display when there is one (stay off the main screen), on top so macOS does not throttle the frames
    const prim = screen.getPrimaryDisplay(), other = screen.getAllDisplays().find((d) => d.id !== prim.id);
    const area = (other || prim).workArea;
    out.display = other ? "secondary" : "primary";
    const place = () => win.setBounds({ x: area.x + 20, y: area.y + 20, width: Math.min(1280, area.width - 40), height: Math.min(800, area.height - 40) });
    place();
    win.setAlwaysOnTop(true, "floating");
    win.showInactive();
    const sh = (code) => shellWc.executeJavaScript(code, true);
    const gx = (code) => guest.executeJavaScript(code, true).catch((e) => { out.notes.push("guest: " + e.message); return null; });
    const shoot = async (name) => {
      const f = path.join(DIR, name + ".png");
      let img = null;
      for (let i = 0; i < 3 && !img; i++) { try { shellWc.invalidate(); await sleep(250); img = await shellWc.capturePage(); } catch (e) { out.notes.push("capture: " + e.message); await sleep(500); } }
      if (img) { fs.writeFileSync(f, img.toPNG()); out.shots[name] = f; }
    };
    for (let i = 0; i < 60 && !(await sh("typeof tunelyLyrics === 'object' && typeof tunelyLyricsMessages === 'object' && typeof applyThemeById === 'function'").catch(() => false)); i++) await sleep(250);
    place();
    for (let i = 0; i < 80; i++) { if (await gx("!!document.querySelector('#app header, header.header') && document.readyState === 'complete'")) break; await sleep(500); }
    await sleep(3000);
    const cookie = () => gx("(() => { const b = document.querySelector('#onetrust-accept-btn-handler, #onetrust-reject-all-handler'); if (b) b.click(); return !!b; })()");
    await cookie();
    await guest.loadURL(process.env.SHOT_URL || "https://soundcloud.com/forss/flickermood").catch((e) => out.notes.push("loadURL: " + e.message));
    for (let i = 0; i < 60; i++) { if (await gx("!!document.querySelector('.fullHero__title, .soundTitle__title')")) break; await sleep(500); }
    await sleep(3000);
    await cookie();
    await gx("(() => { const c = document.getElementById('onetrust-consent-sdk'); if (c) c.remove(); return 1; })()");
    const closeModal = () => gx("(() => { const b = document.querySelector('.modal.showBackground .modal__closeButton'); if (b) b.click(); return !!b; })()");
    await closeModal();
    await sleep(1000);
    const playing = () => gx("!!document.querySelector('.playControls__play.playing')");
    if (!(await playing())) await gx("(() => { const b = document.querySelector('.fullHero .sc-button-play, .soundTitle__playButton .sc-button-play'); if (b) b.click(); return !!b; })()");
    await sleep(3000);
    if (await closeModal()) await sleep(1200);
    await sh(`applyThemeById("liquid-glass").then(() => 1)`);
    for (let i = 0; i < 40 && !(await sh("!!String(cursonginfo.songtitle || '').trim()")); i++) await sleep(500);
    await sleep(3000);
    out.playing = await playing();
    out.track = await sh("({ title: cursonginfo.songtitle, artist: cursonginfo.songartist })");

    // ---- 1. the default is the classic lines; pick Messages in Preferences > Lyrics like a user ----
    out.checks.defaultStyle = await sh("({ setting: settings.lyricsstyle, stored: localStorage.getItem('settings.lyricsstyle') })");
    await sh("opensettings(); gotoSection('lyrics'); 1"); await sleep(1000);
    out.checks.prefsSelect = await sh(`(() => { const s = document.querySelector(".mainbar [name='lyricsstyle']"); return s ? { value: s.value, options: [...s.options].map((o) => o.value + '|' + o.textContent) } : null; })()`);
    await shoot("preferences-style");
    await sh(`(() => { const s = document.querySelector(".mainbar [name='lyricsstyle']"); s.value = 'messages'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(300);
    out.checks.afterPick = await sh("({ setting: settings.lyricsstyle, stored: localStorage.getItem('settings.lyricsstyle') })");
    await sh("closesettings(); 1"); await sleep(500);

    // ---- helpers: the player, the thread ----
    const setPlaying = async (want) => { if ((await playing()) !== want) await gx("window.__tunelyPlayer.exec({ op: 'click', what: 'play' })"); for (let i = 0; i < 20 && (await playing()) !== want; i++) await sleep(150); return playing(); };
    const seek = (t) => gx(`window.__tunelyPlayer.exec(${JSON.stringify({ op: "seek", t })})`);
    const TH = `(() => { const m = tunelyLyricsMessages.state(); const th = document.querySelector('#lyriccol .lyrthread'); const bs = th ? [...th.querySelectorAll('.lyrbubble:not(.lyrtyping):not(.lyrleave)')] : [];
      const cur = bs[bs.length - 1]; const words = cur ? [...cur.querySelectorAll('.lyrword')] : [];
      return { m, pos: tunelyLyrics.position(), n: bs.length, texts: bs.map((b) => b.textContent), sides: bs.map((b) => b.classList.contains('lyrout') ? 'out' : 'in'), ages: bs.map((b) => b.dataset.age),
        enter: th ? th.querySelectorAll('.lyrenter:not(.lyrtyping)').length : 0, typing: !!(th && th.querySelector('.lyrtyping')), lit: words.filter((w) => w.classList.contains('lyrlit')).length, words: words.length,
        lines: document.querySelectorAll('#lyriccol .lyricline').length, lstyle: document.getElementById('lyricshowcase').dataset.lstyle || '' }; })()`;
    const th = () => sh(TH);
    const expectedLine = (t) => { let w = null; for (const [lt, txt] of LINES) { if (lt <= t && txt) w = txt; if (lt > t) break; } return w; };
    // measured colours: each bubble's text against its own background (WCAG contrast)
    const COLOURS = `(() => { const rgb = (s) => (s.match(/[\\d.]+/g) || []).map(Number); const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const pick = (sel) => { const b = document.querySelector('#lyriccol ' + sel); if (!b) return null; const cs = getComputedStyle(b); const bg = rgb(cs.backgroundColor), fg = rgb(cs.color); const a = bg.length > 3 ? bg[3] : 1;
        const L1 = lum(fg), L2 = lum(bg); return { bg: cs.backgroundColor, fg: cs.color, alpha: a, contrast: a === 1 ? Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100 : null }; };
      return { incoming: pick('.lyrbubble.lyrin:not(.lyrtyping)'), outgoing: pick('.lyrbubble.lyrout:not(.lyrtyping)'), panel: getComputedStyle(document.getElementById('lyricshowcase')).backgroundColor }; })()`;

    // ---- 2. open the view: one lookup, the thread instead of lines ----
    await setPlaying(false);
    await seek(2); await sleep(900);
    await sh("tunelyLyrics.open(); 1");
    for (let i = 0; i < 30 && (await sh("tunelyLyrics.state().state")) !== "synced"; i++) await sleep(300);
    await sleep(1500);
    out.checks.openCalls = lrclib.calls.length;
    out.checks.intro = await th();
    await shoot("messages-dark-intro-typing");

    // ---- 3. mid-line, paused: a partly lit bubble that holds still ----
    await seek(16.3); await sleep(1500);
    out.checks.mid = await th();
    out.checks.midExpected = expectedLine(out.checks.mid.pos);
    await shoot("messages-dark-mid-song");
    await sleep(2000);
    out.checks.midLater = await th();
    out.checks.colorsDark = await sh(COLOURS);

    // ---- 4. the instrumental pause after the blank line ----
    await seek(42); await sleep(1200);
    out.checks.gap = await th();

    // ---- 5. seek far forward, then back: rebuilt at once, nothing replayed ----
    await seek(150.5); await sleep(450);
    out.checks.seekFwd = await th();
    out.checks.seekFwdExpected = expectedLine(out.checks.seekFwd.pos);
    await seek(20.5); await sleep(450);
    out.checks.seekBack = await th();
    out.checks.seekBackExpected = expectedLine(out.checks.seekBack.pos);

    // ---- 6. play across line changes: new bubbles pop in (MutationObserver counts what was added) ----
    const WATCH = `(() => { window.__msgAdded = []; const th = document.querySelector('#lyriccol .lyrthread'); if (!th) return false; if (window.__msgObs) window.__msgObs.disconnect();
      window.__msgObs = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList && n.classList.contains('lyrbubble') && !n.classList.contains('lyrtyping')) window.__msgAdded.push({ enter: n.classList.contains('lyrenter'), anim: getComputedStyle(n).animationName }); });
      window.__msgObs.observe(th, { childList: true }); return true; })()`;
    await seek(21.5); await sleep(600);
    out.checks.watch = await sh(WATCH);
    await setPlaying(true);
    await sleep(6500);
    out.checks.playAdded = await sh("window.__msgAdded.slice()");
    out.checks.played = await th();
    await setPlaying(false);

    // ---- 7. prefers-reduced-motion: the words still light, nothing pops or bounces ----
    try { shellWc.debugger.attach("1.3"); } catch (e) { out.notes.push("debugger: " + e.message); }
    await shellWc.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    out.checks.reducedQuery = await sh("matchMedia('(prefers-reduced-motion: reduce)').matches");
    await seek(29.5); await sleep(700);
    await sh(WATCH);
    await setPlaying(true);
    await sleep(6000);
    out.checks.reducedAdded = await sh("window.__msgAdded.slice()");
    out.checks.reduced = await th();
    await setPlaying(false);
    await seek(40); await sleep(900);
    out.checks.reducedDots = await sh("(() => { const d = document.querySelector('#lyriccol .lyrdot'); return d ? getComputedStyle(d).animationName : null; })()");
    out.checks.motionDots = null;
    await shellWc.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await sleep(300);
    out.checks.motionDots = await sh("(() => { const d = document.querySelector('#lyriccol .lyrdot'); return d ? getComputedStyle(d).animationName : null; })()");
    try { shellWc.debugger.detach(); } catch (_) { /* */ }

    // ---- 8. a light preset: same thread, the preset's own colours ----
    await sh(`applyThemeById("liquid-glass-light").then(() => 1)`);
    await sleep(1500);
    await seek(24.2); await sleep(1500);
    out.checks.light = await th();
    out.checks.lightExpected = expectedLine(out.checks.light.pos);
    out.checks.colorsLight = await sh(COLOURS);
    await shoot("messages-light-mid-song");
    await seek(3); await sleep(1200);
    out.checks.lightIntro = await th();
    await shoot("messages-light-intro-typing");

    // ---- 9. Cmd+K back to lines: no new lookup ----
    out.checks.palette = await sh("cmdRegistry().filter((a) => a.id === 'lyrics-style').map((a) => a.label)");
    await sh("cmdRegistry().find((a) => a.id === 'lyrics-style').run(); 1");
    await sleep(800);
    out.checks.backToLines = await th();
    out.checks.backStored = await sh("localStorage.getItem('settings.lyricsstyle')");
    out.checks.totalCalls = lrclib.calls.length;
  } catch (err) {
    out.error = String(err && err.stack || err);
  }
  finish();
});
