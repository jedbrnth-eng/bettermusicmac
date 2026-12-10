// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
const {
  app, globalShortcut, shell, ipcMain, BrowserWindow, Tray, Menu, nativeImage, session, components, screen, clipboard,
  dialog, webContents,
  nativeTheme,
} = require("electron");
const path = require("node:path");
const fs = require("fs");
const { isInApp, isSafeExternal, isShellUrl, popupAction, chromeUserAgent } = require("./core/urls");
const { permissionAllowed } = require("./core/permissions");
const { lockSession } = require("./src/main/permissions");
const { topFrameRedirects, onlyOnSoundCloud } = require("./src/main/view-guard");
const { toSeconds, progressFraction } = require("./core/time");
const { boundedReady } = require("./core/widevine");
const { startBlocker } = require("./src/main/blocker");
const { fitWindowState } = require("./core/window-bounds");
const mini = require("./src/main/miniplayer");
const { buildMenu } = require("./src/main/menu");
const lastfm = require("./src/main/lastfm");
const { createIpc } = require("./src/main/ipc");
const { readAsset } = require("./src/main/assets");
const { createLookups } = require("./src/main/lyrics");
const { createDownloader } = require("./src/main/downloader");
const { registerDownloadIpc } = require("./src/main/download-ipc");
const { createDiscord } = require("./src/main/discord");
const { importFromBetterSoundCloud } = require("./src/main/bsc-import");
const { watchSignOutLoop } = require("./src/main/sign-out-loop"); // ported from BetterSoundCloud 0.9.x (MIT)
const { createDockMenu } = require("./src/main/nowplaying"); // Player+
const { createRaveLive } = require("./src/main/ravelive"); // Rave mode: "Open in RAVE LIVE"
const { createRaveWindow, RAVEWIN_URL } = require("./src/main/ravewin"); // Rave window (OBS)

// Storage name, not the display name: userData (~/Library/Application Support/Tunely) and the macOS keychain item
// ("Tunely Safe Storage", read once Electron's main message loop starts, after this line) keep the app's original
// name so existing installs stay signed in after the rename to BetterMusicMac. The Dock and menu bar show the
// bundle name (forge.config.js packagerConfig.name).
app.setName("Tunely");

const SHELL_URL = require("node:url").pathToFileURL(path.join(__dirname, "app", "index.html")).href;
const ASSETS = path.join(__dirname, "app", "lib", "assets");
const isMac = process.platform === "darwin";
const SHELL_PRELOAD = path.join(__dirname, "src", "shell", "preload.js");
const GUEST_PRELOAD = path.join(__dirname, "src", "guest", "preload.js");

let mainWindow;
let tray;
let quitting = false;
const tunelyThemes = require("./core/themes");
const uiState = { theme: tunelyThemes.DEFAULT_THEME, mini: false, raveWin: false };

const MIN_SIZE = { width: 720, height: 480 };
const stateFile = () => path.join(app.getPath("userData"), "window-state.json");
function loadWindowState() {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch (_) { /* first run / unreadable */ }
  return fitWindowState(saved, screen.getAllDisplays().map((d) => d.workArea), { width: 1366, height: 768 }, MIN_SIZE);
}
function saveWindowState(win) {
  if (!win || win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
  const maximized = win.isMaximized();
  // While maximised keep the previous normal bounds so un-maximising returns to a sensible size.
  const b = maximized ? win.getNormalBounds() : win.getBounds();
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized })); } catch (_) { /* non-fatal */ }
}

