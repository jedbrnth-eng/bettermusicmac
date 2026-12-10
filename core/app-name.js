// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// The name the app shows for itself inside its own window (the sidebar's header). A rename is pending: this is the one
// place to change for that. The window title, menus and package metadata still carry their own copies.
const APP_NAME = "BetterMusicMac";

module.exports = { APP_NAME };
})();
