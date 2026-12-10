// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Maps a webview `did-fail-load` event to the notice shown over the (otherwise blank) SoundCloud view.
// Chromium net error codes: https://source.chromium.org/chromium/chromium/src/+/main:net/base/net_error_list.h

const NETWORK = new Set([-2, -7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -130, -324]);

/** @returns {{title:string,hint:string}|null} null = nothing to show */
function describeLoadFailure(ev) {
  if (!ev || !ev.isMainFrame) return null;
  const code = Number(ev.errorCode);
  if (!Number.isFinite(code) || code === 0 || code === -3) return null; // -3: aborted by a newer navigation
  if (NETWORK.has(code)) {
    return { title: "You appear to be offline", hint: "BetterMusicMac couldn't reach SoundCloud. Check your internet connection; it will retry automatically when you're back online." };
  }
  return { title: "SoundCloud couldn't load", hint: `The page failed to load (error ${code}). Try again in a moment.` };
}

module.exports = { describeLoadFailure };

/**
 * Tracks one load at a time. After a failed main-frame load Chromium still fires did-finish-load for
 * its own error page, which must not dismiss the notice; only a later, successful load does.
 */
function createNoticeState() {
  let failed = false;
  return {
    onStart() { failed = false; },
    onFail(ev) { const info = describeLoadFailure(ev); if (info) failed = true; return info; },
    onFinish() { return !failed; },
  };
}
module.exports.createNoticeState = createNoticeState;
})();
