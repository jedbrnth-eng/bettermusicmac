// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Puts a session's web permissions behind one decision (core/permissions.js for the default session, "never" for the
// mini-player). Requests (a page asks: camera, location...), checks (a page looks: Notification.permission,
// navigator.permissions.query) and device prompts (USB, HID, serial) all get the same answer. A decision that throws
// is a "no". Without this Electron says yes to everything.

/**
 * decide(webContents | null, permission, requestingUrl, details) -> boolean
 */
function lockSession(ses, decide) {
  const ask = (wc, permission, requestingUrl, details) => {
    try { return decide(wc || null, permission, requestingUrl, details) === true; } catch (_) { return false; }
  };
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(ask(wc, permission, (details && (details.requestingUrl || details.securityOrigin)) || "", details));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    ask(wc, permission, (details && details.requestingUrl) || requestingOrigin || "", details));
  if (typeof ses.setDevicePermissionHandler === "function") ses.setDevicePermissionHandler(() => false);
  return ses;
}

module.exports = { lockSession };
