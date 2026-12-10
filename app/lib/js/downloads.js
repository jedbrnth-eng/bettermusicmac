// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Shell-side Downloads panel: queue, watch folders, offline library, sleep timer and CSV export.
// Lives in the sandboxed shell window, so no Node: every privileged action goes through tunelyApi
// (src/shell/preload.js -> ipc handlers in main.js). All rendering is DOM nodes + textContent; nothing
// from main or the page is ever written as HTML.

const DL_POLL_MS = 2500;

let dlPanelEl = null;
let dlJobsEl = null;
let dlWatchesEl = null;
let dlLibEl = null;
let dlStatsEl = null;
let dlSleepEl = null;
let dlLibSearchEl = null;
let dlLibCache = [];
let dlPollTimer = null;
let dlRefreshQueued = false;
let dlListInFlight = null;   // the one dl:list round trip allowed at a time
let dlListAgain = false;     // a refresh was asked for while one was in flight: run once more after it
let dlListSeq = 0, dlListApplied = 0;
const dlRows = new Map();    // job id -> { row, key, title, meta, fill, state }
let dlEmptyEl = null;
let dlSleepDeadline = 0;     // local wall-clock deadline of the sleep timer (0 = off), from main's remainingMs
let dlSleepTick = null;

// ---- helpers ------------------------------------------------------------------------------------

function dlEl(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
}

function dlBtn(label, onClick, cls) {
  const b = dlEl("button", cls || "", label);
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    try { onClick(); } catch (err) { dlToast("Action failed: " + (err && err.message ? err.message : err)); }
  });
  return b;
}

let dlToastTimer = null;
// action (optional): { label, run } adds one button to the toast, e.g. "Show" for a file we already have
function dlToast(text, action) {
  let box = document.getElementById("dltoast");
  if (!box) {
    box = dlEl("div");
    box.id = "dltoast";
    document.body.appendChild(box);
  }
  box.textContent = String(text).slice(0, 240);
  if (action && action.label && typeof action.run === "function") {
    const b = dlEl("button", "dltoastbtn", action.label);
    b.addEventListener("click", (e) => { e.preventDefault(); box.classList.remove("dlshow"); try { action.run(); } catch (_) { /* toast action is best effort */ } });
    box.appendChild(b);
  }
  box.classList.add("dlshow");
  if (dlToastTimer) clearTimeout(dlToastTimer);
  dlToastTimer = setTimeout(() => box.classList.remove("dlshow"), action ? 5000 : 2600);
}
// [dl-1101] "already downloaded" answers carry the file name: offer to show it instead of downloading twice
const dlShowKnown = (url) => ({ label: tunelyApi.platform === "darwin" ? "Show in Finder" : "Show", run: () => tunelyApi.dlRevealKnown(url) });

// app.js calls this with the dl:add result when the SoundCloud page asked to queue a URL (bus DlAdd).
// A "Download set" click sends one DlAdd per track; count the burst instead of flashing each URL.
// Only real successes (ok + at least one job) count as queued; refusals say why.
let dlFlashOk = 0, dlFlashFail = 0, dlFlashReason = "", dlFlashTimer = null;
const dlQueuedSomething = (r) => !!(r && r.ok && Array.isArray(r.jobs) && r.jobs.length > 0);
window.__tunelyPanelFlash = function (url, r) {
  if (dlQueuedSomething(r)) dlFlashOk += r.jobs.length;
  else { dlFlashFail += 1; dlFlashReason = String((r && r.error) || "rejected"); }
  if (dlFlashTimer) clearTimeout(dlFlashTimer);
  dlFlashTimer = setTimeout(() => { dlFlashOk = 0; dlFlashFail = 0; dlFlashReason = ""; }, 1500);
  let text;
  if (dlFlashOk > 0) {
    text = dlFlashOk > 1 || dlFlashFail ? "Queued " + dlFlashOk + " track" + (dlFlashOk === 1 ? "" : "s") : "Queued " + String(url);
    if (dlFlashFail) text += " \u00B7 " + dlFlashFail + " skipped (" + dlFlashReason + ")";
  } else {
    text = dlFlashFail > 1 ? "Could not queue " + dlFlashFail + " tracks: " + dlFlashReason : (r && r.duplicate ? "Already downloaded: " + r.name : "Could not queue: " + dlFlashReason);
  }
  dlToast(text, dlFlashOk === 0 && dlFlashFail === 1 && r && r.duplicate ? dlShowKnown(url) : null);
  if (dlFlashOk > 0) dlScheduleRefresh();
};

