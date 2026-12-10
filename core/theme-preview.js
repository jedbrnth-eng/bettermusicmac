// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// What a card of the theme picker shows (app/lib/js/ui.js draws it): a small picture of the preset made from the
// preset's own resolved tokens, so a card cannot promise something the theme does not do. No DOM.

/**
 * `theme`: a THEMES entry. `resolved`: what core/themes.js resolve() returned for it (with the picked accent).
 * Presets without tokens (Vanilla, third-party themes) only restyle SoundCloud's page: their card shows their own
 * two swatch colours and says so, instead of the app's default look that resolve() falls back to for the shell.
 */
function previewModel(theme, resolved) {
  if (!theme.tokens) {
    return { own: false, look: "page", page: theme.swatch[0], side: theme.swatch[0], text: theme.swatch[1], muted: theme.swatch[1], accent: theme.swatch[1], progress: theme.swatch[1],
      selected: theme.swatch[1], line: "transparent", radius: "4px", font: "inherit", sample: "Aa", glows: [], note: "Styles SoundCloud's page only" };
  }
  const v = resolved.vars;
  const palettes = theme.tokens.adaptive ? [135, 220, 80].map(h => {
    const p = typeof require === "function" ? require("./cover-palette") : tunelyRequire("./cover-palette");
    return p.derive({ seeds: [{ h, C: .15 }] }, resolved.scheme).colours;
  }) : undefined;
  const glows = resolved.glass ? ["--cx-field-1", "--cx-field-2"].map((k) => v[k]).filter((c) => !/, 0\)$/.test(c)) : [];
  return {
    own: true, look: resolved.look, page: v["--cx-bg"], side: resolved.glass ? v["--cx-glass"] : v["--cx-raise"], text: v["--cx-text"], muted: v["--cx-muted"],
    accent: v["--cx-accent"], progress: v["--cx-progress"], selected: v["--cx-selected"], line: v["--cx-line"], radius: v["--cx-r-chip"], font: v["--cx-font-ui"],
    sample: resolved.look === "tty" ? "aa" : "Aa", glows, palettes, note: theme.tokens.adaptive ? "Follows the cover" : "",
  };
}

// The order inside the dark group: the default first, then the newest presets; the rest keep the registry's order.
const LEAD = ["liquid-glass", "graphite", "graphite-oled", "tty", "tty-amber"];
/** The picker's groups, in order: [{ title, themes }]. Every theme is in exactly one. */
function groups(themes) {
  const rank = (t) => { const i = LEAD.indexOf(t.id); return i === -1 ? LEAD.length : i; };
  const own = themes.filter((t) => t.tokens && !t.tokens.adaptive);
  const dark = own.filter((t) => t.tokens.scheme !== "light").map((t, i) => [t, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([t]) => t);
  return [
    { title: "Adaptive", themes: themes.filter((t) => t.id === "cover") },
    { title: "Dark", themes: dark },
    { title: "Light", themes: own.filter((t) => t.tokens.scheme === "light") },
    { title: "SoundCloud's page only", themes: themes.filter((t) => !t.tokens) },
  ].filter((g) => g.themes.length);
}

module.exports = { previewModel, groups };
})();
