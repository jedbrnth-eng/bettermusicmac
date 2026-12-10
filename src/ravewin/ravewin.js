// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Rave window glue: start plugins/rave.js in its window role and connect it to the preload. Keys ([ ] T F Esc) are
// handled inside rave.js and come back here as fixed commands for the main process.
(function () {
  const api = window.tunelyRaveWin, R = window.__tunelyRave;
  if (!api || !R) return;
  let hinted = false;
  R.open({ cmd: (c) => api.cmd(c), showText: false });
  api.onFrame((b) => R.feed(b));
  api.onSync((s) => R.sync(s));
  api.onPrefs((p) => {
    if (!p || typeof p !== "object") return;
    R.setText(p.showText === true);
    // first open ever: the keys + "Visuals only. The stream's audio is your responsibility." (H shows it again)
    if (p.hinted !== true && !hinted) { hinted = true; R.hint(); api.cmd("hinted"); }
  });
})();
