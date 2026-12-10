// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// Theme hot-swap: CSS inserted into the SoundCloud view is tracked so it can be removed again
// without reloading the page (and so a reload never stacks duplicates).
const themeCss = tunelyRequire("../core/theme-css").createThemeCss({
  insertCSS: (css) => guestCss(css), // host-checked (app.js): never styles a page that is not SoundCloud
  removeInsertedCSS: (key) => webview.removeInsertedCSS(key),
});
// BetterMusicMac's own chrome (preferences, palette, downloads panel...) reads the same --cx-* tokens as the SoundCloud page:
// set them on <html>, plus the scheme / glass flags the shell stylesheets key on. Themes without tokens (Vanilla, the
// third-party ones) leave the chrome on the default preset.
// Glass presets: the accent comes from the playing track's cover (app/lib/js/artwork-accent.js), null = none.
let artAccent = null;
const optionsForArt = (art) => tunelyThemes.isCover(settings.theme) ? (art && typeof art === "object" ? { palette: art } : undefined)
  : settings.artaccent !== false && typeof art === "string" ? { art } : undefined;
const artOpts = () => optionsForArt(artAccent);
// A second, tiny set of rules after the theme: only the custom properties and the waveform's colour filter,
// re-resolved with the cover's accent. It is replaced per track, so a track change never re-inserts the theme's
// stylesheets. The theme and the cover arrive independently; themeSync (core/theme-css.js) keeps them in step.
const artCss = tunelyRequire("../core/theme-css").createThemeCss({
  insertCSS: (css) => guestCss(css), // host-checked like the theme: a cover colour never styles a sign-in page
  removeInsertedCSS: (key) => webview.removeInsertedCSS(key),
});
const themeSync = tunelyRequire("../core/theme-css").createThemeSync({
  themeCss, artCss,
  async readSheets() {
    if (!onSoundCloud()) return []; // off SoundCloud (a sign-in page) only BetterMusicMac's own chrome follows the theme
    const theme = tunelyThemes.getTheme(settings.theme), css = [];
    if (theme.base) css.push(await readfile("themes/" + theme.base));
    if (tunelyThemes.isCover(theme.id)) css.push(await readfile("themes/tunely-graphite.css"));
    if (theme.file) css.push(await readfile("themes/" + theme.file));
    // last, so it has the final word on SoundCloud's top bar: the few rules that go with the app's sidebar
    if (sidebarOn()) css.push(await readfile("themes/tunely-sidebar.css"));
    return css;
  },
  // "" for themes without tokens (Vanilla, third-party): nothing is sent, SoundCloud's waveform keeps its own colour.
  // `art`: the cover accent to resolve for, or null for the picked accent (the theme's own rules are always the latter)
  // Off SoundCloud (a sign-in page) nothing is sent at all: only BetterMusicMac's own chrome follows the theme.
  tokensCss: (art) => {
    if (!onSoundCloud()) return [];
    const opts = optionsForArt(art);
    return [tunelyThemes.themeVarsCss(settings.theme, settings.accent, opts), tunelyThemes.waveformCss(settings.theme, settings.accent, opts)].filter(Boolean);
  },
  paintShell(art) {
    artAccent = art;
    applyShellTheme();
    // Do not rebuild the picker on each fade frame (it would steal keyboard focus).
  },
});
// The left sidebar (app/lib/js/sidebar.js) is shown for every BetterMusicMac preset while its setting is on; applyShellTheme
// sets <html data-sidebar="on"> through it, and the stylesheets and the page's extra rules follow that flag.
const sidebarOn = () => document.documentElement.dataset.sidebar === "on";
// The scanline texture of the TTY presets is never shown when the system asks for less motion or more contrast.
const calmMotion = matchMedia("(prefers-reduced-motion: reduce)"), moreContrast = matchMedia("(prefers-contrast: more)");
const tunelyCover = tunelyRequire("../core/cover-theme").createCoverTheme({
  emit: (palette) => themeSync.setArt(palette), now: () => performance.now(),
  schedule: (fn, ms) => setTimeout(fn, ms), cancel: (id) => clearTimeout(id),
});
const configureCover = () => tunelyCover.configure({ active: tunelyThemes.isCover(settings.theme),
  scheme: tunelyThemes.resolve(settings.theme, settings.accent).scheme, reducedMotion: calmMotion.matches });
