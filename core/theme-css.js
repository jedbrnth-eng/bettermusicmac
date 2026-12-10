// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Keeps exactly one set of theme CSS inserted into the SoundCloud view.
// Calls are serialised: the view fires did-stop-loading several times per page, and overlapping
// insert/remove cycles used to orphan CSS keys, so a theme switch (esp. to Vanilla) left the
// previous theme's styles behind.

function createThemeCss(view) {
  let keys = [];
  let chain = Promise.resolve();
  async function run(cssList) {
    const old = keys;
    keys = [];
    for (const k of old) {
      try { await view.removeInsertedCSS(k); } catch (_) { /* navigation already dropped it */ }
    }
    const fresh = [];
    try {
      for (const css of cssList) fresh.push(await view.insertCSS(css));
    } finally {
      keys = fresh;
    }
  }
  return {
    apply(cssList) {
      const p = chain.then(() => run(cssList));
      chain = p.catch(() => {});
      return p;
    },
    get size() { return keys.length; },
  };
}

/**
 * Orders the two ways colour reaches the SoundCloud page: the theme (its stylesheets, read asynchronously, plus the
 * token rules) and the accent taken from the playing track's cover, which arrives whenever its image has loaded.
 *   themeCss, artCss   two createThemeCss() holders: the theme's CSS, and the small token rules re-resolved for a cover
 *   readSheets()       -> Promise<string[]>, the theme's stylesheets (slow: file reads through the main process)
 *   tokensCss(art)     -> string[], the token rules for the current theme with that cover accent ("#rrggbb" or null)
 *   paintShell(art)    repaints the app's own chrome
 * The rules it keeps:
 *   - the theme's own rules always carry the picked accent; only the cover's rule (after them, so it wins) carries
 *     the cover's accent, so taking the cover's rule away leaves the page on the picked accent, like the shell;
 *   - the cover's rule is resolved when it is inserted, after the theme, so a cover that arrived during a read is in it;
 *   - after a theme is inserted the cover's rule is put back after it (the later rule wins), not just removed;
 *   - of two overlapping theme swaps only the newer one is inserted.
 */
function createThemeSync({ themeCss, artCss, readSheets, tokensCss, paintShell }) {
  let art = null, generation = 0;
  const artRule = () => artCss.apply(art ? tokensCss(art) : []);
  return {
    get art() { return art; },
    async applyTheme() {
      const mine = ++generation;
      paintShell(art);
      let sheets;
      try { sheets = await readSheets(); } catch (_) { return false; } // the page keeps what it has
      if (mine !== generation) return false; // a newer swap started while this one was reading
      try {
        await themeCss.apply(tokensCss(null).concat(sheets)); // the picked accent; the cover's accent lives in artCss only
        await artRule();
      } catch (_) { return false; }
      return true;
    },
    async setArt(hex) {
      const next = hex || null;
      if (next === art) return false;
      art = next;
      paintShell(art);
      try { await artRule(); } catch (_) { /* the page is navigating: the next theme apply carries it */ }
      return true;
    },
  };
}

module.exports = { createThemeCss, createThemeSync };
})();
