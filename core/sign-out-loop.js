// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// SoundCloud's page signing itself out, again and again, on a sign-in it cannot get rid of.
//
// Ported from BetterSoundCloud (MIT, Copyright (c) 2023 Alireza Karimi Jafari), src/shared/sign-out-loop.ts and
// src/shared/sign-in-cookies.ts at commit 3f3d6f2 (PR #129 by Jeter361). Upstream measured it on a real profile:
// every signed-in API call answered 401, SoundCloud's own sign-out sent the page to /logout, /logout answered 401
// too and so never cleared the dead `oauth_token`, and the page came back with it every 2.6 seconds. Nothing could
// be clicked, so there was no way to sign in again.
//
// Pure, so the rule is tested on its own (test/sign-out-loop.test.js); src/main/sign-out-loop.js acts on it.

/** How many trips to /logout, within how long, count as a loop rather than signing out. */
const SIGN_OUT_LOOP = Object.freeze({ count: 3, withinMs: 30000 });

/** SoundCloud's sign-in cookies (names only, measured upstream 2026-11-11). Nothing else is ever removed. */
const SIGN_IN_COOKIES = Object.freeze([
  Object.freeze({ name: "oauth_token", host: "soundcloud.com" }), // the sign-in; the page sets it itself (not HttpOnly)
  Object.freeze({ name: "oauth_refresh_token", host: "soundcloud.com" }),
  Object.freeze({ name: "_soundcloud_session", host: "api-auth.soundcloud.com" }),
]);

/** Whether a navigation is to SoundCloud's /logout. */
function isLogoutUrl(url) {
  if (typeof url !== "string") return false;
  try {
    const { protocol, hostname, pathname } = new URL(url);
    return protocol === "https:" && hostname === "soundcloud.com" && pathname === "/logout";
  } catch (_) {
    return false;
  }
}

/** Note one trip to /logout at `now`. Returns the trips still inside the window and whether they now make a loop.
 *  After a loop the caller starts again from an empty list. */
function noteLogout(trips, now) {
  const kept = Array.isArray(trips) ? trips.filter((t) => Number.isFinite(t) && now - t < SIGN_OUT_LOOP.withinMs) : [];
  kept.push(now);
  return { trips: kept, loop: kept.length >= SIGN_OUT_LOOP.count };
}

module.exports = { SIGN_OUT_LOOP, SIGN_IN_COOKIES, isLogoutUrl, noteLogout };
