// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// The shell runs sandboxed and context-isolated: no Node, no require() at all, only tunelyRequire for ../core helpers (see shim.js).
// Everything privileged goes through the small fixed API in src/shell/preload.js (window.tunely).
const tunelyApi = window.tunely;
const clientVersion = tunelyApi.version;

const { toSeconds, trackLength, formatClock, progressFraction } = tunelyRequire("../core/time");
const { parseBusMessage } = tunelyRequire("../core/bus");
const tunelyThemes = tunelyRequire("../core/themes");
const tunelyStats = tunelyRequire("../core/stats");
const { legacyPurgeScript } = tunelyRequire("../core/legacy-storage");
const { normaliseSoundCloudUrl } = tunelyRequire("../core/urls");
const tunelyChaptersCore = tunelyRequire("../core/chapters");

let webview = document.querySelector("#webview");
// Only soundcloud.com is ever loaded as the start page (a saved URL on any other host is ignored).
const START_FALLBACK = "https://soundcloud.com/discover";
function safeStartUrl(v) { return (v ? normaliseSoundCloudUrl(String(v)) : null) || START_FALLBACK; }
if (settings["startupurl"] != false) {
  webview.setAttribute("src", safeStartUrl(settings["startupurl"]));
} else if (settings["startuplastpage"]) {
  webview.setAttribute("src", safeStartUrl(settings["lasturlvisited"]));
} else {
  webview.setAttribute("src", START_FALLBACK);
}

let rclickmenu = document.querySelector(".mousectx");
let interfaceel = document.querySelector(".interface");

// CURSONGINFO
let cursonginfo = {
  songtitle: "",
  songartist: "",
  songcover: "",
  songurl: "",
  songliked: false,
  songduration: "",
  songcurrentdur: "",
  songstate: "",
  songlyric: "",
  lyricssynced: false,
  stateAt: 0,
  songchapter: null, // Mix chapters: { i, n, start, artist, title } of the playing sub-track (plugins/chapters.js)
  chapterAt: 0,
};

/** The playing sub-track while Mix chapters is on and the page reported it recently, else null. */
function currentChapter() {
  if (settings.mixchapters === false || !cursonginfo.songchapter) return null;
  return Date.now() - cursonginfo.chapterAt < 12000 ? cursonginfo.songchapter : null;
}

let mouseinf = {
  selection: "",
};

