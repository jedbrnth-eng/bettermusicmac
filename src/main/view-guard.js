// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Two guards for the SoundCloud <webview> (main process). main.js applies both to every view when it is created.
const { isSoundCloudPage } = require("../../core/urls");

/**
 * will-navigate does not fire for an HTTP 30x, so redirects need their own check. will-redirect fires for every frame
 * of the page; where the view lands is decided by its top frame only. Frames inside SoundCloud's page (its ads among
 * them) redirect wherever they like: they are neither stopped nor sent to the browser.
 */
function topFrameRedirects(guard) {
  return function (details, url, _isInPlace, isMainFrame) {
    const top = details && typeof details.isMainFrame === "boolean" ? details.isMainFrame : isMainFrame;
    if (top === false) return;
    guard(details, typeof url === "string" ? url : details && details.url);
  };
}

/**
 * The shell checks that the view shows SoundCloud (app/lib/js/app.js onSoundCloud) and then, a step later, asks the
 * main process to run a script or insert CSS there; a sign-in page that commits in between would get it (plugins, the
 * theme, the user's Custom JS). So the view's committed URL is checked again here, at the moment the call is made.
 * Off SoundCloud the call is refused; the shell treats that like a page that is not ready yet.
 */
function onlyOnSoundCloud(view) {
  const where = () => { try { return view.getURL(); } catch (_) { return ""; } };
  for (const name of ["executeJavaScript", "insertCSS", "executeJavaScriptInIsolatedWorld"]) {
    const real = view[name];
    if (typeof real !== "function") continue;
    view[name] = function (...args) {
      if (!isSoundCloudPage(where())) return Promise.reject(new Error("refused: the view is not on soundcloud.com"));
      return real.apply(this, args);
    };
  }
  return view;
}

module.exports = { topFrameRedirects, onlyOnSoundCloud };