function createWindow() {
  const ws = loadWindowState();
  announceRole("shell");
  mainWindow = new BrowserWindow({
    x: ws.x,
    y: ws.y,
    width: ws.width,
    height: ws.height,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: "BetterMusicMac",
    backgroundColor: tunelyThemes.resolve(tunelyThemes.DEFAULT_THEME).vars["--cx-bg"],
    icon: path.join(ASSETS, isMac ? "icon.png" : "icon.ico"),
    webPreferences: {
      // The shell is an ordinary sandboxed, isolated page. It has no Node: everything it needs comes through the
      // small allow-listed API in src/shell/preload.js, backed by the sender-validated handlers below.
      preload: SHELL_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      additionalArguments: ["--tunely-role=shell", `--tunely-version=${app.getVersion()}`],
    },
  });

  mainWindow.setMenuBarVisibility(false);
  if (ws.maximized) mainWindow.maximize();
  mainWindow.loadFile("app/index.html");

  let saveTimer;
  const scheduleSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveWindowState(mainWindow), 400); };
  for (const ev of ["resize", "move", "maximize", "unmaximize"]) mainWindow.on(ev, scheduleSave);

  // macOS: closing the window hides it so playback continues; Cmd+Q / tray Quit really quits.
  mainWindow.on("close", (e) => {
    raveWin.close(); // the Rave window never outlives the main window (even when macOS only hides it)
    saveWindowState(mainWindow);
    if (isMac && !quitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendToPlayer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

function refreshMenus() {
  uiState.mini = mini.isOpen();
  uiState.raveWin = raveWin.isOpen();
  Menu.setApplicationMenu(buildMenu({ send: sendToPlayer, toggleMini, toggleRaveWindow: () => raveWin.toggle(), showMain, state: uiState, importBscLogin: isMac ? importBscLogin : null, sleepSet: (m) => { const r = m > 0 ? sleepTimer.set(m) : sleepTimer.cancel(); sendToPlayer("sleep:status", r); }, openDownloadsFolder: () => shell.openPath(DL_DIR_NOW()), downloadPlaying: () => { showMain(); sendToPlayer("appReqDlPlaying"); } }));
  if (tray) tray.setContextMenu(buildTrayMenu());
}

// "Import Login from BetterSoundCloud…" (macOS menu). Copies only soundcloud.com cookies from BetterSoundCloud's own
// cookie store into this session, decrypted with its keychain item (macOS asks the user once). Values are never
// logged or shown; the user sees a count. See src/main/bsc-import.js.
let importing = false;
async function importBscLogin() {
  if (importing) return;
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const { response } = await dialog.showMessageBox(parent, {
    type: "question", buttons: ["Import", "Cancel"], defaultId: 0, cancelId: 1,
    message: "Import your SoundCloud login from BetterSoundCloud?",
    detail: "BetterMusicMac copies only SoundCloud's login cookies from BetterSoundCloud on this Mac. macOS will ask you to allow " +
      "access to \"BetterSoundCloud Safe Storage\" in your keychain. For best results quit BetterSoundCloud first.",
  });
  if (response !== 0) return;
  importing = true;
  let r;
  try {
    r = await importFromBetterSoundCloud({ appSupportDir: app.getPath("appData"), cookies: session.defaultSession.cookies });
  } catch (_) {
    r = { ok: false, imported: 0, error: "The import failed." };
  } finally { importing = false; }
  if (r.ok) {
    await session.defaultSession.cookies.flushStore().catch(() => {});
    const guest = webContents.getAllWebContents().find((w) => w.getType() === "webview" && !w.isDestroyed());
    if (guest) guest.loadURL("https://soundcloud.com/discover").catch(() => {});
  }
  await dialog.showMessageBox(parent, r.ok
    ? { type: "info", message: "Login imported", detail: `Imported ${r.imported} SoundCloud cookie${r.imported === 1 ? "" : "s"}. SoundCloud is reloading.` }
    : { type: "warning", message: "Nothing was imported", detail: r.error || "Unknown error." });
}

function toggleMini() {
  mini.toggle();
  setTimeout(refreshMenus, 50);
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: "Show BetterMusicMac", click: showMain },
    { type: "separator" },
    { label: "Play / Pause", click: () => sendToPlayer("appReqMediaPlayPause") },
    { label: "Next", click: () => sendToPlayer("appReqMediaNextTrack") },
    { label: "Previous", click: () => sendToPlayer("appReqMediaPreviousTrack") },
    { type: "separator" },
    { label: "Mini-player", type: "checkbox", checked: mini.isOpen(), click: toggleMini },
    { type: "separator" },
    { label: "Download What's Playing", click: () => sendToPlayer("appReqDlPlaying") }, // [dl-1101]
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]);
}

// A plain Chrome UA for this OS and the real engine version, for the SoundCloud view (the old fixed Windows Chrome/136 UA
// on a Mac contradicted the engine's own client hints). It is set on the session (in whenReady below), NOT as
// app.userAgentFallback: sign-in popups navigate themselves, and those navigations use the fallback, so they keep
// Electron's honest UA. Google rejects a popup that claims to be Chrome but isn't ("Couldn't sign you in: This browser
// or app may not be secure") and accepts the honest one. That is exactly what BetterSoundCloud does
// (session.setUserAgent only); probe evidence in the PR.
const CHROME_UA = chromeUserAgent(process.platform, process.versions.chrome);