// ! MESSAGES FROM THE SOUNDCLOUD VIEW
// The guest preload (src/guest/preload.js) forwards plugin events with sendToHost. They are untrusted page data:
// core/bus.js allow-lists the types and validates every value, and no message can quit or relaunch the app
// (the close button only asks for confirmation here).
webview.addEventListener("ipc-message", (e) => {
  if (e.channel !== "tunely") return;
  const msg = parseBusMessage(e.args[0], e.args[1]);
  if (!msg) return;
  if (msg.kind === "ui") { rclickmenu.classList.add("fademctx"); return; }
  if (msg.kind === "data") {
    if (msg.field === "dladd") {
      // report what main actually did (dl:add returns ok:false + a reason when nothing was queued)
      const url = msg.value;
      const flash = (r) => window.__tunelyPanelFlash && window.__tunelyPanelFlash(url, r);
      Promise.resolve(tunelyApi.dlAdd(url)).then(flash, (err) => flash({ ok: false, jobs: [], error: String((err && err.message) || err) }));
      return;
    }
    if (msg.field === "playerstate") { // Player+ state pushed by the page (app/lib/js/player-plus.js cleans it)
      if (typeof playerPlus !== "undefined") playerPlus.onState(msg.value);
      return;
    }
    if (msg.field === "songtitle") {
      const changed = cursonginfo.songtitle != msg.value;
      cursonginfo.songtitle = msg.value;
      // a new track: old chapter is stale. The lyrics view hears about it once the artist has arrived too; whether
      // anything is looked up is its decision (app/lib/js/lyrics.js: never while lyrics are off or, by default, closed).
      if (changed) { cursonginfo.songchapter = null; setTimeout(() => { if (typeof tunelyLyrics !== "undefined") tunelyLyrics.trackChanged(); }, 1000); }
    } else if (msg.field === "songduration" || msg.field === "songremaining") {
      // the length, or SoundCloud's time-left clock ("-3:21" -> "songremaining"): songduration always holds the length,
      // so Last.fm, the showcase progress and Discord keep working in either mode (core/time.js trackLength)
      const pp = typeof playerPlus !== "undefined" && playerPlus.last && playerPlus.last.hasMedia ? playerPlus.last.d : 0;
      const len = trackLength({ end: msg.value, cur: cursonginfo.songcurrentdur, remaining: msg.field === "songremaining", media: pp, prev: toSeconds(cursonginfo.songduration) });
      cursonginfo.songduration = msg.field === "songduration" ? msg.value : len > 0 ? formatClock(len) : "";
    } else if (msg.field === "songchapter") {
      cursonginfo.songchapter = tunelyChaptersCore.sanitiseChapterInfo(msg.value); // untrusted page text, re-cleaned
      cursonginfo.chapterAt = Date.now();
    } else {
      cursonginfo[msg.field] = msg.value;
      if (msg.field === "songstate") cursonginfo.stateAt = Date.now();
      // glass presets take their accent from the cover (app/lib/js/artwork-accent.js; read locally)
      if (msg.field === "songcover" && typeof tunelyArtwork !== "undefined") tunelyArtwork.onCover(msg.value);
      if (msg.field === "songcover" && typeof tunelySidebar !== "undefined") tunelySidebar.setCover(msg.value); // behind the sidebar's glass
    }
    return;
  }
  switch (msg.name) {
    case "UISettingMaximizeApp": tunelyApi.toggleFullscreen(); break;
    case "UISettingMinimizeApp": tunelyApi.minimizeWindow(); break;
    case "UISettingCloseApp": if (confirm("Quit BetterMusicMac?")) tunelyApi.quitApp(); break;
    case "UISettingShowRequest": {
      opensettings();
      const sidebtns = document.querySelectorAll(".interface .sidebar .side-btn");
      if (msg.arg === "1") sidebtns[0].click();
      else if (msg.arg === "2") sidebtns[2].click();
      break;
    }
    case "UIActivateLyricShowCase": lyricsToggle(); break;
    case "UIActivateShowCase": showsongshowcase(); break;
    case "UISettingPreviousFrame": webview.goBack(); break;
    case "UISettingNextFrame": webview.goForward(); break;
    case "PlayerPlus": if (typeof playerPlus !== "undefined") playerPlus.command(msg.arg); break; // Player+ panel
    case "RaveMode": if (msg.arg === "popout") ravePopToggle(true); else raveToggle(); break; // Rave chip / Pop out (app/lib/js/rave.js)
    case "RaveLive": raveOpenRaveLive(); break;
  }
});

// The lyrics view lives in app/lib/js/lyrics.js (tunelyLyrics, lyricsToggle, lyricshowcaseopen).
// data-click="lyricshowcasecls" (the dimmed sides of the view) closes it.
function lyricshowcasecls() { if (typeof tunelyLyrics !== "undefined") tunelyLyrics.close(); }

// FOR SONG SHOWCASE
let songshowcase = document.getElementById("songshowcase");
let songshowcaseInterval;
let songshowcasecoverimgel = document.getElementById("songshowcasecoverimg");
let songshowcasetitleel = document.getElementById("songshowcasesongtitle");
let songshowcaseartistel = document.getElementById("songshowcasesongartist");
let songshowcasecurtimeel = document.getElementById("songshowcasecurtime");
let songshowcaseendtimeel = document.getElementById("songshowcaseendtime");
let songshowcasefillbarel = document.getElementById("progfillbar");
let songshowcasechapterel = document.getElementById("songshowcasechapter");
function showsongshowcase() {
  songshowcase.classList.remove("fadesongshowcase");
  clearInterval(songshowcaseInterval);
  songshowcaseInterval = setInterval(() => {
    if (cursonginfo.songcover) { if (songshowcasecoverimgel.getAttribute("src") !== cursonginfo.songcover) songshowcasecoverimgel.src = cursonginfo.songcover; songshowcasecoverimgel.style.display = ""; }
    else { songshowcasecoverimgel.removeAttribute("src"); songshowcasecoverimgel.style.display = "none"; } // no broken-image icon/alt text
    songshowcasetitleel.textContent = cursonginfo.songtitle || "Nothing playing";
    songshowcaseartistel.textContent = cursonginfo.songartist;
    const ch = currentChapter();
    songshowcasechapterel.textContent = ch ? "Now: " + tunelyChaptersCore.chapterLabel(ch) + "  (" + (ch.i + 1) + "/" + ch.n + ")" : "";
    songshowcasecurtimeel.textContent = cursonginfo.songcurrentdur;
    songshowcaseendtimeel.textContent = cursonginfo.songduration;
    songshowcasefillbarel.style.width = progressFraction(cursonginfo.songcurrentdur, cursonginfo.songduration) * 100 + "%";
  }, 500);
}

