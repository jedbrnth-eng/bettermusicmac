// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// The clamp that keeps violet and SoundCloud orange out of the glass presets, and the Sea Glass fallback.
const artwork = typeof require === "function" ? require("./artwork-accent") : tunelyRequire("./artwork-accent");
// The colour matrix that makes SoundCloud's waveform canvases follow the preset.
const waveform = typeof require === "function" ? require("./waveform-tint") : tunelyRequire("./waveform-tint");
const coverPalette = typeof require === "function" ? require("./cover-palette") : tunelyRequire("./cover-palette");
// Single source of truth for theme presets, their colour tokens and the accent colours.
//
// BetterMusicMac's own presets carry `tokens`; everything they paint (the SoundCloud page through themes/tunely-base.css, the
// shell chrome, the mini-player) reads the `--cx-*` custom properties that resolve() derives from them. The stylesheets
// hold layout and backdrops only, never colour tokens (test/theme-contrast.test.js checks both that and WCAG AA).
//
// tokens: scheme "dark" | "light"; bg (page), raise (cards, inputs, hover), panel (optional third opaque surface),
// line (hairlines), text, muted, optional own `accent` (then the accent picker does not apply), optional `progress`
// (playback position; defaults to the accent), optional `onAccent`, and `glass`: the translucent chrome
// { tint, alpha, strongAlpha (menus, popovers), blur px, saturate, brightness, rim (edge light 0..1), shadow 0..1,
//   veilAlpha, veilBrightness, optional veilTint (the wash over the cover art; defaults to tint), optional strongTint }.
// `hero`: the scrim over SoundCloud's track header (it paints white text and a white waveform on a gradient taken from
// the cover, which can be nearly white): { tint, alpha, text, muted }. Without one, heroFor() picks it from the preset:
// a clear pane in the preset's own text colours on glass, a dark scrim on dark presets, a light one on light presets.
// `glassy: true` marks the Liquid Glass presets (layered translucent surfaces + lit rim on floating chrome).
// `field`: the soft colour glows of the page backdrop, [{ color: "#rrggbb" | "accent", alpha }]. Page text sits right on
// them, so resolve() lowers an alpha as far as needed to keep text AA there (a lime accent glows less than a rose one).
// At most two glows, the accent's at 0.20 and the second at 0.25: more than that reads as murky patches behind text.
//
// The shared foundation (every preset resolves these; a preset names only what differs):
// `look`: "clean" (Graphite) or "tty" (TTY): the shell and the mini-player key their per-look rules on it; without one
//   a preset is "glass" (glassy) or "flat". `radii`: "glass" | "flat" | "clean" | "sharp". `motion {dur, fast, ease}`.
// `font {ui, mono}`: font stacks; `type`: the five-step scale (display, title, body, label, caption).
// `faint`: the third text step (placeholders, disabled, decoration; held to 3:1). `lineStrong`: the boundary of inputs,
//   checkboxes and off switches (3:1). `warn`, `ok`, `error`: status text. `wash {hover, pressed, selected, well}`:
//   state fills as alphas of white (dark) or black (light); `hoverAccent: true` makes hover a wash of the accent,
//   `selected: "accent"` makes a selected row a solid accent fill with the on-accent colour as its label (inverse video).
// `defaultAccent`: the accent a saved-but-removed accent falls back to on this preset. `crt {alpha}`: scanline texture.

/** Frosted bar used by the older opaque presets: mostly opaque, a light blur (what tunely-base.css always did). */
// `veil` is the wash over the ambient cover-art backdrop that page text sits on directly: dark presets keep a third of
// the artwork and dim it just enough for their muted text to stay AA over a white cover (veilBrightness); light
// presets need more wash instead (a black cover cannot be brightened).
const flatGlass = (tint, veilBrightness, light) => ({ tint, alpha: light ? 0.92 : 0.9, strongAlpha: 0.96, blur: 14, saturate: 1.4, brightness: 1, rim: 0, shadow: 0.35,
  veilAlpha: light ? 0.92 : 0.68, veilBrightness });
/** Opaque surfaces for the flat looks (Graphite, TTY): no translucency, no blur, no rim, no veil. */
const solid = (bg, raise, panel, shadow) => ({ tint: raise, strongTint: panel, alpha: 1, strongAlpha: 1, blur: 0, saturate: 1, brightness: 1, rim: 0, shadow,
  veilTint: bg, veilAlpha: 1, veilBrightness: 1 });
const FONT_UI = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const FONT_MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace';
// TTY: one monospace face for the whole UI, from the system's own monospace stack (nothing is bundled).
const TTY_FONT = { ui: FONT_MONO, mono: FONT_MONO };
const TTY_TYPE = { display: "700 24px/1.2", title: "700 14px/1.4", body: "400 13px/1.55", label: "500 12px/1.5", caption: "400 11px/1.5", tracking: ["0", "0", "0"] };
const TTY_MOTION = { dur: "80ms", fast: "0ms", ease: "linear" };
const CLEAN_MOTION = { dur: "160ms", fast: "100ms", ease: "cubic-bezier(0.2, 0, 0, 1)" };