const stateLabel = { queued: "queued", downloading: "downloading", done: "done", failed: "failed" };
const bytesToMb = (n) => (Number(n) / 1048576).toFixed(1) + " MB";
const short = (u, n) => { const s = String(u || ""); return s.length > n ? s.slice(0, n - 1) + "\u2026" : s; };

// ---- panel construction -------------------------------------------------------------------------
// Built once, lazily: the SoundCloud-first launch must not pay for it.

function dlBuildPanel() {
  if (dlPanelEl) return dlPanelEl;
  const p = dlEl("div", "dlhide");
  p.id = "dlpanel";

  const head = dlEl("div", "dlhead");
  head.appendChild(dlEl("h3", "", "Downloads"));
  dlStatsEl = dlEl("span", "dlnote", "");
  head.appendChild(dlStatsEl);
  head.appendChild(dlEl("div", "dlspacer"));
  head.appendChild(dlBtn("Close", closeDlPanel, ""));

  const toolbar = dlEl("div", "dltoolbar");
  toolbar.appendChild(dlBtn("Queue current page", dlQueueCurrent, "dlprimary"));
  toolbar.appendChild(dlBtn("Download what's playing", dlQueuePlaying));
  toolbar.appendChild(dlBtn("Pause all", dlPauseToggle));
  toolbar.appendChild(dlBtn("Open folder", dlOpenFolder));
  toolbar.appendChild(dlBtn("Refresh", dlPanelRefresh));
  toolbar.appendChild(dlBtn("Export library CSV", dlExportCsv));
  head.appendChild(toolbar);

  const sleepbar = dlEl("div", "dltoolbar");
  dlSleepEl = dlEl("span", "dlnote", "Sleep timer: off");
  sleepbar.appendChild(dlSleepEl);
  sleepbar.appendChild(dlBtn("15m", () => dlSleep(15)));
  sleepbar.appendChild(dlBtn("30m", () => dlSleep(30)));
  sleepbar.appendChild(dlBtn("60m", () => dlSleep(60)));
  sleepbar.appendChild(dlBtn("Off", () => dlSleep(0)));
  p.appendChild(head);
  p.appendChild(sleepbar);

  const body = dlEl("div", "dlbody");
  body.appendChild(dlBuildSettings());
  body.appendChild(dlEl("h4", "", "Queue"));
  dlJobsEl = dlEl("div", "");
  dlJobsEl.id = "dljobs";
  body.appendChild(dlJobsEl);

  body.appendChild(dlEl("h4", "", "Watch folders"));
  dlWatchesEl = dlEl("div", "");
  dlWatchesEl.id = "dlwatches";
  body.appendChild(dlWatchesEl);

  body.appendChild(dlEl("h4", "", "Offline library"));
  dlLibSearchEl = dlEl("input", "dlsearch");
  dlLibSearchEl.type = "search";
  dlLibSearchEl.placeholder = "Filter by title, artist or album";
  dlLibSearchEl.addEventListener("input", () => dlRenderLibrary());
  body.appendChild(dlLibSearchEl);
  dlLibEl = dlEl("div", "");
  dlLibEl.id = "dllib";
  body.appendChild(dlLibEl);

  p.appendChild(body);
  document.body.appendChild(p);
  dlPanelEl = p;
  return p;
}

// ---- rendering ----------------------------------------------------------------------------------

// Rows are keyed by job id and updated in place (bar width, state, meta): the 400 ms event-driven refresh must
// not tear down a button the user is pressing. A row is rebuilt only when its set of buttons changes.
function dlJobMeta(j) {
  if (j.state === "failed" && j.error) return String(j.error).slice(0, 200);
  const parts = [];
  if (j.note) parts.push(j.note);
  else if (j.file) parts.push(String(j.file).split("/").pop());
  else parts.push(j.kind + " \u00B7 " + (j.state === "downloading" ? "downloading" : j.attempts ? "attempt " + j.attempts : "queued"));
  if (j.quality) parts.push(j.quality);
  return parts.join(" \u00B7 ");
}