// Remove Electron automation fingerprint from Chromium
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

// Which kind of renderer is this? "shell" and "mini" are our own pages; webviews are the SoundCloud view;
// anything else of type window is a popup opened by the SoundCloud view (sign-in providers).
// Electron does not expose additionalArguments on an existing webContents, so the code that creates our own
// windows announces the role right before `new BrowserWindow` (web-contents-created fires synchronously inside it).
let nextRole = null;
const announceRole = (role) => { nextRole = role; };
mini.hooks.beforeCreate = () => announceRole("mini");

// Rave window (pop-out for OBS, src/main/ravewin.js). The page keeps the audio side; this window draws from the
// frames it sends. While it is open the SoundCloud view (and the shell that embeds it and relays the frames) must not be
// throttled when the main window is minimised or covered; back to normal when it closes.
function setFeedThrottling(allowed) {
  const host = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (!host) return;
  try { host.setBackgroundThrottling(allowed); } catch (_) { /* gone */ }
  for (const wc of webContents.getAllWebContents()) {
    try { if (wc.getType() === "webview" && wc.hostWebContents === host) wc.setBackgroundThrottling(allowed); } catch (_) { /* gone */ }
  }
}
const raveWin = createRaveWindow({
  BrowserWindow, fs,
  prefsFile: () => path.join(app.getPath("userData"), "rave-window.json"),
  getWorkAreas: () => screen.getAllDisplays().map((d) => d.workArea),
  beforeCreate: () => announceRole("ravewin"),
  onState: (on) => { setFeedThrottling(!on); sendToPlayer("appReqRavePop", on ? "on" : "off"); setTimeout(refreshMenus, 50); },
  onCmd: (cmd) => sendToPlayer("appReqRavePop", cmd),
  log: (...a) => console.warn(...a),
});
// Each web contents' role, kept for the permission check (lockPermissions): set once, when it is created.
const contentsRole = new WeakMap();
function roleOf(contents) {
  if (contents.getType() === "window" && nextRole) { const r = nextRole; nextRole = null; return r; }
  return contents.getType() === "webview" ? "guest" : "popup";
}

// Keep external links out of the app: SoundCloud (and its sign-in providers) stay in-app,
// everything else opens in the system browser, and only http(s)/mailto are ever handed to the OS.
app.on("web-contents-created", (_e, contents) => {
  const role = roleOf(contents);
  contentsRole.set(contents, role);
  const external = (url) => { if (isSafeExternal(url)) shell.openExternal(url); };
  contents.setWindowOpenHandler(({ url, frame, referrer }) => {
    if (role === "ravewin") return { action: "deny" }; // the Rave window opens nothing, not even in the browser
    // Our own pages never open windows; only the SoundCloud view (and its popups) may, and only in-app hosts.
    // SoundCloud opens sign-in popups as about:blank and then navigates them to the provider; that navigation is
    // checked by the popup's own will-navigate/will-redirect guard below, so a popup can only reach in-app hosts.
    // The opening frame: Electron passes no frame for a webview guest, so fall back to the referrer Chromium sets from
    // the opener's document (an ad frame can't claim SoundCloud's origin; "noreferrer" leaves it empty = not in-app).
    let openerUrl = null;
    try { openerUrl = frame && !frame.isDestroyed() ? frame.url : null; } catch (_) { openerUrl = null; }
    if (!openerUrl && referrer && typeof referrer.url === "string" && referrer.url) openerUrl = referrer.url;
    if (popupAction(url, role, openerUrl) === "allow") {
      return { action: "allow", overrideBrowserWindowOptions: { webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false } } };
    }
    external(url);
    return { action: "deny" };
  });
  // shell / mini: only their own packaged page. Webview + popups: in-app hosts stay, everything else goes to the system browser.
  const guard = (e, url) => {
    if (role === "ravewin") { if (!isShellUrl(url, RAVEWIN_URL)) e.preventDefault(); return; }
    if (role === "shell") { if (isShellUrl(url, SHELL_URL)) return; }
    else if (role === "mini") { if (isShellUrl(url, mini.MINI_URL)) return; }
    else if (isInApp(url)) return;
    e.preventDefault();
    external(url);
  };
  contents.on("will-navigate", guard);
  if (role === "guest") {
    // An HTTP redirect could land the view on any site (will-navigate does not fire for a 30x). Its top page gets the
    // same in-app check; every hop of the sign-in chains is an in-app host (core/urls.js). Frames are not navigations.
    contents.on("will-redirect", topFrameRedirects(guard));
    // The shell's scripts and CSS run in the view only while its committed page is SoundCloud (src/main/view-guard.js).
    onlyOnSoundCloud(contents);
    // A sign-in SoundCloud no longer accepts and its own /logout cannot clear made the page sign itself out every few
    // seconds, forever. Three trips to /logout in 30 s: clear the sign-in and open SoundCloud signed out.
    watchSignOutLoop(contents, { startUrl: () => "https://soundcloud.com/discover" });
  } else {
    contents.on("will-redirect", guard);
  }
  // The SoundCloud <webview>: sandboxed + isolated, and its ONLY preload is ours (the tiny message bus). Whatever the
  // shell asks for in the tag is overridden here.
  contents.on("will-attach-webview", (_ev, webPreferences, params) => {
    delete webPreferences.preloadURL;
    webPreferences.preload = GUEST_PRELOAD;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.nodeIntegrationInWorker = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.webviewTag = false;
    if (!isInApp(params.src)) params.src = "https://soundcloud.com/discover";
  });
});