const coverPreset = (light) => {
  const p = coverPalette.fallbackPalette(light ? "light" : "dark"), c = p.colours;
  return { id: light ? "cover-light" : "cover", name: light ? "Cover Light" : "Cover", file: "tunely-cover.css", base: "tunely-base.css", author: "BetterMusicMac",
    swatch: [c.bg, c.accent], tokens: { scheme: p.scheme, adaptive: true, look: "clean", radii: "flat", motion: { ...CLEAN_MOTION, dur: "200ms" },
      bg: c.bg, raise: c.raise, panel: c.panel, text: c.text, muted: c.muted, faint: c.faint, line: p.vars["--cx-line"], accent: c.accent, accentName: "Follows the cover",
      glass: solid(c.bg, c.raise, c.panel, .5), hero: { tint: c.heroBg, alpha: .8, text: c.heroText, muted: c.heroMuted }, field: [] } };
};
const THEMES = [
  coverPreset(false), coverPreset(true),
  // Vanilla is SoundCloud's page as it comes; its card is neutral (the app does not show SoundCloud's brand colour as its own).
  { id: "vanilla", name: "Vanilla", file: null, author: "SoundCloud", swatch: ["#121212", "#9A9A9A"] },
  // Graphite (clean dark): neutral near-black, three opaque steps, hairlines, one quiet accent from the picker. No
  // glass, no blur, no gradient, no glow. Graphite OLED is the same on true black, where the steps are told apart by
  // slightly stronger hairlines and nothing casts a shadow; it replaces the earlier OLED preset (THEME_ALIASES).
  { id: "graphite", name: "Graphite", file: "tunely-graphite.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#0F1011", "#86C5E0"],
    tokens: { scheme: "dark", look: "clean", radii: "clean", motion: CLEAN_MOTION, bg: "#0F1011", raise: "#16171A", panel: "#1D1E22", line: "rgba(255, 255, 255, 0.08)",
      lineStrong: "#6B6D76", text: "#EDEDEF", muted: "#9C9DA3", faint: "#74757B", warn: "#E5C46B", ok: "#7FD6A4",
      wash: { hover: 0.06, pressed: 0.1, selected: 0.09, well: 0.04 }, hero: { tint: "#0F1011", alpha: 1, text: "#EDEDEF", muted: "#9C9DA3" },
      glass: solid("#0F1011", "#16171A", "#1D1E22", 0.5), scrim: 0.5, field: [] } },
  { id: "graphite-oled", name: "Graphite OLED", file: "tunely-graphite.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#000000", "#86C5E0"],
    tokens: { scheme: "dark", look: "clean", radii: "clean", motion: CLEAN_MOTION, bg: "#000000", raise: "#0B0B0C", panel: "#141416", line: "rgba(255, 255, 255, 0.12)",
      lineStrong: "#63656D", text: "#EDEDEF", muted: "#9C9DA3", faint: "#6E6F76", warn: "#E5C46B", ok: "#7FD6A4",
      wash: { hover: 0.07, pressed: 0.11, selected: 0.1, well: 0.04 }, hero: { tint: "#000000", alpha: 1, text: "#EDEDEF", muted: "#9C9DA3" },
      glass: solid("#000000", "#0B0B0C", "#141416", 0), scrim: 0.5, field: [] } },
  // TTY: a text-mode application that plays music. Soft phosphor for reading, the bright one only for state; square
  // corners, 1px rules, inverse video for selection, one monospace face. Amber is the same on a P3 tube; the amber is
  // yellow-leaning (hue 42) so it cannot be taken for SoundCloud's orange.
  { id: "tty", name: "TTY", file: "tunely-tty.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#0A0D0B", "#4BE37C"],
    tokens: { scheme: "dark", look: "tty", radii: "sharp", motion: TTY_MOTION, font: TTY_FONT, type: TTY_TYPE, crt: { alpha: 0.1 },
      bg: "#0A0D0B", raise: "#101511", panel: "#161D18", line: "rgba(127, 169, 140, 0.26)", lineStrong: "#56755F", text: "#C4EBCF", muted: "#7FA98C", faint: "#5F7F6A",
      accent: "#4BE37C", accentName: "P1 Green", onAccent: "#0A0D0B", error: "#FF8F7A", warn: "#E8C660", ok: "#4BE37C",
      wash: { hover: 0.1, pressed: 0.1, well: 0.04 }, hoverAccent: true, selected: "accent", hero: { tint: "#0A0D0B", alpha: 1, text: "#C4EBCF", muted: "#7FA98C" },
      glass: solid("#0A0D0B", "#101511", "#161D18", 0), scrim: 0.6, field: [] } },
  { id: "tty-amber", name: "TTY Amber", file: "tunely-tty.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#0D0B08", "#F2C14E"],
    tokens: { scheme: "dark", look: "tty", radii: "sharp", motion: TTY_MOTION, font: TTY_FONT, type: TTY_TYPE, crt: { alpha: 0.1 },
      bg: "#0D0B08", raise: "#15120C", panel: "#1D1911", line: "rgba(179, 162, 124, 0.26)", lineStrong: "#7A6B49", text: "#F0E2C0", muted: "#B3A27C", faint: "#85775A",
      accent: "#F2C14E", accentName: "P3 Amber", onAccent: "#0D0B08", error: "#FF8F7A", warn: "#F2C14E", ok: "#F2C14E",
      wash: { hover: 0.1, pressed: 0.1, well: 0.04 }, hoverAccent: true, selected: "accent", hero: { tint: "#0D0B08", alpha: 1, text: "#F0E2C0", muted: "#B3A27C" },
      glass: solid("#0D0B08", "#15120C", "#1D1911", 0), scrim: 0.6, field: [] } },
  // Night: deep navy with a cool glow (it was indigo with a violet accent; violet is not one of the app's colours).
  { id: "tunely-night", name: "Night", file: "tunely-night.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#0b1020", "#22d3ee"],
    tokens: { scheme: "dark", defaultAccent: "cyan", bg: "#0b1020", raise: "#161d3d", line: "rgba(140, 165, 255, 0.16)", text: "#f0f3ff", muted: "#9fa9d6", glass: flatGlass("#0b1020", 0.45),
      field: [{ color: "accent", alpha: 0.2 }, { color: "#22d3ee", alpha: 0.08 }] } },
  // Dusk: wine to ember (its plum surfaces and magenta glow moved out of the violet band).
  { id: "tunely-dusk", name: "Dusk", file: "tunely-dusk.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#1c1014", "#ff6e46"],
    tokens: { scheme: "dark", bg: "#1c1014", raise: "#301a22", line: "rgba(255, 170, 140, 0.16)", text: "#fff4ee", muted: "#c9a9b5", glass: flatGlass("#1c1014", 0.5),
      field: [{ color: "#ff6e46", alpha: 0.2 }, { color: "#b4466e", alpha: 0.16 }] } },
  // Liquid Glass (design direction B): the cover art colours the room and the chrome is glass over it. Base, tint, glass
  // and veil percentages are the direction's tokens; the glass recipe (blur + saturation, rim light) follows Glisse's
  // measurements of iOS 26 (MIT, github.com/0kzh/glisse). The backdrop is dimmed under dark glass (brightness) so
  // secondary text keeps AA over a pure white cover; light glass cannot brighten a black cover, so its secondary text
  // is darker instead. The accent comes from the cover (core/artwork-accent.js), Sea Glass when there is none.
  { id: "liquid-glass", name: "Glass Dark", file: "tunely-liquid-glass.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#0B1417", "#86C5E0"],
    tokens: { scheme: "dark", glassy: true, bg: "#0B1417", raise: "#16252A", line: "rgba(255, 255, 255, 0.13)", text: "#F5F6F6", muted: "#BFC7CA",
      glass: { tint: "#101C20", alpha: 0.58, strongAlpha: 0.86, blur: 28, saturate: 1.6, brightness: 0.5, rim: 0.28, shadow: 0.45, veilTint: "#0B1417", veilAlpha: 0.74, veilBrightness: 0.6 },
      field: [{ color: "accent", alpha: 0.2 }, { color: "#1F6F78", alpha: 0.25 }] } },
  { id: "liquid-glass-light", name: "Glass Light", file: "tunely-liquid-glass.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#EEF3F4", "#175872"],
    tokens: { scheme: "light", glassy: true, bg: "#EEF3F4", raise: "#FFFFFF", line: "rgba(11, 20, 23, 0.12)", text: "#0B1417", muted: "#222B2F",
      glass: { tint: "#FFFFFF", alpha: 0.62, strongAlpha: 0.88, blur: 28, saturate: 1.6, brightness: 1.1, rim: 0.65, shadow: 0.2, veilTint: "#EEF3F4", veilAlpha: 0.8, veilBrightness: 1.1 },
      field: [{ color: "accent", alpha: 0.2 }, { color: "#7DD3FC", alpha: 0.25 }] } },
  // Brand-book proposal ("1960s hi-fi tuner"): Walnut is its dark home, Aluminium its light option. Phosphor means
  // signal (play, active), Dial Lamp means position (progress). Both keep their own accent.
  { id: "walnut", name: "Walnut", file: "tunely-walnut.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#14110F", "#57DBA6"],
    tokens: { scheme: "dark", bg: "#14110F", raise: "#201B18", panel: "#2D2622", line: "rgba(236, 231, 223, 0.10)", text: "#ECE7DF", muted: "#A89F94",
      accent: "#57DBA6", accentName: "Phosphor", onAccent: "#14110F", progress: "#E9B872", glass: flatGlass("#14110F", 0.35) } },
  { id: "aluminium", name: "Aluminium", file: "tunely-aluminium.css", base: "tunely-base.css", author: "BetterMusicMac", swatch: ["#EEEFF1", "#0B6B4A"],
    tokens: { scheme: "light", bg: "#EEEFF1", raise: "#E2E4E8", panel: "#FFFFFF", line: "rgba(20, 17, 15, 0.12)", text: "#14110F", muted: "#5E564E",
      accent: "#0B6B4A", accentName: "Phosphor Deep", onAccent: "#FFFFFF", progress: "#E9B872", glass: flatGlass("#EEEFF1", 1, true) } },
  // Community theme inherited from BetterSoundCloud. Third-party stylesheets need a recorded `licence` to be listed.
  { id: "darkcloud", name: "Darkcloud", file: "darkCloud.css", author: "MateusRosolem", url: "https://github.com/MateusRosolem", licence: "MIT", swatch: ["#1a1a1a", "#e0e0e0"] },
];

