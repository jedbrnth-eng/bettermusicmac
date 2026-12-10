// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// SoundCloud resource URLs the downloader accepts, and their canonical form (the dedupe key).
// Only https soundcloud.com; query/fragment dropped; username and slug limited to URL-safe chars
// so a hostile href can never smuggle a path traversal or a second host into the template.

const USER = "[A-Za-z0-9_.-]{1,50}";
const SLUG = "[A-Za-z0-9_.-]{1,250}";
const RX = {
  track: new RegExp(`^/(${USER})/!?(${SLUG})/?$`, "i"),
  set: new RegExp(`^/(${USER})/sets/!?(${SLUG})/?$`, "i"),
  user: new RegExp(`^/(${USER})/?$`, "i"),
};
const RESERVED = new Set(["sets", "playlists", "explore", "discover", "search", "signin", "login", "logout", "you", "start", "home", "stream"]);
// First path segments that are site sections, never a user: /tags/x, /pages/privacy, /charts/top ...
const SITE = new Set(["tags", "pages", "charts", "company", "getstarted", "jobs", "mobile", "upload", "settings", "messages", "notifications", "stations", "terms-of-use", "imprint", "people", "popular", "feed", "creators", "artists", "pro", "go", "connect"]);
// Second segments that are profile tabs/lists, not a track. yt-dlp downloads the WHOLE list for
// these even with --no-playlist, so a "track" job here would pull an entire catalogue.
const TABS = new Set(["tracks", "likes", "reposts", "albums", "popular-tracks", "followers", "following", "comments", "spotlight", "toptracks", "recommended", "sounds"]);

/** -> { kind:"track"|"set"|"user", user, slug } | null */
function classify(url) {
  let u;
  try { u = new URL(url); } catch (_) { return null; }
  if (u.protocol !== "https:" || !(u.hostname === "soundcloud.com" || u.hostname === "www.soundcloud.com")) return null;
  let p;
  try { p = decodeURIComponent(u.pathname); } catch (_) { return null; } // malformed %xx is just not a SoundCloud URL
  if (p.startsWith("//")) return null;
  const seg = p.split("/").filter(Boolean).map((s) => s.toLowerCase());
  if (seg.length && SITE.has(seg[0])) return null;
  if (seg.length === 2 && TABS.has(seg[1])) return null;
  let m = RX.set.exec(p);
  if (m) return { kind: "set", user: m[1], slug: m[2] };
  m = RX.track.exec(p);
  if (m) return { kind: RESERVED.has(m[1].toLowerCase()) || RESERVED.has(m[2].toLowerCase()) ? "user" : "track", user: m[1], slug: m[2] };
  m = RX.user.exec(p);
  if (m && !RESERVED.has(m[1].toLowerCase())) return { kind: "user", user: m[1], slug: "" };
  return null;
}

/** Stable key for the manifest: https://soundcloud.com/user/slug, lower-case host, no query. */
function canonicalUrl(url) {
  const c = classify(url);
  if (!c) return null;
  const path = c.kind === "set" ? `/${c.user}/sets/${c.slug}` : c.kind === "track" ? `/${c.user}/${c.slug}` : `/${c.user}`;
  return `https://soundcloud.com${path}`.toLowerCase();
}

module.exports = { classify, canonicalUrl };
