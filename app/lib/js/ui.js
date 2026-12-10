// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// Customised rightclick menu handler
webview.addEventListener("context-menu", (e) => {
  console.log("Right Clicked");
  e.preventDefault();
  e.stopPropagation();
  console.log(e);
  // the coordinates are the view's own; the view does not start at the window's edge while the sidebar is on
  const viewOffset = document.getElementById("view").getBoundingClientRect();
  rclickmenu.style.top = e.params.y + viewOffset.top + "px";
  rclickmenu.style.left = e.params.x + viewOffset.left + "px";
  rclickmenu.classList.remove("fademctx");
  mouseinf.selection = e.params.selectionText;
});

// functions related rclickmenu btns
function cururl() {
  tunelyApi.copyText(webview.getURL()); // works without document focus (navigator.clipboard rejects)
  rclickmenu.classList.add("fademctx");
}

var gotourlslide = document.getElementById("gotourlslide");
var gotourlinp = document.getElementById("gotourli");
function gotourl() {
  gotourlslide.classList.remove("gotourlfade");
  rclickmenu.classList.add("fademctx");
  gotourlinp.value = "";
  gotourlinp.focus();
}
function gotourlcls() {
  gotourlslide.classList.add("gotourlfade");
}
function gotourlenter() {
  const url = normaliseSoundCloudUrl(gotourlinp.value); // soundcloud.com only; anything else is ignored
  if (!url) {
    gotourlinp.classList.add("invalid");
    setTimeout(() => gotourlinp.classList.remove("invalid"), 600);
    return;
  }
  webview.loadURL(url);
  gotourlcls();
}
gotourlinp.addEventListener("keydown", (e) => {
  if (e.key === "Enter") gotourlenter();
  if (e.key === "Escape") gotourlcls();
});

function forwardwv() {
  webview.goForward();
  rclickmenu.classList.add("fademctx");
}

function backwardwv() {
  webview.goBack();
  rclickmenu.classList.add("fademctx");
}

function reloadwv() {
  webview.reload();
  rclickmenu.classList.add("fademctx");
}

function opensettings() {
  // TODO: ADD SETTINGS PAGE FUNCTIONALITY
  rclickmenu.classList.add("fademctx");
  interfaceel.classList.remove("fadeui");
}

// * USED IN INTERFACE SIDEBAR
function closesettings() {
  rclickmenu.classList.add("fademctx");
  interfaceel.classList.add("fadeui");
}

function signoutwv() {
  webview.loadURL("https://soundcloud.com/logout");
  rclickmenu.classList.add("fademctx");
}

function copywv() {
  tunelyApi.copyText(mouseinf.selection || "");
  rclickmenu.classList.add("fademctx");
}

// SETTINGS SLIDE UI RESPONSIBILITY
let togglebuttons = document.querySelectorAll(
  ".mainbar .settingitem .toggle input",
);
let zoomfactorinp = document.querySelector(
  ".mainbar .settingitem .manualinp input[name='zoomfactorperc']",
);
let reloadbindsinp = document.querySelectorAll(
  ".mainbar .settingitem .manualinp select",
);
let startuppageinp = document.querySelector(
  ".mainbar .settingitem .manualinp input[name='startupurl']",
);
let useragentinp = document.querySelector(
  ".mainbar .settingitem .manualinp input[name='useragent']",
);
// Custom CSS and JS editors handling
// What the user must know before saving code here. The same sentence is in the settings page beside both editors
// (app/index.html), in the editors' first-run placeholder and in the question asked on Save of Custom JS.
const CUSTOM_CODE_WARNING = "This code runs inside SoundCloud with your signed-in account on every page. Only save code you wrote or fully understand. Never paste code someone sent you.";
const CUSTOM_JS_PLACEHOLDER =
  "// This code runs inside SoundCloud with your signed-in account on every page.\n// Only save code you wrote or fully understand. Never paste code someone sent you.\n";
let customcssbox = document.querySelector("#customcssbox");
let customjsbox = document.querySelector("#customjsbox");

let customcsseditor = ace.edit("customcssbox");
let customcssvalue = settings.customcss;
if (customcssvalue == undefined) {
  customcssvalue =
    "/* Make sure to use !important if your style doesn't applied */\n/* This code runs inside SoundCloud with your signed-in account on every page. */\n/* Only save code you wrote or fully understand. Never paste code someone sent you. */\n";
}
customcsseditor.setTheme("ace/theme/monokai");
customcsseditor.session.setMode("ace/mode/css");
customcsseditor.setValue(customcssvalue, 1);
customcsseditor.setOptions({
});