// `light`: the value a light preset uses instead (Sea Glass itself is too pale to read on a light page).
const ACCENTS = [
  { id: "sea-glass", name: "Sea Glass", value: "#86C5E0", light: "#175872" },
  { id: "cyan", name: "Cyan", value: "#22d3ee" },
  { id: "rose", name: "Rose", value: "#fb7185" },
  { id: "amber", name: "Amber", value: "#fbbf24" },
  { id: "lime", name: "Lime", value: "#a3e635" },
  { id: "phosphor", name: "Phosphor", value: "#57DBA6" },
  { id: "dial-lamp", name: "Dial Lamp", value: "#E9B872" },
];
// Presets that were replaced: a saved id is read as its successor (and rewritten once by app/lib/js/settings.js).
const THEME_ALIASES = { "tunely-oled": "graphite-oled" };

// The defaults: Liquid Glass (dark is the fallback when the system's setting is unknown) with the Sea Glass accent.
// Nothing else hard-codes either value (test/theme-presets.test.js).
const DEFAULT_THEME = "liquid-glass";
const DEFAULT_ACCENT = "sea-glass";
const SYSTEM_THEMES = { dark: "liquid-glass", light: "liquid-glass-light" };

/** The glass preset for the system's appearance: prefersDark true / false; anything else gives the default. */
function systemTheme(prefersDark) {
  return prefersDark === false ? SYSTEM_THEMES.light : prefersDark === true ? SYSTEM_THEMES.dark : DEFAULT_THEME;
}
/**
 * The theme to start with. A new install (nothing saved) follows the system; so does an install where "follow the
 * system" was saved. A saved theme is a fixed choice and is kept, whatever the system says.
 */
