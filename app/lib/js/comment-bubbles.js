// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Comment bubbles in Rave mode (shell side). OFF by default (setting `commentbubbles`). The bubbles themselves are
// drawn by plugins/rave.js; their texts come from the read-only comment collector (core/crowd-pulse.js),
// which keeps a cleaned text (core/comment-clean.js) per comment ONLY while this setting is on. This file tells the
// SoundCloud page whether it is on: at every new document (dom-ready, before the page asks for its comments) and when
// the toggle changes. Off: the page forgets any text it kept. Turning it on also wakes the collector (app/lib/js/crowd-pulse.js).
(function () {
  "use strict";
  const clean = tunelyRequire("../core/comment-clean");
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };
  const isOn = () => settings.commentbubbles === true; // default off: showing other people's comment text is opt-in

  webview.addEventListener("dom-ready", () => {
    // the flag alone: the collector's hook reads it per response
    if (!isOn() || !onSoundCloud()) return;
    return guestExec("bubbles on", clean.pageScript(true));
  });

  /** Settings toggle. */
  async function commentBubblesApply(on) {
    if (!onSoundCloud()) return false;
    const r = await guestExec(on === true ? "bubbles on" : "bubbles off", clean.pageScript(on === true));
    if (typeof window.commentCollectorApply === "function") await window.commentCollectorApply(); // on: wake it; off: idle unless the creator card needs it
    return r;
  }

  function commentBubblesSet(on) {
    changeSettings("commentbubbles", on === true);
    const t = document.querySelector(".mainbar .settingitem .toggle input[name='commentbubbles']");
    if (t) t.checked = on === true;
    return commentBubblesApply(on === true);
  }

  // Cmd+K palette entry (read by app/lib/js/palette.js each time it opens)
  window.tunelyCommentBubblesCommands = () => [{
    id: "bubbles-toggle", label: `Rave mode: comment bubbles (now ${isOn() ? "on" : "off"})`,
    keywords: "rave comment bubbles comments float visualizer toggle", run: () => commentBubblesSet(!isOn()),
  }];
  window.commentBubblesApply = commentBubblesApply;
})();