function songshowcasecls() {
  clearInterval(songshowcaseInterval);
  songshowcase.classList.add("fadesongshowcase");
}

// Run code in the SoundCloud guest. Always handled: a guest that is not ready yet (or is navigating)
// rejects, and we log ONE warning per label instead of an unhandled rejection per call.
const guestWarned = new Set();
let sciRetries = 0;
// The one host check for everything that goes INTO the page. The view may also show the Google / Apple / Facebook
// sign-in pages (core/urls.js): nothing of ours is run or styled there, least of all the user's Custom JS on the
// page where they type a password. False too when the view cannot say where it is (not attached yet).
const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
function onSoundCloud() { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } }
// opts.userGesture: run it as a user gesture (a script that presses the page's own play / menu buttons).
function guestExec(label, code, opts) {
  if (!onSoundCloud()) return Promise.resolve(undefined); // refused: same answer as a guest that is not ready
  let p;
  try { p = Promise.resolve(webview.executeJavaScript(code, !!(opts && opts.userGesture))); } catch (err) { p = Promise.reject(err); }
  return p.catch((err) => {
    if (!guestWarned.has(label)) {
      guestWarned.add(label);
      console.warn(`[guest] ${label} failed (further failures for this step suppressed): ${err && err.message ? err.message : err}`);
    }
    return undefined;
  });
}

// READ BUNDLED FILES (plugins/themes) through the main process: only plugins/*.js and themes/*.css exist for us.
async function readfile(rel) {
  const r = await tunelyApi.readAsset(rel.replace(/\\/g, "/"));
  if (!r || !r.ok) throw new Error((r && r.error) || "asset unavailable");
  loadingscreentxt.textContent = "Reading " + rel.split("/").pop(); // never an absolute path
  return r.text;
}

// CSS into the page: the only insertCSS call in the shell, under the same host check as guestExec.
function guestCss(css) {
  if (!onSoundCloud()) return Promise.reject(new Error("not on soundcloud.com"));
  return Promise.resolve(webview.insertCSS(css));
}

// FOR LOADING PLUGINS
async function addscript(src) {
  if (!onSoundCloud()) return;
  let code;
  try { code = await readfile(src); } catch (err) { console.warn("[guest] could not read " + src + ": " + err.message); return; }
  loadingscreentxt.textContent = "Added Script: " + src;
  // Plugins declare top-level `let`s, so injecting twice into one page context throws a SyntaxError.
  // Inject once per page: check a per-context marker first, and set it at the end of the plugin.
  const key = JSON.stringify(src);
  const needed = await guestExec("check " + src, `!(window.__tunelyInj && window.__tunelyInj[${key}])`);
  if (needed) return guestExec("inject " + src, `${code}\n;(window.__tunelyInj = window.__tunelyInj || {})[${key}] = true;`);
}
// FOR LOADING THEMES
async function addstyle(src) {
  if (!onSoundCloud()) return;
  const code = await readfile(src);
  loadingscreentxt.textContent = "Added Style: " + src;
  return guestCss(code).catch((err) => {
    if (!guestWarned.has("css " + src)) { guestWarned.add("css " + src); console.warn(`[guest] insertCSS ${src} failed: ${err && err.message}`); }
  });
}

// DOWNLOADER: runs in the main process (src/main/downloader.js); the shell only passes the URL and shows the result.
tunelyApi.on("download:status", (msg) => { document.querySelector("#downloaderstatusspan").textContent = String(msg).slice(0, 300); });
const downloadRevealBtn = document.querySelector("#downloadreveal");
downloadRevealBtn.textContent = tunelyApi.platform === "darwin" ? "Show in Finder" : "Show in folder";
function scdownloaderbtnreq() {
  const downloadurl = document.querySelector("#downloadurl").value;
  const tooltip = document.querySelector("#downloaderstatusspan");
  tooltip.textContent = "Resolving...";
  downloadRevealBtn.hidden = true;
  tunelyApi.download(downloadurl).then((r) => {
    if (r && r.ok) {
      tooltip.textContent = "Saved " + r.name + (r.quality ? " (" + r.quality + ")" : "") + "."; // [dl-1101] the folder is user-chosen now
      downloadRevealBtn.hidden = false;
    } else tooltip.textContent = "Download failed: " + ((r && r.error) || "unknown error");
  }).catch((err) => { tooltip.textContent = "Download failed: " + (err && err.message ? err.message : err); });
}
function revealDownload() { tunelyApi.revealDownload(); }