function startTheme({ savedTheme, savedAuto, prefersDark } = {}) {
  const none = savedTheme === null || savedTheme === undefined;
  const auto = savedAuto === true || ((savedAuto === null || savedAuto === undefined) && none);
  return { theme: isCover(savedTheme) ? coverTheme(prefersDark) : auto ? systemTheme(prefersDark) : normaliseTheme(savedTheme), auto };
}

const aliasOf = (id) => (typeof id === "string" && Object.prototype.hasOwnProperty.call(THEME_ALIASES, id) ? THEME_ALIASES[id] : id);
const isCover = (id) => id === "cover" || id === "cover-light";
const coverTheme = (prefersDark) => prefersDark === false ? "cover-light" : "cover";
function getTheme(id) {
  const real = aliasOf(id);
  return THEMES.find((t) => t.id === real) || THEMES.find((t) => t.id === DEFAULT_THEME);
}
/** The accent a preset falls back to when the saved one no longer exists (the removed violet, the old orange). */
function defaultAccentFor(themeId) {
  const t = getTheme(themeId), own = t.tokens && t.tokens.defaultAccent;
  return own && ACCENTS.some((a) => a.id === own) ? own : DEFAULT_ACCENT;
}
/** `themeId` (optional): the preset the accent is for; an unknown accent is then that preset's default accent. */
function getAccent(id, themeId) {
  return ACCENTS.find((a) => a.id === id) || ACCENTS.find((a) => a.id === (themeId === undefined ? DEFAULT_ACCENT : defaultAccentFor(themeId)));
}
/** A saved theme / accent id as it should be used now: itself if it still exists, its successor if it was replaced,
 *  otherwise the default. Themes and accents have been removed over time, so stored settings pass through here once
 *  at start-up (app/lib/js/settings.js). */
function normaliseTheme(id) {
  const real = aliasOf(id);
  return THEMES.some((t) => t.id === real) ? real : DEFAULT_THEME;
}
function normaliseAccent(id, themeId) {
  return ACCENTS.some((a) => a.id === id) ? id : themeId === undefined ? DEFAULT_ACCENT : defaultAccentFor(themeId);
}
/** Next theme id in list order, wrapping. Unknown ids start from the first. */
function cycleTheme(id, step = 1) {
  const i = THEMES.findIndex((t) => t.id === id);
  const n = THEMES.length;
  return THEMES[(((i < 0 ? 0 : i + step) % n) + n) % n].id;
}
/** True for the BetterMusicMac presets that are driven by the accent picker (Walnut, Aluminium and TTY bring their own). */
function usesAccent(id) {
  const t = getTheme(id);
  return !!t.base && !(t.tokens && t.tokens.accent);
}
/** CSS that exposes the accent as a custom property for the theme files. */
function accentCss(accentId) {
  const a = getAccent(accentId);
  return `:root{--tunely-accent:${a.value};}`;
}

// ---- colour maths (sRGB, WCAG 2.x relative luminance) ----
const HEX = /^#([0-9a-f]{6})$/i;
function parseHex(h) {
  const m = HEX.exec(String(h));
  if (!m) throw new Error("not a #rrggbb colour: " + h);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}
const toHex = (rgb) => "#" + rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("");
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const mix = (a, b, t) => a.map((c, i) => c + (b[i] - c) * t);
const over = (tint, alpha, back) => tint.map((c, i) => c * alpha + back[i] * (1 - alpha));
const rgba = (hex, alpha) => { const [r, g, b] = parseHex(hex); return `rgba(${r}, ${g}, ${b}, ${alpha})`; };

// State fills: a thin white (dark presets) or black (light presets) wash over the surface beneath. Hover rows and
// input wells carry every kind of text; pressed and selected rows carry text and muted text.
const WASH = { hover: 0.06, well: 0.04, pressed: 0.1, selected: 0.09 };
const washOf = (tokens) => (tokens.scheme === "light" ? [0, 0, 0] : [255, 255, 255]);
const washAlpha = (tokens, name) => (tokens.wash && typeof tokens.wash[name] === "number" ? tokens.wash[name] : WASH[name]);
/** The hover fill as [rgb, alpha]: the neutral wash, or a wash of the accent (TTY). */
function hoverOf(tokens, accentHex) {
  return [tokens.hoverAccent ? parseHex(accentHex) : washOf(tokens), washAlpha(tokens, "hover")];
}
/** Opaque colours text can sit on: the solid surfaces, the glass over the brightest and darkest backdrop, and each of
 *  those again under a hover / well wash. */
