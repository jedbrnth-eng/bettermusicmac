// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Command palette (Cmd+K). The matching lives in core/palette.js (tested); this owns the registry of
// shell actions and the little overlay. Keyboard-first, no network, no page access beyond the webview.

let cmdBarEl = null;
let cmdInputEl = null;
let cmdListEl = null;
let cmdActive = 0;
let cmdResults = [];

function cmdRegistry() {
  const actions = [
    { id: "dl-panel", label: "Open Downloads panel", keywords: "downloads queue library", run: () => openDlPanel() },
    { id: "dl-current", label: "Queue current page", keywords: "download save track set", run: () => dlQueueCurrent() },
    { id: "dl-watch", label: "Watch this page for new uploads", keywords: "watch subscribe artist playlist", run: () => dlWatchCurrent() },
    { id: "dl-folder", label: "Open downloads folder", keywords: "folder finder files", run: () => dlOpenFolder() },
    { id: "dl-csv", label: "Export library as CSV", keywords: "csv export spreadsheet", run: () => dlExportCsv() },
    { id: "dl-sleep-15", label: "Sleep timer: 15 minutes", keywords: "sleep timer podcast", run: () => dlSleep(15) },
    { id: "dl-sleep-30", label: "Sleep timer: 30 minutes", keywords: "sleep timer podcast", run: () => dlSleep(30) },
    { id: "dl-sleep-60", label: "Sleep timer: 60 minutes", keywords: "sleep timer podcast", run: () => dlSleep(60) },
    { id: "dl-sleep-off", label: "Sleep timer: off", keywords: "sleep timer cancel", run: () => dlSleep(0) },
    { id: "settings", label: "Open settings", keywords: "preferences options", run: () => opensettings() },
    { id: "settings-preferences", label: "Settings: Preferences", keywords: "preferences general", run: () => gotoSection("preferences") },
    { id: "settings-themes", label: "Settings: Themes", keywords: "theme appearance colour", run: () => gotoSection("themes") },
    { id: "settings-stats", label: "Settings: Listening stats", keywords: "stats listening time", run: () => gotoSection("stats") },
    { id: "settings-shortcuts", label: "Settings: Shortcuts", keywords: "shortcuts keys", run: () => gotoSection("shortcuts") },
    { id: "cycle-theme", label: "Cycle to the next theme", keywords: "theme switch", run: () => applyThemeById(tunelyThemes.cycleTheme(settings.theme, 1)) },
    { id: "goto", label: "Go to a SoundCloud URL", keywords: "url navigate open", run: () => gotourl() },
    { id: "reload", label: "Reload the SoundCloud page", keywords: "reload refresh", run: () => webview.reload() },
    { id: "back", label: "Back", keywords: "navigate history", run: () => webview.goBack() },
    { id: "forward", label: "Forward", keywords: "navigate history", run: () => webview.goForward() },
    { id: "sc-settings", label: "Open SoundCloud settings", keywords: "account soundcloud", run: () => openScSettings() },
    { id: "guest-devtools", label: "Open SoundCloud devtools", keywords: "devtools debug console", run: () => openGuestDevtools() },
    { id: "mini", label: "Open the mini-player", keywords: "mini player window", run: () => tunelyApi.toggleMini && tunelyApi.toggleMini() },
    { id: "rave", label: "Rave mode (visualizer)", keywords: "rave visualizer visuals milkdrop party fullscreen", run: () => raveToggle() },
    { id: "ravewin", label: "Rave window (pop-out for OBS)", keywords: "rave window pop out popout obs stream capture visuals", run: () => ravePopToggle(false) },
  ];
  // installed: open it; not installed: its download page (app/lib/js/rave.js asks the main process)
  if (typeof raveLiveKnown !== "undefined") {
    const live = raveLiveKnown === true;
    actions.push({ id: "ravelive", label: live ? "Open in RAVE LIVE" : "Get RAVE LIVE (download page)", keywords: "rave live visualizer app download", run: () => raveOpenRaveLive() });
  }
  for (const t of tunelyThemes.THEMES || []) {
    actions.push({ id: "theme-" + t.id, label: "Theme: " + t.name, keywords: "theme " + t.id, run: () => applyThemeById(t.id) });
  }
  // Lyrics commands (app/lib/js/lyrics.js): toggle, text size, timing offset, copy
  if (typeof window.tunelyLyricsCommands === "function") { try { actions.push(...window.tunelyLyricsCommands()); } catch (_) { /* missing */ } }
  if (typeof window.tunelyChaptersCommands === "function") { try { actions.push(...window.tunelyChaptersCommands()); } catch (_) { /* missing */ } }
  if (typeof window.tunelyCommentBubblesCommands === "function") { try { actions.push(...window.tunelyCommentBubblesCommands()); } catch (_) { /* missing */ } }
  if (typeof window.tunelyAfterpartyCommands === "function") { try { actions.push(...window.tunelyAfterpartyCommands()); } catch (_) { /* missing */ } }
  if (typeof window.tunelyVibeCommands === "function") { try { actions.push(...window.tunelyVibeCommands()); } catch (_) { /* missing */ } }
  if (typeof window.tunelyBpmHudCommands === "function") { try { actions.push(...window.tunelyBpmHudCommands()); } catch (_) { /* missing */ } }
  // BetterMusicMac Cleaner commands (app/lib/js/cleaner-panel.js)
  if (typeof window.tunelyCleanerCommands === "function") { try { actions.push(...window.tunelyCleanerCommands()); } catch (_) { /* panel missing */ } }
  return actions;
}