function dlJobKey(j) {
  // what decides the row's buttons/bar; the rest is updated in place
  const bar = j.state === "downloading" || j.state === "queued";
  return [bar ? 1 : 0, j.state === "done" && j.file ? 1 : 0, j.state === "failed" || j.state === "done" ? 1 : 0, j.state === "downloading" ? 0 : 1].join("");
}

function dlRemoveJob(id) {
  return Promise.resolve(tunelyApi.dlRemove(id)).then((r) => {
    if (r && r.ok === false) dlToast("Could not remove: " + (r.error || "it is no longer in the queue"));
    return dlPanelRefresh();
  });
}

function dlBuildJobRow(j) {
  const id = j.id;
  const row = dlEl("div", "dlrow");
  row.dataset.jobId = String(id);
  const main = dlEl("div", "dlmain");
  const title = dlEl("div", "dltitle", "");
  const meta = dlEl("div", "dlmeta", "");
  main.appendChild(title);
  main.appendChild(meta);
  let fill = null;
  if (j.state === "downloading" || j.state === "queued") {
    const bar = dlEl("div", "dlbar");
    fill = dlEl("div");
    bar.appendChild(fill);
    main.appendChild(bar);
  }
  row.appendChild(main);
  const state = dlEl("span", "dlstate", "");
  row.appendChild(state);
  if (j.state === "done" && j.file) {
    row.appendChild(dlBtn("Play", () => Promise.resolve(tunelyApi.dlPlay(id)).then((r) => { if (r && r.ok === false) dlToast("Could not open: " + (r.error || "file not found")); })));
    row.appendChild(dlBtn(tunelyApi.platform === "darwin" ? "Show in Finder" : "Show", () => Promise.resolve(tunelyApi.dlOpen(id)).then((r) => { if (r && r.ok === false) dlToast("File not found: it was moved or deleted"); })));
  }
  // a Go+ preview-only track will never become downloadable by retrying
  if ((j.state === "failed" && !/Go\+ track/.test(String(j.error || ""))) || j.state === "done") {
    row.appendChild(dlBtn("Retry", () => tunelyApi.dlRetry(id).then(dlPanelRefresh)));
  }
  // the engine refuses to remove a job mid-download, so no dead button there
  // the engine can kill a running yt-dlp job, so a downloading row offers Cancel (same IPC);
  // a built-in fallback download refuses and dlRemoveJob toasts the reason
  row.appendChild(j.state === "downloading"
    ? dlBtn("Cancel", () => dlRemoveJob(id), "dldanger")
    : dlBtn("Remove", () => dlRemoveJob(id), "dldanger"));
  return { row, key: dlJobKey(j), title, meta, fill, state };
}

function dlUpdateJobRow(rec, j) {
  const t = j.title ? String(j.title).slice(0, 160) : cleanUrl(j.url);
  if (rec.title.textContent !== t) rec.title.textContent = t;
  const m = dlJobMeta(j);
  if (rec.meta.textContent !== m) rec.meta.textContent = m;
  if (rec.fill) {
    const w = Math.max(0, Math.min(100, Number(j.pct) || 0)) + "%";
    if (rec.fill.style.width !== w) rec.fill.style.width = w;
  }
  const cls = "dlstate " + (j.state || "");
  if (rec.state.className !== cls) rec.state.className = cls;
  const label = stateLabel[j.state] || j.state || "";
  if (rec.state.textContent !== label) rec.state.textContent = label;
}