function surfaces(tokens, accentHex) {
  const base = baseSurfaces(tokens).concat(fieldSurfaces(tokens, accentHex));
  const [hoverRgb, hoverAlpha] = hoverOf(tokens, accentHex);
  return base.concat(base.map((s) => over(hoverRgb, hoverAlpha, s)), base.map((s) => over(washOf(tokens), washAlpha(tokens, "well"), s)));
}
/** The alpha of a pressed / selected wash, lowered as far as needed for text and muted text to keep 4.5:1 on it. */
function stateAlpha(tokens, name, accentHex) {
  const base = baseSurfaces(tokens).concat(fieldSurfaces(tokens, accentHex)), text = parseHex(tokens.text), muted = parseHex(tokens.muted), wash = washOf(tokens);
  let a = washAlpha(tokens, name);
  const ok = () => base.every((s) => { const on = over(wash, a, s); return contrast(text, on) >= 4.5 && contrast(muted, on) >= 4.5; });
  while (a > 0 && !ok()) a = Math.max(0, +(a - 0.01).toFixed(2));
  return a;
}
/** What the backdrop glows sit on: the page colour, and for the glass presets also the cover-art veil. */
function fieldBases(tokens) {
  const g = tokens.glass, out = [parseHex(tokens.bg)];
  if (tokens.glassy) for (const back of [[255, 255, 255], [0, 0, 0]]) out.push(over(parseHex(g.veilTint || g.tint), g.veilAlpha, back.map((c) => Math.min(255, c * g.veilBrightness))));
  return out;
}
/** The glows with their alpha lowered until text and muted text keep 4.5:1 on them. */
function fieldFor(tokens, accentHex) {
  const text = parseHex(tokens.text), muted = parseHex(tokens.muted), bases = fieldBases(tokens);
  return (tokens.field || []).map((f) => {
    const hex = f.color === "accent" ? accentHex : f.color, c = parseHex(hex);
    let a = f.alpha;
    const ok = () => bases.every((b) => { const s = over(washOf(tokens), washAlpha(tokens, "hover"), over(c, a, b)); return contrast(text, s) >= 4.5 && contrast(muted, s) >= 4.5; });
    while (a > 0 && !ok()) a = Math.max(0, +(a - 0.01).toFixed(2));
    return { hex, alpha: a };
  });
}
function fieldSurfaces(tokens, accentHex) {
  const out = [];
  for (const f of fieldFor(tokens, accentHex)) for (const b of fieldBases(tokens)) out.push(over(parseHex(f.hex), f.alpha, b));
  return out;
}
function baseSurfaces(tokens) {
  const out = [parseHex(tokens.bg), parseHex(tokens.raise)];
  if (tokens.panel) out.push(parseHex(tokens.panel));
  const g = tokens.glass, tint = parseHex(g.tint);
  for (const back of [[255, 255, 255], [0, 0, 0]]) {
    const b = back.map((c) => Math.min(255, c * g.brightness));
    out.push(over(tint, g.alpha, b), over(parseHex(g.strongTint || g.tint), g.strongAlpha, b));
    out.push(over(parseHex(g.veilTint || g.tint), g.veilAlpha, back.map((c) => Math.min(255, c * g.veilBrightness))));
  }
  return out;
}
/** `colour`, moved toward the text colour only as far as needed to reach `min`:1 against every surface. */
function readable(colourHex, tokens, min, accentHex) {
  const start = parseHex(colourHex), target = parseHex(tokens.scheme === "light" ? "#000000" : "#ffffff");
  const all = surfaces(tokens, accentHex);
  for (let i = 0; i <= 50; i++) {
    const c = parseHex(toHex(mix(start, target, i / 50))); // rounded, as it will be written out
    if (all.every((s) => contrast(c, s) >= min)) return i === 0 ? colourHex : toHex(c);
  }
  return toHex(target);
}
/** Black or white, whichever reads better on `fillHex`. */
function onColour(fillHex) {
  const f = parseHex(fillHex);
  return contrast(f, [0, 0, 0]) >= contrast(f, [255, 255, 255]) ? "#000000" : "#ffffff";
}

/** The tokens BetterMusicMac's own chrome uses for a theme: its own, or the default preset's for Vanilla / third-party themes. */
function tokenOwner(t) {
  return t.tokens ? t : THEMES.find((x) => x.id === DEFAULT_THEME && x.tokens) || THEMES.find((x) => x.tokens);
}
/** True for the presets whose accent follows the playing track's cover art: the glass presets. */
function usesArtwork(id) {
  const t = getTheme(id);
  return isCover(id) || !!(t.tokens && t.tokens.glassy && !t.tokens.accent);
}
/**
 * The accent a preset really shows: its own (Walnut, Aluminium, TTY), else the picked one (its light value on a light
 * preset). On glass, a colour from the cover art (`opts.art`, "#rrggbb") leads, and nothing violet or SoundCloud
 * orange is ever shown: it becomes Sea Glass (core/artwork-accent.js).
 */
function effectiveAccent(themeId, accentId, opts) {
  const tk = tokenOwner(getTheme(themeId)).tokens;
  if (tk.adaptive) return paletteVars(tk, opts)["--cx-accent"];
  if (tk.accent) return tk.accent;
  const a = getAccent(accentId, themeId);
  const picked = tk.scheme === "light" && a.light ? a.light : a.value;
  if (!tk.glassy) return picked;
  if (opts && usesArtwork(themeId) && HEX.test(String(opts.art))) {
    const fromArt = artwork.clampAccent(opts.art, { scheme: tk.scheme });
    if (fromArt.source === "artwork") return fromArt.hex;
  }
  return artwork.clampAccent(picked, { scheme: tk.scheme, keep: true }).hex;
}

