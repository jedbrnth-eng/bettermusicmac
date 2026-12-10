// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// Break SoundCloud's sign-out loop (core/sign-out-loop.js): when the view keeps going to /logout on a sign-in it
// cannot clear, clear it ourselves (only the three sign-in cookies) and open SoundCloud signed out, ready to sign in.
//
// Ported from BetterSoundCloud (MIT, Copyright (c) 2023 Alireza Karimi Jafari), src/main/sign-out-loop.ts at
// commit e01d65a (follow-up to PR #129). Event-driven (did-navigate), no timer. One /logout, the user's own Sign out
// included, is left alone: only a run of them is a loop.
const { SIGN_IN_COOKIES, isLogoutUrl, noteLogout } = require("../../core/sign-out-loop");

/**
 * @param {Electron.WebContents} contents the SoundCloud <webview>'s web contents
 * @param {{startUrl:()=>string, now?:()=>number, log?:(m:string)=>void}} o
 */
function watchSignOutLoop(contents, o) {
  const now = o.now || Date.now;
  const log = o.log || ((m) => console.warn(m));
  let trips = [];
  contents.on("did-navigate", (_event, url) => {
    if (!isLogoutUrl(url)) return;
    const noted = noteLogout(trips, now());
    trips = noted.trips;
    if (!noted.loop) return;
    trips = [];
    breakLoop(contents, o.startUrl, log).catch(() => {});
  });
}

// SoundCloud's page goes first: its scripts, still running, could write oauth_token back (the page sets that cookie
// itself). cookies.remove(url, name) takes every cookie of that name the URL would be sent, so a .soundcloud.com
// cookie goes as well as a host-only one. Then the start page, with the history dropped so Back does not lead to the
// blank page or the dead sign-in's pages.
async function breakLoop(contents, startUrl, log) {
  await contents.loadURL("about:blank").catch(() => {});
  if (contents.isDestroyed()) return;
  const { cookies } = contents.session;
  for (const c of SIGN_IN_COOKIES) await cookies.remove(`https://${c.host}/`, c.name).catch(() => {});
  await cookies.flushStore().catch(() => {});
  if (contents.isDestroyed()) return;
  log("[session] SoundCloud kept signing out a sign-in it could not clear; cleared it");
  contents.prependOnceListener("did-navigate", () => { try { contents.navigationHistory.clear(); } catch (_) { /* older Electron */ } });
  await contents.loadURL(startUrl()).catch(() => {});
}

module.exports = { watchSignOutLoop };
