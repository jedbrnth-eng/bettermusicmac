// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// URL policy for the embedded SoundCloud view: what may open inside the app vs. the system browser.

const IN_APP_HOSTS = [
  "soundcloud.com", "sndcdn.com", "snd.sc",
  // Third-party sign-in providers SoundCloud offers. Every page of their sign-in chains must stay in-app, or the login
  // cookie lands in the system browser instead of here. Only the sign-in hosts, not the rest of Google/Apple.
  "accounts.google.com", "accounts.youtube.com", // Google sign-in + its cross-domain SetSID hop
  "appleid.apple.com", "idmsa.apple.com",        // Sign in with Apple (+ its auth widget)
  "facebook.com",                                // www./m./web.facebook.com login + oauth dialog
];
// Google's per-country sign-in hop (accounts.google.co.th, .de, .com.br ...): only on a domain from Google's own list
// (core/google-domains.json, pinned from https://www.google.com/supported_domains; nothing is fetched at run time). A
// pattern such as "co. + two letters" also matched names Google does not own (accounts.google.co.ca, .com.in ...), and
// BetterMusicMac has no address bar to tell them apart. The ad blocker's sign-in exception uses this same list
// (core/blocker-allow.js). The shell page has no require() and never asks isInApp, so it gets an empty list there.
const GOOGLE_DOMAINS = typeof require === "function" ? require("./google-domains.json").domains : [];
const GOOGLE_SIGNIN_HOSTS = Object.freeze(GOOGLE_DOMAINS.map((d) => "accounts" + d)); // ".google.co.th" -> accounts.google.co.th
const GOOGLE_SIGNIN = new Set(GOOGLE_SIGNIN_HOSTS);

function parse(url) {
  try { return new URL(url); } catch (_) { return null; }
}

function hostMatches(host, base) {
  return host === base || host.endsWith("." + base);
}

/** Is `url` a SoundCloud page or origin: https, soundcloud.com or a sub-domain, no user info, the default port? The
 *  main-process twin of the shell's SC_HOST check (app/lib/js/app.js): nothing of BetterMusicMac's goes into other pages. */
function isSoundCloudPage(url) {
  const u = parse(url);
  return !!u && u.protocol === "https:" && !u.username && !u.password && u.port === "" && hostMatches(u.hostname, "soundcloud.com");
}

/** May this URL open inside the app (popup/navigation)? */
function isInApp(url) {
  const u = parse(url);
  if (!u || u.protocol !== "https:") return false;
  return IN_APP_HOSTS.some((h) => hostMatches(u.hostname, h)) || GOOGLE_SIGNIN.has(u.hostname);
}

/**
 * What to do with a window.open() from a renderer of `openerRole` ("guest" = the SoundCloud view, "popup" = a window
 * it opened, "shell"/"mini" = our own pages): "allow" (sandboxed in-app popup) or "external" (system browser, if safe).
 * SoundCloud opens sign-in popups as a blank window and then navigates it to the provider; that navigation is
 * checked by the popup's own will-navigate/will-redirect guard, so a blank popup can only ever reach in-app hosts.
 */
function popupAction(url, openerRole, openerFrameUrl) {
  if (openerRole !== "guest" && openerRole !== "popup") return "external";
  // A blank popup can be filled by its opener (document.write), so only an in-app frame (SoundCloud's own pages and
  // its web-auth iframe, the sign-in providers) may open one: an ad frame must not get an address-bar-less window
  // to draw a fake sign-in form in. Callers that don't know the opening frame pass undefined: allowed as before.
  if (url === "about:blank") return openerFrameUrl === undefined || isInApp(openerFrameUrl) ? "allow" : "external";
  if (isInApp(url)) return "allow";
  return "external";
}

/** A plain desktop Chrome user agent for this OS and Chromium version (sign-in providers refuse "Electron" UAs). */
function chromeUserAgent(platform, chromeVersion) {
  const m = /^(\d{2,4})(?:\.|$)/.exec(String(chromeVersion || ""));
  const major = m ? m[1] : "148";
  const os = platform === "darwin" ? "Macintosh; Intel Mac OS X 10_15_7"
    : platform === "win32" ? "Windows NT 10.0; Win64; x64" : "X11; Linux x86_64";
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/** May we hand this URL to the OS (shell.openExternal)? Never file:, javascript:, custom schemes. */
function isSafeExternal(url) {
  const u = parse(url);
  return !!u && ["http:", "https:", "mailto:"].includes(u.protocol);
}

/** Normalise user input for the "go to URL" box: bare words are not guessed, only soundcloud.com URLs. */
function normaliseSoundCloudUrl(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  const withScheme = /^http:\/\//i.test(s) ? "https://" + s.slice(7) : /^[a-z]+:\/\//i.test(s) ? s : "https://" + s.replace(/^\/+/, "");
  const u = parse(withScheme);
  if (!u || u.protocol !== "https:" || !hostMatches(u.hostname, "soundcloud.com")) return null;
  return u.toString();
}

/** Is `url` this window's own page (ignoring #fragment)? The shell has no Node, but it holds the app's privileged
 *  preload API, so nothing else may load in it. The mini-player and Rave windows are checked the same way. */
function isShellUrl(url, shellUrl) {
  const a = parse(url), b = parse(shellUrl);
  if (!a || !b || a.protocol !== "file:" || b.protocol !== "file:") return false;
  a.hash = ""; b.hash = "";
  return a.href === b.href;
}

module.exports = { isShellUrl, isInApp, isSoundCloudPage, isSafeExternal, normaliseSoundCloudUrl, popupAction, chromeUserAgent, GOOGLE_SIGNIN_HOSTS };
})();
