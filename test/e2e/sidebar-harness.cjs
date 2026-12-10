"use strict";
// Sidebar + waveform harness: runs the real main.js inside Electron with a throwaway profile, signed out and muted,
// plays a public track and measures the left sidebar (layout at 1280x800 and 720x480, navigation that keeps the music
// playing, panels beside it, keyboard, the off switch) and the waveform's colour filter, in each preset of
// SIDE_THEMES. Writes a JSON result to E2E_OUT and, when SHOT_DIR is set, pictures. Used by test/e2e/sidebar.test.js;
// needs the network (soundcloud.com).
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

const DIR = process.env.SHOT_DIR || "";
const THEMES = (process.env.SIDE_THEMES || "liquid-glass,liquid-glass-light").split(",").filter(Boolean);
const TRACK = process.env.SHOT_URL || "https://soundcloud.com/forss/flickermood";
const TRACK_PATH = new URL(TRACK).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { shots: [], notes: [], themes: {} };
const finish = () => { fs.writeFileSync(process.env.E2E_OUT, JSON.stringify(out, null, 1)); app.quit(); };
setTimeout(() => { out.error = out.error || "harness watchdog"; finish(); }, Number(process.env.SIDE_MAX_MS || 330000));

app.whenReady().then(async () => {
  try {
    if (DIR) fs.mkdirSync(DIR, { recursive: true });
    let guest, shellWc;
    for (let i = 0; i < 120 && !(guest && shellWc); i++) {
      await sleep(250);
      const all = webContents.getAllWebContents();
      guest = all.find((w) => w.getType() === "webview");
      shellWc = all.find((w) => w.getType() === "window" && /app\/index\.html$/.test(w.getURL()));
    }
    if (!shellWc || !guest) { out.error = "no shell/guest"; return finish(); }
    guest.setAudioMuted(true);
    // keep other people out of the pictures: no commenter names / avatars on the waveform (SIDE_AVATARS=1 keeps the
    // avatar canvas, for the check that the colour filter leaves it alone)
    const HIDE = ".commentPopover, .commentPlaceholder" + (process.env.SIDE_AVATARS === "1" ? "" : ", .waveformCommentsNode") + " { visibility: hidden !important; }";
    guest.on("dom-ready", () => guest.insertCSS(HIDE).catch(() => {}));
    guest.insertCSS(HIDE).catch(() => {});
    const win = BrowserWindow.fromWebContents(shellWc);
    const sh = (code) => shellWc.executeJavaScript(code, true);
    const gx = (code) => guest.executeJavaScript(code, true).catch((e) => { out.notes.push("guest: " + e.message); return null; });
    for (let i = 0; i < 60 && !(await sh("typeof openDlPanel === 'function' && typeof cmdOpen === 'function' && typeof applyThemeById === 'function'").catch(() => false)); i++) await sleep(250);
    const size = async (w, h) => { win.setBounds({ x: 60, y: 60, width: w, height: h }); await sleep(1400); };
    await size(1280, 800);
    for (let i = 0; i < 80; i++) { if (await gx("!!document.querySelector('#app header, header.header') && document.readyState === 'complete'")) break; await sleep(500); }
    await sleep(3500);
    const cookie = () => gx("(() => { const b = document.querySelector('#onetrust-accept-btn-handler, #onetrust-reject-all-handler'); if (b) b.click(); return !!b; })()");
    const closeModal = () => gx("(() => { const b = document.querySelector('.modal.showBackground .modal__closeButton'); if (b) b.click(); return !!b; })()");
    const playing = () => gx("!!document.querySelector('.playControls__play.playing')");
    const shoot = async (name) => { if (!DIR) return; const img = await shellWc.capturePage(); const f = path.join(DIR, name + ".png"); fs.writeFileSync(f, img.toPNG()); out.shots.push(f); };
    await cookie();
    await guest.loadURL(TRACK).catch((e) => out.notes.push("loadURL: " + e.message));
    for (let i = 0; i < 60; i++) { if (await gx("!!document.querySelector('.fullHero__title, .soundTitle__title')")) break; await sleep(500); }
    await sleep(4000); await cookie(); await closeModal(); await sleep(1200);
    if (!(await playing())) await gx("(() => { const b = document.querySelector('.fullHero .sc-button-play, .soundTitle__playButton .sc-button-play'); if (b) b.click(); return !!b; })()");
    await sleep(3000); if (await closeModal()) await sleep(1500);
    out.playing0 = await playing();

    // ---- what is measured ----
    const SHELL = `(() => { const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
      const nav = document.getElementById('appnav'), view = document.getElementById('view'), ui = document.querySelector('.interface'), dl = document.getElementById('dlpanel');
      if (!nav) return { noNav: true, view: R(view), vw: innerWidth, vh: innerHeight };
      const shown = (e) => !!e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0;
      const mid = (() => { const r = nav.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && nav.contains(e); })();
      return { vw: innerWidth, vh: innerHeight, flag: document.documentElement.dataset.sidebar || '', navShown: shown(nav), nav: R(nav), view: R(view), navOnTop: mid,
        navScroll: [nav.scrollHeight, nav.clientHeight, nav.scrollWidth, nav.clientWidth], navRadius: getComputedStyle(nav).borderTopLeftRadius, navBlur: getComputedStyle(nav).backdropFilter, navBg: getComputedStyle(nav).backgroundColor,
        cover: getComputedStyle(document.getElementById('navfield')).getPropertyValue('--nav-cover').trim().slice(0, 40),
        name: (nav.querySelector('.navname') || {}).textContent || '', nameShown: shown(nav.querySelector('.navname')),
        items: [...nav.querySelectorAll('[data-nav]')].map((b) => ({ id: b.dataset.nav, tag: b.tagName, type: b.getAttribute('type'), label: b.getAttribute('aria-label'), title: b.getAttribute('title'), current: b.getAttribute('aria-current'),
          text: (b.querySelector('.navlabel') || {}).textContent || '', labelShown: shown(b.querySelector('.navlabel')), icon: !!b.querySelector('svg'), rect: R(b), tab: b.tabIndex })),
        active: [...nav.querySelectorAll('[aria-current]')].map((b) => b.dataset.nav),
        ui: { open: !!ui && !ui.classList.contains('fadeui'), rect: R(ui) }, dl: { open: !!dl && !dl.classList.contains('dlhide'), rect: R(dl) },
        focus: (() => { const a = document.activeElement; return a ? { nav: a.dataset ? a.dataset.nav || '' : '', visible: a.matches(':focus-visible'), outline: getComputedStyle(a).outlineStyle + ' ' + getComputedStyle(a).outlineWidth } : null; })() }; })()`;
    const GUEST = `(() => { const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; };
      const shown = (e) => !!e && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0;
      const q = (s) => document.querySelector(s), head = q('header.header');
      const clipped = []; for (const e of document.querySelectorAll('header.header a, header.header button, header.header input, header.header li')) { const r = e.getBoundingClientRect(); if (!r.width) continue; if (r.right > innerWidth + 0.5 || r.left < -0.5) clipped.push((e.className || e.tagName).toString().slice(0, 40) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + innerWidth); }
      const rows = new Set([...document.querySelectorAll('header.header .header__inner > *')].filter(shown).map((e) => Math.round(e.getBoundingClientRect().top / 20)));
      return { path: location.pathname + location.search, iw: innerWidth, cw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth, head: R(head), headRows: rows.size, clipped,
        logo: shown(q('.header__logo')), home: shown(q('.header__navWrapper a[href="/discover"]')), feed: shown(q('.header__navWrapper a[href="/feed"]')), library: shown(q('.header__collection-wrapper')),
        back: shown(q('.header__apppreviousbtn')), forward: shown(q('.header__appnextbtn')), search: R(q('.headerSearch__input')), searchShown: shown(q('.headerSearch__input')),
        signin: shown(q('.header__loginMenu .loginButton')), signup: shown(q('.header__loginMenu .signupButton')), upload: shown(q('.header__upload')), more: shown(q('.header__moreButton')),
        timeline: R(q('.playControls .playbackTimeline__progressWrapper')),
        playing: !!q('.playControls__play.playing'), time: (q('.playbackTimeline__timePassed span[aria-hidden]') || q('.playbackTimeline__timePassed') || {}).textContent || '', mark: window.__sidebarMark || 0,
        modal: !!q('.modal.showBackground'), title: document.title.slice(0, 80), heading: ((q('#content h1, #content h2, .modal.showBackground h1, .modal.showBackground h2') || {}).textContent || '').trim().slice(0, 80) }; })()`;
    const state = async () => ({ shell: await sh(SHELL), guest: await gx(GUEST), url: guest.getURL() });
    const click = (id) => sh(`(() => { const b = document.querySelector('#appnav [data-nav="${id}"]'); if (b) b.click(); return !!b; })()`);
    const secs = (t) => { const m = /(\d+):(\d+)/.exec(String(t)); return m ? +m[1] * 60 + +m[2] : -1; };
    // a right-click in the view at (100, 50) of the view's own coordinates: where does the app's menu open?
    const menuAt = async () => { const r = await sh(`(() => { const e = new Event('context-menu'); e.params = { x: 100, y: 50, selectionText: '' }; webview.dispatchEvent(e); const m = document.querySelector('.mousectx'); const o = { left: m.style.left, top: m.style.top }; m.classList.add('fademctx'); return o; })()`); return r; };
    const closeAll = () => sh("try { closesettings(); } catch (_) {} try { cmdClose(); } catch (_) {} try { closeDlPanel(); } catch (_) {} 1");
    const toTrack = async () => { await sh(`typeof tunelySidebar !== 'undefined' ? tunelySidebar.navigate(${JSON.stringify(TRACK_PATH)}) : webview.executeJavaScript('history.pushState({}, "", ${JSON.stringify(TRACK_PATH)}); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); 1')`); await sleep(3500); await closeModal(); await sleep(600); };
    const redact = () => sh(`(() => { const p = ${JSON.stringify(process.env.E2E_PROFILE || "")}, d = document.getElementById("dlpanel"); if (!p || !d) return 0; const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT); let n, c = 0;
      while ((n = w.nextNode())) if (n.nodeValue.includes(p)) { n.nodeValue = n.nodeValue.split(p).join("<throwaway profile>"); c++; } return c; })()`);

    // The waveform as painted: the computed filter of each canvas, and the colours on screen left and right of the playhead.
    const waveform = async () => {
      const info = await gx(`(() => { const layer = document.querySelector('.fullHero .waveform__layer') || document.querySelector('.waveform__layer'); if (!layer) return null; const r = layer.getBoundingClientRect();
        return { rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, canvases: [...layer.querySelectorAll(':scope > canvas')].map((c) => ({ avatars: c.classList.contains('waveformCommentsNode'), filter: getComputedStyle(c).filter.slice(0, 60) })),
          progress: getComputedStyle(document.documentElement).getPropertyValue('--cx-progress').trim(), text: getComputedStyle(document.documentElement).getPropertyValue('--cx-text').trim() }; })()`);
      if (!info) return null;
      const off = await sh("(() => { const r = document.getElementById('webview').getBoundingClientRect(); return { x: r.left, y: r.top }; })()");
      const img = await shellWc.capturePage({ x: Math.round(info.rect.x + off.x), y: Math.round(info.rect.y + off.y), width: info.rect.width, height: Math.round(info.rect.height * 0.6) });
      const { width, height } = img.getSize(), b = img.toBitmap();
      // orange as SoundCloud paints it (over any backdrop it stays strongly red-over-blue); count it, and average the bar colours
      let orange = 0, n = 0; const hist = {};
      for (let y = 2; y < height; y += 2) for (let x = 0; x < width; x += 2) { const i = (y * width + x) * 4; const B = b[i], G = b[i + 1], R = b[i + 2]; n++;
        if (R - B > 90 && R - G > 45 && R > 170) orange++;
        const k = (R >> 4) + "," + (G >> 4) + "," + (B >> 4); hist[k] = (hist[k] || 0) + 1; }
      info.orangeShare = +(orange / n).toFixed(4);
      info.top = Object.entries(hist).sort((a, c) => c[1] - a[1]).slice(0, 5).map(([k, c]) => [k.split(",").map((v) => v * 16 + 8), +(c / n).toFixed(3)]);
      return info;
    };

    for (const id of THEMES) {
      const t = out.themes[id] = {};
      await closeAll();
      await sh(`applyThemeById(${JSON.stringify(id)}).then(() => 1)`); await sleep(2500);
      await size(1280, 800);
      if (!(await gx(`location.pathname === ${JSON.stringify(TRACK_PATH)}`))) await toTrack();
      if (!(await playing())) { await gx("(() => { const b = document.querySelector('.playControls__play'); if (b) b.click(); return !!b; })()"); await sleep(2500); await closeModal(); }
      await sleep(Number(process.env.SIDE_PLAY_MS || 3000));
      // The shell injects its plugins 3 s after the page stops loading, which on a busy machine can be later than the
      // steps above: wait (bounded) until SCI says it is loaded, so a slow page is not read as a missing button.
      for (let i = 0; i < 60 && !(await gx("typeof issciloaded !== 'undefined' && issciloaded === true")); i++) await sleep(500);
      await sleep(600);
      t.wide = await state();
      t.waveform = await waveform();
      t.menu = await menuAt();
      await shoot(`track-playing-${id}`);
      if (t.wide.shell.noNav) continue; // nothing more to measure without a sidebar

      // navigation through the sidebar: the page is not reloaded and the music goes on
      await gx("window.__sidebarMark = 1; 1");
      t.items = {};
      const before = await state();
      for (const item of ["home", "feed", "library", "likes", "playlists"]) {
        t.items[item] = { clicked: await click(item) };
        await sleep(item === "home" ? 4500 : 3500);
        Object.assign(t.items[item], await state());
        if (item === "home") await shoot(`home-${id}`);
        if (item === "likes") await shoot(`likes-signed-out-${id}`);
        if (t.items[item].guest && t.items[item].guest.modal) { t.items[item].closedModal = await closeModal(); await sleep(700); }
      }
      await toTrack();
      t.afterNav = await state();
      t.played = { before: secs(before.guest.time), after: secs(t.afterNav.guest.time) };

      // the panels open beside the sidebar
      t.items.downloads = { clicked: await click("downloads") }; await sleep(1100); await redact();
      Object.assign(t.items.downloads, await state()); await shoot(`downloads-${id}`);
      await click("downloads"); await sleep(600); t.downloadsClosed = await state();
      t.items.stats = { clicked: await click("stats") }; await sleep(1100);
      Object.assign(t.items.stats, await state());
      t.items.stats.heading = await sh("(() => { const h = document.getElementById('stats'), m = document.querySelector('.interface .mainbar'); if (!h || !m) return null; const a = h.getBoundingClientRect(), b = m.getBoundingClientRect(); return { top: Math.round(a.top - b.top), text: h.textContent }; })()");
      await shoot(`stats-${id}`);
      // a route clicked while a panel is open closes the panel
      await click("home"); await sleep(3500); t.navFromPanel = await state();
      await toTrack();

      // keyboard: Tab from the top of the window lands on the first item with a visible focus ring; Enter activates it
      await closeAll();
      shellWc.focus();
      await sh("(() => { if (document.activeElement) document.activeElement.blur(); window.focus(); return 1; })()");
      for (const type of ["keyDown", "keyUp"]) shellWc.sendInputEvent({ type, keyCode: "Tab" });
      await sleep(500);
      t.tab1 = await state();
      for (const type of ["keyDown", "keyUp"]) shellWc.sendInputEvent({ type, keyCode: "Tab" });
      await sleep(400);
      t.tab2 = await state();
      for (const type of ["keyDown", "char", "keyUp"]) shellWc.sendInputEvent({ type, keyCode: "Enter" });
      await sleep(3500);
      t.enter = await state();
      await sh("(() => { if (document.activeElement) document.activeElement.blur(); return 1; })()");
      await toTrack();

      // the minimum window: an icon rail, nothing clipped
      await size(720, 480);
      t.narrow = await state();
      await shoot(`narrow-720x480-${id}`);
      await click("downloads"); await sleep(900); await redact(); t.narrowDownloads = await state(); await shoot(`narrow-downloads-${id}`); await click("downloads"); await sleep(500);
      await click("stats"); await sleep(900); t.narrowStats = await state(); await shoot(`narrow-stats-${id}`); await closeAll(); await sleep(400);
      await size(1280, 800);

      // the off switch gives the old layout back; on again brings the sidebar back
      await sh("setSidebar(false).then(() => 1)"); await sleep(2500);
      t.off = await state(); t.offWaveform = await waveform(); t.offMenu = await menuAt();
      await shoot(`sidebar-off-${id}`);
      await sh("openDlPanel(); 1"); await sleep(700); t.offDownloads = await state(); await closeAll(); await sleep(300);
      t.offSaved = await sh("localStorage.getItem('settings.sidebar')");
      await sh("setSidebar(true).then(() => 1)"); await sleep(2500);
      t.onAgain = await state();
      t.stillPlaying = await playing();
    }

    // a waveform outside a track page (profile spotlight): the same rule reaches it
    if (process.env.SIDE_LISTS !== "0") {
      await sh(`tunelySidebar.navigate("/forss")`).catch(() => {}); await sleep(6000); await closeModal(); await sleep(600);
      out.list = await gx(`(() => [...document.querySelectorAll('.waveform__layer > canvas')].slice(0, 8).map((c) => ({ hero: !!c.closest('.fullHero'), avatars: c.classList.contains('waveformCommentsNode'), filter: getComputedStyle(c).filter.slice(0, 40), w: c.width, h: c.height })))()`);
      await shoot(`list-waveform-${THEMES[THEMES.length - 1]}`);
    }
  } catch (err) {
    out.error = String(err && err.stack || err);
  }
  finish();
});
