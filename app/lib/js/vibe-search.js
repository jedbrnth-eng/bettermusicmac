// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Vibe search (shell side). Cmd+K -> "Vibe search": type "dark minimal ~125 BPM 1 hour"; the words go to SoundCloud's
// own search page (opened in the SoundCloud view like any search the user makes), and the tracks that page loads are
// ranked here by word match, length fit and, where the BPM HUD has already measured a track on this computer, BPM.
// The maths is core/vibe-search.js. No LLM, no API keys, no requests of our own: the page hook only reads the search
// responses the page asked for. Unmeasured tracks say "BPM ?" (never guessed). Text is set with textContent only.
(function () {
  "use strict";
  const core = tunelyRequire("../core/vibe-search");
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };
  const BPM_KEY = "tunely.vibe.bpm";
  const WAIT_MS = 30000, POLL_MS = 400, BPM_POLL_MS = 15000;
  const SHOW = 25;

  // ---- BPM cache: readings the BPM HUD already made (only while that setting is on), kept on this computer ----
  let bpmCache = null;
  function loadBpm() {
    if (bpmCache) return bpmCache;
    try { bpmCache = core.sanitiseBpmCache(localStorage.getItem(BPM_KEY)); } catch (_) { bpmCache = {}; }
    return bpmCache;
  }
  function saveBpm() { try { localStorage.setItem(BPM_KEY, JSON.stringify(bpmCache || {})); } catch (_) { /* full */ } }
  const BPM_READ = "(() => { try { const b = window.__tunelyBpm; if (!b) return null; const s = b.state(); " +
    "return s && s.path && s.tempo && s.tempo.stable ? { path: s.path, bpm: s.tempo.bpm } : null; } catch (_) { return null; } })()";
  async function pollBpm() {
    if (settings.bpmhud !== true || !onSoundCloud()) return;
    const r = await guestExec("vibe bpm read", BPM_READ);
    if (!r || typeof r !== "object") return;
    const c = loadBpm();
    if (c[core.trackPath(r.path)] === r.bpm) return;
    core.recordBpm(c, r.path, r.bpm);
    saveBpm();
  }
  setInterval(pollBpm, BPM_POLL_MS);

  // ---- page hook: every SoundCloud document, as early as possible (the search page asks right away) ----
  webview.addEventListener("dom-ready", () => { if (onSoundCloud()) guestExec("vibe lib", core.pageLibScript()); });

  /** A user-gesture script (play/menu clicks) through the shell's one host-checked path (app.js guestExec):
   *  nothing runs when the view is not on soundcloud.com (e.g. a sign-in page). Errors and refusals -> null. */
  function gx(label, code) {
    return guestExec(label, code, { userGesture: true }).then((r) => (r === undefined ? null : r));
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * In-page navigation: a link click SoundCloud routes itself (playback keeps going). Measured: from another page it
   * routes in-page, but a link to the route already open (/search/sounds -> /search/sounds?q=other) RELOADS the
   * document, and on a fresh document SoundCloud asks for its search before our dom-ready hook is back, so that
   * answer is missed. -> "spa" | "load" (document changed, or not on SoundCloud: a normal load).
   */
  async function openInPage(url, wantPath) {
    if (onSoundCloud()) {
      const u = JSON.stringify(url);
      const origin = await guestExec("vibe origin", "performance.timeOrigin");
      await gx("vibe nav", `(() => { const a = document.createElement("a"); a.href = ${u}; a.rel = "noopener"; ` +
        `document.body.appendChild(a); a.click(); a.remove(); return location.pathname; })()`);
      for (let i = 0; i < 10; i++) {
        await sleep(200);
        const p = await guestExec("vibe where", "location.pathname + location.search");
        if (typeof p === "string" && p.startsWith(wantPath)) {
          const now = await guestExec("vibe origin", "performance.timeOrigin");
          return now === origin ? "spa" : "load";
        }
      }
    }
    webview.loadURL(url);
    return "load";
  }
  /**
   * SoundCloud's own header search box, filled and submitted like a user would: SoundCloud routes it in-page to
   * /search?q=. -> "spa" | "load" | null (no search box on this page).
   */
  async function headerSearch(query) {
    if (!onSoundCloud()) return null;
    const origin = await guestExec("vibe origin", "performance.timeOrigin");
    const ok = await gx("vibe header search", `(() => { const i = document.querySelector("input.headerSearch__input, .headerSearch input[type=search], header form input[type=search]"); ` +
      `if (!i || !i.form) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; ` +
      `i.focus(); set.call(i, ${JSON.stringify(query)}); i.dispatchEvent(new Event("input", { bubbles: true })); ` +
      `if (i.form.requestSubmit) i.form.requestSubmit(); else i.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); ` +
      `i.blur(); return true; })()`);
    if (ok !== true) return null;
    for (let i = 0; i < 15; i++) {
      await sleep(200);
      const here = await guestExec("vibe where", "({ p: location.pathname, q: new URLSearchParams(location.search).get('q') })");
      if (here && /^\/search/.test(here.p) && typeof here.q === "string" && core.normalise(here.q) === core.normalise(query)) {
        const now = await guestExec("vibe origin", "performance.timeOrigin");
        if (now !== origin) return "load";
        // The box opens "Everything" (tracks mixed with people and playlists). SoundCloud's own "Tracks" tab link,
        // clicked in-page, gives the full tracks list for the same words.
        let tab = null; // the tabs render a moment after the route changes
        for (let j = 0; j < 10 && tab !== true; j++) {
          if (j) await sleep(250);
          tab = await gx("vibe tracks tab", `(() => { const a = document.querySelector("a[href^='/search/sounds?q=']"); ` +
            `if (!a) return false; a.click(); return true; })()`);
        }
        if (tab === true) {
          for (let j = 0; j < 15; j++) {
            await sleep(200);
            const p = await guestExec("vibe where", "location.pathname");
            if (p === "/search/sounds") break;
          }
          const now2 = await guestExec("vibe origin", "performance.timeOrigin");
          return now2 === origin ? "spa-tracks" : "load";
        }
        return "spa";
      }
    }
    return null;
  }
  // SoundCloud's two search routes; a new search always goes to the one NOT open, so it routes in-page.
  const ROUTES = ["/search/sounds", "/search"];
  const routeUrl = (route, query) => "https://soundcloud.com" + route + "?q=" + encodeURIComponent(query);
  const otherRoute = (path) => (path === ROUTES[0] ? ROUTES[1] : ROUTES[0]);

  // ---- panel ----
  let el = null, inputEl, statusEl, listEl, queueBtn, last = null, busy = false;
  function build() {
    if (el) return el;
    el = document.createElement("div");
    el.id = "vibepanel";
    el.className = "dlhide";
    const box = document.createElement("div");
    box.className = "vibebox";
    const head = document.createElement("div");
    head.className = "vibehead";
    inputEl = document.createElement("input");
    inputEl.type = "text";
    inputEl.maxLength = core.LIMITS.maxInput;
    inputEl.placeholder = "Describe a vibe: dark minimal ~125 BPM 1 hour";
    inputEl.setAttribute("autocomplete", "off");
    const go = document.createElement("button");
    go.textContent = "Search";
    go.addEventListener("click", () => vibeSearch(inputEl.value));
    head.append(inputEl, go);
    statusEl = document.createElement("div");
    statusEl.className = "vibestatus";
    listEl = document.createElement("ol");
    listEl.className = "vibelist";
    const foot = document.createElement("div");
    foot.className = "vibefoot";
    queueBtn = document.createElement("button");
    queueBtn.disabled = true;
    queueBtn.textContent = "Queue all";
    queueBtn.addEventListener("click", () => vibeQueueAll());
    const note = document.createElement("span");
    note.className = "vibenote";
    note.textContent = "From SoundCloud's own search results. BPM only where the BPM HUD measured a track here.";
    foot.append(queueBtn, note);
    box.append(head, statusEl, listEl, foot);
    el.appendChild(box);
    el.addEventListener("click", (e) => { if (e.target === el) vibeClose(); });
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); vibeClose(); }
      if (e.key === "Enter") { e.preventDefault(); vibeSearch(inputEl.value); }
    });
    document.body.appendChild(el);
    return el;
  }
  function setStatus(t) { if (statusEl) statusEl.textContent = t; }
  function vibeOpen(text) {
    build().classList.remove("dlhide");
    if (typeof text === "string") inputEl.value = text;
    inputEl.focus();
    if (!last) setStatus("Words become a SoundCloud search; ~BPM and a length (\"1 hour\", \"45 min\") rank and size the list.");
  }
  function vibeClose() { if (el) el.classList.add("dlhide"); }

  function row(t, i, parsed) {
    const li = document.createElement("li");
    const main = document.createElement("div");
    main.className = "vibemain";
    const title = document.createElement("div");
    title.className = "vibetitle";
    title.textContent = (i + 1) + ". " + t.title;
    const meta = document.createElement("div");
    meta.className = "vibemeta";
    const bits = [t.artist || t.user, core.fmtDur(t.durationSec), t.bpm ? "BPM " + t.bpm : "BPM ?"];
    if (t.genre) bits.push(t.genre);
    if (t.hits && t.hits.length) bits.push("matches: " + t.hits.join(", "));
    if (t.wholeFit && parsed.durationSec) bits.push("fills ~" + core.fmtDur(parsed.durationSec) + " alone");
    if (t.preview) bits.push("Go+ preview (30 s)");
    meta.textContent = bits.join(" \u00b7 ");
    if (!t.bpm) meta.title = "BPM unknown: the BPM HUD hasn't measured this track on this computer";
    main.append(title, meta);
    const play = document.createElement("button");
    play.textContent = "Play";
    play.addEventListener("click", () => vibePlay(t));
    li.append(main, play);
    return li;
  }

  const tracksN = (n) => n + (n === 1 ? " track" : " tracks");
  function render(res) {
    listEl.textContent = "";
    const { parsed, ranked } = res;
    ranked.slice(0, SHOW).forEach((t, i) => listEl.appendChild(row(t, i, parsed)));
    const plan = core.planQueue(ranked, parsed.durationSec);
    res.plan = plan;
    queueBtn.disabled = !plan.items.length;
    queueBtn.textContent = plan.items.length
      ? (parsed.durationSec ? `Queue all to ~${core.fmtDur(parsed.durationSec)} (${tracksN(plan.items.length)}, ${core.fmtDur(plan.totalSec)})`
        : `Queue all (${tracksN(plan.items.length)}, ${core.fmtDur(plan.totalSec)})`)
      : "Queue all";
    const known = ranked.filter((t) => t.bpm).length;
    let s = `${core.describe(parsed)} \u2014 ${tracksN(ranked.length)} from SoundCloud search "${res.q}"`;
    if (parsed.bpm) s += `, BPM known for ${known}`;
    if (parsed.durationSec && plan.items.length && !plan.within) s += ` \u2014 only ${core.fmtDur(plan.totalSec)} of playable music here`;
    setStatus(s);
  }

  async function vibeSearch(text) {
    if (busy) return null;
    const parsed = core.parseVibe(text);
    if (!parsed.query) { setStatus("Add at least one genre or mood word (e.g. \"dark minimal\"): that's what SoundCloud searches for."); return null; }
    busy = true;
    try {
      listEl.textContent = ""; queueBtn.disabled = true; queueBtn.textContent = "Queue all"; last = null;
      setStatus(`Searching SoundCloud for "${parsed.query}"\u2026`);
      const q = JSON.stringify(parsed.query);
      const since = (await guestExec("vibe seq", "window.__tunelyVibeDb ? window.__tunelyVibeDb.seq : 0")) || 0;
      // Already on this search? Clicking a link to the page you're on makes SoundCloud reload it (measured: playback
      // stops and the answer arrives before the hook is back). Use what it already answered, or open the
      // "Everything" tab for the same words (a different in-page route; its answer is read the same way).
      const here = onSoundCloud() ? await guestExec("vibe here", `(() => { const d = window.__tunelyVibeDb; ` +
        `return { path: location.pathname, q: new URLSearchParams(location.search).get("q"), has: !!(d && d.searches && d.searches.has(${q})) }; })()`) : null;
      const sameSearch = !!(here && ROUTES.includes(here.path) && typeof here.q === "string" && core.normalise(here.q) === parsed.query);
      let how, route;
      if (sameSearch && here.has) how = "same";
      else {
        how = await headerSearch(parsed.query); // SoundCloud's own search box: in-page
        if (!how) {
          route = otherRoute(here && here.path);
          how = await openInPage(routeUrl(route, parsed.query), route + "?q=");
        }
      }
      const poll = async (n, sinceSeq, enough) => {
        for (let i = 0; i < n; i++) {
          await sleep(POLL_MS);
          const r = await guestExec("vibe results", `(() => { const d = window.__tunelyVibeDb; if (!d) return null; ` +
            `const r = d.results(${q}, ${Number(sinceSeq)}); return r ? JSON.parse(JSON.stringify(r)) : null; })()`);
          if (r && Array.isArray(r.tracks) && (!enough || enough(r))) return r; // answered (an empty answer counts)
        }
        return null;
      };
      let got;
      if (how === "load") {
        // A fresh document may have asked before the hook was back: give it a moment, then route in-page once to
        // the other search tab for the same words (one more normal page view, nothing else).
        got = await poll(Math.round(8000 / POLL_MS), 0);
        if (!got && onSoundCloud()) {
          const path = await guestExec("vibe where", "location.pathname");
          const r2 = otherRoute(path);
          const s2 = (await guestExec("vibe seq", "window.__tunelyVibeDb ? window.__tunelyVibeDb.seq : 0")) || 0;
          how = (await openInPage(routeUrl(r2, parsed.query), r2 + "?q=")) === "spa" ? "spa-retry" : "load";
          got = await poll(WAIT_MS / POLL_MS, s2);
        }
      } else if (how === "spa-tracks") {
        // wait for the Tracks tab's answer; keep the Everything answer if that is all that comes
        got = await poll(WAIT_MS / POLL_MS, since, (r) => r.kinds && r.kinds.includes("tracks"));
        if (!got) got = await poll(1, since);
      } else got = await poll(WAIT_MS / POLL_MS, how === "spa" ? since : 0);
      if (!got || !Array.isArray(got.tracks)) {
        setStatus(`SoundCloud's search didn't answer within ${WAIT_MS / 1000} s (slow connection?). Try again.`);
        return { parsed, ranked: [], q: parsed.query, timeout: true };
      }
      if (!got.tracks.length) {
        setStatus(`SoundCloud's search returned nothing usable for "${parsed.query}". Try other words.`);
        return { parsed, ranked: [], q: parsed.query };
      }
      const ranked = core.rank(got.tracks, parsed, loadBpm());
      if (!ranked.length) { setStatus(`SoundCloud's search returned nothing playable for "${parsed.query}".`); return { parsed, ranked, q: got.q }; }
      last = { parsed, ranked, q: got.q, how };
      render(last);
      return last;
    } finally { busy = false; }
  }

  // ---- play / queue: SoundCloud's own buttons on the search page the user is looking at ----
  // SoundCloud renders search rows as they scroll into view: look, then scroll a screen at a time (at most 6), the
  // same as the user scrolling the list. Rows are matched by their own title link.
  const FIND_ROW = (path) => `const want = ${JSON.stringify(path)}; const rowOf = () => [...document.querySelectorAll(".searchList__item, .soundList__item")]` +
    `.find((r) => { const a = r.querySelector("a.soundTitle__title, a.sound__coverArt"); if (!a) return false; ` +
    `try { return new URL(a.getAttribute("href"), location.href).pathname.toLowerCase().replace(/\\/+$/, "") === want; } catch (_) { return false; } }); ` +
    `let row = rowOf(); for (let i = 0; !row && i < 6 && /^\\/search/.test(location.pathname); i++) { window.scrollBy(0, Math.round(innerHeight * 0.8)); ` +
    `await new Promise((r) => setTimeout(r, 300)); row = rowOf(); } ` +
    `if (row && row.scrollIntoView) row.scrollIntoView({ block: "center" });`;

  async function vibePlay(t) {
    const r = await gx("vibe play", `(async () => { ${FIND_ROW(t.path)} if (!row) return "norow"; ` +
      `const b = row.querySelector(".sc-button-play"); if (!b) return "nobutton"; if (!b.classList.contains("sc-button-pause")) b.click(); return "ok"; })()`);
    if (r === "ok") { setStatus(`Playing "${t.title}"`); return "ok"; }
    // Not on the search page any more: open the track page and press its play button.
    await openInPage(t.url, t.path);
    for (let i = 0; i < 20; i++) {
      await sleep(400);
      const ok = await gx("vibe play page", `(() => { const b = document.querySelector(".fullHero__playButton, .sound__header .sc-button-play"); ` +
        `if (!b) return false; if (!b.classList.contains("sc-button-pause")) b.click(); return true; })()`);
      if (ok) { setStatus(`Playing "${t.title}"`); return "page"; }
    }
    setStatus(`Couldn't start "${t.title}". Open it from the list on the page.`);
    return "fail";
  }

  async function addNextUp(t) {
    return gx("vibe next up", `(async () => { ${FIND_ROW(t.path)} if (!row) return "norow"; ` +
      `const more = row.querySelector(".sc-button-more"); if (!more) return "nomore"; more.click(); ` +
      `let btn = null; for (let i = 0; i < 15 && !btn; i++) { await new Promise((r) => setTimeout(r, 100)); ` +
      `btn = document.querySelector(".moreActions .addToNextUp, .moreActions button[class*='addToNextUp']"); } ` +
      `if (!btn) { document.body.click(); return "nobutton"; } btn.click(); return "ok"; })()`);
  }

  async function vibeQueueAll() {
    if (!last || !last.plan || !last.plan.items.length || busy) return null;
    busy = true;
    try {
      const items = last.plan.items;
      const first = await vibePlay(items[0]);
      if (first === "fail") return { first, added: 0 };
      if (first === "page") { setStatus(`Playing "${items[0].title}". Run the search again to queue the rest from its list.`); return { first, added: 0 }; }
      await sleep(800);
      let added = 0;
      const missed = [];
      for (const t of items.slice(1)) {
        const r = await addNextUp(t);
        if (r === "ok") added++; else missed.push(r);
        await sleep(250);
      }
      const total = core.fmtDur(last.plan.totalSec);
      setStatus(`Playing "${items[0].title}" + ${added} in Next up (${tracksN(1 + added)}, ~${total})` +
        (missed.length ? ` \u2014 ${missed.length} couldn't be added (${missed[0]})` : ""));
      return { first, added, missed };
    } finally { busy = false; }
  }

  // Cmd+K palette entry (read by app/lib/js/palette.js each time it opens)
  window.tunelyVibeCommands = () => [{
    id: "vibe-search", label: "Vibe search (e.g. dark minimal ~125 BPM 1 hour)",
    keywords: "vibe search mood genre bpm tempo playlist mix find discover hour", run: () => vibeOpen(),
  }];
  // Proof/test hooks
  window.tunelyVibe = { open: vibeOpen, close: vibeClose, search: vibeSearch, play: vibePlay, queueAll: vibeQueueAll,
    state: () => ({ last, bpmKnown: Object.keys(loadBpm()).length, open: !!el && !el.classList.contains("dlhide") }), pollBpm };
})();