// Geometry and motion. Glass: concentric radii (window 26, pane 22, control 14, chip 8: inner = outer minus padding).
// Clean (Graphite): 12 / 10 / 6 / 4, cover art 6, and no full capsules (stateful chips take the control radius).
// Sharp (TTY): square. `art`: cover art; `pill`: stateful chips and toasts; `menu`: menus and popovers.
const GEOMETRY = { glass: ["26px", "22px", "14px", "8px"], flat: ["16px", "14px", "10px", "6px"], clean: ["12px", "10px", "6px", "4px"], sharp: ["0px", "0px", "0px", "0px"] };
const GEOMETRY_EXTRA = {
  glass: { art: "10px", pill: "999px", menu: "18px" }, flat: { art: "10px", pill: "999px", menu: "14px" },
  clean: { art: "6px", pill: "6px", menu: "10px" }, sharp: { art: "0px", pill: "0px", menu: "0px" },
};
const SPACING = ["4px", "8px", "12px", "16px", "20px", "28px"];
const MOTION = { dur: "240ms", fast: "120ms", ease: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
// The type scale: font shorthand without the family (used as `font: var(--cx-type-body) var(--cx-font-ui)`), and the
// letter-spacing of the display, title and caption steps.
const TYPE = { display: "650 28px/1.15", title: "600 17px/1.3", body: "400 13px/1.45", label: "500 12px/1.3", caption: "500 11px/1.3", tracking: ["-0.02em", "-0.01em", "0.02em"] };
// Status text: a yellow and a green on dark presets, an ochre and a deep green on light ones (never an orange).
const STATUS = { dark: { warn: "#E5C46B", ok: "#7FD6A4" }, light: { warn: "#7A5C00", ok: "#0B6B4A" } };
// Track header over SoundCloud's own cover gradient (the older opaque presets): dark presets darken it under white
// text, light presets wash it out under dark text. Either keeps 4.5:1 whatever the cover (test/glass-css.test.js).
const HERO = { tint: "#0B1417", alpha: 0.68, text: "#FFFFFF", muted: "#E3E8EA" };
const HERO_LIGHT = { tint: "#FFFFFF", alpha: 0.82, text: "#0B1417", muted: "#2C3539" };
// How clear the header pane is on glass: SoundCloud's gradient is hidden there, so the page's colour field (which the
// preset's text already reads on) shows through.
const HERO_PANE_ALPHA = 0.3;
function heroFor(tokens) {
  if (tokens.hero) return tokens.hero;
  if (tokens.glassy) return { tint: tokens.raise, alpha: HERO_PANE_ALPHA, text: tokens.text, muted: tokens.muted };
  return tokens.scheme === "light" ? HERO_LIGHT : HERO;
}
// The Rave overlay's controls sit on its visuals, which are dark whatever the preset: always this dark scrim under
// white text, and the same colour opaque when the system asks for reduced transparency.
const OVERLAY = HERO;
const ERROR = { dark: "#FFA08F", light: "#A8321F" };

function varsFor(tokens, accentHex) {
  const g = tokens.glass;
  const accent = readable(accentHex, tokens, 3, accentHex);
  const dark = tokens.scheme !== "light";
  const field = {};
  fieldFor(tokens, accentHex).forEach((f, i) => { field[`--cx-field-${i + 1}`] = rgba(f.hex, f.alpha); });
  for (let i = Object.keys(field).length + 1; i <= 4; i++) field[`--cx-field-${i}`] = "rgba(0, 0, 0, 0)";
  const set = GEOMETRY[tokens.radii] ? tokens.radii : tokens.glassy ? "glass" : "flat";
  const radii = GEOMETRY[set], extra = GEOMETRY_EXTRA[set], hero = heroFor(tokens);
  const geometry = { "--cx-r-window": radii[0], "--cx-r-pane": radii[1], "--cx-r-control": radii[2], "--cx-r-chip": radii[3], "--cx-r-art": extra.art, "--cx-r-pill": extra.pill };
  SPACING.forEach((v, i) => { geometry[`--cx-s-${i + 1}`] = v; });
  const motion = { ...MOTION, ...(tokens.motion || {}) }, type = { ...TYPE, ...(tokens.type || {}) }, font = { ui: FONT_UI, mono: FONT_MONO, ...(tokens.font || {}) };
  const status = STATUS[dark ? "dark" : "light"], wash = washOf(tokens).join(", ");
  const [hoverRgb, hoverAlpha] = hoverOf(tokens, accent);
  const inverse = tokens.selected === "accent"; // a selected row is a solid accent fill (inverse video)
  const onAccent = tokens.onAccent && accent === tokens.accent ? tokens.onAccent : onColour(accent);
  const opaque = g.blur === 0 && g.alpha === 1; // opaque surfaces: no filter at all (blur(0px) would still make a layer)
  return {
    ...field,
    ...geometry,
    // one motion curve per preset; the colour field cross-fades more slowly on a track change
    "--cx-dur": motion.dur,
    "--cx-dur-fast": motion.fast,
    "--cx-ease": motion.ease,
    "--cx-field-dur": "800ms",
    "--cx-font-ui": font.ui,
    "--cx-font-mono": font.mono,
    "--cx-type-display": type.display,
    "--cx-type-title": type.title,
    "--cx-type-body": type.body,
    "--cx-type-label": type.label,
    "--cx-type-caption": type.caption,
    "--cx-tracking-display": type.tracking[0],
    "--cx-tracking-title": type.tracking[1],
    "--cx-tracking-caption": type.tracking[2],
    "--cx-faint": readable(tokens.faint || tokens.muted, tokens, 3, accentHex),
    "--cx-line-strong": readable(tokens.lineStrong || toHex(mix(parseHex(tokens.muted), parseHex(tokens.bg), 0.4)), tokens, 3, accentHex),
    "--cx-warn": readable(tokens.warn || status.warn, tokens, 4.5, accentHex),
    "--cx-ok": readable(tokens.ok || status.ok, tokens, 4.5, accentHex),
    "--cx-waveform": accent,
    "--cx-waveform-filter": "none",
    "--cx-focus": accent,
    "--cx-pressed": `rgba(${wash}, ${stateAlpha(tokens, "pressed", accentHex)})`,
    "--cx-selected": inverse ? accent : `rgba(${wash}, ${stateAlpha(tokens, "selected", accentHex)})`,
    "--cx-on-selected": inverse ? onAccent : tokens.text,
    "--cx-scanline": tokens.crt ? `repeating-linear-gradient(to bottom, rgba(0, 0, 0, ${tokens.crt.alpha}) 0 1px, transparent 1px 3px)` : "none",
    // what dims the page behind the command palette and other modal layers
    "--cx-scrim": `rgba(0, 0, 0, ${typeof tokens.scrim === "number" ? tokens.scrim : dark ? 0.45 : 0.25})`,
    "--cx-error": readable(tokens.error || ERROR[dark ? "dark" : "light"], tokens, 4.5, accentHex),
    "--cx-hero-scrim": rgba(hero.tint, hero.alpha),
    "--cx-hero-text": hero.text,
    "--cx-hero-muted": hero.muted,
    "--cx-overlay-scrim": rgba(OVERLAY.tint, OVERLAY.alpha),
    "--cx-overlay-solid": OVERLAY.tint,
    "--cx-overlay-text": OVERLAY.text,
    "--cx-overlay-muted": OVERLAY.muted,
    "--cx-sheen": opaque ? "rgba(255, 255, 255, 0)" : dark ? "rgba(255, 255, 255, 0.06)" : "rgba(255, 255, 255, 0.5)",
    "--tunely-accent": accentHex,
    "--cx-bg": tokens.bg,
    "--cx-raise": tokens.raise,
    "--cx-panel": tokens.panel || tokens.raise,
    "--cx-line": tokens.line,
    "--cx-text": tokens.text,
    "--cx-muted": tokens.muted,
    "--cx-accent": accent,
    "--cx-accent-ink": readable(accentHex, tokens, 4.5, accentHex),
    "--cx-on-accent": onAccent,
    "--cx-progress": readable(tokens.progress || accentHex, tokens, 3, accentHex),
    "--cx-glass": rgba(g.tint, g.alpha),
    "--cx-glass-strong": rgba(g.strongTint || g.tint, g.strongAlpha),
    "--cx-glass-solid": tokens.raise,
    "--cx-glass-filter": opaque ? "none" : `blur(${g.blur}px) saturate(${g.saturate}) brightness(${g.brightness})`,
    "--cx-veil": rgba(g.veilTint || g.tint, g.veilAlpha),
    "--cx-veil-filter": opaque ? "none" : `blur(60px) saturate(${g.saturate}) brightness(${g.veilBrightness})`,
    // edge light: the lit top-left rim and its weaker reflection bottom-right (Glisse's --lg-rim-shine)
    "--cx-rim": `rgba(255, 255, 255, ${g.rim})`,
    "--cx-rim-low": `rgba(255, 255, 255, ${+(g.rim * 0.45).toFixed(3)})`,
    "--cx-edge": dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)",
    "--cx-shadow": `rgba(0, 0, 0, ${g.shadow})`,
    "--cx-hover": `rgba(${hoverRgb.join(", ")}, ${hoverAlpha})`,
    "--cx-well": `rgba(${wash}, ${washAlpha(tokens, "well")})`,
    "--cx-radius": extra.menu,
    // SoundCloud also reads some colours as bare "r,g,b" triplets
    "--cx-bg-rgb": parseHex(tokens.bg).join(","),
    "--cx-raise-rgb": parseHex(tokens.raise).join(","),
    "--cx-text-rgb": parseHex(tokens.text).join(","),
    "--cx-muted-rgb": parseHex(tokens.muted).join(","),
    "--cx-accent-rgb": parseHex(accent).join(","),
  };
}

