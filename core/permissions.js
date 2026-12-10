// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Which web permissions a page inside BetterMusicMac may have (main process; src/main/permissions.js applies it).
// Electron grants EVERY permission to any page unless the session says otherwise: camera, microphone, location,
// screen capture, MIDI, USB / HID / serial devices, reading the clipboard, notifications... The default session holds
// the SoundCloud view, the Google / Apple / Facebook pages it shows and their popups, and BetterMusicMac's own shell. So the
// rule is deny by default, and allow only what a BetterMusicMac feature uses:
//   - the SoundCloud view, while its committed page AND the asking frame are https://(*.)soundcloud.com:
//       mediaKeySystem             Widevine for SoundCloud's protected tracks (castlabs build)
//       fullscreen                 the page's own fullscreen
//       clipboard-sanitized-write  SoundCloud's own "Copy link"; this only writes, reading the clipboard stays denied
//   - BetterMusicMac's shell, on its own packaged page: notifications (Player+ "Now Playing", app/lib/js/player-plus.js)
//   - everything else (sign-in pages, popups, the mini-player, frames from other sites, unknown): nothing.
const { isSoundCloudPage, isShellUrl } = require("./urls");

const SOUNDCLOUD_PERMISSIONS = Object.freeze(["mediaKeySystem", "fullscreen", "clipboard-sanitized-write"]);
const SHELL_PERMISSIONS = Object.freeze(["notifications"]);

// A file page has no web origin: Electron reports it as "", "null", "file://" or the file URL itself.
const fromFilePage = (u) => u === undefined || u === null || u === "" || u === "null" || /^file:/i.test(String(u));

/**
 * role           "guest" (the SoundCloud view) | "shell" (BetterMusicMac's own window) | anything else
 * permission     Electron's permission name
 * pageUrl        the asking web contents' committed top-level URL, as the main process sees it
 * requestingUrl  the frame (or origin) that asks
 */
function permissionAllowed({ role, permission, pageUrl, requestingUrl, shellUrl } = {}) {
  if (role === "guest") {
    return SOUNDCLOUD_PERMISSIONS.includes(permission) && isSoundCloudPage(pageUrl) && isSoundCloudPage(requestingUrl);
  }
  if (role === "shell") {
    return SHELL_PERMISSIONS.includes(permission) && isShellUrl(pageUrl, shellUrl) && fromFilePage(requestingUrl);
  }
  return false;
}

module.exports = { permissionAllowed, SOUNDCLOUD_PERMISSIONS, SHELL_PERMISSIONS };
