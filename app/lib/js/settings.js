// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// Discord rich presence is opt-in. Earlier builds defaulted it to on (the stored value is just that default),
// so it is switched off once; after that the user's choice is kept.
if (localStorage.getItem("settings.discordrpc.optin") === null) {
  localStorage.setItem("settings.discordrpc", "false");
  localStorage.setItem("settings.discordrpc.optin", "1");
}
// Read before the defaults below are written to storage: is there a saved theme at all? A new install has none and
// follows the system's light / dark setting (core/themes.js startTheme); a saved theme is kept.
const themeStart = (() => {
  const saved = localStorage.getItem("settings.theme"), auto = localStorage.getItem("settings.themeauto");
  let prefersDark;
  try { if (typeof matchMedia === "function") prefersDark = matchMedia("(prefers-color-scheme: dark)").matches === true; } catch (_) { /* no media queries here */ }
  return tunelyRequire("../core/themes").startTheme({ savedTheme: saved, savedAuto: auto === null ? null : auto === "true", prefersDark });
})();
let settings = {
  customcss: dbResolve("settings.customcss", undefined),
  customjs: dbResolve("settings.customjs", undefined),
  custombg: dbResolve("settings.custombg", true),
  discordrpc: dbResolve("settings.discordrpc", false),
  bindctrlr: dbResolve("settings.bindctrlr", "reloadview"),
  bindf5: dbResolve("settings.bindf5", undefined),
  startupfullscreen: dbResolve("settings.startupfullscreen", false),
  startuplastpage: dbResolve("settings.startuplastpage", false),
  lasturlvisited: dbResolve(
    "settings.lasturlvisited",
    "https://soundcloud.com/discover",
  ),
  startupurl: dbResolve("settings.startupurl", false),
  scrollerbtn: dbResolve("settings.scrollerbtn", false),
  zoomfactorperc: dbResolve("settings.zoomfactorperc", 100),
  // defaults live in core/themes.js (DEFAULT_THEME / DEFAULT_ACCENT), nowhere else
  theme: dbResolve("settings.theme", themeStart.theme),
  // true = the glass preset follows the system's light / dark setting; picking a theme by hand turns it off
  themeauto: dbResolve("settings.themeauto", themeStart.auto),
  // glass presets: take the accent from the playing track's cover art (a small cover image is loaded from SoundCloud's image CDN and its pixels are read locally)
  artaccent: dbResolve("settings.artaccent", true),
  // glass presets: the app's own left sidebar (core/sidebar.js); off = SoundCloud's top bar as it is
  sidebar: dbResolve("settings.sidebar", true),
  // TTY presets: the static scanline texture over the window (never shown with Reduce Motion or Increase Contrast)
  crtscanlines: dbResolve("settings.crtscanlines", true),
  accent: dbResolve("settings.accent", tunelyRequire("../core/themes").DEFAULT_ACCENT),
  statsenabled: dbResolve("settings.statsenabled", true),
  startupmini: dbResolve("settings.startupmini", false),
  useragent: dbResolve("settings.useragent", undefined),
  // ---- Player+ ----
  resumelong: dbResolve("settings.resumelong", true),
  trackchangenotify: dbResolve("settings.trackchangenotify", false),
  pprate: dbResolve("settings.pprate", "1"),
  pppitch: dbResolve("settings.pppitch", true),
  // ---- Crowd Pulse for creators (saved `crowdpulse` / `pulsedrophint` from older versions are never read) ----
  creatorpulse: dbResolve("settings.creatorpulse", true), // Crowd Pulse for creators: card on your own uploads only
  // ---- Lyrics (core/lyrics.js prefsFromSettings). Default: artist + title go to LRCLIB only while the lyrics view is open ----
  lyricson: dbResolve("settings.lyricson", true),
  lyricsonlyopen: dbResolve("settings.lyricsonlyopen", true),
  lyricsmode: dbResolve("settings.lyricsmode", "synced"),
  lyricssize: dbResolve("settings.lyricssize", "m"),
  lyricsalign: dbResolve("settings.lyricsalign", "left"),
  lyricsautoscroll: dbResolve("settings.lyricsautoscroll", true),
  lyricsmini: dbResolve("settings.lyricsmini", false),
  lyricsstyle: dbResolve("settings.lyricsstyle", "classic"), // "classic" lines | "messages" (core/lyrics-messages.js)
  // ---- Comment bubbles in Rave mode (OFF by default: showing other people's comment text is opt-in) ----
  commentbubbles: dbResolve("settings.commentbubbles", false),
  // ---- Rave mode: which presets play, "all" or "liked" (the ones liked with K in Rave mode) ----
  raveplays: dbResolve("settings.raveplays", "all"),
  // ---- Mix chapters (tracklist ticks + current sub-track) ----
  mixchapters: dbResolve("settings.mixchapters", true),
  // ---- BPM and key HUD in the player bar (OFF by default: it analyses the audio while a track plays) ----
  bpmhud: dbResolve("settings.bpmhud", false),
  // ---- Smooth Mix (skip silent intros, fade between queue tracks; OFF by default) ----
  smoothmix: dbResolve("settings.smoothmix", false),
  // ---- Afterparty mode (late-night calm Rave + warm EQ; OFF by default) ----
  afterparty: dbResolve("settings.afterparty", false),
  afterpartystart: dbResolve("settings.afterpartystart", "01:00"),
  afterpartymin: dbResolve("settings.afterpartymin", 60),
};
// A saved theme or accent that no longer ships becomes its successor (the earlier OLED preset is Graphite OLED now) or
// the default (removed third-party themes; the old orange and violet accents become the preset's default accent),
// and the corrected value is written back so this happens once.
{
  const themes = tunelyRequire("../core/themes");
  // "follow the system", and Cover (its light / dark variant follows the Mac's appearance): startTheme()'s pick
  const followsSystem = settings.themeauto === true || themes.isCover(settings.theme);
  const theme = followsSystem ? themeStart.theme : themes.normaliseTheme(settings.theme), accent = themes.normaliseAccent(settings.accent, theme);
  if (theme !== settings.theme) { settings.theme = theme; dbSetItem("settings.theme", theme); }
  if (accent !== settings.accent) { settings.accent = accent; dbSetItem("settings.accent", accent); }
}