// `components.whenReady()` waits for the castlabs Widevine CDM. On a first run it can take a
// while (or hang with no network), so don't block the UI forever: give it a bounded wait.
// 4s: when the CDM can't be installed (unsigned build, no network) the window must not stay
// invisible for long on every launch; when it is cached this resolves almost immediately.
function widevineReady(timeoutMs = 4000) {
  return boundedReady(() => components.whenReady(), timeoutMs, (m) => console.warn(m));
}

// The Rave window's own session: no permission is ever granted and nothing but its packaged files can load.
function lockRaveWindowSession() {
  const rs = session.fromPartition("tunely-ravewin");
  rs.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  rs.setPermissionCheckHandler(() => false);
  rs.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|devtools):/.test(d.url) }));
}

// Web permissions (camera, microphone, location, screen capture, devices, clipboard reading, notifications...):
// Electron grants them all unless told otherwise. Deny by default; the few a feature uses are in core/permissions.js.
function lockPermissions() {
  const committedUrl = (wc) => { try { return wc && !wc.isDestroyed() ? wc.getURL() : ""; } catch (_) { return ""; } };
  lockSession(session.defaultSession, (wc, permission, requestingUrl) => permissionAllowed({
    role: wc ? contentsRole.get(wc) : undefined, permission, pageUrl: committedUrl(wc), requestingUrl, shellUrl: SHELL_URL,
  }));
  lockSession(session.fromPartition("tunely-mini"), () => false); // the mini-player needs none
}

app.whenReady()
  .then(() => { session.defaultSession.setUserAgent(CHROME_UA); lockRaveWindowSession(); lockPermissions(); return widevineReady(); })
  .then(async () => {

  // Optional, development only: SoundCloud cookies from cookies.json (kept from upstream; file is git-ignored).
  // Never in a packaged app, so a stray file can't ship and sign every user in as the person who built it.
  const cookiesPath = path.join(__dirname, 'cookies.json');
  if (!app.isPackaged && fs.existsSync(cookiesPath)) {
    try {
      const cookies = JSON.parse(fs.readFileSync(cookiesPath, 'utf8'));
      for (const cookie of cookies) {
        try {
          await session.defaultSession.cookies.set({
            url: cookie.domain.startsWith('.') ? `https://${cookie.domain.slice(1)}` : `https://${cookie.domain}`,
            name: cookie.name,
            value: cookie.value,
            domain: cookie.domain,
            path: cookie.path || '/',
            secure: cookie.secure || false,
            httpOnly: cookie.httpOnly || false,
            expirationDate: cookie.expirationDate,
          });
        } catch (e) {
          console.warn(`Failed to set cookie ${cookie.name}:`, e.message);
        }
      }
      console.log(`Injected ${cookies.length} cookies from cookies.json`);
    } catch (e) {
      console.error('Failed to load cookies.json:', e.message);
    }
  }

  if (isMac && app.dock) app.dock.setIcon(nativeImage.createFromPath(path.join(ASSETS, "icon.png")));

  createWindow();
  lastfm.init({
    getShellContents: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null),
    userDataDir: app.getPath("userData"),
    shellUrl: SHELL_URL,
  });

  // ON MAIN WINDOW LOAD
  mainWindow.webContents.on("dom-ready", () => {
    // adblocker (upstream feature), src/main/blocker.js: uses only lists and scripts whose hashes are in
    // core/blocker-pins.json, and starts once however often this page reloads. No network just means no blocking this run.
    startBlocker({ session: session.defaultSession });
  });

  // Tray: template image on macOS so it adapts to light/dark menu bars.
  const trayImg = isMac
    ? nativeImage.createFromPath(path.join(ASSETS, "trayTemplate.png"))
    : nativeImage.createFromPath(path.join(ASSETS, "tray.png"));
  if (isMac) trayImg.setTemplateImage(true);
  tray = new Tray(trayImg);
  tray.setToolTip("BetterMusicMac");
  tray.on("click", showMain);

  // Global media keys: registered once for the app's lifetime (upstream re-registered on every focus).
  for (const [accel, channel] of [
    ["MediaPlayPause", "appReqMediaPlayPause"],
    ["MediaNextTrack", "appReqMediaNextTrack"],
    ["MediaPreviousTrack", "appReqMediaPreviousTrack"],
  ]) {
    if (!globalShortcut.register(accel, () => sendToPlayer(channel))) console.warn("could not register", accel);
  }

  refreshMenus();

  app.on("activate", showMain);
});