calmMotion.addEventListener("change", configureCover);
function applyShellTheme() {
  const r = tunelyThemes.resolve(settings.theme, settings.accent, artOpts());
  const root = document.documentElement;
  for (const [k, v] of Object.entries(r.vars)) root.style.setProperty(k, v);
  root.dataset.scheme = r.scheme;
  root.dataset.glass = r.glass ? "on" : "off";
  root.dataset.look = r.look; // "glass" | "flat" | "clean" | "tty": the per-look rules of looks.css
  root.dataset.cover = tunelyThemes.isCover(settings.theme) ? "on" : "off";
  if (typeof tunelyApi.reportPalette === "function") tunelyApi.reportPalette(settings.theme, artOpts() && artOpts().palette || null);
  root.dataset.crt = tunelyThemes.scanlinesOn({ theme: r, setting: settings.crtscanlines, reducedMotion: calmMotion.matches, moreContrast: moreContrast.matches }) ? "on" : "off";
  if (typeof tunelySidebar !== "undefined") tunelySidebar.apply(r);
  if (typeof lyricsLayoutChanged === "function") lyricsLayoutChanged(); // the view moved: the open lyrics view measures the player bar again
  return r;
}
for (const q of [calmMotion, moreContrast]) q.addEventListener("change", applyShellTheme);
async function applyTheme() {
  const theme = tunelyThemes.getTheme(settings.theme);
  await configureCover();
  if (!(await themeSync.applyTheme())) console.log("theme apply: superseded by a newer one, or its stylesheets could not be read");
  if (typeof lyricsLayoutChanged === "function") lyricsLayoutChanged(); // the page has its new stylesheets: the bar's box may differ
  tunelyApi.reportTheme(theme.id, settings.themeauto === true);
  if (typeof tunelyArtwork !== "undefined") tunelyArtwork.refresh(); // the scheme or preset may have changed
}
/** The cover's accent arrived or went (null): repaint the shell and hand the page the re-resolved tokens. */
function applyArtAccent(hex) {
  return themeSync.setArt(hex);
}

function applyThemeById(id) {
  changeSettings("themeauto", false); // a theme picked by hand is a fixed choice
  changeSettings("theme", tunelyThemes.isCover(id) ? tunelyThemes.coverTheme(systemDark.matches) : tunelyThemes.getTheme(id).id);
  renderThemeGrid();
  return applyTheme();
}
/** "Match the system": the glass preset for the system's light / dark setting, now and whenever it changes. */
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applySystemTheme() {
  changeSettings("theme", tunelyThemes.systemTheme(systemDark.matches));
  renderThemeGrid();
  return applyTheme();
}
function setThemeAuto(on) {
  changeSettings("themeauto", on === true);
  if (on === true) return applySystemTheme();
  renderThemeGrid();
  return applyTheme(); // tells the main process the preset is now fixed
}
systemDark.addEventListener("change", () => {
  if (tunelyThemes.isCover(settings.theme)) { changeSettings("theme", tunelyThemes.coverTheme(systemDark.matches)); applyTheme(); }
  else if (settings.themeauto === true) applySystemTheme();
});
function setArtAccent(on) {
  changeSettings("artaccent", on === true);
  renderThemeGrid();
  if (typeof tunelyArtwork !== "undefined") return tunelyArtwork.refresh();
}

/** The "Sidebar" switch: saved, and the window and the SoundCloud page are laid out again at once. */
function setSidebar(on) {
  changeSettings("sidebar", on === true);
  const box = document.querySelector('.interface input[name="sidebar"]');
  if (box) box.checked = on === true;
  return applyTheme();
}
/** The "CRT scanlines" switch (TTY presets): saved and applied at once; the shell alone draws the texture. */
function setScanlines(on) {
  changeSettings("crtscanlines", on === true);
  applyShellTheme();
}