function updateLS() {
  dbSetItem("settings.customcss", settings.customcss);
  dbSetItem("settings.customjs", settings.customjs);
  dbSetItem("settings.custombg", settings.custombg);
  dbSetItem("settings.discordrpc", settings.discordrpc);
  dbSetItem("settings.bindctrlr", settings.bindctrlr);
  dbSetItem("settings.bindf5", settings.bindf5);
  dbSetItem("settings.startupfullscreen", settings.startupfullscreen);
  dbSetItem("settings.startuplastpage", settings.startuplastpage);
  dbSetItem("settings.lasturlvisited", settings.lasturlvisited);
  dbSetItem("settings.startupurl", settings.startupurl);
  dbSetItem("settings.scrollerbtn", settings.scrollerbtn);
  dbSetItem("settings.zoomfactorperc", settings.zoomfactorperc);
  dbSetItem("settings.theme", settings.theme);
  dbSetItem("settings.accent", settings.accent);
  dbSetItem("settings.themeauto", settings.themeauto);
  dbSetItem("settings.artaccent", settings.artaccent);
  dbSetItem("settings.sidebar", settings.sidebar);
  dbSetItem("settings.crtscanlines", settings.crtscanlines);
  dbSetItem("settings.statsenabled", settings.statsenabled);
  dbSetItem("settings.startupmini", settings.startupmini);
  dbSetItem("settings.useragent", settings.useragent);
  // ---- Player+ ----
  dbSetItem("settings.resumelong", settings.resumelong);
  dbSetItem("settings.trackchangenotify", settings.trackchangenotify);
  dbSetItem("settings.pprate", settings.pprate);
  dbSetItem("settings.pppitch", settings.pppitch);
  dbSetItem("settings.creatorpulse", settings.creatorpulse);
  dbSetItem("settings.lyricson", settings.lyricson);
  dbSetItem("settings.lyricsonlyopen", settings.lyricsonlyopen);
  dbSetItem("settings.lyricsmode", settings.lyricsmode);
  dbSetItem("settings.lyricssize", settings.lyricssize);
  dbSetItem("settings.lyricsalign", settings.lyricsalign);
  dbSetItem("settings.lyricsautoscroll", settings.lyricsautoscroll);
  dbSetItem("settings.lyricsmini", settings.lyricsmini);
  dbSetItem("settings.lyricsstyle", settings.lyricsstyle);
  dbSetItem("settings.commentbubbles", settings.commentbubbles);
  dbSetItem("settings.raveplays", settings.raveplays);
  dbSetItem("settings.mixchapters", settings.mixchapters);
  dbSetItem("settings.bpmhud", settings.bpmhud);
  dbSetItem("settings.smoothmix", settings.smoothmix);
  dbSetItem("settings.afterparty", settings.afterparty);
  dbSetItem("settings.afterpartystart", settings.afterpartystart);
  dbSetItem("settings.afterpartymin", settings.afterpartymin);
}

function changeSettings(name, value) {
  settings[name] = value;
  updateLS();
}