let customjseditor = ace.edit("customjsbox");
let customjsvalue = settings.customjs;
if (customjsvalue == undefined) {
  customjsvalue = CUSTOM_JS_PLACEHOLDER;
}
customjseditor.setTheme("ace/theme/monokai");
customjseditor.session.setMode("ace/mode/javascript");
customjseditor.setValue(customjsvalue, 1);
customjseditor.setOptions({
});

function syncsettingsui() {
  togglebuttons.forEach(function (tglbtn) {
    if (settings[tglbtn.name]) {
      tglbtn.click();
    }
  });

  zoomfactorinp.value = settings["zoomfactorperc"];

  reloadbindsinp.forEach(function (selectel) {
    if (settings[selectel.name]) {
      selectel.value = settings[selectel.name];
    }
  });

  if (settings["startupurl"] != false) {
    startuppageinp.value = settings["startupurl"];
  }
  if (settings["useragent"] != undefined) {
    useragentinp.value = settings["useragent"];
  }

  if (settings.customcss != undefined) {
    customcsseditor.setValue(settings.customcss);
  }
  if (settings.customjs != undefined) {
    customjseditor.setValue(settings.customjs);
  }
}
syncsettingsui();
// Discord presence lives in the main process and starts OFF every launch: hand it the saved setting now.
// (Before this, it was only sent when the toggle changed, so presence never came back after a restart.)
tunelyApi.setDiscord(settings.discordrpc === true);

// EACH TOGGLEBUTTON ON CHANGE EVENT
togglebuttons.forEach(function (tglbtn) {
  tglbtn.addEventListener("change", function () {
    changeSettings(this.name, this.checked);
    if (this.name == "discordrpc") {
      tunelyApi.setDiscord(this.checked);
    } else if (this.name == "custombg") {
      webview.reload();
    } else if (this.name.startsWith("lyrics")) {
      if (typeof lyricsPrefsChanged === "function") lyricsPrefsChanged(); // app/lib/js/lyrics.js
    } else if (this.name == "creatorpulse") {
      if (typeof creatorPulseApply === "function") creatorPulseApply(this.checked); // app/lib/js/crowd-pulse.js
    } else if (this.name == "commentbubbles") {
      if (typeof commentBubblesApply === "function") commentBubblesApply(this.checked); // app/lib/js/comment-bubbles.js
    } else if (this.name == "smoothmix") {
      // plugins/audiofx.js reads the flag at injection; a live page is told directly (off restores unity gain)
      const on = this.checked === true;
      guestExec("smooth mix", `window.__tunelySmoothOn = ${on}; window.__tunelyAudioFx && window.__tunelyAudioFx.smooth ? window.__tunelyAudioFx.smooth.setEnabled(${on}) : ${on}`);
    } else if (this.name == "mixchapters") {
      if (typeof chaptersApply === "function") chaptersApply(this.checked); // app/lib/js/chapters.js
    } else if (this.name == "afterparty") {
      if (typeof afterpartyApply === "function") afterpartyApply(this.checked); // app/lib/js/afterparty.js
    } else if (this.name == "bpmhud") {
      if (typeof bpmHudApply === "function") bpmHudApply(this.checked); // app/lib/js/bpm-hud.js
    } else if (this.name == "themeauto") {
      setThemeAuto(this.checked); // app/lib/js/startup.js: follow the system's light / dark setting
    } else if (this.name == "sidebar") {
      setSidebar(this.checked); // app/lib/js/startup.js: the left sidebar of every BetterMusicMac preset
    } else if (this.name == "crtscanlines") {
      setScanlines(this.checked); // app/lib/js/startup.js: the scanline texture of the TTY presets
    } else if (this.name == "artaccent") {
      setArtAccent(this.checked); // glass presets: accent from the playing track's cover
    } else if (this.name == "scrollerbtn") {
      if (this.checked) {
        scrollerbtn.classList.add("scrlbtnvis");
      } else {
        scrollerbtn.classList.remove("scrlbtnvis");
        clearInterval(btnscrlinterval);
      }
    }
  });
});

// EACH BIND ACTION CHANGE EVENT
reloadbindsinp.forEach((bindinp) => {
  bindinp.addEventListener("change", function () {
    changeSettings(this.name, this.value);
    if (this.name.startsWith("lyrics") && typeof lyricsPrefsChanged === "function") lyricsPrefsChanged(); // app/lib/js/lyrics.js
  });
});

