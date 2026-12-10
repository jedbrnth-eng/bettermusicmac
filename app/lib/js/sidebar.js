// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// The left sidebar of the main window (glass presets): Home, Feed, Library, Likes, Playlists, Downloads, Stats.
// It is an element of the app's own page, next to the SoundCloud view, not something added to SoundCloud's page.
// Routes are opened through SoundCloud's own router (core/sidebar.js navScript), so the page is not reloaded and the
// music goes on; Downloads and Stats open the app's panels, which are laid out beside the sidebar (sidebar.css).
// Which item is marked follows the view's URL, also when the user moves around inside the page.
const tunelySidebar = (() => {
  "use strict";
  const core = tunelyRequire("../core/sidebar");
  const { APP_NAME } = tunelyRequire("../core/app-name");
  const SVG = "http://www.w3.org/2000/svg";
  const COVER = /^https:\/\/[a-z0-9-]+\.sndcdn\.com\/[\w\-./]+$/i; // the only thing ever put into a CSS url()
  const root = document.documentElement;
  const nav = document.getElementById("appnav");
  const field = document.getElementById("navfield");
  const buttons = new Map();
  let statsFromHere = false; // Preferences was opened by the Stats item (and not by its own menu entry)

  // ---- build: a header with the app's name, then one real button per item ----
  const name = document.createElement("div");
  name.className = "navname";
  name.textContent = APP_NAME;
  nav.appendChild(name);
  const coverthumb = document.createElement("div");
  coverthumb.className = "coverthumb";
  coverthumb.setAttribute("aria-hidden", "true");
  for (const item of core.ITEMS) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.nav = item.id;
    b.title = item.label; // the tooltip, which is all there is to read on the icon rail
    b.setAttribute("aria-label", item.label);
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", item.icon);
    svg.appendChild(path);
    const label = document.createElement("span");
    label.className = "navlabel";
    label.textContent = item.label;
    b.append(svg, label);
    b.addEventListener("click", () => activate(item));
    nav.appendChild(b);
    buttons.set(item.id, b);
  }

  const settingsOpen = () => !interfaceel.classList.contains("fadeui");
  nav.appendChild(coverthumb);
  const downloadsOpen = () => { const d = document.getElementById("dlpanel"); return !!d && !d.classList.contains("dlhide"); };
  const openPanel = () => (downloadsOpen() ? "downloads" : settingsOpen() && statsFromHere ? "stats" : null);
  const viewUrl = () => { try { return webview.getURL(); } catch (_) { return ""; } }; // throws until the view is attached

  /** Opens a path of soundcloud.com in the view: in-page when it is on SoundCloud, a normal load otherwise. */
  function navigate(path) {
    const script = core.navScript(path), url = core.pageUrl(path);
    if (!script) return Promise.resolve(false);
    if (core.isSoundCloud(viewUrl())) return guestExec("sidebar navigation", script).then((ok) => ok === 1 || (webview.loadURL(url), false));
    return Promise.resolve(webview.loadURL(url)).then(() => false, () => false); // an error page: a full load is the only way
  }

  function activate(item) {
    if (item.path) {
      closesettings();
      closeDlPanel();
      return navigate(item.path);
    }
    if (item.panel === "downloads") {
      if (downloadsOpen()) return closeDlPanel();
      closesettings();
      return openDlPanel();
    }
    if (item.panel === "stats") {
      if (settingsOpen() && statsFromHere) return closesettings();
      closeDlPanel();
      gotoSection("stats"); // opens Preferences at Listening Stats
      const heading = document.getElementById("stats"); // at once: the pane scrolls smoothly by default, which reads as "opened in the wrong place"
      if (heading) heading.scrollIntoView({ block: "start", behavior: "instant" });
      statsFromHere = true;
      if (typeof renderStats === "function") renderStats();
      sync();
    }
  }

  /** Marks the item for the open panel or the view's URL. */
  function sync() {
    if (!settingsOpen()) statsFromHere = false;
    const active = core.activeItem(viewUrl(), openPanel());
    for (const [id, b] of buttons) {
      if (id === active) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    }
  }

  /** On or off for the current preset and setting; returns whether it is on. Called with every theme apply. */
  function apply(theme) {
    const on = core.enabled({ setting: settings.sidebar, theme });
    if (on) root.dataset.sidebar = "on"; else delete root.dataset.sidebar;
    nav.hidden = !on;
    sync();
    return on;
  }

  /** The playing track's cover behind the sidebar's glass, like the backdrop the page shows (only while that is on). */
  function setCover(url) {
    if (typeof url === "string" && COVER.test(url)) {
      root.style.setProperty("--cover-thumb", `url("${url.replace(/-t\d+x\d+(\.\w+)$/, "-t120x120$1")}")`);
    } else root.style.removeProperty("--cover-thumb");
    const ok = settings.custombg !== false && typeof url === "string" && COVER.test(url);
    if (ok) field.style.setProperty("--nav-cover", `url("${url.replace(/-t\d+x\d+(\.\w+)$/, "-t500x500$1")}")`);
    else field.style.removeProperty("--nav-cover");
  }

  for (const ev of ["did-navigate", "did-navigate-in-page", "dom-ready"]) webview.addEventListener(ev, sync);
  // the panels are opened and closed from many places (menu, palette, shortcuts, their own buttons): watch their state
  new MutationObserver(sync).observe(interfaceel, { attributes: true, attributeFilter: ["class"] });
  const watchDownloads = (el) => new MutationObserver(sync).observe(el, { attributes: true, attributeFilter: ["class"] });
  new MutationObserver((records, self) => {
    const el = document.getElementById("dlpanel"); // built the first time it is opened
    if (el) { self.disconnect(); watchDownloads(el); sync(); }
  }).observe(document.body, { childList: true });

  return { navigate, sync, apply, setCover };
})();