function applyAccentById(id) {
  changeSettings("accent", tunelyThemes.getAccent(id).id);
  renderThemeGrid();
  return applyTheme();
}

let loadingscreen = document.querySelector("#loadingscreen");
let loadingscreenver = document.querySelector(".loadingscreenver");
loadingscreenver.textContent = "V" + clientVersion;
let loadingscreentxt = document.querySelector("#loadingscreentxt");
loadingscreentxt.textContent = "Loading Main Window";
function mainWindowload() {
  loadingscreentxt.textContent = "Loaded Main Window";
}

// did-stop-loading fires many times for one page (in-page navigations, sub-frames). Per-page work runs once per
// document (armed by dom-ready), Startup Fullscreen once per launch (core/page-setup.js).
const pageSetup = tunelyRequire("../core/page-setup").createPageSetup();
webview.addEventListener("dom-ready", () => pageSetup.onDocument());

// The loading screen must go away on every page, also one that gets no setup, or it would sit on top of it.
function fadeLoadingScreen() {
  loadingscreentxt.textContent = "Loading Finished";
  setTimeout(() => {
    loadingscreen.classList.add("fadels");
  }, 500);
}

function loadstop() {
  // Remember the page for "Startup Load Last Page" on every stop: SoundCloud navigates in-page. Only SoundCloud
  // pages: a sign-in URL carries OAuth parameters and is never a start page anyway.
  if (onSoundCloud()) changeSettings("lasturlvisited", webview.getURL());
  if (settings.startupfullscreen && pageSetup.oncePerLaunch("fullscreen")) {
    tunelyApi.enterFullscreen();
  }
  if (!pageSetup.takeDocument()) return;
  if (typeof settings.useragent === "string" && settings.useragent && settings.useragent.length < 400 && !/[\u0000-\u001f]/.test(settings.useragent)) {
    webview.setUserAgent(settings.useragent);
  }
  webview.setZoomFactor(settings.zoomfactorperc / 100);
  // Everything below goes INTO the page (plugins, theme, Custom CSS/JS): SoundCloud only. A Google / Apple / Facebook
  // sign-in page shown in the view is left exactly as its owner serves it.
  if (!onSoundCloud()) { fadeLoadingScreen(); return; }
  // Upgrade cleanup: old releases left Last.fm secrets in the soundcloud.com origin; remove them (no values read or logged).
  guestExec("legacy lastfm cleanup", legacyPurgeScript());
  setTimeout(async () => {
    // The view can leave SoundCloud during the wait (Continue with Google right after the page appeared).
    if (!onSoundCloud()) { fadeLoadingScreen(); return; }
    // TODO: figure out why it have to wait 2 seconds and load after
    guestExec("sci flag", "window.issciloaded = window.issciloaded || false");
    // The shared page-change watcher every plugin below subscribes to (one MutationObserver + media events, no timers).
    // Once per document; the Cleaner may already have injected it at dom-ready (cleaner-panel.js).
    await addscript("plugins/page-watch.js");
    addscript("plugins/SCI.js");
    addstyle("themes/SCI.css");

    loadingscreentxt.textContent = "Loaded SoundCloud Window";
    console.log("loaded");

    // LOAD SCI SET

    // LOAD RIGHTCLICK MENU ESSENTIALS
    addscript("plugins/ctxMenu.js");

    // DOWNLOAD BUTTONS / BATCH ACTIONS / SEARCH FILTERS + AUDIO FX (Tier 1-3)
    // The FX plugin needs its band table and presets as data; core/audiofx.js is the only source.
    guestExec("fx spec", "window.__tunelyFxSpec = " + JSON.stringify(tunelyRequire("../core/audiofx").spec()) + ";");
    addscript("plugins/downloads.js");
    // Smooth Mix planner + its setting, before the FX plugin that runs it (core/smooth-mix.js; off = never acts).
    guestExec("smooth mix lib", tunelyRequire("../core/smooth-mix").pageLibScript(settings.smoothmix === true));
    addscript("plugins/audiofx.js");
    // Rave mode: only the chip + open/close API. The visual engines (rave-looks.js, rave-vendor.js) load on first open.
    addscript("plugins/rave.js");

    // LOAD INFO TICKER
    addscript("plugins/infoticker.js");

    // Player+ (resume long tracks, speed / pitch, A-B loop, Now Playing gaps); then push the wanted speed/pitch
    addscript("plugins/player-plus.js").then(() => { if (typeof playerPlus !== "undefined") playerPlus.onInjected(); });

    // Last.fm runs in the main process + local shell (see app.js); nothing is injected into the web page.

    // LOAD CUSTOMBG
    if (settings.custombg) {
      addscript("plugins/custombg.js");
      console.log("custombg loaded");
    }

    // LOAD THEME (registry in core/themes.js)
    applyTheme();

    if (settings.startupmini && !window.__miniOnce) {
      window.__miniOnce = true;
      tunelyApi.toggleMini();
    }

    // LOAD CUSTOM CSS AND JS
    if (settings.customcss != undefined) {
      guestCss(settings.customcss).catch(() => {}); // refused off SoundCloud
      loadingscreentxt.textContent = "Added Custom CSS";
    }
    if (settings.customjs != undefined) {
      guestExec("custom js", settings.customjs);
      loadingscreentxt.textContent = "Added Custom JS";
    }

    fadeLoadingScreen();
  }, 3000);
}

