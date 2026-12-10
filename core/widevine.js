// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Bounded wait for the castlabs Widevine CDM. `components.whenReady()` can hang (no network) or
// REJECT ("Failed to install required components", e.g. first launch offline). Either way the app
// must still open: playback of DRM content just won't work until the CDM is installed.

/**
 * @param {() => Promise<any>} whenReady
 * @param {number} timeoutMs
 * @param {(msg: string) => void} warn
 * @returns {Promise<"ready"|"timeout"|"failed">} never rejects
 */
function boundedReady(whenReady, timeoutMs, warn) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v, msg) => { if (done) return; done = true; clearTimeout(timer); if (msg) warn(msg); resolve(v); };
    const timer = setTimeout(() => finish("timeout", `Widevine CDM not ready after ${timeoutMs} ms; continuing`), timeoutMs);
    try {
      Promise.resolve(whenReady()).then(
        () => finish("ready"),
        (err) => finish("failed", `Widevine CDM unavailable (${err && err.message ? err.message : err}); continuing without DRM`),
      );
    } catch (err) {
      finish("failed", `Widevine CDM unavailable (${err && err.message ? err.message : err}); continuing without DRM`);
    }
  });
}

module.exports = { boundedReady };