app.on("before-quit", () => {
  quitting = true;
  // The SoundCloud view uses the default session, which is stored on disk: write the login cookies out now.
  session.defaultSession.cookies.flushStore().catch(() => {});
});
app.on("will-quit", () => globalShortcut.unregisterAll());

// Quit when all windows are closed, except on macOS (window is hidden there instead).
app.on("window-all-closed", function () {
  if (!isMac) app.quit();
});

// ---- IPC from the player shell ----
// Everything below is reachable only from the shell page (see src/main/ipc.js), takes plain data, validates it,
// and does one fixed thing. The SoundCloud view has no ipcRenderer at all.
const shellIpc = createIpc({
  ipcMain,
  getShell: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null),
  shellUrl: SHELL_URL,
  log: (...a) => console.warn(...a),
});

shellIpc.on("window:minimize", () => { mainWindow.minimize(); });
shellIpc.on("window:enter-fullscreen", () => { mainWindow.setFullScreen(true); });
shellIpc.on("window:toggle-fullscreen", () => {
  if (mainWindow.isFullScreen()) {
    mainWindow.setFullScreen(false);
    mainWindow.webContents.send("fixviewicons", "1icon");
  } else {
    mainWindow.setFullScreen(true);
    mainWindow.webContents.send("fixviewicons", "3icon");
  }
});
shellIpc.on("app:quit", () => { app.quit(); });
shellIpc.on("app:relaunch", () => { app.relaunch(); app.quit(); });

shellIpc.on("clipboard:write", (_e, text) => {
  if (typeof text === "string") clipboard.writeText(text.slice(0, 100000));
});

// Bundled plugin scripts / theme stylesheets for the SoundCloud view (fixed directories, fixed extensions).
shellIpc.handle("shell:asset", (_e, rel) => ({ ok: true, text: readAsset(__dirname, rel) }));

// Renderer reports the active theme so the menu radio group stays right.
shellIpc.on("tunely-theme", (_e, id, auto) => {
  if (typeof id === "string" && id.length < 40) {
    uiState.theme = id;
    // SoundCloud picks its light or dark page from prefers-color-scheme. A BetterMusicMac preset knows which one it restyles,
    // so say so (also flips native menus and form controls); other themes follow the system as before.
    const known = tunelyThemes.THEMES.find((t) => t.id === id && t.tokens);
    // "Match the system" (auto): leave it to the system, so the shell hears about a light / dark switch and follows.
    nativeTheme.themeSource = auto || tunelyThemes.isCover(id) ? "system" : known ? known.tokens.scheme : "system";
    refreshMenus();
  }
});

