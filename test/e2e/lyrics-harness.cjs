"use strict";
// Lyrics options + "the drop feature is gone", in the real app: runs the real main.js inside Electron with a throwaway
// profile (signed out, a public track, muted), drives the real player-bar Lyrics button and the real lyrics view, and
// saves PNGs to SHOT_DIR. LRCLIB is the one thing replaced: every request to https://lrclib.net made by the main
// process is recorded and answered from a canned table (made-up demo lines, not real lyrics), so the run is repeatable,
// proves which requests would have left the machine, and puts no copyrighted text in a screenshot.
// Not a test file: run by test/e2e/lyrics-options.test.js, or by hand:
//   E2E_PROFILE=$(mktemp -d) E2E_OUT=/tmp/lyrics.json SHOT_DIR=/tmp/lyrics-shots npx electron test/e2e/lyrics-harness.cjs --use-mock-keychain
const path = require("node:path");
const fs = require("node:fs");
const { app, shell, globalShortcut, webContents, BrowserWindow } = require("electron");
const REPO = path.join(__dirname, "..", "..");
app.setPath("userData", process.env.E2E_PROFILE);
shell.openExternal = async () => {};
shell.openPath = async () => "";
globalShortcut.register = () => true;
BrowserWindow.prototype.loadFile = function (f, o) { return this.webContents.loadFile(path.isAbsolute(f) ? f : path.join(REPO, f), o); };

// ---- LRCLIB stand-in (main process only; nothing else is touched) ----
const lrclib = { calls: [], mode: "found" };
const pad = (n) => String(n).padStart(2, "0");
const DEMO = ["Demo line one, for the screenshot", "A second line follows the song", "Click any line to jump there", "The active line is marked", "Text size and alignment are options",
  "Timing can be nudged per track", "Nothing is fetched while this is closed", "These words are made up for the test", "They are not this track's lyrics", "Last demo line"];
const demoSynced = (count, step) => Array.from({ length: count }, (_, i) => `[${pad(Math.floor((i * step) / 60))}:${pad((i * step) % 60)}.00] ${DEMO[i % DEMO.length]}`).join("\n");
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://lrclib.net/")) return realFetch(url, init);
  lrclib.calls.push(u);
  const json = (status, body) => ({ url: u, status, text: async () => JSON.stringify(body) });
  if (lrclib.mode === "offline") throw new Error("offline (harness)");
  if (lrclib.mode === "notfound") return u.includes("/api/search") ? json(200, []) : json(404, { statusCode: 404, name: "TrackNotFound" });
  if (lrclib.mode === "instrumental") return json(200, { instrumental: true, syncedLyrics: null, plainLyrics: null });
  const synced = demoSynced(60, 4);
  return json(200, { instrumental: false, syncedLyrics: synced, plainLyrics: synced.replace(/\[[^\]]*\] /g, "") });
};

require(path.join(REPO, "main.js"));