/** The family of rules a preset's own surfaces follow: "glass", "flat" (the older opaque presets), "clean", "tty". */
const lookOf = (tokens) => (tokens.look === "clean" || tokens.look === "tty" ? tokens.look : tokens.glassy ? "glass" : "flat");
/**
 * Is the scanline texture shown? Only on a preset that has one (TTY), unless its switch was turned off, and never
 * when the system asks for reduced motion or more contrast. `theme`: what resolve() returned.
 */
function scanlinesOn(opts) {
  const o = opts || {};
  return !!o.theme && o.theme.crt === true && o.theme.shellOnly !== true && o.setting !== false && o.reducedMotion !== true && o.moreContrast !== true;
}

/**
 * Everything a surface needs to paint a preset: the resolved custom properties, the scheme, the look and whether it
 * is glass. Presets without tokens (Vanilla, the third-party themes) style only the SoundCloud page, so BetterMusicMac's own
 * chrome shows the default preset (`shellOnly`).
 */
// Overlay the complete adaptive palette on the opaque foundation. All presets reset the same foundation keys.
function paletteVars(tokens, opts) {
  const p = opts && opts.palette && opts.palette.scheme === tokens.scheme ? opts.palette : coverPalette.fallbackPalette(tokens.scheme);
  const v = { ...p.vars };
  const bases = [v["--cx-bg"], v["--cx-raise"], v["--cx-panel"]].map(parseHex);
  const pressed = bases.map(s => over(washOf(tokens), .1, s));
  for (const key of ["--cx-accent-ink", "--cx-error", "--cx-warn", "--cx-ok"]) {
    const start = parseHex(v[key]), target = tokens.scheme === "light" ? [0, 0, 0] : [255, 255, 255];
    for (let i = 0; i <= 100; i++) {
      const c = toHex(mix(start, target, i / 100));
      if (pressed.every(s => contrast(parseHex(c), s) >= 4.5)) { v[key] = c; break; }
    }
  }
  v["--cx-on-selected"] = v["--cx-text"];
  v["--tunely-accent"] = v["--cx-accent"];
  v["--cx-veil"] = v["--cx-bg"];
  v["--cx-waveform-filter"] = waveform.filterCss({ played: v["--cx-waveform"] }).match(/filter:([^;]+);/)[1];
  return v;
}
function resolve(themeId, accentId, opts) {
  const t = getTheme(themeId);
  const own = tokenOwner(t);
  return {
    id: t.id, tokensFrom: own.id, shellOnly: own !== t, scheme: own.tokens.scheme, glass: !!own.tokens.glassy,
    look: lookOf(own.tokens), crt: !!own.tokens.crt,
    accentLocked: !!own.tokens.accent, accentName: own.tokens.accentName || "",
    vars: { ...varsFor(own.tokens, effectiveAccent(t.id, accentId, opts)), ...(own.tokens.adaptive ? paletteVars(own.tokens, opts) : {}) },
  };
}