// Now-playing snapshot from the player shell -> mini-player + tray tooltip + (opt-in) Discord presence.
const { sanitiseChapterInfo, trayTooltip } = require("./core/chapters");
let latestTrack = null;
let coverOpts;
shellIpc.on("tunely-palette", (_e, id, palette) => {
  // This bridge belongs to our sandboxed shell, not the untrusted remote page. Rebuild the mini's allowlisted colours.
  if (!tunelyThemes.THEMES.some(t => t.id === id)) return;
  uiState.theme = id;
  coverOpts = tunelyThemes.isCover(id) && palette && palette.vars ? { palette } : undefined;
  if (latestTrack) {
    latestTrack.theme = tunelyThemes.miniTheme(id, latestTrack.accent, coverOpts);
    mini.update(latestTrack);
  }
});
// ---- Player+: Dock menu (macOS) with Play/Pause, Next, Previous and the current track ----
const dockMenu = createDockMenu({ app, Menu, send: (...a) => sendToPlayer(...a), isMac });
app.whenReady().then(() => dockMenu.update(null)).catch(() => {});
shellIpc.on("tunely-track", (_e, t) => {
  if (!t || typeof t !== "object") return;
  const snap = {
    title: String(t.title || "").slice(0, 300),
    artist: String(t.artist || "").slice(0, 300),
    cover: String(t.cover || "").slice(0, 600),
    playing: !!t.playing,
    cur: String(t.cur || "").slice(0, 12),
    dur: String(t.dur || "").slice(0, 12),
    page: String(t.page || "").slice(0, 64),
    url: /^https:\/\/soundcloud\.com\/[\w\-\/]{1,300}$/.test(String(t.url || "")) ? String(t.url) : "",
    progress: progressFraction(t.cur, t.dur),
    accent: /^#[0-9a-f]{6}$/i.test(t.accent || "") ? t.accent : undefined,
    theme: tunelyThemes.miniTheme(uiState.theme, t.accent, coverOpts), // same palette frame as shell/page; never taken from SoundCloud
    chapter: sanitiseChapterInfo(t.chapter), // Mix chapters: the playing sub-track, or null
    // the current lyric line for the mini-player (untrusted text from LRCLIB: a plain capped string, shown as text)
    lyric: typeof t.lyric === "string" ? t.lyric.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200) : "",
  };
  latestTrack = snap;
  mini.update(snap);
  dockMenu.update(snap); // Player+: macOS Dock menu
  if (tray) tray.setToolTip(trayTooltip(snap));
});
shellIpc.on("tunely-toggle-mini", toggleMini);

// Discord rich presence: off unless the user enabled it in Settings (the shell re-sends the setting at start-up).
const discord = createDiscord({ getTrack: () => latestTrack, version: app.getVersion(), log: (...a) => console.warn(...a) });
shellIpc.on("discord:enable", (_e, on) => { discord.setEnabled(on === true); });
app.on("will-quit", () => { discord.close(); });

// Rave mode: "Open in RAVE LIVE" — is it installed / open it; not installed = its fixed download page in the browser.
// Fixed bundle id and URL, no arguments accepted (src/main/ravelive.js).
createRaveLive({ execFile: require("node:child_process").execFile, readFile: (p) => fs.readFileSync(p, "utf8"), homedir: require("node:os").homedir(), openExternal: (u) => shell.openExternal(u) }).register(shellIpc);

// Rave window: open/close from the shell (Pop out button, menu, palette), the page's frames + preset sync relayed by
// the shell while the pop-out is on (checked again in src/main/ravewin.js), and the window's own key commands.
shellIpc.on("ravewin:cmd", (_e, c) => { if (c === "open") raveWin.open(); else if (c === "close") raveWin.close(); else if (c === "toggle") raveWin.toggle(); });
shellIpc.on("rave:frame", (_e, b) => { raveWin.frame(b); });
shellIpc.on("rave:sync", (_e, s) => { raveWin.sync(s); });
ipcMain.on("ravewin-cmd", (e, cmd) => { if (raveWin.isSender(e)) raveWin.command(cmd); });

// Lyrics (LRCLIB) and the downloader run here, not in the page.
const lyricLookups = createLookups();
shellIpc.handle("lyrics:get", (_e, p) => lyricLookups.get(p && p.artist, p && p.title, p));
shellIpc.on("lyrics:cancel", () => lyricLookups.cancel()); // view closed / lyrics off: abort, and no follow-up search
// One downloader instance: the IPC handlers and the dl engine (fallback + watch-folder API) share it.
const downloader = createDownloader();
registerDownloadIpc({
  shellIpc,
  downloader,
  getDir: () => dlSettings.currentDir(), // [dl-1101] the user's chosen folder (validated), not a fixed path
  getOptions: () => { const v = dlSettings.view(); return { template: v.template }; },
  send: sendToPlayer,
  showItemInFolder: (p) => shell.showItemInFolder(p),
});