function dlRenderJobs(jobs) {
  if (!dlJobsEl) return;
  const list = Array.isArray(jobs) ? jobs.filter((j) => j && j.id != null) : [];
  const seen = new Set();
  let prev = null;
  for (const j of list) {
    seen.add(j.id);
    let rec = dlRows.get(j.id);
    if (rec && rec.key !== dlJobKey(j)) { rec.row.remove(); rec = null; }
    if (!rec) { rec = dlBuildJobRow(j); dlRows.set(j.id, rec); }
    dlUpdateJobRow(rec, j);
    // keep DOM order = job order, moving a node only when it is out of place
    const want = prev ? prev.nextSibling : dlJobsEl.firstChild;
    if (want !== rec.row) dlJobsEl.insertBefore(rec.row, want);
    prev = rec.row;
  }
  for (const [id, rec] of dlRows) if (!seen.has(id)) { rec.row.remove(); dlRows.delete(id); }
  if (!list.length) {
    if (!dlEmptyEl) dlEmptyEl = dlEl("div", "dlnote", "Nothing queued yet.");
    if (dlEmptyEl.parentNode !== dlJobsEl) dlJobsEl.appendChild(dlEmptyEl);
  } else if (dlEmptyEl && dlEmptyEl.parentNode) dlEmptyEl.remove();
}