function gotoSection(section) {
  opensettings();
  const target = document.getElementById(section);
  if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
}

function cmdBuild() {
  if (cmdBarEl) return cmdBarEl;
  const wrap = document.createElement("div");
  wrap.id = "cmdbar";
  wrap.className = "dlhide";
  const box = document.createElement("div");
  box.className = "cmdbox";
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "Type a command\u2026";
  input.setAttribute("autocomplete", "off");
  const list = document.createElement("ul");
  box.appendChild(input);
  box.appendChild(list);
  // key hints: what the three keys do, for people who have not used a command palette before
  const foot = document.createElement("div");
  foot.className = "cmdfoot";
  foot.setAttribute("aria-hidden", "true");
  for (const [keys, what] of [["\u2191\u2193", "move"], ["\u21b5", "run"], ["esc", "close"]]) {
    const hint = document.createElement("span");
    const key = document.createElement("kbd");
    key.textContent = keys;
    hint.append(key, " " + what);
    foot.appendChild(hint);
  }
  box.appendChild(foot);
  wrap.appendChild(box);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) cmdClose(); });
  input.addEventListener("input", () => cmdRender(0));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); cmdClose(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); cmdRender(cmdActive + 1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); cmdRender(cmdActive - 1); return; }
    if (e.key === "Enter") {
      e.preventDefault();
      const pick = cmdResults[cmdActive];
      if (pick) cmdRun(pick);
    }
  });
  document.body.appendChild(wrap);
  cmdBarEl = wrap;
  cmdInputEl = input;
  cmdListEl = list;
  return wrap;
}

function cmdRender(index) {
  const filter = tunelyRequire("../core/palette").filter;
  cmdResults = filter(cmdRegistry(), cmdInputEl.value);
  cmdActive = cmdResults.length ? Math.max(0, Math.min(cmdResults.length - 1, index)) : 0;
  cmdListEl.textContent = "";
  if (!cmdResults.length) {
    const li = document.createElement("li");
    li.textContent = "No matching command";
    cmdListEl.appendChild(li);
    return;
  }
  cmdResults.forEach((a, i) => {
    const li = document.createElement("li");
    if (i === cmdActive) li.classList.add("cmdactive");
    li.textContent = a.label;
    li.addEventListener("mouseenter", () => { cmdActive = i; cmdHighlight(); });
    li.addEventListener("click", (e) => { e.preventDefault(); cmdRun(a); });
    cmdListEl.appendChild(li);
  });
}

function cmdHighlight() {
  const items = cmdListEl.querySelectorAll("li");
  items.forEach((li, i) => li.classList.toggle("cmdactive", i === cmdActive));
}

function cmdOpen() {
  cmdBuild().classList.remove("dlhide");
  cmdInputEl.value = "";
  cmdRender(0);
  cmdInputEl.focus();
}

function cmdClose() {
  if (cmdBarEl) cmdBarEl.classList.add("dlhide");
}

function cmdRun(action) {
  cmdClose();
  try { action.run(); } catch (err) { console.warn("[palette] " + action.id + " failed: " + (err && err.message ? err.message : err)); }
}

// Cmd/Ctrl+K. The app menu's "Command Palette" item (accelerator CmdOrCtrl+K) is the main path: it works while the
// SoundCloud webview has focus, which the document listener below never sees. The listener stays as a fallback
// (menu bar hidden / accelerator not delivered). One key press can reach both, so toggles within a short window
// collapse into one instead of opening and immediately closing again.
const CMD_TOGGLE_DEDUPE_MS = 250;
let cmdLastToggle = 0;
function cmdToggle() {
  const now = Date.now();
  if (now - cmdLastToggle < CMD_TOGGLE_DEDUPE_MS) return;
  cmdLastToggle = now;
  if (cmdBarEl && !cmdBarEl.classList.contains("dlhide")) cmdClose(); else cmdOpen();
}

document.addEventListener("keydown", (e) => {
  // Not on Cmd+Shift+K so it never fights the page's shortcuts.
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === "k" || e.key === "K")) {
    e.preventDefault();
    cmdToggle();
  }
});
tunelyApi.on("appReqPalette", () => cmdToggle());