// ZOOMFACTOR INPUT ON VALUE EVENT
zoomfactorinp.addEventListener("change", function () {
  if (9 < parseInt(this.value) && parseInt(this.value) < 501) {
    console.log(this.name);
    changeSettings(this.name, parseInt(this.value));
    webview.setZoomFactor(settings.zoomfactorperc / 100);
  } else {
    this.value = settings[this.name];
  }
});

// STARTUPPAGE INPUT ON VALUE EVENT
startuppageinp.addEventListener("change", function () {
  if (this.value.trim() === "") {
    changeSettings(this.name, false);
    this.classList.remove("invalid");
    return;
  }
  // Only soundcloud.com start pages are accepted (the shell would ignore anything else anyway).
  const url = normaliseSoundCloudUrl(this.value);
  if (!url) {
    this.classList.add("invalid");
    this.title = "Enter a soundcloud.com address";
    return;
  }
  this.classList.remove("invalid");
  this.value = url;
  changeSettings(this.name, url);
});
useragentinp.addEventListener("change", function () {
  if (this.value === "") {
    changeSettings(this.name, undefined);
  } else {
    changeSettings(this.name, this.value);
  }
});

// THEME GRID + ACCENT PICKER (rendered from core/themes.js; what a card shows comes from core/theme-preview.js)
function renderThemeGrid() {
  const grid = document.getElementById("themegrid");
  const accents = document.getElementById("accentrow");
  if (!grid || !accents) return;
  grid.replaceChildren();
  // picking a theme by hand turns "Match the system" off: keep its switch in step
  const autoSwitch = document.querySelector('.interface input[name="themeauto"]');
  if (autoSwitch) autoSwitch.checked = settings.themeauto === true;
  const art = typeof artOpts === "function" ? artOpts() : undefined; // the cover's accent, while a glass preset shows it
  const preview = tunelyRequire("../core/theme-preview");
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  // groups (Dark, Light, page-only); the registry order (menu, shortcuts, cycle) is unchanged
  for (const group of preview.groups(tunelyThemes.THEMES)) {
    grid.appendChild(el("h5", "themegroup", group.title));
    const row = el("div", "themerow");
    for (const t of group.themes) {
      const chosen = t.id === settings.theme || t.id === "cover" && tunelyThemes.isCover(settings.theme);
      const card = el("div", "themeitem" + (chosen ? " active" : ""));
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-pressed", String(chosen));
      card.setAttribute("aria-label", t.name + (chosen ? ", selected" : ""));
      // a tiny layout in the preset's own tokens: sidebar strip with a selected row, two lines of type, the position bar
      const m = preview.previewModel(t, tunelyThemes.resolve(t.id, settings.accent, art));
      const sw = el("div", "themeswatch");
      sw.dataset.look = m.look;
      sw.style.background = m.glows.map((g, i) => `radial-gradient(circle at ${i ? "95% 10%" : "12% 0%"}, ${g}, transparent 60%), `).join("") + m.page;
      sw.style.fontFamily = m.font;
      sw.style.setProperty("--pv-radius", m.radius);
      const side = el("span", "pvside");
      side.style.background = m.side;
      side.style.borderRightColor = m.line;
      const sel = el("span", "pvsel");
      sel.style.background = m.selected;
      const item = el("span", "pvitem");
      item.style.background = m.muted;
      side.append(sel, item, item.cloneNode());
      const body = el("span", "pvbody");
      const title = el("span", "pvtitle", m.sample);
      title.style.color = m.text;
      const sub = el("span", "pvsub");
      sub.style.background = m.muted;
      const bar = el("span", "pvbar");
      bar.style.background = m.line;
      const fill = el("span", "pvfill");
      fill.style.background = m.progress;
      bar.appendChild(fill);
      const dot = el("span", "pvdot");
      dot.style.background = m.accent;
      body.append(title, sub, bar, dot);
      sw.append(side, body);
      if (m.palettes) {
        const split = el("span", "pvpalettes");
        split.setAttribute("aria-hidden", "true");
        for (const p of m.palettes) {
          const sample = el("span", "pvpalette");
          sample.style.background = p.bg;
          sample.style.borderTopColor = p.accent;
          split.appendChild(sample);
        }
        sw.appendChild(split);
      }
      if (chosen) {
        const check = el("span", "themecheck", "\u2713");
        check.setAttribute("aria-hidden", "true");
        sw.appendChild(check);
      }
      const info = el("div", "themeinfo");
      const name = el("h4", "themename", t.name);
      const author = el("h5", "themeauthor", m.note ? `${m.note} \u00b7 by ${t.author}` : "by " + t.author);
      if (t.url) {
        // credit links open in the system browser (the shell's window-open handler hands https URLs to the OS)
        const link = document.createElement("a");
        link.href = t.url; link.target = "_blank"; link.rel = "noopener noreferrer";
        link.addEventListener("click", (e) => e.stopPropagation()); // do not also pick the theme
        link.appendChild(author);
        info.append(name, link);
      } else info.append(name, author);
      card.append(sw, info);
      const pick = () => applyThemeById(t.id);
      card.addEventListener("click", pick);
      card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
      row.appendChild(card);
    }
    grid.appendChild(row);
  }
  accents.replaceChildren();
  // Walnut, Aluminium and TTY bring their own accent; Vanilla and the third-party themes do not use one on the page
  const current = tunelyThemes.resolve(settings.theme, settings.accent, art);
  const note = document.getElementById("accentnote");
  const fromArt = !!art && tunelyThemes.usesArtwork(settings.theme);
  if (note) note.textContent = current.accentLocked && !current.shellOnly ? `${tunelyThemes.getTheme(settings.theme).name} uses its own accent (${current.accentName}).`
    : fromArt ? "Now showing the accent from the cover art." : "";
  for (const a of tunelyThemes.ACCENTS) {
    // an accent the active preset would not show (an orange-leaning one on glass becomes Sea Glass) is not offered
    const shown = tunelyThemes.effectiveAccent(settings.theme, a.id);
    if (a.id !== tunelyThemes.DEFAULT_ACCENT && a.id !== settings.accent && !current.accentLocked && shown.toLowerCase() === tunelyThemes.effectiveAccent(settings.theme, tunelyThemes.DEFAULT_ACCENT).toLowerCase()) continue;
    const b = document.createElement("button");
    b.className = "accentdot" + (a.id === settings.accent ? " active" : "");
    b.disabled = current.accentLocked && !current.shellOnly;
    b.title = a.name;
    b.setAttribute("aria-label", "Accent " + a.name);
    b.style.background = current.accentLocked ? a.value : shown;
    b.addEventListener("click", () => applyAccentById(a.id));
    accents.appendChild(b);
  }
  // rows that belong to one look only (the scanline switch of the TTY presets)
  for (const row of document.querySelectorAll(".interface [data-look-only]")) row.hidden = current.shellOnly || row.dataset.lookOnly !== current.look;
}

