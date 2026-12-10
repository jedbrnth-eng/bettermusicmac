"use strict";
// Screenshot + layout harness: runs the real main.js inside Electron with a throwaway profile, applies each theme in
// SHOT_THEMES and saves PNGs of the main window, preferences, theme picker, command palette, downloads panel and
// mini-player to SHOT_DIR. Also measures control clipping at the minimum window size and (SHOT_CPU=1) idle CPU.
// The SoundCloud view is muted. Not a test file: run by hand (see docs/screenshots/README.md) and by
// test/e2e/theme-shots.test.js.
const path = require("node:path");
const fs = require("node:fs");
const { app, shell, globalShortcut, webContents, BrowserWindow } = require("electron");
const REPO = path.join(__dirname, "..", "..");
app.setPath("userData", process.env.E2E_PROFILE);
shell.openExternal = async () => {};
shell.openPath = async () => "";
globalShortcut.register = () => true;
BrowserWindow.prototype.loadFile = function (f, o) { return this.webContents.loadFile(path.isAbsolute(f) ? f : path.join(REPO, f), o); };
require(path.join(REPO, "main.js"));

const DIR = process.env.SHOT_DIR;
const THEMES = (process.env.SHOT_THEMES || "tunely-night").split(",").filter(Boolean);
const VIEWS = (process.env.SHOT_VIEWS || "main,discover,preferences,themes,palette,downloads,mini,min").split(",");
const PLAY = process.env.SHOT_PLAY !== "0";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { shots: [], clipped: {}, cpu: {}, notes: [] };
const finish = () => { fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(out, null, 1)); app.quit(); };

