// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// BPM and key HUD (shell side). The readout and its analysers live in the SoundCloud page (plugins/bpm-hud.js); the
// maths is core/bpm-key.js. OFF by default (setting `bpmhud`): it costs some CPU while a track plays. Off = nothing is
// injected at dom-ready; switching it off on a live page stops the page side (no timers, analysers disconnected).
(function () {
  "use strict";
  const core = tunelyRequire("../core/bpm-key");
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };
  const isOn = () => settings.bpmhud === true;

  webview.addEventListener("dom-ready", async () => {
    if (!isOn() || !onSoundCloud()) return;
    await guestExec("bpm lib", core.pageLibScript(true));
    addscript("plugins/bpm-hud.js");
  });

  /** Settings toggle: on = inject (or wake) the page side; off = page side stops and removes the readout. */
  async function bpmHudApply(on) {
    if (!on) return guestExec("bpm off", "window.__tunelyBpmOn = false; window.__tunelyBpm ? window.__tunelyBpm.setEnabled(false) : false");
    if (!onSoundCloud()) return false;
    if (await guestExec("bpm present", "!!window.__tunelyBpm")) return guestExec("bpm on", "window.__tunelyBpmOn = true; window.__tunelyBpm.setEnabled(true)");
    await guestExec("bpm lib", core.pageLibScript(true));
    return addscript("plugins/bpm-hud.js");
  }

  function bpmHudSet(on) {
    changeSettings("bpmhud", on === true);
    const t = document.querySelector(".mainbar .settingitem .toggle input[name='bpmhud']");
    if (t) t.checked = on === true;
    return bpmHudApply(on === true);
  }

  // Cmd+K palette entry (read by app/lib/js/palette.js each time it opens)
  window.tunelyBpmHudCommands = () => [{
    id: "bpm-toggle", label: `BPM and key in the player bar (now ${isOn() ? "on" : "off"})`,
    keywords: "bpm tempo key camelot dj hud player bar toggle", run: () => bpmHudSet(!isOn()),
  }];
  window.bpmHudApply = bpmHudApply;
})();
