// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Mix chapters (shell side). The ticks and the current-chapter report live in the SoundCloud page
// (plugins/chapters.js); the parser is core/chapters.js. The shell injects the library + plugin at dom-ready (only
// while the setting is on) and offers next / previous chapter in the Cmd+K palette. The current chapter arrives on
// the bus ("CurChapter" -> cursonginfo.songchapter in app.js) and rides along in the now-playing snapshot.
(function () {
  "use strict";
  const core = tunelyRequire("../core/chapters");
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };
  const isOn = () => settings.mixchapters !== false;
  const PAGE_ON = "window.__tunelyChaptersOn = true; ";

  webview.addEventListener("dom-ready", async () => {
    if (!isOn() || !onSoundCloud()) return;
    await guestExec("chapters lib", PAGE_ON + core.pageLibScript());
    addscript("plugins/chapters.js");
  });

  /** Settings toggle: on = inject (or wake) the page side; off = nothing drawn or reported. */
  async function chaptersApply(on) {
    if (!on) {
      cursonginfo.songchapter = null; // app.js: Now Playing / mini / Discord drop the sub-track right away
      return guestExec("chapters off", "window.__tunelyChaptersOn = false; window.__tunelyChapters ? window.__tunelyChapters.setEnabled(false) : false");
    }
    if (!onSoundCloud()) return false;
    if (await guestExec("chapters present", "!!window.__tunelyChapters")) return guestExec("chapters on", "window.__tunelyChaptersOn = true; window.__tunelyChapters.setEnabled(true)");
    await guestExec("chapters lib", PAGE_ON + core.pageLibScript());
    return addscript("plugins/chapters.js");
  }

  async function chaptersJump(dir) {
    if (!isOn()) return null;
    try { webview.focus(); } catch (_) { /* not attached yet */ } // so the next `.` / `,` goes to the page
    return guestExec("chapters jump", "window.__tunelyChapters ? window.__tunelyChapters." + (dir > 0 ? "next" : "prev") + "() : null");
  }

  /** Open / close the page's chapter list (the "n/N" chip in the player bar does the same). */
  async function chaptersList() {
    if (!isOn()) return null;
    try { webview.focus(); } catch (_) { /* */ } // Esc and the arrow keys then reach the list
    return guestExec("chapters list", "window.__tunelyChapters ? window.__tunelyChapters.toggleList() : null");
  }

  // Playback menu: a fixed command word only; nothing from the message is put into page code.
  const MENU_CMDS = { next: () => chaptersJump(1), prev: () => chaptersJump(-1), list: () => chaptersList() };
  if (typeof tunelyApi !== "undefined" && tunelyApi && typeof tunelyApi.on === "function") {
    tunelyApi.on("appReqChapter", (cmd) => (typeof cmd === "string" && Object.prototype.hasOwnProperty.call(MENU_CMDS, cmd) ? MENU_CMDS[cmd]() : null));
  }

  function chaptersSet(on) {
    changeSettings("mixchapters", on === true);
    const t = document.querySelector(".mainbar .settingitem .toggle input[name='mixchapters']");
    if (t) t.checked = on === true;
    return chaptersApply(on === true);
  }

  // Cmd+K palette entries (read by app/lib/js/palette.js each time it opens).
  window.tunelyChaptersCommands = () => {
    const cmds = [{ id: "chapters-toggle", label: `Mix chapters: tracklist ticks + current track (now ${isOn() ? "on" : "off"})`, keywords: "mix chapters tracklist chapter timestamps toggle", run: () => chaptersSet(!isOn()) }];
    if (isOn()) {
      cmds.unshift(
        { id: "chapters-next", label: "Mix chapters: next chapter (.)", keywords: "mix chapter next track tracklist skip", run: () => chaptersJump(1) },
        { id: "chapters-prev", label: "Mix chapters: previous chapter (,)", keywords: "mix chapter previous back track tracklist", run: () => chaptersJump(-1) },
        { id: "chapters-list", label: "Mix chapters: chapter list", keywords: "mix chapters list tracklist timestamps jump", run: () => chaptersList() },
      );
    }
    return cmds;
  };
  window.chaptersApply = chaptersApply;
  window.chaptersJump = chaptersJump;
})();
