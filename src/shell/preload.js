// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The ONLY bridge between the sandboxed, context-isolated shell page and the main process.
// It exposes a small fixed API as `window.tunely`; each method maps to exactly one named channel and
// coerces its arguments to plain data. The main process validates the sender and the payload again.
const { contextBridge, ipcRenderer } = require("electron");

const arg = (name) => {
  const hit = process.argv.find((a) => a.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : "";
};

// main -> shell notifications the page may subscribe to
const EVENTS = new Set([
  "appReqMediaPlayPause", "appReqMediaNextTrack", "appReqMediaPreviousTrack",
  "appReqCtrlR", "appReqF5", "fixviewicons", "appReqTheme", "appReqCycleTheme", "appReqOpenSettings",
  "appReqGotoUrl", "appReqBack", "appReqForward", "appReqShowcase", "appReqLyrics", "appReqDevtools",
  "download:status", "dl:event", "appReqDlCurrent", "appReqOpenDownloads", "sleep:status", "appReqPalette",
  "appReqDlPlaying", // [dl-1101] Download What's Playing (menu / tray / Cmd+Shift+D)
  "appReqPlayer", // Player+ (menu / Dock commands; validated against core/player-plus.js COMMANDS)
  "appReqRave", // Rave mode (menu / Cmd+Shift+V)
  "appReqChapter", // Mix chapters: "next" / "prev" / "list" (Playback menu; the shell accepts only those three)
  "appReqRavePop", // Rave window: "on" / "off" / "next" / "prev" (src/main/ravewin.js)
]);
const RAVE_FRAME_BYTES = 3136, RAVE_SYNC_MAX = 1000; // plugins/rave-frame.js FRAME_BYTES / SYNC_MAX (a test keeps them equal)

const str = (v, n) => String(v == null ? "" : v).slice(0, n);
/** A lyrics lookup's extras as plain, capped data: the track's length (s), up to 3 more { artist, title } names to try,
 *  and whether the listener typed the search (src/main/lyrics.js checks them all again). */
function lyricsMore(m) {
  const o = m && typeof m === "object" ? m : {};
  const d = typeof o.duration === "number" && Number.isFinite(o.duration) && o.duration > 0 && o.duration < 48 * 3600 ? o.duration : 0;
  const alts = [];
  if (Array.isArray(o.alts)) {
    for (const x of o.alts.slice(0, 8)) {
      if (alts.length >= 3) break;
      if (x && typeof x === "object" && typeof x.artist === "string" && typeof x.title === "string") alts.push({ artist: x.artist.slice(0, 200), title: x.title.slice(0, 200) });
    }
  }
  return { duration: d, alts, loose: o.loose === true };
}
let lastTrackSent = ""; // reportTrack: the last snapshot main was sent (JSON)

contextBridge.exposeInMainWorld("tunely", {
  version: arg("tunely-version"),
  platform: process.platform,

  on(channel, cb) {
    if (!EVENTS.has(channel) || typeof cb !== "function") return () => {};
    const h = (_e, ...a) => cb(...a);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },

  readAsset: (rel) => ipcRenderer.invoke("shell:asset", str(rel, 100)),

  minimizeWindow: () => ipcRenderer.send("window:minimize"),
  enterFullscreen: () => ipcRenderer.send("window:enter-fullscreen"),
  toggleFullscreen: () => ipcRenderer.send("window:toggle-fullscreen"),
  quitApp: () => ipcRenderer.send("app:quit"),
  relaunchApp: () => ipcRenderer.send("app:relaunch"),

  copyText: (text) => ipcRenderer.send("clipboard:write", str(text, 100000)),

  reportTheme: (id, auto) => ipcRenderer.send("tunely-theme", str(id, 40), auto === true),
  // Shell-only palette frames; never accepted from the remote SoundCloud webview.
  reportPalette: (id, palette) => ipcRenderer.send("tunely-palette", str(id, 40), palette),
  // The shell calls this every second; main hears it only when the snapshot changed (paused + unchanged = silence).
  reportTrack: (t) => {
    t = t && typeof t === "object" ? t : {};
    const snap = {
      title: str(t.title, 300), artist: str(t.artist, 300), cover: str(t.cover, 600),
      playing: !!t.playing, cur: str(t.cur, 12), dur: str(t.dur, 12), page: str(t.page, 64), url: str(t.url, 400), accent: str(t.accent, 7),
      // the current lyric line for the mini-player ("" unless that option is on); main cleans it again
      lyric: typeof t.lyric === "string" ? t.lyric.slice(0, 200) : "",
      // Mix chapters: plain data only; main re-validates it (core/chapters.js sanitiseChapterInfo)
      chapter: t.chapter && typeof t.chapter === "object" ? {
        i: Number(t.chapter.i), n: Number(t.chapter.n), start: Number(t.chapter.start), artist: str(t.chapter.artist, 120), title: str(t.chapter.title, 200),
      } : null,
    };
    const key = JSON.stringify(snap);
    if (key === lastTrackSent) return;
    lastTrackSent = key;
    ipcRenderer.send("tunely-track", snap);
  },
  toggleMini: () => ipcRenderer.send("tunely-toggle-mini"),
  setDiscord: (on) => ipcRenderer.send("discord:enable", on === true),
  // Rave mode: "Open in RAVE LIVE" (no arguments: the bundle id is fixed in the main process)
  raveLiveAvailable: () => ipcRenderer.invoke("ravelive:available"),
  openRaveLive: () => ipcRenderer.invoke("ravelive:open"),
  // Rave window (pop-out for OBS): open/close it, and relay the page's frames + preset sync (main checks them again)
  raveWindow: (cmd) => ipcRenderer.send("ravewin:cmd", cmd === "open" || cmd === "close" ? cmd : "toggle"),
  raveFrame: (b) => { if (b && typeof b === "object" && ArrayBuffer.isView(b) && b.BYTES_PER_ELEMENT === 1 && b.byteLength === RAVE_FRAME_BYTES) ipcRenderer.send("rave:frame", b); },
  raveSync: (s) => { if (typeof s === "string" && s.length > 0 && s.length <= RAVE_SYNC_MAX) ipcRenderer.send("rave:sync", s); },

  lyrics: (artist, title, more) => ipcRenderer.invoke("lyrics:get", Object.assign(lyricsMore(more), { artist: str(artist, 200), title: str(title, 200) })),
  lyricsCancel: () => ipcRenderer.send("lyrics:cancel"),
  download: (url) => ipcRenderer.invoke("download:start", str(url, 2000)),
  revealDownload: () => ipcRenderer.send("download:reveal"),

  // Downloads v2: the main-process engine (core/dl/engine.js). Plain data in, JSON out.
  dlAdd: (url) => ipcRenderer.invoke("dl:add", str(url, 2000)),
  dlList: () => ipcRenderer.invoke("dl:list"),
  dlRetry: (id) => ipcRenderer.invoke("dl:retry", Number(id) || 0),
  dlRemove: (id) => ipcRenderer.invoke("dl:remove", Number(id) || 0),
  dlOpen: (id) => ipcRenderer.invoke("dl:open", Number(id) || 0),
  dlOpenFolder: () => ipcRenderer.invoke("dl:open-folder"),
  // [dl-1101] play a finished file, reveal an already-downloaded URL, folder + file-name settings
  dlPlay: (id) => ipcRenderer.invoke("dl:play", Number(id) || 0),
  dlRevealKnown: (url) => ipcRenderer.invoke("dl:reveal-known", str(url, 2000)),
  dlPrefs: () => ipcRenderer.invoke("dl:prefs"),
  dlPrefsSet: (change) => ipcRenderer.invoke("dl:prefs-set", {
    ...(change && "template" in change ? { template: str(change.template, 200) } : {}),
    ...(change && "setFolders" in change ? { setFolders: change.setFolders === true } : {}),
  }),
  dlFolderPreset: (name) => ipcRenderer.invoke("dl:folder-preset", name === "music" ? "music" : "default"),
  dlChooseFolder: () => ipcRenderer.invoke("dl:choose-folder"),
  dlPaused: (on) => ipcRenderer.invoke("dl:paused", on === true),
  dlWatchAdd: (url) => ipcRenderer.invoke("dl:watch-add", str(url, 2000)),
  dlWatchRemove: (url) => ipcRenderer.invoke("dl:watch-remove", str(url, 2000)),
  libraryRefresh: () => ipcRenderer.invoke("library:refresh"),
  sleepSet: (minutes) => ipcRenderer.invoke("sleep:set", Number(minutes) || 0),
  sleepStatus: () => ipcRenderer.invoke("sleep:status"),
  exportCsv: (csv) => ipcRenderer.invoke("stats:export-csv", str(csv, 400000)),

  lastfm: {
    getConfig: () => ipcRenderer.invoke("lastfm:get-config"),
    save: (apiKey, secret) => ipcRenderer.invoke("lastfm:save", { apiKey: str(apiKey, 64), secret: str(secret, 64) }),
    nowPlaying: (p) => ipcRenderer.send("lastfm:now-playing", p && typeof p === "object" ? { artist: str(p.artist, 300), track: str(p.track, 300), duration: Number(p.duration) || 0, timestamp: Number(p.timestamp) || 0 } : null),
    scrobble: (p) => ipcRenderer.send("lastfm:scrobble", p && typeof p === "object" ? { artist: str(p.artist, 300), track: str(p.track, 300), duration: Number(p.duration) || 0, timestamp: Number(p.timestamp) || 0 } : null),
  },
});
