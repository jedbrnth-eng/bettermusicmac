// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Exceptions added to the ad/tracker blocker (main.js). The blocker is session-wide, so without these it also filters
// the sign-in pages: probe 2026-10-29 showed it blocking SoundCloud's bot-protection script (js.datadome.co, loaded by
// secure.soundcloud.com/web-auth), Google's sign-in telemetry (play.google.com/log) and facebook.com/ajax on the
// Facebook login page. Trackers on SoundCloud pages themselves stay blocked.
// Google's sign-in host on each of its own domains (accounts.google.com, .co.th, .de, .com.br ...) is the per-country
// sign-in hop: its play.google.com/log call was blocked on the way back from Google (review of #55). The names are the
// in-app check's own list (core/urls.js, pinned from Google's https://www.google.com/supported_domains), never the
// library's "accounts.google.*", which it reads as that name under ANY public suffix and so also left look-alikes on
// other people's servers unfiltered (accounts.google.com.in, .com.ro, .ax, .hm).
const { GOOGLE_SIGNIN_HOSTS } = require("./urls");
const SIGN_IN_PAGES = [...GOOGLE_SIGNIN_HOSTS, "accounts.youtube.com", "appleid.apple.com", "idmsa.apple.com", "facebook.com"];

const BLOCKER_EXCEPTIONS = [
  "@@||soundcloud.com^",
  "@@||sndcdn.com^",
  "@@||api-auth.soundcloud.com^",
  "@@||api.soundcloud.com^",
  // SoundCloud's sign-in bot check (DataDome) and its challenge page
  "@@||js.datadome.co^",
  "@@||captcha-delivery.com^",
  // nothing is filtered on the providers' own sign-in pages
  "@@*$domain=" + SIGN_IN_PAGES.join("|"),
];

module.exports = { BLOCKER_EXCEPTIONS };