// PREFERENCES: one summary sentence per setting; the rest of its description goes behind a "Details" disclosure
// (core/pref-summary.js decides where the summary ends). Nodes are moved, never rebuilt from text, so links, <kbd>
// and the live status spans inside a description keep working.
function foldDescriptions() {
  const summary = tunelyRequire("../core/pref-summary");
  for (const desc of document.querySelectorAll(".interface .mainbar .settingitem .description")) {
    if (desc.id || desc.querySelector("details")) continue; // live status lines are shown whole
    const { at } = summary.splitSummary(desc.textContent);
    if (at === -1) continue;
    const walker = document.createTreeWalker(desc, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const where = summary.locate(nodes.map((n) => n.data), at);
    if (!where) continue;
    const range = document.createRange();
    range.setStart(nodes[where.chunk], where.offset);
    range.setEndAfter(desc.lastChild);
    const more = document.createElement("details");
    more.className = "prefmore";
    const label = document.createElement("summary");
    label.textContent = "Details";
    const rest = document.createElement("div");
    rest.appendChild(range.extractContents());
    more.append(label, rest);
    desc.appendChild(more);
  }
}
foldDescriptions();
renderThemeGrid();
applyShellTheme();

// LISTENING STATS PANEL
function renderStats() {
  const el = document.getElementById("statsbody");
  if (!el) return;
  const sm = tunelyStats.summary(stats, Date.now());
  const { formatDuration } = tunelyRequire("../core/time");
  el.replaceChildren();
  const cards = document.createElement("div");
  cards.className = "statcards";
  for (const [label, value] of [
    ["Today", formatDuration(sm.todaySeconds)],
    ["Last 7 days", formatDuration(sm.weekSeconds)],
    ["All time", formatDuration(sm.totalSeconds)],
    ["Day streak", String(sm.streakDays)],
    ["Plays (30s+)", String(sm.totalPlays)],
    ["Peak hour", sm.peakHour === null ? "-" : `${String(sm.peakHour).padStart(2, "0")}:00`],
  ]) {
    const c = document.createElement("div");
    c.className = "statcard";
    const v = document.createElement("b"); v.textContent = value;
    const l = document.createElement("span"); l.textContent = label;
    c.append(v, l);
    cards.appendChild(c);
  }
  el.appendChild(cards);
  const lists = document.createElement("div");
  lists.className = "statlists";
  const list = (title, rows) => {
    const box = document.createElement("div");
    const h = document.createElement("h5"); h.textContent = title; box.appendChild(h);
    if (!rows.length) { const p = document.createElement("p"); p.textContent = "Nothing yet - play something."; box.appendChild(p); }
    rows.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = "statrow";
      const n = document.createElement("span"); n.textContent = `${i + 1}. ${r.label}`;
      const t = document.createElement("em"); t.textContent = formatDuration(r.seconds);
      row.append(n, t);
      box.appendChild(row);
    });
    lists.appendChild(box);
  };
  list("Top artists", sm.topArtists.map((a) => ({ label: a.name, seconds: a.seconds })));
  list("Top tracks", sm.topTracks.map((t) => ({ label: `${t.title}${t.artist ? " - " + t.artist : ""}`, seconds: t.seconds })));
  el.appendChild(lists);
  const note = document.getElementById("statsnote");
  if (note) note.textContent = settings.statsenabled ? "Stored only on this computer." : "Stats are off - nothing is being recorded.";
}
function clearStats() {
  if (!confirm("Delete all listening stats on this computer?")) return;
  stats = tunelyStats.createStats();
  saveStats();
  renderStats();
}
renderStats();
setInterval(() => { if (!interfaceel.classList.contains("fadeui")) renderStats(); }, 5000);