// Handle Custom Media keys functionality
tunelyApi.on("appReqMediaPlayPause", function (message) {
  guestExec("media key play", `document.querySelector(".playControls__elements .playControls__play").click()`); // not ready yet: guestExec logs it once
  console.log("MediaPlayPause is pressed");
});
tunelyApi.on("appReqMediaNextTrack", function (message) {
  guestExec("media key next", `document.querySelector(".playControls__elements .playControls__next").click()`); // not ready yet: guestExec logs it once
  console.log("MediaNextTrack is pressed");
});
tunelyApi.on("appReqMediaPreviousTrack", function (message) {
  guestExec("media key prev", `document.querySelector(".playControls__elements .playControls__prev").click()`); // not ready yet: guestExec logs it once
  console.log("MediaPreviousTrack is pressed");
});

// Handle Custom Keyboard keys functionality
tunelyApi.on("appReqCtrlR", function (message) {
  if (settings["bindctrlr"] == "reloadview") {
    webview.reload();
  } else if (settings["bindctrlr"] == "reloadapp") {
    tunelyApi.relaunchApp();
  } else {
    console.log("unbind cntrl r");
  }
  console.log("CtrlR is pressed");
});

tunelyApi.on("appReqF5", function (message) {
  if (settings["bindf5"] == "reloadview") {
    webview.reload();
  } else if (settings["bindf5"] == "reloadapp") {
    tunelyApi.relaunchApp();
  } else {
    console.log("unbind f5");
  }
  console.log("F5 is pressed");
});

tunelyApi.on("fixviewicons", function (message) {
  console.log(message);
  if (message == "1icon") {
    guestExec("fixviewicons", `maximizebtn.classList.add("header__appmaximizebtn__alt")
    minimizebtn.style.display = "none"
    closebtn.style.display = "none"`);
  } else if (message == "3icon") {
    guestExec("fixviewicons", `maximizebtn.classList.remove("header__appmaximizebtn__alt")
    minimizebtn.style.display = "flex"
    closebtn.style.display = "flex"`);
  }
});

let scrollerbtn = document.getElementById("scrollerbtn");
if (settings.scrollerbtn == true) {
  scrollerbtn.classList.add("scrlbtnvis");
}

var btnscrlinterval;
function scrollbtntgl() {
  scrollerbtn.classList.toggle("scrlbtnactive");
  if (scrollerbtn.classList.contains("scrlbtnactive")) {
    btnscrlinterval = setInterval(webviewscrldown, 50);
  } else {
    clearInterval(btnscrlinterval);
  }
}

function webviewscrldown() {
  console.log("scrolling");
  guestExec("scroll", "window.scrollBy(0, 500)");
}

// Last.fm Settings Functions
// ---- Last.fm: credentials and signing live in the main process (src/main/lastfm.js). ----
// The shell only sends artist/track/timestamp over IPC; the secret never enters the SoundCloud page.
const { createTracker } = tunelyRequire("../core/lastfm");
const lastfmTracker = createTracker();

async function updateLastFmStatus() {
  const statusEl = document.getElementById('lastfm_status');
  if (!statusEl) return;
  const c = await tunelyApi.lastfm.getConfig().catch(() => null);
  if (c && c.authed) {
    statusEl.textContent = 'Connected as: ' + (c.username || 'unknown');
    statusEl.dataset.status = "ok";
  } else if (c && c.apiKey) {
    statusEl.textContent = 'Waiting for approval in your browser (reopen Settings to refresh)';
    delete statusEl.dataset.status;
  } else {
    statusEl.textContent = 'Not connected - Enter your credentials and save';
    delete statusEl.dataset.status;
  }
  // Say where the shared secret lives: encrypted with the OS keychain, or (loudly) unencrypted with owner-only file permissions.
  const warn = document.getElementById('lastfm_warning');
  if (warn) {
    const has = !!(c && c.hasSecret);
    warn.hidden = !has;
    if (has && c.insecureStorage) {
      warn.textContent = 'Warning: the OS keychain is unavailable, so your Last.fm shared secret is stored unencrypted on this computer (owner-only file permissions).';
      warn.dataset.status = "warn";
    } else if (has) {
      warn.textContent = 'Your Last.fm shared secret is stored encrypted with the OS keychain.';
      warn.dataset.status = "ok";
    }
  }
}

async function loadLastFmSettings() {
  const c = await tunelyApi.lastfm.getConfig().catch(() => null);
  if (c) {
    document.getElementById('lastfm_api_key').value = c.apiKey || '';
    const sec = document.getElementById('lastfm_shared_secret');
    sec.value = '';
    sec.placeholder = c.hasSecret ? 'Saved (hidden) - re-enter only to change' : 'Your Shared Secret';
  }
  updateLastFmStatus();
}

