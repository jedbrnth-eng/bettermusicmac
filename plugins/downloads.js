// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Injected into the SoundCloud page (guest). Adds download buttons to track rows, a header action
// on track/set pages ("Download set" on sets), and license filter chips on search results.
// Talks to the app ONLY through __tunelyBus (allow-listed types).
(function () {
  const TRACK_RX = /^https:\/\/soundcloud\.com\/[A-Za-z0-9_.-]{1,50}\/(sets\/)?[A-Za-z0-9_.-]{1,250}$/;
  // First path segments that are app pages / site sections, never a user (mirrors core/dl/scurl.js).
  const SITE = new Set(["discover", "stream", "explore", "search", "you", "home", "signin", "login", "logout", "start",
    "sets", "playlists", "tags", "pages", "charts", "company", "getstarted", "jobs", "mobile", "upload", "settings",
    "messages", "notifications", "stations", "terms-of-use", "imprint", "people", "popular", "feed", "creators",
    "artists", "pro", "go", "connect"]);
  // Second segments that are profile tabs/lists, not a track: /user/likes, /user/followers ...
  const TABS = new Set(["tracks", "likes", "reposts", "albums", "sets", "popular-tracks", "followers", "following",
    "comments", "spotlight", "toptracks", "recommended", "sounds"]);
  // Never decorate the persistent player bar or the site header.
  const CHROME = ".playControls, header, .header";
  // Containers whose track lists are not the current set's listing.
  const FOREIGN = CHROME + ", .sidebarModule, .l-sidebar-right, .l-sidebar-left";
  const sent = new Set();

  const abs = (href) => { try { return new URL(href, "https://soundcloud.com").href.split(/[?#]/)[0]; } catch (_) { return ""; } };

  /** "track" | "set" | null for an absolute SoundCloud URL. */
  const kindOf = (u) => {
    if (!TRACK_RX.test(u)) return null;
    const seg = u.split("/").slice(3).map((s) => s.toLowerCase());
    if (SITE.has(seg[0])) return null;
    if (seg.length === 2) return TABS.has(seg[1]) ? null : "track";
    return seg.length === 3 && seg[1] === "sets" ? "set" : null;
  };
  // Only real tracks get "Download this track": not profile tabs, site pages or other sets.
  const isTrackLink = (a) => kindOf(abs(a.getAttribute("href") || "")) === "track";
  const here = () => location.pathname.replace(/\/+$/, "");

  const send = (url) => {
    if (!kindOf(url) || sent.has(url)) return false;
    // only remember URLs the bus actually forwarded; a dropped one must stay clickable
    try { if (window.__tunelyBus.send("DlAdd", url) === true) { sent.add(url); return true; } } catch (_) { /* bus missing */ }
    return false;
  };

  const mk = (label, cls, title, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    b.className = "tunely-dl-btn " + (cls || "");
    // In the layout flow (position static, no z-index): SoundCloud's own menus and modals always stack above it.
    b.style.cssText = "all:unset;box-sizing:border-box;position:static;flex:none;align-self:center;cursor:pointer;" +
      "font:600 11px/1 system-ui;color:#0B1417;background:#86C5E0;padding:5px 9px;border-radius:6px;white-space:nowrap";
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); onClick(b); });
    return b;
  };

  const trackUrlsIn = (root) => {
    const out = [];
    for (const a of root.querySelectorAll("a[href]")) {
      if (!isTrackLink(a)) continue;
      const u = abs(a.getAttribute("href"));
      if (!out.includes(u)) out.push(u); // title + artwork links point at the same track
    }
    return out;
  };

  /**
   * Where a row's button goes, IN the layout flow (never absolutely positioned over the row: that covered
   * titles, play counts and SoundCloud's hover actions - user report, 2026-11-03). Returns [parent, before, inline?] or null.
   *  - compact track rows (sets, search, profile spotlight): a flex child of .trackItem, just before the
   *    play count / hover actions (.trackItem__additional), so the title truncates instead of being covered
   *  - stream / profile / search sound cards: inline right after the track title. Not the footer toolbar:
   *    SoundCloud lays the play/comment counts over the toolbar's right end (absolutely positioned).
   *  - anything else: inline right after the track's title link (never after the artwork link)
   */
  function rowSlot(row, url) {
    const add = row.querySelector(".trackItem__additional");
    if (add && add.parentElement) return [add.parentElement, add];
    const links = [...row.querySelectorAll(".soundTitle__title"), ...row.querySelectorAll("a[href]")];
    for (const a of links) {
      if (!isTrackLink(a) || abs(a.getAttribute("href")) !== url || !a.parentElement) continue;
      if (a.querySelector(".image, img, .sc-artwork")) continue; // artwork link, not the title
      return [a.parentElement, a.nextSibling, "inline"];
    }
    return null;
  }

  function decorateRows() {
    // One button per track row. No bare "li": a set row is <li class=trackList__item> wrapping a
    // .trackItem, and both used to get a button; a row nested in/around a decorated one is skipped.
    const rows = document.querySelectorAll(".trackList__item, .trackItem, .miniSoundCell, .soundList__item, .searchList__item");
    for (const row of rows) {
      if (row.closest(".tunely-dl-host") || row.querySelector(".tunely-dl-host, .tunely-dl-row")) continue;
      if (row.closest(CHROME)) continue;
      const urls = trackUrlsIn(row);
      if (urls.length !== 1) continue;
      const url = urls[0];
      const slot = rowSlot(row, url);
      if (!slot) continue;
      const holder = mk("\u2B07", "", "Download this track", (btn) => { if (send(url)) { btn.textContent = "\u2713"; setTimeout(() => { btn.textContent = "\u2B07"; }, 1500); } });
      holder.classList.add("tunely-dl-row");
      holder.style.margin = "0 8px";
      if (slot[2]) {
        // inline after a title: top-aligned and shorter than the title's line, so it never pokes into the line above
        holder.style.display = "inline-block";
        holder.style.verticalAlign = "top";
        holder.style.padding = "3px 7px";
        holder.style.marginTop = "1px";
      }
      row.classList.add("tunely-dl-host");
      slot[0].insertBefore(holder, slot[1]);
    }
  }

  // The page hero's action bar (track/set header) - never the persistent bottom player bar or a
  // per-item action bar inside a list. SoundCloud renames these every redesign, so try known shapes.
  function heroActions() {
    for (const s of [".listenEngagement__actions", ".listenEngagement .soundActions", ".soundActions", ".header__actions"]) {
      for (const el of document.querySelectorAll(s)) {
        if (el.closest(".playControls, .soundList, .trackList, .sidebarModule, .lazyLoadingList")) continue;
        return el;
      }
    }
    return null;
  }

  /** Track URLs of the set's own listing (not the sidebar, not other sets elsewhere on the page). */
  function setTrackUrls() {
    const list = [...document.querySelectorAll(".listenDetails .trackList, .trackList")].find((l) => !l.closest(FOREIGN));
    if (!list) return [];
    let items = [...list.querySelectorAll(".trackList__item")];
    if (!items.length) items = [...list.querySelectorAll(".trackItem")];
    const out = [];
    for (const it of items) {
      const urls = trackUrlsIn(it);
      if (urls.length === 1 && !out.includes(urls[0])) out.push(urls[0]);
    }
    return out;
  }

  function decorateHeader() {
    // SPA navigation keeps the DOM and the player bar, so the button remembers the path it was made
    // for and is replaced whenever the page (or its anchor) changes; clicks re-read the location.
    const path = here();
    const kind = kindOf(abs(path));
    const anchor = kind ? heroActions() : null;
    let keep = null;
    for (const b of document.querySelectorAll(".tunely-dl-header")) {
      if (!keep && anchor && b.dataset.path === path && b.parentElement === anchor) keep = b;
      else b.remove();
    }
    if (keep || !anchor) return;
    let btn;
    if (kind === "set") {
      btn = mk("\u2B07 Download set", "", "Queue every track in this set", (b) => {
        const url = abs(here());
        if (kindOf(url) !== "set") return; // navigated away; the next poll replaces this button
        const urls = setTrackUrls();
        let n = 0;
        if (urls.length) { for (const u of urls) if (send(u)) n += 1; } else if (send(url)) n = 1; // list not rendered: queue the set itself
        b.textContent = n ? `\u2713 ${n} queued` : "\u2713 queued";
      });
    } else {
      btn = mk("\u2B07", "", "Download this track", (b) => {
        const url = abs(here());
        if (kindOf(url) === "track" && send(url)) b.textContent = "\u2713";
      });
    }
    btn.classList.add("tunely-dl-header");
    btn.dataset.path = path;
    anchor.appendChild(btn);
  }

  function decorateSearch() {
    const old = document.querySelector(".tunely-dl-chips");
    if (!location.pathname.startsWith("/search")) { if (old) old.remove(); return; }
    // SPA search: rebuild when the query changes (the chip links carry it)
    if (old && old.dataset.search === location.search) return;
    if (old) old.remove();
    // In the results column, right under "Found N tracks". Not after the page title (that block is a fixed-height,
    // absolutely positioned strip, so chips there covered the "Everything" nav and the result count), and never the
    // site header: "[class*=search]" used to match the header's search box first and wrapped the whole header.
    const counts = [...document.querySelectorAll(".resultCounts")].find((el) => !el.closest(CHROME));
    if (!counts || !counts.parentElement) return;
    const bar = document.createElement("div");
    bar.className = "tunely-dl-chips";
    bar.dataset.search = location.search;
    // margin, not padding: the bar's own box must stay clear of the count links' (taller) inline boxes
    bar.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 2px;padding:0;position:static";
    const q = new URLSearchParams(location.search);
    const mkChip = (label, param) => {
      const p = new URLSearchParams(q);
      if (param) p.set("license", param); else p.delete("license");
      const href = location.pathname + "?" + p.toString();
      const on = param ? q.get("license") === param : !q.get("license");
      const a = document.createElement("a");
      a.textContent = label;
      a.href = href;
      a.style.cssText = `font:600 11px/1 system-ui;padding:5px 9px;border-radius:99px;text-decoration:none;color:${on ? "#0B1417" : "#fff"};background:${on ? "#86C5E0" : "#26343A"}`;
      return a;
    };
    bar.appendChild(mkChip("Any licence", null));
    bar.appendChild(mkChip("Commercial use", "to_use_commercially"));
    bar.appendChild(mkChip("No derivatives", "no_derivative"));
    bar.appendChild(mkChip("Modify + commercial", "to_modify_commercially"));
    counts.parentElement.insertBefore(bar, counts.nextSibling);
  }

  // After each page change (plugins/page-watch.js: SoundCloud rendering rows, navigating), not on a timer.
  const decorate = () => { try { decorateRows(); decorateHeader(); decorateSearch(); } catch (_) { /* page is mid-navigation */ } };
  if (window.__tunelyPage) window.__tunelyPage.onChange(decorate);
  else (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push((page) => page.onChange(decorate)); // injected before the watcher: it subscribes us on arrival
})();