function toggleMiniPlayer() {
  tunelyApi.toggleMini();
}

// HANDLE CUSTOM CSS AND JS SAVE BUTTON
function applyCustomCSS() {
  var customcss = customcsseditor.getValue();
  changeSettings("customcss", customcss);
  webview.reload();
}

function applyCustomJS() {
  var customjs = customjseditor.getValue();
  // New code is about to run with the signed-in session on every page: ask once, in plain words. Not asked when
  // nothing changed, when the box is cleared, or for our own untouched placeholder (comments only).
  var changed = customjs !== settings.customjs && customjs !== CUSTOM_JS_PLACEHOLDER;
  if (changed && customjs.trim() !== "" && !confirm(CUSTOM_CODE_WARNING + "\n\nSave this Custom JS?")) return;
  changeSettings("customjs", customjs);
  webview.reload();
}

function resetSettings() {
  // one click used to wipe every setting AND the listening stats with no way back
  if (!confirm("Reset all BetterMusicMac settings and delete your listening stats on this computer?")) return;
  localStorage.clear();
  location.reload();
}

// ---- Declarative click actions ----
// index.html carries no inline handlers (CSP: script-src 'self'). Elements name a global function in
// data-click; only plain functions declared by the scripts above can be reached this way.
function openScSettings() { webview.loadURL("https://soundcloud.com/settings"); }
function openGuestDevtools() { webview.openDevTools(); }
const CLICK_ACTIONS = ["applyCustomCSS", "applyCustomJS", "backwardwv", "clearStats", "closesettings", "copywv", "cururl", "forwardwv", "gotourl", "gotourlcls", "gotourlenter", "lyricshowcasecls", "openDlPanel", "openGuestDevtools", "openScSettings", "opensettings", "reloadwv", "resetSettings", "retryload", "revealDownload", "saveLastFmCredentials", "scdownloaderbtnreq", "scrollbtntgl", "signoutwv", "songshowcasecls"];
document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target.closest("[data-click]") : null;
  if (!el) return;
  const name = el.getAttribute("data-click");
  if (!CLICK_ACTIONS.includes(name)) return; // never dispatch to arbitrary globals
  const fn = window[name];
  if (typeof fn === "function") fn.call(el, e);
});
window.addEventListener("load", () => mainWindowload());

// A file dragged onto the window must never navigate it (Chromium's default); nothing here accepts drops.
for (const ev of ["dragover", "drop"]) document.addEventListener(ev, (e) => e.preventDefault());
