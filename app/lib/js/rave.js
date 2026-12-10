// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Rave mode (shell side). The visualizer itself runs in the SoundCloud page (plugins/rave.js); the shell only
// loads its engines on first use, opens/closes it, and asks the main process about "Open in RAVE LIVE".
// Entry points: the player-bar chip (bus action RaveMode), the Playback menu / Cmd+Shift+V (appReqRave), the palette.

let raveLiveKnown = null; // null = not asked yet; true/false = installed (refreshed every open)

function raveLiveCheck() {
  return Promise.resolve(tunelyApi.raveLiveAvailable ? tunelyApi.raveLiveAvailable() : null)
    .then((r) => { raveLiveKnown = !!(r && r.ok && r.available === true); return raveLiveKnown; }, () => { raveLiveKnown = false; return false; });
}

// Settings -> Rave plays: "all" or "liked" (presets liked with K, kept in the page's Rave settings). Only these two
// values ever reach the page.
function ravePlaysScript() {
  return "window.__tunelyRavePlays = " + JSON.stringify(settings.raveplays === "liked" ? "liked" : "all") + "; true";
}
{
  const sel = document.querySelector(".mainbar .settingitem .manualinp select[name='raveplays']");
  if (sel) sel.addEventListener("change", () => guestExec("rave plays", ravePlaysScript())); // ui.js saves the value
}

async function raveOpen() {
  // the page may have reloaded since startup injected the plugin
  if (!(await guestExec("rave present", "!!window.__tunelyRave"))) await addscript("plugins/rave.js");
  if (!(await guestExec("rave engines", "!!(window.__tunelyRaveLooks && window.__tunelyButterchurn)"))) {
    await addscript("plugins/rave-looks.js");
    await addscript("plugins/rave-vendor.js");
  }
  await guestExec("rave plays", ravePlaysScript());
  const live = await raveLiveCheck();
  try { webview.focus(); } catch (_) { /* not attached yet */ } // keys ([ ] A Esc) go to the page
  return guestExec("rave open", "window.__tunelyRave ? window.__tunelyRave.open(" + JSON.stringify({ raveLive: live }) + ") : false");
}

async function raveToggle() {
  const isOpen = await guestExec("rave state", "!!(window.__tunelyRave && window.__tunelyRave.isOpen())");
  if (isOpen) return guestExec("rave close", "window.__tunelyRave.close()");
  return raveOpen();
}

async function raveOpenRaveLive() {
  const r = await Promise.resolve(tunelyApi.openRaveLive ? tunelyApi.openRaveLive() : null).catch(() => null);
  if (!r || !r.ok) { console.warn("[rave] RAVE LIVE: " + ((r && r.error) || "unavailable")); return false; }
  guestExec("rave close", "window.__tunelyRave && window.__tunelyRave.close()");
  return true;
}

tunelyApi.on("appReqRave", () => raveToggle());
raveLiveCheck();

// ---- Rave window (pop-out for OBS) ----
// The main process owns the window (src/main/ravewin.js). Once its page is up it says "on": we make sure the page has
// the engines' catalogue + the frame packer, and ask plugins/rave.js to start feeding (popout(true)). Frames and sync
// come back here from the page and are relayed to main ONLY while the pop-out is on. "off" (window closed) stops the
// feed in the page; nothing is relayed after it.
let ravePopOn = false, ravePopCloseOverlay = false;

function ravePopToggle(fromButton) {
  // the overlay's Pop out button moves the visuals out: open (never toggle), then close the in-app overlay
  ravePopCloseOverlay = fromButton === true;
  tunelyApi.raveWindow(fromButton === true ? "open" : "toggle");
}

async function ravePopStart() {
  if (!(await guestExec("rave present", "!!window.__tunelyRave"))) await addscript("plugins/rave.js");
  if (!(await guestExec("rave frame", "!!window.__tunelyRaveFrame"))) await addscript("plugins/rave-frame.js");
  if (!(await guestExec("rave engines", "!!(window.__tunelyRaveLooks && window.__tunelyButterchurn)"))) {
    await addscript("plugins/rave-looks.js"); // the catalogue (preset ids) must match the window's copy
    await addscript("plugins/rave-vendor.js");
  }
  await guestExec("rave plays", ravePlaysScript());
  ravePopOn = true; // before popout(true): its first sync message must not be dropped
  const ok = await guestExec("rave popout", "window.__tunelyRave ? window.__tunelyRave.popout(true) : false");
  if (!ok) { ravePopOn = false; tunelyApi.raveWindow("close"); return false; }
  if (ravePopCloseOverlay) { ravePopCloseOverlay = false; guestExec("rave close", "window.__tunelyRave && window.__tunelyRave.close()"); }
  return true;
}

function ravePopStop() {
  ravePopOn = false;
  ravePopCloseOverlay = false;
  guestExec("rave popout off", "window.__tunelyRave ? window.__tunelyRave.popout(false) : false");
}

tunelyApi.on("appReqRavePop", (what) => {
  if (what === "on") ravePopStart();
  else if (what === "off") ravePopStop();
  else if (what === "next" && ravePopOn) guestExec("rave next", "window.__tunelyRave && window.__tunelyRave.next()");
  else if (what === "prev" && ravePopOn) guestExec("rave prev", "window.__tunelyRave && window.__tunelyRave.prev()");
});

webview.addEventListener("ipc-message", (e) => {
  if (e.channel !== "tunely-rave" || !ravePopOn) return;
  if (e.args[0] === "frame") tunelyApi.raveFrame(e.args[1]);
  else if (e.args[0] === "sync") tunelyApi.raveSync(e.args[1]);
});
// a full page reload drops the page's feed: re-arm it once the page is back (startup injects the plugins ~2 s in)
webview.addEventListener("dom-ready", () => { if (ravePopOn) setTimeout(() => { if (ravePopOn) ravePopStart(); }, 3000); });