// ---- Downloads v2: engine, watch folders, sleep timer, library, CSV export --------------------------
// The engine (core/dl/engine.js) downloads tracks and sets with the built-in downloader (no external
// tools; tags written in pure JS). yt-dlp is opt-in (TUNELY_YTDLP=/path/to/yt-dlp) and is also used for
// A-B sections. All channel payloads are plain data; every handler here is reachable only from the
// trusted shell page.
const { spawn: cpSpawn } = require("node:child_process");
const { createEngine } = require("./core/dl/engine");
const { classify } = require("./core/dl/scurl");
const { createSleepTimer } = require("./core/sleep");
const { buildEntries } = require("./core/dl/library");
const { withBom } = require("./core/csv");

function findYtdlp() {
  const fsx = require("fs");
  const cands = [
    process.env.TUNELY_YTDLP,
    "/opt/homebrew/bin/yt-dlp",
    "/usr/local/bin/yt-dlp",
    (process.env.HOME || "") + "/.local/bin/yt-dlp",
  ].filter(Boolean);
  for (const c of cands) { try { if (fsx.existsSync(c)) return c; } catch (_) { /* keep looking */ } }
  try {
    const r = require("node:child_process").spawnSync("which", ["yt-dlp"], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  } catch (_) { /* no PATH helper on a packaged run */ }
  return null;
}

// [dl-1101] ffmpeg for yt-dlp: a Finder-launched app has no Homebrew PATH, so look in the usual places.
function findFfmpeg() {
  for (const c of [process.env.TUNELY_FFMPEG, "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"].filter(Boolean)) {
    try { if (fs.statSync(c).isFile()) return c; } catch (_) { /* keep looking */ }
  }
  return null;
}

// DEFAULT folder (unchanged); the user can switch to ~/Music/Tunely or any folder via Downloads > Folder.
const DL_DEFAULT_DIR = path.join(app.getPath("userData"), "Downloads");
fs.mkdirSync(DL_DEFAULT_DIR, { recursive: true });
const engine = createEngine({
  fs,
  bin: findYtdlp(),
  preferBuiltin: !process.env.TUNELY_YTDLP, // [dl-1101] built-in unless the user explicitly points at yt-dlp
  ffmpeg: findFfmpeg(),
  downloadsDir: DL_DEFAULT_DIR,
  manifestFile: path.join(app.getPath("userData"), "dl-manifest.json"),
  onEvent: (e) => sendToPlayer("dl:event", e),
  spawn: (bin, argv) => cpSpawn(bin, argv),
  fallbackDownload: async (url, dir, ctx = {}) => downloader.download(url, dir, ctx.onProgress || (() => {}), ctx),
  expandSet: (url) => downloader.listSet(url),
  postTag: (file, url, meta) => downloader.tagExisting(file, url, meta),
  apiGet: (p) => downloader.apiGet(p),
  watchFile: path.join(app.getPath("userData"), "dl-watches.json"),
});
// [dl-1101] folder + file-name template (src/main/dl-settings-ipc.js); configures the engine on start and on change.
const { registerDlSettingsIpc } = require("./src/main/dl-settings-ipc");
const dlSettings = registerDlSettingsIpc({
  shellIpc, fs, engine,
  prefsFile: path.join(app.getPath("userData"), "dl-prefs.json"),
  defaultDir: DL_DEFAULT_DIR,
  home: app.getPath("home"),
  pickFolder: async (current) => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const r = await dialog.showOpenDialog(parent, { title: "Download folder", defaultPath: current, buttonLabel: "Use This Folder", properties: ["openDirectory", "createDirectory"] });
    return r.canceled || !r.filePaths || !r.filePaths[0] ? null : r.filePaths[0];
  },
});
const DL_DIR_NOW = () => dlSettings.currentDir();
// kill a running yt-dlp child on quit instead of orphaning it (stop() is idempotent)
app.on("before-quit", () => { try { engine.stop(); } catch (_) { /* quitting anyway */ } });
// enqueue classifies and rejects non-SoundCloud URLs / skips known ones; report that honestly
shellIpc.handle("dl:add", (_e, url) => {
  const jobs = engine.enqueue([url]).map((j) => j.id);
  if (jobs.length) return { ok: true, jobs };
  // [dl-1101] duplicate detection: say which file we already have, so the shell can offer "Show"
  const have = engine.known(url);
  if (have) return { ok: false, jobs, duplicate: true, name: path.basename(have.file), error: "already downloaded: " + path.basename(have.file) };
  const known = classify(url);
  return { ok: false, jobs, error: known ? "already queued" : "not a SoundCloud track or set URL" };
});
// [dl-1101] reveal the file we already have for a URL (duplicate toast) and open a finished file in the default player
shellIpc.handle("dl:reveal-known", (_e, url) => {
  const have = typeof url === "string" ? engine.known(url) : null;
  if (have) { shell.showItemInFolder(have.file); return { ok: true }; }
  return { ok: false, error: "file not found" };
});
shellIpc.handle("dl:play", (_e, id) => {
  const j = engine.list().find((x) => x.id === id);
  if (j && j.file && fs.existsSync(j.file)) return shell.openPath(j.file).then((err) => ({ ok: !err, error: err || null }));
  return { ok: false, error: "file not found" };
});
shellIpc.handle("dl:list", () => ({ jobs: engine.list(), stats: engine.stats(), watches: engine.watches() }));
shellIpc.handle("dl:retry", (_e, id) => engine.retry(id));
shellIpc.handle("dl:remove", (_e, id) => engine.remove(id));
shellIpc.handle("dl:paused", (_e, on) => engine.setPaused(on));
shellIpc.handle("dl:watch-add", (_e, url) => engine.addWatch(url));
shellIpc.handle("dl:watch-remove", (_e, url) => engine.removeWatch(url));
shellIpc.handle("dl:open", (_e, id) => {
  const j = engine.list().find((x) => x.id === id);
  if (j && j.file && fs.existsSync(j.file)) { shell.showItemInFolder(j.file); return { ok: true }; }
  return { ok: false, error: "file not found" };
});
shellIpc.handle("dl:open-folder", () => {
  fs.mkdirSync(DL_DIR_NOW(), { recursive: true });
  return shell.openPath(DL_DIR_NOW()).then((err) => ({ ok: !err, error: err || null }));
});

