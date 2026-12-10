// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
// Ambient cover-art backdrop behind the SoundCloud page (Settings > Custom Background).
// The backdrop is a fixed layer at z-index -1 (in an isolated #app) with pointer-events off, so it sits behind the
// classic page. It used to be z-index:auto (the old code set `style.zindex`, a no-op typo) and painted over anything not
// positioned. On SoundCloud's newer signed-in pages the whole page is an iframe beside #app, which any backdrop in #app
// covers (cover art + 50% grey wash over the track page: user report, 2026-11-04), so it is hidden while that iframe is
// on screen. Header and player bar have their own z-index, which is why they stayed clear.
(function () {
  if (window.__tunelyCustomBg) return; // once per document
  const host = document.querySelector("#app") || document.body;
  if (!host) return;
  // z-index -1 needs a stacking context to sit in: isolate the host so the layer lands above the host's own
  // background (and the body's) but below everything the page draws inside it.
  host.style.isolation = "isolate";
  const content = document.querySelector("#app .l-content");
  if (content) content.style.backgroundColor = "var(--surface-color)";

  const bg = document.createElement("div");
  bg.className = "custombg";
  bg.setAttribute("aria-hidden", "true");
  Object.assign(bg.style, {
    position: "fixed", top: "0", left: "0", width: "100%", height: "100vh",
    zIndex: "-1", pointerEvents: "none", filter: "opacity(0.8)",
  });
  // Two art layers so a track change cross-fades (the new cover fades in on the hidden layer while the old one fades
  // out) instead of blinking. Opacity only: no filter is animated, and nothing moves while a track plays.
  let still = false;
  try { still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches === true; } catch (_) { /* no media queries */ }
  const layers = [0, 1].map(() => {
    const d = document.createElement("div");
    d.className = "custombg-art";
    Object.assign(d.style, {
      position: "absolute", top: "0", left: "0", width: "100%", height: "100%", opacity: "0",
      backgroundRepeat: "no-repeat", backgroundPosition: "center", backgroundSize: "cover",
    });
    d.style.transition = still ? "none" : "opacity 800ms cubic-bezier(0.2, 0.8, 0.2, 1)";
    bg.appendChild(d);
    return d;
  });
  let front = 0;
  const blur = document.createElement("div");
  blur.className = "bgblurrer";
  Object.assign(blur.style, { position: "absolute", top: "0", left: "0", width: "100%", height: "100vh", backgroundColor: "rgba(122,122,122,0.5)" });
  bg.appendChild(blur);
  host.prepend(bg);
  window.__tunelyCustomBg = bg;

  // SoundCloud's newer signed-in pages render inside a full-page iframe (iframe.webiIframe, body.crossfade-iframe-active)
  // that is a sibling of #app. The isolated #app is painted above that non-positioned iframe, so the backdrop would
  // cover the whole page again (live check in a signed-in app, 2026-11-04). The iframe paints its own opaque page, so there is
  // nothing to show the backdrop through: hide it while that layout is on screen.
  function newLayoutOnScreen() {
    if (document.body && document.body.classList && document.body.classList.contains("crossfade-iframe-active")) return true;
    const f = document.querySelector("iframe.webiIframe");
    if (!f || !f.getBoundingClientRect) return false;
    const r = f.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // infoticker.js keeps the playing track's cover in `songinfocursongcoverurl`; only touch the style when it changes.
  // Runs after each page change (plugins/page-watch.js), after the ticker, which subscribed first.
  let shown = "";
  let hidden = null;
  function update() {
    const hide = newLayoutOnScreen();
    if (hide !== hidden) { hidden = hide; bg.style.display = hide ? "none" : ""; }
    const cover = typeof songinfocursongcoverurl === "string" ? songinfocursongcoverurl : "";
    if (cover === shown) return;
    shown = cover;
    if (!/^https:\/\//.test(cover)) { for (const l of layers) l.style.opacity = "0"; return; }
    front = 1 - front;
    layers[front].style.backgroundImage = `url("${cover.replace("t50x50", "t500x500").replace(/"/g, "%22")}")`;
    layers[front].style.opacity = "1";
    layers[1 - front].style.opacity = "0";
  }
  if (window.__tunelyPage) window.__tunelyPage.onChange(update);
  else (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push((page) => page.onChange(update)); // injected before the watcher: it subscribes us on arrival
})();
