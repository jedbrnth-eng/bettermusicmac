// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// When to run the shell's setup of the SoundCloud view. The <webview> fires did-stop-loading many times for one page
// (every in-page navigation and sub-frame load: 6 times for one click in the live app), so work that belongs to a page
// document (plugins, theme, Custom CSS/JS, zoom) is armed by dom-ready and taken once; work that belongs to the app
// session (Startup Fullscreen) runs once per launch.

function createPageSetup() {
  let armed = false;
  const done = new Set();
  return {
    /** dom-ready of the view: a new document that has none of our scripts or CSS yet. */
    onDocument() { armed = true; },
    /** true exactly once per document (the first time loading stops after dom-ready). */
    takeDocument() { if (!armed) return false; armed = false; return true; },
    /** true the first time `key` is asked for in this app session. */
    oncePerLaunch(key) { if (done.has(key)) return false; done.add(key); return true; },
  };
}

module.exports = { createPageSetup };
})();