// Offline library: walk the downloads folder and read tags (depth 2, at most 400 files). Async with bounded
// concurrency so a panel open never blocks the main process; concurrent opens share one scan.
const { scanLibrary } = require("./src/main/library-scan");
let libraryScan = null;
shellIpc.handle("library:refresh", () => {
  if (!libraryScan) {
    libraryScan = scanLibrary(DL_DIR_NOW(), { fsp: fs.promises, max: 400, depth: 2, concurrency: 8 })
      .then((records) => ({ entries: buildEntries(records) }))
      .finally(() => { libraryScan = null; });
  }
  return libraryScan;
});

// Sleep timer: pauses playback when it expires (only if something is playing).
// It also tells the shell, so the panel label turns off instead of sticking at "N left".
const sleepTimer = createSleepTimer({
  onExpire: () => {
    if (latestTrack && latestTrack.playing) sendToPlayer("appReqMediaPlayPause");
    sendToPlayer("sleep:status", sleepTimer.status());
  },
});
shellIpc.handle("sleep:status", () => sleepTimer.status());
shellIpc.handle("sleep:set", (_e, minutes) => { const r = minutes > 0 ? sleepTimer.set(minutes) : sleepTimer.cancel(); sendToPlayer("sleep:status", r); return r; });

// Stats CSV export: the shell builds the rows (stats live in its storage); we only write the file.
shellIpc.handle("stats:export-csv", (_e, csv) => {
  if (typeof csv !== "string" || !csv.length) return { ok: false, error: "nothing to export" };
  const dir = path.join(app.getPath("userData"), "exports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "tunely-stats-" + new Date().toISOString().slice(0, 10) + "-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + ".csv");
  fs.writeFileSync(file, withBom(csv));
  return { ok: true, file };
});

// Mini-player buttons (whitelisted commands from the mini window only).
ipcMain.on("mini-cmd", (e, cmd) => {
  if (!mini.isSender(e)) return;
  switch (cmd) {
    case "playpause": return sendToPlayer("appReqMediaPlayPause");
    case "next": return sendToPlayer("appReqMediaNextTrack");
    case "prev": return sendToPlayer("appReqMediaPreviousTrack");
    case "show": return showMain();
    case "close": mini.close(); return setTimeout(refreshMenus, 50);
  }
});