async function saveLastFmCredentials() {
  const apiKey = document.getElementById('lastfm_api_key').value.trim();
  const sharedSecret = document.getElementById('lastfm_shared_secret').value.trim();
  if (!apiKey || !sharedSecret) {
    alert('Please enter both API Key and Shared Secret');
    return;
  }
  const r = await tunelyApi.lastfm.save(apiKey, sharedSecret).catch((err) => ({ ok: false, error: err.message }));
  if (!r || !r.ok) { alert('Could not save Last.fm settings: ' + ((r && r.error) || 'unknown error')); return; }
  document.getElementById('lastfm_shared_secret').value = '';
  alert('Saved. Approve BetterMusicMac in the Last.fm page that just opened in your browser.');
  setTimeout(updateLastFmStatus, 5000);
}

setInterval(() => {
  const actions = lastfmTracker.tick({
    title: cursonginfo.songtitle,
    artist: cursonginfo.songartist,
    durationSec: toSeconds(cursonginfo.songduration),
    playing: isPlayingNow(),
  }, Date.now());
  for (const a of actions) {
    const payload = { artist: a.track.artist, track: a.track.title, duration: a.track.durationSec, timestamp: Math.floor(a.track.startTime / 1000) };
    if (a.type === "scrobble") tunelyApi.lastfm.scrobble(payload); else tunelyApi.lastfm.nowPlaying(payload);
  }
}, 1000);

window.addEventListener('DOMContentLoaded', () => setTimeout(loadLastFmSettings, 500));
if (document.readyState !== 'loading') setTimeout(loadLastFmSettings, 500);

// ===== BetterMusicMac additions =====

// ---- Listening stats (local only; localStorage) + now-playing feed for the mini-player ----
let stats = tunelyStats.revive(localStorage.getItem("tunely.stats"));
let statsTicks = 0;

function saveStats() {
  try { localStorage.setItem("tunely.stats", JSON.stringify(stats)); } catch (_) { /* quota: ignore */ }
}
window.addEventListener("beforeunload", saveStats);

function isPlayingNow() {
  // "playing" only counts while the page keeps reporting it (the ticker stops if the player disappears)
  return cursonginfo.songstate === "playing" && Date.now() - cursonginfo.stateAt < 4000;
}

/** Now-playing snapshot for the mini-player, tray and Dock (the preload only forwards it when something changed). */
function reportTrackNow() {
  const playing = isPlayingNow();
  let page = "";
  try { page = new URL(webview.getURL()).pathname.split("/")[1] || ""; } catch (_) { /* webview not ready */ }
  tunelyApi.reportTrack({
    title: cursonginfo.songtitle,
    artist: cursonginfo.songartist,
    cover: cursonginfo.songcover,
    playing,
    cur: cursonginfo.songcurrentdur,
    dur: cursonginfo.songduration,
    page,
    url: String(cursonginfo.songurl || "").split(/[?#]/)[0],
    chapter: currentChapter(),
    accent: tunelyThemes.effectiveAccent(settings.theme, settings.accent, typeof artOpts === "function" ? artOpts() : undefined),
    // the current synced lyric line, only while "show in the mini-player" is on (app/lib/js/lyrics.js); else ""
    lyric: typeof tunelyLyrics !== "undefined" ? tunelyLyrics.currentLine() : "",
  });
}

setInterval(() => {
  if (settings.statsenabled) {
    tunelyStats.tick(stats, { title: cursonginfo.songtitle, artist: cursonginfo.songartist, url: cursonginfo.songurl }, isPlayingNow(), Date.now());
    if (++statsTicks % 15 === 0) saveStats();
  }
  reportTrackNow();
}, 1000);

// ---- Commands from the app menu / tray ----
tunelyApi.on("appReqTheme", (id) => applyThemeById(id));
tunelyApi.on("appReqCycleTheme", () => applyThemeById(tunelyThemes.cycleTheme(settings.theme, 1)));
tunelyApi.on("appReqOpenSettings", (section) => {
  opensettings();
  const link = document.querySelector(`.interface .sidebar a[href="#${section}"]`);
  if (link) link.click();
  if (section === "stats") renderStats();
});
tunelyApi.on("appReqGotoUrl", () => gotourl());
tunelyApi.on("appReqBack", () => webview.goBack());
tunelyApi.on("appReqForward", () => webview.goForward());
tunelyApi.on("appReqShowcase", () => showsongshowcase());
tunelyApi.on("appReqLyrics", () => lyricsToggle());
tunelyApi.on("appReqDevtools", () => webview.openDevTools());