async function cpuSample(seconds) {
  app.getAppMetrics(); // prime the counters
  await sleep(seconds * 1000);
  const m = app.getAppMetrics();
  const byType = {};
  let total = 0;
  for (const p of m) { byType[p.type] = (byType[p.type] || 0) + p.cpu.percentCPUUsage; total += p.cpu.percentCPUUsage; }
  return { total: +total.toFixed(2), byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, +v.toFixed(2)])) };
}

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
    // keep other people out of the pictures: no commenter names / avatars on the waveform
    const HIDE = ".commentPopover, .waveformCommentsNode, .commentPlaceholder { visibility: hidden !important; }";
    guest.on("dom-ready", () => guest.insertCSS(HIDE).catch(() => {}));
    guest.insertCSS(HIDE).catch(() => {});
    const win = BrowserWindow.fromWebContents(shellWc);
    const sh = (code) => shellWc.executeJavaScript(code, true);
    const gx = (code) => guest.executeJavaScript(code, true).catch((e) => { out.notes.push("guest: " + e.message); return null; });
    for (let i = 0; i < 60 && !(await sh("typeof openDlPanel === 'function' && typeof cmdOpen === 'function' && typeof applyThemeById === 'function'").catch(() => false)); i++) await sleep(250);
    const [W, H] = (process.env.SHOT_SIZE || "1280x800").split("x").map(Number);
    win.setBounds({ x: 60, y: 60, width: W, height: H });
    // wait for SoundCloud to render something
    for (let i = 0; i < 80; i++) {
      const ok = await gx("!!document.querySelector('#app header, header.header') && document.readyState === 'complete'");
      if (ok) break;
      await sleep(500);
    }
    await sleep(4000);
    out.guestUrl = guest.getURL();
    // dismiss the cookie banner if there is one
    await gx("(() => { const b = document.querySelector('#onetrust-accept-btn-handler, #onetrust-reject-all-handler'); if (b) b.click(); return !!b; })()");
    await sleep(800);
    if (PLAY) {
      // A public track page plays without an account once SoundCloud's sign-in sheet (it opens by itself for signed-out
      // visitors) is closed. Real playback, muted: the player bar, the plugins' HUD and the cover-art backdrop are live.
      await guest.loadURL(process.env.SHOT_URL || "https://soundcloud.com/forss/flickermood").catch((e) => out.notes.push("loadURL: " + e.message));
      for (let i = 0; i < 60; i++) { if (await gx("!!document.querySelector('.fullHero__title, .soundTitle__title')")) break; await sleep(500); }
      await sleep(4000);
      await gx("(() => { const b = document.querySelector('#onetrust-accept-btn-handler, #onetrust-reject-all-handler'); if (b) b.click(); return !!b; })()");
      const closeModal = () => gx("(() => { const b = document.querySelector('.modal.showBackground .modal__closeButton'); if (b) b.click(); return !!b; })()");
      out.autoSignin = await closeModal();
      await sleep(1200);
      const playing = () => gx("!!document.querySelector('.playControls__play.playing')");
      if (!(await playing())) out.clickedPlay = await gx("(() => { const b = document.querySelector('.fullHero .sc-button-play, .soundTitle__playButton .sc-button-play'); if (b) b.click(); return !!b; })()");
      await sleep(3000);
      if (await closeModal()) { out.signinAfterPlay = true; await sleep(1500); }
      await sleep(Number(process.env.SHOT_PLAY_MS || 6000));
      out.playing = await playing();
      out.playbarVisible = await gx("!!document.querySelector('.playControls.m-visible')");
    }
    if (process.env.SHOT_GUEST_JS) out.guestEval = await gx(fs.readFileSync(process.env.SHOT_GUEST_JS, "utf8"));
    // optional set-up in the shell before the pictures (for example bpmHudApply(true) to show the tempo / key readout)
    if (process.env.SHOT_SHELL_JS) { out.shellEval = await sh(process.env.SHOT_SHELL_JS).catch((e) => "error: " + e.message); await sleep(Number(process.env.SHOT_SHELL_MS || 1500)); }
    const toDiscover = () => gx("(() => { const a = document.querySelector('a.header__logoLink, .header__logo a, a[href=\"/discover\"]'); if (a) a.click(); return !!a; })()");
    const toTrack = () => gx("history.back(); 1");
    const shoot = async (wc, name) => {
      const img = await wc.capturePage();
      const f = path.join(DIR, name + ".png");
      fs.writeFileSync(f, img.toPNG());
      out.shots.push(f);
    };
    const closeAll = () => sh("try { closesettings(); } catch (_) {} try { cmdClose(); } catch (_) {} try { closeDlPanel(); } catch (_) {} 1");
    // Elements whose box leaves the viewport or whose content is cut by their own box (ellipsis on purpose excluded).
    const CLIP = `(() => { const vw = innerWidth, vh = innerHeight, bad = [];
      const sel = ROOT + ' button, ' + ROOT + ' a, ' + ROOT + ' input, ' + ROOT + ' select, ' + ROOT + ' label.switch, ' + ROOT + ' [role=button]';
      for (const el of document.querySelectorAll(sel)) { const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
        const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        if (r.left < -0.5 || r.right > vw + 0.5) bad.push({ el: el.tagName + '.' + el.className + '#' + el.id, l: Math.round(r.left), r: Math.round(r.right), vw });
        else if (el.scrollWidth > el.clientWidth + 1 && cs.overflow !== 'visible' && cs.textOverflow !== 'ellipsis' && el.tagName !== 'INPUT' && el.tagName !== 'SELECT') bad.push({ el: el.tagName + '.' + el.className + '#' + el.id, sw: el.scrollWidth, cw: el.clientWidth });
      } return bad.slice(0, 40); })()`;

    // Does the floating player capsule (or the toolbar capsule) cover page content? Scrolls the SoundCloud page to its
    // real end (comments load lazily, so until the height stops growing) and lists the visible leaf elements of the
    // page column that end up under the player bar; then focuses the last link (the browser scrolls it into view) and
    // checks that it is clear of the bar too; then, back at the top, that nothing starts under the toolbar.
    const CAPSULE = `(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const se = document.scrollingElement || document.documentElement;
      let last = -1, rounds = 0;
      for (; rounds < 14; rounds++) { window.scrollTo(0, se.scrollHeight); await wait(900); if (se.scrollHeight === last) break; last = se.scrollHeight; }
      const bar = document.querySelector('.playControls__inner, .playControls > section');
      const head = document.querySelector('#app > header, header.header');
      if (!bar) return { error: 'no player bar' };
      const b = bar.getBoundingClientRect();
      const leaves = () => [...document.querySelectorAll('#content *')].filter((el) => {
        if (el.children.length && !/^(A|BUTTON|IMG|CANVAS|P|SPAN|TIME|H1|H2|H3|INPUT|TEXTAREA)$/.test(el.tagName)) return false;
        if (el.children.length && !(el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))) return false;
        const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false;
        const c = getComputedStyle(el); return c.visibility !== 'hidden' && c.display !== 'none' && +c.opacity > 0.05 && !el.closest('.sc-visuallyhidden');
      });
      const name = (el) => el.tagName + '.' + String(el.className).slice(0, 40) + ' "' + (el.textContent || '').trim().slice(0, 24) + '"';
      const under = leaves().filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > b.top - 4 && r.top < innerHeight && r.right > b.left && r.left < b.right; })
        .map((el) => name(el) + ' bottom ' + Math.round(el.getBoundingClientRect().bottom));
      const out = { rounds, scrollHeight: se.scrollHeight, atEnd: Math.abs(se.scrollTop + se.clientHeight - se.scrollHeight) < 3, vw: innerWidth, vh: innerHeight,
        barTop: Math.round(b.top), barBottom: Math.round(b.bottom), barLeft: Math.round(b.left), barRight: Math.round(b.right), barRadius: getComputedStyle(bar).borderTopLeftRadius,
        under: under.slice(0, 12), scrollPadding: getComputedStyle(document.documentElement).scrollPaddingBottom, scrollPaddingTop: getComputedStyle(document.documentElement).scrollPaddingTop };
      // keyboard focus: the lowest link of the page column, focused from the top of the page (the browser scrolls it into view)
      const links = [...document.querySelectorAll('#content a[href], #content button')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden'; });
      const lastLink = links.sort((x, y) => x.getBoundingClientRect().bottom - y.getBoundingClientRect().bottom)[links.length - 1];
      window.scrollTo(0, 0); await wait(400);
      if (lastLink) { lastLink.focus(); await wait(600); const r = lastLink.getBoundingClientRect(); out.focus = { el: name(lastLink), bottom: Math.round(r.bottom), top: Math.round(r.top), scrolled: Math.round(se.scrollTop), clear: se.scrollTop > 100 && r.top >= 0 && (r.bottom <= b.top + 0.5 || r.right <= b.left || r.left >= b.right) }; lastLink.blur(); }
      window.scrollTo(0, 0); await wait(700);
      if (head) { const h = head.getBoundingClientRect(); out.headBottom = Math.round(h.bottom); out.headLeft = Math.round(h.left); out.headRight = Math.round(h.right); out.headRadius = getComputedStyle(head).borderTopLeftRadius;
        out.underHead = leaves().filter((el) => { const r = el.getBoundingClientRect(); return r.top < h.bottom - 0.5 && r.bottom > 0; }).map(name).slice(0, 8); }
      return out; })()`;

    // keep the tester's home folder out of the pictures: the throwaway profile's path is shown as a placeholder
    const redact = () => sh(`(() => { const p = ${JSON.stringify(process.env.E2E_PROFILE || "")}; if (!p) return 0; const w = document.createTreeWalker(document.getElementById("dlpanel"), NodeFilter.SHOW_TEXT); let n, c = 0;
      while ((n = w.nextNode())) if (n.nodeValue.includes(p)) { n.nodeValue = n.nodeValue.split(p).join("<throwaway profile>"); c++; } return c; })()`);

    for (const id of THEMES) {
      await closeAll();
      await sh(`applyThemeById(${JSON.stringify(id)}).then(() => 1)`);
      await sleep(2500);
      if (VIEWS.includes("capsule")) {
        out.capsule = out.capsule || {};
        for (const [w, h] of [[W, H], [720, 480]]) {
          win.setBounds({ x: 60, y: 60, width: w, height: h }); await sleep(1500);
          const key = `${id}@${w}x${h}`;
          out.capsule[key] = await gx(CAPSULE);
          await gx("(async () => { const se = document.scrollingElement; window.scrollTo(0, se.scrollHeight); await new Promise((r) => setTimeout(r, 900)); return 1; })()");
          await shoot(shellWc, `bottom-${id}-${w}x${h}`);
          await gx("window.scrollTo(0, 0); 1"); await sleep(500);
        }
        win.setBounds({ x: 60, y: 60, width: W, height: H }); await sleep(800);
      }
      // what the shell really applied: the accent picker state and the flags the stylesheets key on
      (out.shell = out.shell || {})[id] = await sh(`({ note: document.getElementById("accentnote").textContent, dots: document.querySelectorAll("#accentrow .accentdot").length,
        disabled: document.querySelectorAll("#accentrow .accentdot:disabled").length, scheme: document.documentElement.dataset.scheme, glass: document.documentElement.dataset.glass,
        bg: getComputedStyle(document.documentElement).getPropertyValue("--cx-bg").trim(), panel: getComputedStyle(document.querySelector(".interface")).backgroundColor,
        blur: getComputedStyle(document.querySelector(".interface")).backdropFilter })`);
      if (process.env.SHOT_GUEST_JS) (out.themeEval = out.themeEval || {})[id] = await gx(fs.readFileSync(process.env.SHOT_GUEST_JS, "utf8"));
      if (VIEWS.includes("main")) {
        await shoot(shellWc, `main-${id}`);
        if (PLAY && VIEWS.includes("discover")) {
          out.toDiscover = await toDiscover(); await sleep(3500); await sleep(1200);
          await shoot(shellWc, `discover-${id}`);
          await toTrack(); await sleep(2500); await sleep(800);
        }
        if (VIEWS.includes("signin")) {
          await gx("(() => { const b = document.querySelector('.header__loginButton, .loginButton, button[title=\"Sign in\"]'); if (b) b.click(); return !!b; })()");
          await sleep(4500);
          await shoot(shellWc, `signin-${id}`);
          if (process.env.SHOT_GUEST_JS) (out.signinEval = out.signinEval || {})[id] = await gx(fs.readFileSync(process.env.SHOT_GUEST_JS, "utf8"));
          await gx("(() => { const b = document.querySelector('.modal__closeButton'); if (b) b.click(); return !!b; })()");
          await sleep(900);
        }
      }
      if (VIEWS.includes("preferences")) {
        await sh("opensettings(); document.querySelector('.interface .mainbar').scrollTop = 0; 1"); await sleep(900);
        await shoot(shellWc, `preferences-${id}`);
      }
      if (VIEWS.includes("themes")) {
        await sh("gotoSection('themes'); 1"); await sleep(900);
        await shoot(shellWc, `themes-${id}`);
      }
      await closeAll(); await sleep(400);
      if (VIEWS.includes("palette")) { await sh("cmdOpen(); 1"); await sleep(700); await shoot(shellWc, `palette-${id}`); await sh("cmdClose(); 1"); }
      if (VIEWS.includes("downloads")) {
        await sh("openDlPanel(); 1"); await sleep(1000);
        await redact();
        await shoot(shellWc, `downloads-${id}`); await sh("closeDlPanel(); 1");
      }
      if (VIEWS.includes("lyrics")) {
        await sh("lyricsToggle(); 1"); await sleep(Number(process.env.SHOT_LYRICS_MS || 6000));
        await shoot(shellWc, `lyrics-${id}`);
        await sh("lyricshowcasecls(); 1"); await sleep(600);
      }
      if (VIEWS.includes("showcase")) {
        await sh("showsongshowcase(); 1"); await sleep(1500);
        await shoot(shellWc, `showcase-${id}`);
        await sh("try { songshowcasecls(); } catch (_) { showsongshowcase(); } 1"); await sleep(600);
      }
      if (VIEWS.includes("rave")) {
        await sh("raveToggle(); 1"); await sleep(Number(process.env.SHOT_RAVE_MS || 7000));
        // the chrome hides while the pointer is idle: wake it the way a pointer move does
        await gx("(() => { const r = document.getElementById('tunely-rave'); if (r) r.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 300, clientY: 300 })); return !!r; })()");
        await sleep(500);
        out.raveChrome = await gx(`(() => { const o = {}; for (const id of ['tunely-rave-close', 'tunely-rave-popout', 'tunely-rave-hint']) { const el = document.getElementById(id); if (!el) { o[id] = null; continue; } const c = getComputedStyle(el), r = el.getBoundingClientRect(); o[id] = { bg: c.backgroundColor, radius: c.borderTopLeftRadius, blur: c.backdropFilter, w: Math.round(r.width), h: Math.round(r.height) }; } return o; })()`);
        await shoot(shellWc, `rave-${id}`);
        await sh("raveToggle(); 1"); await sleep(1200);
      }
      if (VIEWS.includes("mini")) {
        await sh("tunelyApi.toggleMini(); 1");
        let mini;
        for (let i = 0; i < 30 && !mini; i++) { await sleep(200); mini = webContents.getAllWebContents().find((w) => /mini\.html$/.test(w.getURL())); }
        await sleep(2500);
        if (mini) await shoot(mini, `mini-${id}`); else out.notes.push("no mini window");
        await sh("tunelyApi.toggleMini(); 1"); await sleep(500);
      }
      if (process.env.SHOT_CPU === "1") { await closeAll(); await sleep(3000); out.cpu[id] = await cpuSample(Number(process.env.SHOT_CPU_SECONDS || 20)); }
      if (VIEWS.includes("min")) {
        win.setBounds({ x: 60, y: 60, width: 720, height: 480 }); await sleep(1200);
        out.minBounds = win.getBounds();
        const clipped = {};
        await sh("opensettings(); document.querySelector('.interface .mainbar').scrollTop = 0; 1"); await sleep(700);
        await shoot(shellWc, `min-preferences-${id}`);
        clipped.preferences = await sh(`(() => { const ROOT = '.interface'; return ${CLIP}; })()`);
        // sidebar links the user cannot get to: outside the window while the sidebar cannot scroll to them
        clipped.sidebar = await sh(`(() => { const sb = document.querySelector('.interface .sidebar'); const canScroll = sb.scrollHeight > sb.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sb).overflowY);
          return [...sb.querySelectorAll('a')].filter((a) => { const r = a.getBoundingClientRect(); return (r.top < -0.5 || r.bottom > innerHeight + 0.5) && !canScroll; }).map((a) => a.textContent.trim() + ' ' + Math.round(a.getBoundingClientRect().top) + '..' + Math.round(a.getBoundingClientRect().bottom) + ' of ' + innerHeight); })()`);
        await sh("gotoSection('themes'); 1"); await sleep(700);
        await shoot(shellWc, `min-themes-${id}`);
        await closeAll(); await sleep(300);
        await sh("openDlPanel(); 1"); await sleep(800);
        await redact();
        await shoot(shellWc, `min-downloads-${id}`);
        clipped.downloads = await sh(`(() => { const ROOT = '#dlpanel'; return ${CLIP}; })()`);
        await sh("closeDlPanel(); cmdOpen(); 1"); await sleep(600);
        await shoot(shellWc, `min-palette-${id}`);
        clipped.palette = await sh(`(() => { const ROOT = '#cmdbar'; return ${CLIP}; })()`);
        await sh("cmdClose(); 1"); await sleep(300);
        await shoot(shellWc, `min-main-${id}`);
        out.clipped[id] = clipped;
        win.setBounds({ x: 60, y: 60, width: W, height: H }); await sleep(800);
      }
    }
  } catch (err) {
    out.error = String(err && err.stack || err);
  }
  finish();
});