// Poll for the SCI plugin only once the guest is ready, and give up after a bounded number of tries.
// (The shell asks the page directly; the executeJavaScript result comes back to us, no message bus involved.)
let sciloadingcheck = null;
let sciPolls = 0;
function startSciPolling() {
  if (sciloadingcheck) return;
  sciPolls = 0;
  sciloadingcheck = setInterval(async () => {
    if (++sciPolls > 30) {
      clearInterval(sciloadingcheck);
      console.warn("[guest] SCI plugin did not report ready after 30 checks; giving up");
      return;
    }
    const loaded = await guestExec("sci readiness", `typeof issciloaded !== "undefined" && !!issciloaded`);
    if (loaded) {
      clearInterval(sciloadingcheck);
      console.log("SCI has been loaded succesfuly");
    } else if (loaded === false && ++sciRetries <= 5) {
      console.log("Trying to add SCI script again (" + sciRetries + "/5)");
      // SCI.js subscribes to the page watcher: inject the watcher first (once per document), or SCI can land before it
      // on a busy page and its window buttons never come back after SoundCloud re-renders the header.
      await addscript("plugins/page-watch.js");
      addscript("plugins/SCI.js");
    }
  }, 1000);
}
webview.addEventListener("dom-ready", startSciPolling);

webview.addEventListener("did-stop-loading", loadstop);

// ---- Can't reach SoundCloud: say so (and retry) instead of leaving a blank view ----
const offlineNotice = document.getElementById("offlinenotice");
let offlineRetryTimer = null;
function retryload() { webview.reload(); }
function hideOfflineNotice() {
  offlineNotice.hidden = true;
  clearInterval(offlineRetryTimer);
  offlineRetryTimer = null;
}
const noticeState = tunelyRequire("../core/load-errors").createNoticeState();
webview.addEventListener("did-start-loading", () => noticeState.onStart());
webview.addEventListener("did-fail-load", (e) => {
  const info = noticeState.onFail(e);
  if (!info) return;
  document.getElementById("offlinetitle").textContent = info.title;
  document.getElementById("offlinehint").textContent = info.hint;
  offlineNotice.hidden = false;
  loadingscreen.classList.add("fadels"); // don't leave the splash over the notice
  if (!offlineRetryTimer) offlineRetryTimer = setInterval(retryload, 15000);
});
webview.addEventListener("did-finish-load", () => { if (noticeState.onFinish()) hideOfflineNotice(); });
window.addEventListener("online", () => { if (!offlineNotice.hidden) retryload(); });