function cleanUrl(u) {
  const s = String(u || "");
  return s.replace(/^https:\/\/soundcloud\.com\//, "").slice(0, 120);
}

function dlRenderWatches(watches) {
  dlWatchesEl.textContent = "";
  if (!watches.length) {
    dlWatchesEl.appendChild(dlEl("div", "dlnote", "No watch folders. Open an artist or playlist page and pick \u25C9 Watch."));
    return;
  }
  for (const w of watches) {
    const row = dlEl("div", "dlrow");
    const main = dlEl("div", "dlmain");
    main.appendChild(dlEl("div", "dltitle", cleanUrl(w.url)));
    main.appendChild(dlEl("div", "dlmeta", (w.kind || "page") + (w.bootstrapped ? " \u00B7 tracking new uploads" : " \u00B7 first scan pending")));
    row.appendChild(main);
    row.appendChild(dlBtn("Stop", () => tunelyApi.dlWatchRemove(w.url).then(dlPanelRefresh), "dldanger"));
    dlWatchesEl.appendChild(row);
  }
}

function dlRenderLibrary() {
  if (!dlLibEl) return;
  const q = dlLibSearchEl ? dlLibSearchEl.value.trim().toLowerCase() : "";
  const rows = q
    ? dlLibCache.filter((e) => (e.title + " " + e.artist + " " + e.album).toLowerCase().includes(q))
    : dlLibCache;
  dlLibEl.textContent = "";
  if (!rows.length) {
    dlLibEl.appendChild(dlEl("div", "dlnote", dlLibCache.length ? "Nothing matches that filter." : "No files in the downloads folder yet."));
    return;
  }
  for (const e of rows.slice(0, 400)) {
    const row = dlEl("div", "dlrow");
    const main = dlEl("div", "dlmain");
    main.appendChild(dlEl("div", "dltitle", e.title || e.file));
    const when = e.mtimeMs ? new Date(e.mtimeMs).toISOString().slice(0, 10) : "";
    main.appendChild(dlEl("div", "dlmeta", [e.artist, e.album, bytesToMb(e.size), when].filter(Boolean).join(" \u00B7 ")));
    row.appendChild(main);
    dlLibEl.appendChild(row);
  }
}

// main is the source of truth (sleep:status get + push); between updates the label counts down locally.
function dlRenderSleep(status) {
  const s = status && typeof status === "object" ? status : { running: false, remainingMs: 0 };
  dlSleepDeadline = s.running ? Date.now() + Math.max(0, Number(s.remainingMs) || 0) : 0;
  dlPaintSleep();
  dlSyncSleepTick();
}

function dlPaintSleep() {
  if (!dlSleepEl) return;
  if (!dlSleepDeadline) { dlSleepEl.textContent = "Sleep timer: off"; return; }
  const secs = Math.max(0, Math.ceil((dlSleepDeadline - Date.now()) / 1000));
  const m = Math.floor(secs / 60), sec = secs % 60;
  dlSleepEl.textContent = "Sleep timer: " + m + ":" + (sec < 10 ? "0" : "") + sec + " left";
}

// one 1 s tick, only while the panel is open and a timer is running
function dlSyncSleepTick() {
  const want = !!dlSleepDeadline && !!dlPanelEl && !dlPanelEl.classList.contains("dlhide");
  if (want && !dlSleepTick) dlSleepTick = setInterval(dlPaintSleep, 1000);
  else if (!want && dlSleepTick) { clearInterval(dlSleepTick); dlSleepTick = null; }
}

function dlFetchSleep() {
  return Promise.resolve(tunelyApi.sleepStatus()).then(dlRenderSleep).catch(() => {});
}

// ---- data flow ----------------------------------------------------------------------------------
// One poll of dl:list while the panel is open; events only re-render, so a burst of progress lines
// cannot outpace the IPC.

// At most one dl:list in flight: overlapping asks coalesce into a single follow-up, and a response older than
// the last one rendered is dropped, so the queue can never render out of order.
function dlPanelRefresh() {
  if (!dlPanelEl || dlPanelEl.classList.contains("dlhide")) return Promise.resolve();
  if (dlListInFlight) { dlListAgain = true; return dlListInFlight; }
  const seq = ++dlListSeq;
  dlFetchSleep();
  dlListInFlight = Promise.resolve(tunelyApi.dlList()).then((r) => {
    if (seq < dlListApplied || !dlPanelEl || dlPanelEl.classList.contains("dlhide")) return;
    dlListApplied = seq;
    const jobs = (r && r.jobs) || [];
    const stats = (r && r.stats) || {};
    dlRenderJobs(jobs);
    dlRenderWatches((r && r.watches) || []);
    dlStatsEl.textContent = stats.paused
      ? "paused \u00B7 " + (stats.queued || 0) + " queued"
      : (stats.active ? "downloading \u00B7 " : "") + (stats.queued || 0) + " queued \u00B7 " + (stats.done || 0) + " done" + (stats.failed ? " \u00B7 " + stats.failed + " failed" : "");
  }).catch((err) => { dlToast("Could not read the queue: " + (err && err.message ? err.message : err)); })
    .then(() => {
      dlListInFlight = null;
      if (dlListAgain) { dlListAgain = false; dlPanelRefresh(); }
    });
  return dlListInFlight;
}

function dlScheduleRefresh() {
  if (dlRefreshQueued) return;
  dlRefreshQueued = true;
  setTimeout(() => { dlRefreshQueued = false; dlPanelRefresh(); }, 400);
}

function dlLoadLibrary() {
  return Promise.resolve(tunelyApi.libraryRefresh()).then((r) => {
    dlLibCache = (r && r.entries) || [];
    dlRenderLibrary();
    dlToast(dlLibCache.length + " file" + (dlLibCache.length === 1 ? "" : "s") + " in the library");
  }).catch((err) => dlToast("Library scan failed: " + (err && err.message ? err.message : err)));
}

// ---- actions (also reachable from the menu, the palette and the page) ---------------------------

function openDlPanel() {
  dlBuildPanel().classList.remove("dlhide");
  if (document.getElementById("rclickmenu")) document.getElementById("rclickmenu").classList.add("fademctx");
  dlPanelRefresh(); // also re-reads the sleep timer (it may have been set from the menu while closed)
  Promise.resolve(tunelyApi.dlPrefs()).then(dlRenderPrefs).catch(() => {});
  dlLoadLibrary();
  dlSyncSleepTick();
  if (dlPollTimer) clearInterval(dlPollTimer);
  dlPollTimer = setInterval(dlPanelRefresh, DL_POLL_MS);
}

function closeDlPanel() {
  if (!dlPanelEl) return;
  dlPanelEl.classList.add("dlhide");
  if (dlPollTimer) { clearInterval(dlPollTimer); dlPollTimer = null; }
  dlSyncSleepTick();
}

function dlQueueCurrent() {
  const url = webview.getURL();
  if (!/^https:\/\/soundcloud\.com\//.test(url)) { dlToast("Open a SoundCloud page first"); return; }
  dlQueueUrl(url);
}

function dlQueueUrl(url, what) {
  return Promise.resolve(tunelyApi.dlAdd(url)).then((r) => {
    if (dlQueuedSomething(r)) dlToast("Queued " + (what || cleanUrl(url)));
    else if (r && r.duplicate) dlToast("Already downloaded: " + r.name, dlShowKnown(url));
    else dlToast("Could not queue: " + ((r && r.error) || "nothing was queued"));
    dlPanelRefresh();
  }).catch((err) => dlToast("Could not queue: " + (err && err.message ? err.message : err)));
}

// [dl-1101] Download What's Playing: the player bar's track (bus CurSongUrl), wherever the view is.
function dlQueuePlaying() {
  const info = typeof cursonginfo === "object" && cursonginfo ? cursonginfo : {};
  const url = String(info.songurl || "").split(/[?#]/)[0];
  if (!/^https:\/\/soundcloud\.com\/[^/]+\/[^/]+$/.test(url)) { dlToast("Nothing is playing yet: start a track first"); return; }
  const title = [info.songtitle, info.songartist].filter(Boolean).join(" \u2014 ");
  dlQueueUrl(url, title ? "\u201c" + String(title).slice(0, 80) + "\u201d" : null);
}

// ---- [dl-1101] settings: folder + file names ----------------------------------------------------
let dlSetEls = null;
function dlBuildSettings() {
  const wrap = dlEl("div", "dlsettings");
  wrap.appendChild(dlEl("h4", "", "Save to"));
  const folderRow = dlEl("div", "dlrow");
  const fmain = dlEl("div", "dlmain");
  const dirEl = dlEl("div", "dltitle", "\u2026");
  const dirNote = dlEl("div", "dlmeta", "");
  fmain.appendChild(dirEl);
  fmain.appendChild(dirNote);
  folderRow.appendChild(fmain);
  folderRow.appendChild(dlBtn("Change\u2026", () => dlPrefsCall(tunelyApi.dlChooseFolder(), "Download folder changed")));
  folderRow.appendChild(dlBtn("Music/Tunely", () => dlPrefsCall(tunelyApi.dlFolderPreset("music"), "Downloads now go to Music/Tunely")));
  folderRow.appendChild(dlBtn("Default", () => dlPrefsCall(tunelyApi.dlFolderPreset("default"), "Downloads go to the default folder")));
  wrap.appendChild(folderRow);

  const nameRow = dlEl("div", "dlrow");
  const nmain = dlEl("div", "dlmain");
  const tpl = dlEl("input", "dlsearch");
  tpl.type = "text";
  tpl.spellcheck = false;
  tpl.maxLength = 200;
  tpl.setAttribute("aria-label", "File name template");
  tpl.placeholder = "{artist} - {title}";
  const example = dlEl("div", "dlmeta", "");
  nmain.appendChild(tpl);
  nmain.appendChild(example);
  nameRow.appendChild(nmain);
  const save = () => dlPrefsCall(tunelyApi.dlPrefsSet({ template: tpl.value }), "File names saved");
  tpl.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
  nameRow.appendChild(dlBtn("Save names", save));
  wrap.appendChild(nameRow);
  wrap.appendChild(dlEl("div", "dlnote", "Fields: {artist} {title} {album} {track} {year} {id} {uploader}. Use / for a folder, e.g. {artist}/{title}."));

  const setRow = dlEl("label", "dlnote dlcheck");
  const setBox = dlEl("input");
  setBox.type = "checkbox";
  setBox.addEventListener("change", () => dlPrefsCall(tunelyApi.dlPrefsSet({ setFolders: setBox.checked }), setBox.checked ? "Sets get their own folder" : "Set tracks go straight into the download folder"));
  setRow.appendChild(setBox);
  setRow.appendChild(document.createTextNode(" Put each set in its own folder"));
  wrap.appendChild(setRow);
  dlSetEls = { dirEl, dirNote, tpl, example, setBox };
  return wrap;
}

function dlRenderPrefs(p) {
  if (!dlSetEls || !p || typeof p !== "object") return;
  dlSetEls.dirEl.textContent = String(p.dir || "");
  dlSetEls.dirEl.title = String(p.dir || "");
  dlSetEls.dirNote.textContent = p.warning ? String(p.warning) : (p.isDefault ? "BetterMusicMac's own folder (default)" : "Your folder");
  if (document.activeElement !== dlSetEls.tpl) dlSetEls.tpl.value = String(p.template || "");
  dlSetEls.example.textContent = "Example: " + String(p.example || "");
  dlSetEls.setBox.checked = p.setFolders !== false;
}

function dlPrefsCall(promise, okText) {
  return Promise.resolve(promise).then((r) => {
    if (r && r.ok) { if (document.activeElement === dlSetEls.tpl) dlSetEls.tpl.blur(); dlToast(okText); }
    else if (r && !r.cancelled) dlToast("Not changed: " + (r.error || "unknown error"));
    dlRenderPrefs(r);
    dlLoadLibrary();
  }).catch((err) => dlToast("Settings failed: " + (err && err.message ? err.message : err)));
}

function dlPauseToggle() {
  Promise.resolve(tunelyApi.dlList()).then((r) => {
    const paused = !!(r && r.stats && r.stats.paused);
    return tunelyApi.dlPaused(!paused).then(() => { dlToast(paused ? "Downloads resumed" : "Downloads paused"); dlPanelRefresh(); });
  }).catch((err) => dlToast("Could not change the queue: " + (err && err.message ? err.message : err)));
}

function dlOpenFolder() { Promise.resolve(tunelyApi.dlOpenFolder()).catch(() => {}); }

function dlSleep(minutes) {
  Promise.resolve(tunelyApi.sleepSet(minutes)).then((r) => {
    dlRenderSleep(r);
    dlToast(minutes > 0 ? "Sleep timer set for " + minutes + " minutes" : "Sleep timer off");
  }).catch((err) => dlToast("Sleep timer failed: " + (err && err.message ? err.message : err)));
}

function dlWatchCurrent() {
  const url = webview.getURL();
  Promise.resolve(tunelyApi.dlWatchAdd(url)).then((r) => {
    dlToast(r && r.ok ? (r.existing ? "Already watching this page" : "Watching " + cleanUrl(url)) : "Cannot watch: " + ((r && r.error) || "unsupported page"));
    dlPanelRefresh();
  }).catch((err) => dlToast("Cannot watch: " + (err && err.message ? err.message : err)));
}

function dlExportCsv() {
  if (!dlLibCache.length) { dlToast("Nothing to export yet"); return; }
  const toCsv = tunelyRequire("../core/csv").toCsv;
  const rows = [["title", "artist", "album", "file", "size_bytes", "downloaded", "path"]];
  for (const e of dlLibCache) {
    rows.push([e.title, e.artist, e.album, e.file, e.size, e.mtimeMs ? new Date(e.mtimeMs).toISOString() : "", e.path]);
  }
  Promise.resolve(tunelyApi.exportCsv(toCsv(rows))).then((r) => {
    dlToast(r && r.ok ? "Saved " + String(r.file).split("/").pop() : "Export failed: " + ((r && r.error) || "unknown"));
  }).catch((err) => dlToast("Export failed: " + (err && err.message ? err.message : err)));
}

// ---- wiring -------------------------------------------------------------------------------------

tunelyApi.on("dl:event", (ev) => {
  if (!ev || typeof ev !== "object") return;
  if (ev.type === "done") dlToast(ev.note ? String(ev.title || "Set") + ": " + ev.note : "Saved " + (ev.file ? String(ev.file).split("/").pop() : "track"));
  if (ev.type === "failed") dlToast(ev.code === "PREVIEW_ONLY" ? String(ev.error).slice(0, 200) : "Download failed: " + String(ev.error || "unknown").slice(0, 160));
  if (ev.type === "skipped" && ev.reason === "already downloaded" && ev.file) dlToast("Already downloaded: " + String(ev.file).split("/").pop(), dlShowKnown(ev.url));
  if (ev.type === "rejected") dlToast("Not a SoundCloud track or set URL");
  dlScheduleRefresh();
});
tunelyApi.on("appReqOpenDownloads", () => openDlPanel());
tunelyApi.on("appReqDlCurrent", () => dlQueueCurrent());
tunelyApi.on("appReqDlPlaying", () => dlQueuePlaying());
tunelyApi.on("sleep:status", (s) => dlRenderSleep(s));