/** The preset's custom properties as one rule for the SoundCloud page ("" for presets without tokens). */
function themeVarsCss(themeId, accentId, opts) {
  const t = getTheme(themeId);
  if (!t.tokens) return "";
  const r = resolve(themeId, accentId, opts);
  const body = Object.entries(r.vars).map(([k, v]) => `${k}:${v};`).join("");
  return `html, html body, html body.theme-dark, html body.theme-light{${body}color-scheme:${r.scheme};}`;
}

/**
 * The rule that makes SoundCloud's waveform canvases follow the preset ("" for presets without tokens): played bars
 * in the preset's position colour (the accent unless the preset names another) on dark presets, in the text-grade
 * accent on light ones. The tokens tell SoundCloud to
 * paint its dark look, so its bars are white and its time labels sit on black; a light preset turns those into a
 * softened text colour on its raised surface. The comment-avatar canvas is never filtered (core/waveform-tint.js SELECTOR)
 */
const WAVEFORM_UNPLAYED_LIGHT = 0.4;
function waveformCss(themeId, accentId, opts) {
  const t = getTheme(themeId);
  if (!t.tokens) return "";
  const vars = resolve(themeId, accentId, opts).vars;
  if (t.tokens.adaptive) return waveform.filterCss({ played: vars["--cx-waveform"] });
  if (t.tokens.scheme !== "light") return waveform.filterCss({ played: vars["--cx-progress"] });
  // light: the played part is the text-grade accent (dark and saturated). A position colour made readable on a light
  // surface (Aluminium's amber) ends up a muddy brown that is hard to tell from the grey bars beside it.
  const played = vars["--cx-accent-ink"];
  // unplayed bars: a mid tone between text and surface, so the played part (the darker, coloured one) stands out; it is
  // also the colour of the time labels, which keep 4.5:1 on their box (test/waveform-tint.test.js)
  const unplayed = toHex(mix(parseHex(t.tokens.text), parseHex(t.tokens.raise), WAVEFORM_UNPLAYED_LIGHT));
  return waveform.filterCss({ played, unplayed, label: t.tokens.raise });
}

/** What the mini-player window is sent (it has no access to this module): plain colours and the look's name only. */
function miniTheme(themeId, accentHex, opts) {
  const own = tokenOwner(getTheme(themeId));
  const fallback = getAccent(defaultAccentFor(own.id));
  let accent = own.tokens.accent || (HEX.test(String(accentHex)) ? String(accentHex) : own.tokens.scheme === "light" && fallback.light ? fallback.light : fallback.value);
  if (own.tokens.glassy && !own.tokens.accent) accent = artwork.clampAccent(accent, { scheme: own.tokens.scheme, keep: true }).hex; // the page's word is not trusted
  const v = own.tokens.adaptive ? resolve(themeId, undefined, opts).vars : varsFor(own.tokens, accent);
  const keep = ["--cx-bg", "--cx-raise", "--cx-text", "--cx-muted", "--cx-accent", "--cx-on-accent", "--cx-progress", "--cx-glass", "--cx-glass-strong",
    "--cx-rim", "--cx-rim-low", "--cx-edge", "--cx-shadow", "--cx-hover", "--cx-well", "--cx-line", "--cx-panel", "--cx-faint"];
  const vars = Object.fromEntries(keep.map((k) => [k, v[k]]));
  // the still colour field behind the mini-player's glass while nothing is playing (its names take letters only)
  ["a", "b", "c"].forEach((n, i) => { vars["--cx-field-" + n] = v[`--cx-field-${i + 2}`]; });
  return { scheme: own.tokens.scheme, glass: !!own.tokens.glassy, adaptive: !!own.tokens.adaptive, look: lookOf(own.tokens), filter: v["--cx-glass-filter"], vars };
}

module.exports = {
  isCover, coverTheme, usesAccent, usesArtwork, systemTheme, startTheme, THEMES, ACCENTS, THEME_ALIASES, DEFAULT_THEME, DEFAULT_ACCENT, HERO, getTheme, getAccent, cycleTheme, accentCss,
  defaultAccentFor, scanlinesOn,
  resolve, themeVarsCss, waveformCss, miniTheme, effectiveAccent, normaliseTheme, normaliseAccent, color: { parseHex, toHex, luminance, contrast, mix, over },
};
})();