const DIR = process.env.SHOT_DIR;
const THEME = process.env.SHOT_THEME || "liquid-glass";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { shots: {}, notes: [], checks: {} };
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
    const sh = (code) => shellWc.executeJavaScript(code, true);
    const gx = (code) => guest.executeJavaScript(code, true).catch((e) => { out.notes.push("guest: " + e.message); return null; });
    const shoot = async (wc, name) => { const f = path.join(DIR, name + ".png"); fs.writeFileSync(f, (await wc.capturePage()).toPNG()); out.shots[name] = f; };
    for (let i = 0; i < 60 && !(await sh("typeof tunelyLyrics === 'object' && typeof cmdOpen === 'function' && typeof applyThemeById === 'function'").catch(() => false)); i++) await sleep(250);
    win.setBounds({ x: 60, y: 60, width: 1280, height: 800 });
    for (let i = 0; i < 80; i++) { if (await gx("!!document.querySelector('#app header, header.header') && document.readyState === 'complete'")) break; await sleep(500); }
    await sleep(4000);
    const cookie = () => gx("(() => { const b = document.querySelector('#onetrust-accept-btn-handler, #onetrust-reject-all-handler'); if (b) b.click(); return !!b; })()");
    await cookie();
    await guest.loadURL(process.env.SHOT_URL || "https://soundcloud.com/forss/flickermood").catch((e) => out.notes.push("loadURL: " + e.message));
    for (let i = 0; i < 60; i++) { if (await gx("!!document.querySelector('.fullHero__title, .soundTitle__title')")) break; await sleep(500); }
    await sleep(4000);
    await cookie();
    const closeModal = () => gx("(() => { const b = document.querySelector('.modal.showBackground .modal__closeButton'); if (b) b.click(); return !!b; })()");
    await closeModal();
    await sleep(1200);
    const playing = () => gx("!!document.querySelector('.playControls__play.playing')");
    if (!(await playing())) await gx("(() => { const b = document.querySelector('.fullHero .sc-button-play, .soundTitle__playButton .sc-button-play'); if (b) b.click(); return !!b; })()");
    await sleep(3000);
    if (await closeModal()) await sleep(1500);
    await sh(`applyThemeById(${JSON.stringify(THEME)}).then(() => 1)`);
    for (let i = 0; i < 40 && !(await sh("!!String(cursonginfo.songtitle || '').trim()")); i++) await sleep(500);
    await sleep(6000);
    out.playing = await playing();
    out.track = await sh("({ title: cursonginfo.songtitle, artist: cursonginfo.songartist })");

    // ---- 1. the player bar: no drop / HYPE / heat ribbon, a Lyrics button, and nothing sent to LRCLIB while closed ----
    const BAR = `(() => {
      const bar = document.querySelector('.playControls__inner, .playControls > section'); const br = bar ? bar.getBoundingClientRect() : null;
      const text = (document.querySelector('.playControls') || document.body).innerText || '';
      const btn = document.querySelector('.playControls__lyricbtn'); const r = btn ? btn.getBoundingClientRect() : null;
      const lab = btn ? btn.querySelector('.playControls__lyriclabel') : null;
      const items = [...document.querySelectorAll('.playControls__elements > *')].map((e) => { const q = e.getBoundingClientRect(); return { n: (e.id || e.className || e.tagName).toString().slice(0, 60), l: Math.round(q.left), r: Math.round(q.right), t: Math.round(q.top), b: Math.round(q.bottom), w: Math.round(q.width), vis: getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' }; }).filter((x) => x.w > 0 && x.vis);
      const overlaps = []; for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = items[i], b = items[j]; if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) overlaps.push(a.n + ' x ' + b.n); }
      const ours = [...document.querySelectorAll('.playControls [id^="tunely-"], .playControls [class*="tunely-"], .playControls__lyricbtn, .playControls__pluginbtn, .playControls__themebtn, .playControls__showcasebtn')].filter((e) => e.getBoundingClientRect().width > 0);
      const outside = br ? ours.filter((e) => { const q = e.getBoundingClientRect(); return q.top < br.top - 1 || q.bottom > br.bottom + 1 || q.left < -0.5 || q.right > innerWidth + 0.5; }).map((e) => (e.id || e.className).toString().slice(0, 60)) : ['no bar'];
      const els = document.querySelector('.playControls__elements');
      return { vw: innerWidth, vh: innerHeight, bar: br ? { top: Math.round(br.top), bottom: Math.round(br.bottom), left: Math.round(br.left), right: Math.round(br.right) } : null,
        dropText: /drop in \\d|\\bHYPE\\b|\\bDROP\\b/i.test(text), pulseNodes: document.querySelectorAll('[data-tunely-pulse], .tunely-pulse').length, pulseApi: window.__tunelyPulse ? Object.keys(window.__tunelyPulse).sort().join(',') : null,
        lyricBtn: r ? { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), pressed: btn.getAttribute('aria-pressed'), title: btn.getAttribute('title'), label: lab ? lab.textContent : '', labelShown: lab ? getComputedStyle(lab).display !== 'none' : false, cls: btn.className } : null,
        items, itemsOutside: items.filter((x) => x.l < -0.5 || x.r > innerWidth + 0.5).map((x) => x.n), overlaps, oursOutsideBar: outside, elementsOverflow: els ? els.scrollWidth - els.clientWidth : null };
    })()`;
    if (process.env.LYRICS_PROBE === "min") { // layout numbers only: the bar at the minimum window size
      win.setBounds({ x: 60, y: 60, width: 720, height: 480 }); await sleep(2000);
      out.checks.minBar = await gx(BAR);
      out.checks.minCss = await gx(`[...document.querySelectorAll('.playControls__elements > *')].map((e) => { const c = getComputedStyle(e); return (e.id || e.className).toString().slice(0, 50) + ' | w=' + Math.round(e.getBoundingClientRect().width) + ' flex=' + c.flex + ' min=' + c.minWidth + ' m=' + c.margin + ' d=' + c.display; })`);
      await shoot(shellWc, "probe-min-player-bar");
      return finish();
    }
    out.checks.bar = await gx(BAR);
    out.checks.closedCalls = lrclib.calls.length; // ~15 s of playback with the lyrics view closed
    out.checks.closedState = await sh("tunelyLyrics.state()");
    await shoot(shellWc, "player-bar");

    // ---- 2. open through the real button in the player bar: one lookup, synced lines, the button shows the state ----
    await gx("(() => { const b = document.querySelector('.playControls__lyricbtn'); if (b) b.click(); return !!b; })()");
    for (let i = 0; i < 30 && (await sh("tunelyLyrics.state().state")) !== "synced"; i++) await sleep(300);
    await sleep(2500);
    out.checks.openCalls = lrclib.calls.length;
    out.checks.openState = await sh("tunelyLyrics.state()");
    out.checks.barOpen = await gx(BAR);
    out.checks.view = await sh(`(() => { const r = document.getElementById('lyricshowcase').getBoundingClientRect(); const ls = [...document.querySelectorAll('#lyriccol .lyricline')]; const a = document.querySelector('#lyriccol .lyricactive');
      const cs = getComputedStyle(document.getElementById('lyricshowcase')); const inactive = ls.find(n => !n.classList.contains("lyricactive")); if (inactive) inactive.style.transition = 'none'; const lc = inactive ? getComputedStyle(inactive) : null;
      return { bottom: Math.round(r.bottom), vh: innerHeight, lines: ls.length, active: a ? a.textContent : '', track: document.getElementById('lyrictrack').textContent, stateText: document.getElementById('lyricstate').textContent,
        bg: cs.backgroundColor, lineColor: lc ? lc.color : '', lineSize: lc ? lc.fontSize : '', activeColor: a ? (a.style.transition = 'none', getComputedStyle(a).color) : '',
        tokens: { text: getComputedStyle(document.documentElement).getPropertyValue('--cx-text').trim(), muted: getComputedStyle(document.documentElement).getPropertyValue('--cx-muted').trim() } }; })()`);
    await shoot(shellWc, "lyrics-synced");
    // the sheet covers the page all around the bar and leaves exactly the bar open
    const CUT = `(() => { const root = document.getElementById('lyricshowcase'); const wv = document.querySelector('webview').getBoundingClientRect(); const b = BARBOX; const sx = wv.width / b.vw, sy = wv.height / b.vh;
      const bar = { l: wv.left + b.bar.left * sx, r: wv.left + b.bar.right * sx, t: wv.top + b.bar.top * sy, b: wv.top + b.bar.bottom * sy };
      const at = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.closest('#lyricshowcase') ? 'lyrics' : e.tagName.toLowerCase()) : 'none'; };
      const mx = (bar.l + bar.r) / 2, my = (bar.t + bar.b) / 2;
      return { cut: root.dataset.cut || '', clip: (root.style.clipPath || '').slice(0, 60), bottomVar: root.style.getPropertyValue('--lyric-bottom'), rootBottom: Math.round(root.getBoundingClientRect().bottom), W: innerWidth, H: innerHeight, wv: { l: Math.round(wv.left), t: Math.round(wv.top), w: Math.round(wv.width), h: Math.round(wv.height) }, bar: { l: Math.round(bar.l), r: Math.round(bar.r), t: Math.round(bar.t), b: Math.round(bar.b) },
        inside: at(mx, my), above: at(mx, bar.t - 8), below: bar.b + 6 < innerHeight ? at(mx, bar.b + 6) : 'n/a', left: bar.l - 6 > 0 ? at(bar.l - 6, my) : 'n/a', right: bar.r + 6 < innerWidth ? at(bar.r + 6, my) : 'n/a', leftEnd: at(bar.l + 30, my), rightEnd: at(bar.r - 30, my) }; })()`;
    out.checks.cut = await sh(CUT.replace("BARBOX", JSON.stringify(out.checks.barOpen)));
    // the view must not cover the bar's Lyrics button (it is how you close it): hit-test the button's centre in the shell
    out.checks.buttonReachable = await (async () => {
      const b = out.checks.barOpen && out.checks.barOpen.lyricBtn; if (!b) return null;
      const wv = await sh("(() => { const r = document.querySelector('webview').getBoundingClientRect(); return { x: r.left, y: r.top }; })()");
      const x = wv.x + (b.l + b.r) / 2, y = wv.y + (b.t + b.b) / 2;
      return sh(`(() => { const e = document.elementFromPoint(${x}, ${y}); return { tag: e ? e.tagName : null, id: e ? e.id : null, inLyrics: !!(e && e.closest && e.closest('#lyricshowcase')) }; })()`);
    })();
    // click a line -> the player seeks there
    const before = await gx("window.__tunelyPlayer ? window.__tunelyPlayer.state().t : null");
    await sh("(() => { const l = document.querySelectorAll('#lyriccol .lyricline')[20]; if (l) l.click(); return !!l; })()"); // line 20 = 1:20
    await sleep(1500);
    out.checks.seek = { before, after: await gx("window.__tunelyPlayer ? window.__tunelyPlayer.state().t : null"), want: 80 };
    // text size + offset through the toolbar
    await sh("document.querySelector('#lyricshowcase [data-lyrics=\"size-up\"]').click(); document.querySelector('#lyricshowcase [data-lyrics=\"offset-up\"]').click(); 1");
    await sleep(400);
    out.checks.afterTools = await sh("({ st: tunelyLyrics.state(), size: getComputedStyle(document.querySelector('#lyriccol .lyricline')).fontSize, offset: document.getElementById('lyricoffset').textContent, saved: localStorage.getItem('settings.lyricssize'), stored: localStorage.getItem('tunely.lyrics.offsets') })");
    await sh("document.querySelector('#lyricshowcase [data-lyrics=\"size-down\"]').click(); document.querySelector('#lyricshowcase [data-lyrics=\"offset-reset\"]').click(); 1");
    // replay = cache: close, "change track" back to the same one, open: no new request
    const callsBeforeReplay = lrclib.calls.length;
    await sh("tunelyLyrics.close(); tunelyLyrics.trackChanged(); tunelyLyrics.open(); 1");
    await sleep(1200);
    out.checks.replay = { before: callsBeforeReplay, after: lrclib.calls.length, state: await sh("tunelyLyrics.state().state") };

    // ---- 3. no lyrics found (edited artist / title), with the search-again fields ----
    lrclib.mode = "notfound";
    await sh("tunelyLyrics.search('Nobody At All', 'A Title That Does Not Exist'); 1");
    for (let i = 0; i < 30 && (await sh("tunelyLyrics.state().state")) !== "notfound"; i++) await sleep(300);
    await sleep(800);
    out.checks.notfound = await sh("({ st: tunelyLyrics.state(), text: document.getElementById('lyriccol').innerText, searchShown: !document.getElementById('lyricsearch').hidden, artist: document.getElementById('lyricsearchartist').value })");
    out.checks.notfoundCalls = lrclib.calls.slice(-2);
    await shoot(shellWc, "lyrics-notfound");
    // offline + retry
    lrclib.mode = "offline";
    await sh("tunelyLyrics.search('Offline', 'Case'); 1");
    for (let i = 0; i < 30 && (await sh("tunelyLyrics.state().state")) !== "offline"; i++) await sleep(300);
    out.checks.offline = await sh("({ st: tunelyLyrics.state().state, retry: !!document.querySelector('#lyriccol [data-lyrics=\"retry\"]') })");
    await shoot(shellWc, "lyrics-offline");
    lrclib.mode = "found";
    await sh("document.querySelector('#lyriccol [data-lyrics=\"retry\"]').click(); 1");
    for (let i = 0; i < 30 && (await sh("tunelyLyrics.state().state")) !== "synced"; i++) await sleep(300);
    out.checks.retry = await sh("tunelyLyrics.state().state");

    // ---- 4. minimum window size: the bar clips / covers nothing, the lyrics view's controls stay inside ----
    win.setBounds({ x: 60, y: 60, width: 720, height: 480 }); await sleep(1800);
    out.checks.minBounds = win.getBounds();
    out.checks.minBarOpen = await gx(BAR);
    out.checks.minCut = await sh(CUT.replace("BARBOX", JSON.stringify(out.checks.minBarOpen)));
    out.checks.minView = await sh(`(() => { const vw = innerWidth, bad = []; for (const el of document.querySelectorAll('#lyricshowcase button, #lyricshowcase input, #lyricshowcase .lyricline')) { const r = el.getBoundingClientRect(); if (!r.width) continue; if (r.left < -0.5 || r.right > vw + 0.5) bad.push((el.dataset.lyrics || el.id || el.className) + ' ' + Math.round(r.left) + '..' + Math.round(r.right)); }
      const r = document.getElementById('lyricshowcase').getBoundingClientRect(); return { bad, bottom: Math.round(r.bottom), vh: innerHeight, vw }; })()`);
    await shoot(shellWc, "min-lyrics");
    await sh("tunelyLyrics.close(); 1"); await sleep(900);
    out.checks.minBar = await gx(BAR);
    await shoot(shellWc, "min-player-bar");
    win.setBounds({ x: 60, y: 60, width: 1000, height: 640 }); await sleep(1500); // between the two breakpoints
    out.checks.midBar = await gx(BAR);
    win.setBounds({ x: 0, y: 30, width: 1440, height: 800 }); await sleep(1500); // wide enough for the button's word beside the sidebar
    out.checks.wideBar = await gx(BAR);
    win.setBounds({ x: 60, y: 60, width: 1280, height: 800 }); await sleep(1200);

    // ---- 5. Preferences > Lyrics ----
    await sh("opensettings(); gotoSection('lyrics'); 1"); await sleep(1200);
    out.checks.prefs = await sh(`(() => { const g = (n) => document.querySelector(".mainbar [name='" + n + "']"); return { on: g('lyricson').checked, onlyopen: g('lyricsonlyopen').checked, mode: g('lyricsmode').value, size: g('lyricssize').value, align: g('lyricsalign').value, autoscroll: g('lyricsautoscroll').checked, mini: g('lyricsmini').checked,
      track: document.getElementById('lyricspreftrack').textContent, offset: document.getElementById('lyricsprefoffset').textContent }; })()`);
    await shoot(shellWc, "preferences-lyrics");
    // turn on the mini-player line the way a user does (click the switch), centre alignment through the select
    await sh(`(() => { document.querySelector(".mainbar [name='lyricsmini']").click(); const s = document.querySelector(".mainbar [name='lyricsalign']"); s.value = 'center'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(500);
    out.checks.prefsAfter = await sh("({ mini: settings.lyricsmini, align: settings.lyricsalign, dataAlign: document.getElementById('lyricshowcase').dataset.align, savedMini: localStorage.getItem('settings.lyricsmini') })");
    await sh("closesettings(); 1"); await sleep(500);

    // ---- 6. the mini-player shows the current line ----
    await sh("tunelyLyrics.open(); 1"); await sleep(1500);
    await shoot(shellWc, "lyrics-centre");
    await sh("tunelyApi.toggleMini(); 1");
    let mini;
    for (let i = 0; i < 30 && !mini; i++) { await sleep(200); mini = webContents.getAllWebContents().find((w) => /mini\.html$/.test(w.getURL())); }
    await sleep(5000);
    if (mini) {
      out.checks.mini = await mini.executeJavaScript("({ lyric: document.getElementById('lyric').textContent, lyricHidden: document.getElementById('lyric').hidden, artistHidden: document.getElementById('artist').hidden, title: document.getElementById('title').textContent, w: innerWidth, h: innerHeight, overflow: document.documentElement.scrollHeight - innerHeight, lyricRect: (() => { const r = document.getElementById('lyric').getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) }; })() })", true);
      out.checks.miniLineInShell = await sh("tunelyLyrics.currentLine()");
      await shoot(mini, "mini-lyric");
    } else out.notes.push("no mini window");
    await sh("tunelyApi.toggleMini(); 1"); await sleep(500);

    // ---- 7. close through the bar button; lyrics off = the view says so and nothing more is asked ----
    await gx("(() => { const b = document.querySelector('.playControls__lyricbtn'); if (b) b.click(); return !!b; })()");
    await sleep(900);
    out.checks.closedByButton = { open: await sh("tunelyLyrics.isOpen()"), bar: (await gx(BAR)).lyricBtn };
    const callsBeforeOff = lrclib.calls.length;
    await sh(`(() => { document.querySelector(".mainbar [name='lyricson']").click(); return 1; })()`);
    await sh("tunelyLyrics.open(); tunelyLyrics.search('Should', 'Not Leave'); tunelyLyrics.trackChanged(); 1");
    await sleep(1500);
    out.checks.off = { calls: lrclib.calls.length - callsBeforeOff, state: await sh("tunelyLyrics.state().state"), text: await sh("document.getElementById('lyriccol').innerText"), bar: (await gx(BAR)).lyricBtn };
    await shoot(shellWc, "lyrics-off");
    // palette commands exist in the real registry
    out.checks.palette = await sh("cmdRegistry().filter((a) => /^lyrics-|^settings-lyrics$/.test(a.id)).map((a) => a.id + ' | ' + a.label)");
    out.checks.paletteGone = await sh("cmdRegistry().filter((a) => /pulse|drop|peak/i.test(a.id + ' ' + a.label)).map((a) => a.id)");
  } catch (err) {
    out.error = String(err && err.stack || err);
  }
  finish();
});
