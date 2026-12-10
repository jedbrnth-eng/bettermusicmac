// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// The accent of the glass presets comes from the playing track's cover art. This module is the pure part: which colour
// a cover "is" (dominantColour), and the clamp every accent passes before a glass preset shows it (clampAccent):
//   - violet hues are rejected (250-320 in the design rule; 244-322 here, so rounding cannot land inside),
//   - saturated orange is rejected (SoundCloud's own colour: hue 15-35; 13-37 here),
//   - colourless covers (grey, black, white) are rejected,
//   - what is left keeps its hue, with saturation capped and lightness moved to where it reads on the scheme.
// A rejected colour becomes Sea Glass. No DOM, no network: the shell hands in pixels it has already read.

const SEA_GLASS = { dark: "#86C5E0", light: "#175872" };
/** Below 0.6, so an accepted colour can never count as "saturated orange" afterwards. */
const MAX_SATURATION = 0.58;
const MIN_SATURATION = 0.15;
const VIOLET = [244, 322];
const ORANGE = [13, 37];
const ORANGE_MIN_SATURATION = 0.55;
const LIGHTNESS = { dark: [0.62, 0.76], light: [0.24, 0.32] };
const HEX = /^#([0-9a-f]{6})$/i;

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s: Math.min(1, s), l };
}
function hslToRgb({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s, hp = (((h % 360) + 360) % 360) / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = l - c / 2;
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}
const toHex = (rgb) => "#" + rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("");
const schemeOf = (opts) => (opts && opts.scheme === "light" ? "light" : "dark");
const fallback = (scheme) => ({ hex: SEA_GLASS[scheme], source: "fallback" });

/** True for a colour the glass presets must not show as an accent: violet, saturated orange, or no colour at all. */
function rejected(hex) {
  const m = HEX.exec(String(hex));
  if (!m) return true;
  const { h, s, l } = rgbToHsl([0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)));
  if (s < MIN_SATURATION || l < 0.06 || l > 0.96) return true;
  if (h >= VIOLET[0] && h <= VIOLET[1]) return true;
  return h >= ORANGE[0] && h <= ORANGE[1] && s >= ORANGE_MIN_SATURATION;
}

/**
 * The accent a glass preset may show for `hex`: { hex, source: "artwork" | "fallback" }.
 * `keep: true` leaves an accepted colour as it is (the picker's own accents are already tuned).
 */
function clampAccent(hex, opts) {
  const scheme = schemeOf(opts);
  if (rejected(hex)) return fallback(scheme);
  if (opts && opts.keep) return { hex: String(hex), source: "artwork" };
  const m = HEX.exec(String(hex));
  const c = rgbToHsl([0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)));
  const [lo, hi] = LIGHTNESS[scheme];
  return { hex: toHex(hslToRgb({ h: c.h, s: Math.min(c.s, MAX_SATURATION), l: Math.max(lo, Math.min(hi, c.l)) })), source: "artwork" };
}

const BINS = 24;
/** The cover's colourful hues, most present first, as [r, g, b]. `data` is RGBA bytes (canvas ImageData.data). */
function rankedColours(data) {
  if (!data || typeof data.length !== "number" || data.length < 4) return [];
  const bins = Array.from({ length: BINS }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let n = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.5) continue;
    n++;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    if (chroma < 0.12) continue; // grey, black and white say nothing about the cover's colour
    const bin = bins[Math.min(BINS - 1, Math.floor(rgbToHsl([r, g, b]).h / (360 / BINS)))];
    bin.w += chroma; bin.r += r * chroma; bin.g += g * chroma; bin.b += b * chroma;
  }
  if (!n) return [];
  const sorted = bins.filter((x) => x.w > 0).sort((x, y) => y.w - x.w);
  if (!sorted.length || sorted[0].w < n * 0.02) return []; // a few coloured pixels on a grey cover are not its colour
  return sorted.filter((x) => x.w >= sorted[0].w * 0.2).map((x) => [x.r / x.w, x.g / x.w, x.b / x.w].map(Math.round));
}
function dominantColour(data) {
  return rankedColours(data)[0] || null;
}

/** The accent for a cover: its most present colour that passes the clamp, else Sea Glass. */
function accentFromArtwork(data, scheme) {
  const opts = { scheme: scheme === "light" ? "light" : "dark" };
  for (const rgb of rankedColours(data)) {
    const out = clampAccent(toHex(rgb), opts);
    if (out.source === "artwork") return out;
  }
  return fallback(opts.scheme);
}

module.exports = { SEA_GLASS, MAX_SATURATION, rgbToHsl, hslToRgb, rejected, clampAccent, rankedColours, dominantColour, accentFromArtwork };
})();
