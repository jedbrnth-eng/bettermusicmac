// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Comment collector + Crowd Pulse for creators (shell side). The listener-facing Crowd Pulse (heat ribbon, DROP / HYPE
// markers, "Drop in 0:08", the D key) was removed. What is left: the read-only comment collector (core/crowd-pulse.js)
// and its page side (plugins/crowd-pulse.js), which feed two features: the creator card on your own uploads (setting
// `creatorpulse`, default on) and Rave mode's comment bubbles (setting `commentbubbles`, default off). The shell
// injects them at dom-ready only while one of those two is on. Saved `crowdpulse` / `pulsedrophint` values from older
// versions are simply never read.
(function () {
  "use strict";
  const core = tunelyRequire("../core/crowd-pulse");
  const creatorCore = tunelyRequire("../core/creator-pulse"); // Crowd Pulse for creators (your own uploads only)
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };
  const creatorOn = () => settings.creatorpulse !== false; // creator card on your own uploads, default on
  const bubblesOn = () => settings.commentbubbles === true;
  const isOn = () => creatorOn() || bubblesOn(); // the collector runs only while a feature needs it
  const creatorScript = (on) => `window.__tunelyCreatorOn = ${on === true}; window.__tunelyPulse && window.__tunelyPulse.setCreator ? window.__tunelyPulse.setCreator(${on === true}) : ${on === true}`;

  async function inject() {
    await guestExec("pulse lib", core.pageLibScript());
    await guestExec("creator lib", creatorCore.pageLibScript());
    await guestExec("creator flag", creatorScript(creatorOn()));
    return addscript("plugins/crowd-pulse.js");
  }

  // Every new document: library + hook as early as possible (the track page asks for its comments right away).
  webview.addEventListener("dom-ready", async () => {
    if (!isOn() || !onSoundCloud()) return;
    await inject();
  });

  /** A setting changed: on = inject (or wake) the page side; off = hook idle, nothing drawn. */
  async function commentCollectorApply() {
    const on = isOn();
    if (!on) return guestExec("pulse off", "window.__tunelyPulseOn = false; window.__tunelyPulse ? window.__tunelyPulse.setEnabled(false) : false");
    if (!onSoundCloud()) return false;
    if (await guestExec("pulse present", "!!window.__tunelyPulse")) {
      await guestExec("pulse on", "window.__tunelyPulseOn = true; window.__tunelyPulse.setEnabled(true)");
      return guestExec("creator flag", creatorScript(creatorOn()));
    }
    return inject();
  }

  /** Settings toggle for the creator card. */
  function creatorPulseApply() { return commentCollectorApply(); }

  window.commentCollectorApply = commentCollectorApply;
  window.creatorPulseApply = creatorPulseApply;
})();
