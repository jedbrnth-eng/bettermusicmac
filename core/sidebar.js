// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// The left sidebar's logic, without any DOM: what the items are, where each one leads, which one is active for the
// page the SoundCloud view is on, and whether the sidebar is shown at all. app/lib/js/sidebar.js draws it.
//
// The sidebar belongs to the app's own page. Five items are SoundCloud routes: they are opened through SoundCloud's
// own router (history.pushState + a popstate event inside the page), so the page is not reloaded and the music goes
// on. Two open the app's own panels. Signed out, SoundCloud answers Feed, Library, Likes and Playlists with its
// sign-in page (/signin?redirect_url=...); the item that was asked for stays marked.

const item = (id, label, where, icon) => Object.freeze({ id, label, ...where, icon });
// `icon`: path data for a 24x24 outline icon (drawn with a stroke, no fill)
const ITEMS = Object.freeze([
  item("home", "Home", { path: "/discover" }, "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10"),
  item("feed", "Feed", { path: "/feed" }, "M4 5h16M4 12h16M4 19h10"),
  item("library", "Library", { path: "/you/library" }, "M5 4v16M10 4v16M14.5 5.2l4.5 14.3"),
  item("likes", "Likes", { path: "/you/likes" }, "M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z"),
  item("playlists", "Playlists", { path: "/you/sets" }, "M4 6h10M4 11h10M4 16h6M17 6v10a2 2 0 11-2-2"),
  item("downloads", "Downloads", { panel: "downloads" }, "M12 4v11M7 11l5 5 5-5M4 20h16"),
  item("stats", "Stats", { panel: "stats" }, "M5 20v-6M12 20V5M19 20v-9"),
]);
const getItem = (id) => ITEMS.find((i) => i.id === id) || null;

const HOSTS = new Set(["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"]);
function parse(url) {
  if (typeof url !== "string" || !url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && HOSTS.has(u.hostname) ? u : null;
  } catch (_) { return null; }
}
/** True when `url` is a page of soundcloud.com: the only place SoundCloud's router can be asked to navigate */
const isSoundCloud = (url) => !!parse(url);

function itemForPath(pathname) {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (p === "/" || p === "/discover") return "home";
  if (p === "/feed") return "feed";
  if (p === "/you/likes") return "likes";
  if (p === "/you/sets") return "playlists";
  if (p === "/you" || p.startsWith("/you/")) return "library"; // albums, following, history, stations: all Library tabs
  return null;
}

/**
 * The id of the item to mark, or null. `panel` is the app panel that is open on top of the page ("downloads",
 * "stats"), if any: it wins. Otherwise the URL of the SoundCloud view decides, including when the user moved around
 * inside the page.
 */
function activeItem(url, panel) {
  const forPanel = panel ? ITEMS.find((i) => i.panel === panel) : null;
  if (forPanel) return forPanel.id;
  const u = parse(url);
  if (!u) return null;
  if (u.pathname.replace(/\/+$/, "") === "/signin") {
    // signed out: SoundCloud's sign-in page stands in for the page that was asked for (one hop, same site only)
    const to = u.searchParams.get("redirect_url");
    if (!to) return null;
    let target;
    try { target = new URL(to, "https://soundcloud.com"); } catch (_) { return null; }
    if (target.protocol !== "https:" || !HOSTS.has(target.hostname) || target.pathname.replace(/\/+$/, "") === "/signin") return null;
    return itemForPath(target.pathname);
  }
  return itemForPath(u.pathname);
}

// A path on soundcloud.com that is safe to hand to the page: one leading slash, plain URL characters, not huge.
const CLEAN_PATH = /^\/(?!\/)[A-Za-z0-9\-._~!$&()*+,;=:@%/?]*$/;
const cleanPath = (p) => (typeof p === "string" && p.length <= 500 && CLEAN_PATH.test(p) ? p : null);

/** The script that asks SoundCloud's router for `path` without reloading the page; null for anything but a clean path */
function navScript(path) {
  const p = cleanPath(path);
  return p ? `history.pushState({}, "", ${JSON.stringify(p)}); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); 1` : null;
}
/** The full address for `path`: the fallback when the view is not on soundcloud.com (an error page, say) */
function pageUrl(path) {
  const p = cleanPath(path);
  return p ? "https://soundcloud.com" + p : null;
}

/**
 * Is the sidebar shown? `setting`: the saved "Sidebar" switch (on unless it was switched off). `theme`: what
 * core/themes.js resolve() returned. The sidebar goes with every preset of the app (each look styles it its own way:
 * a floating pane on glass, a flush column on the opaque looks); Vanilla and the third-party themes, which only
 * restyle SoundCloud's page, keep SoundCloud's own top bar as it is.
 */
function enabled(opts) {
  const o = opts || {};
  return o.setting !== false && !!o.theme && o.theme.shellOnly === false;
}

module.exports = { ITEMS, getItem, activeItem, navScript, pageUrl, isSoundCloud, enabled };
})();
