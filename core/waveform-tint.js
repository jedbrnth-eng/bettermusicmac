// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// SoundCloud draws a track's waveform on canvases: played bars in its own orange, the rest white, time labels on black
// boxes. A canvas cannot be restyled, but it can be filtered: one SVG colour matrix, handed to CSS as a data URL, maps
// those three colours to the ones the preset wants and leaves the alpha alone. This module is the maths and the CSS
// text; core/themes.js picks the colours. No DOM: nothing is added to SoundCloud's page except the rule.
//
// The map is affine and fixed by three anchors: black, white and SoundCloud's orange. A colour c becomes
//   c + dK * k(c) + dW * p(c) + dA * q(c)
// where dK / dW / dA are how far each anchor has to move, and k, p, q are the weights that are 1 at their own anchor
// and 0 at the other two (p and q are the smallest such weights, k = 1 - p - q). With black and white left alone this
// is "identity plus (accent - orange) along the orange axis": every grey stays exactly what it was.

/** What SoundCloud paints. Played bars are a gradient rgb(255, 61..73, 0); the middle of it stands for all of it. */
const SOURCE = { played: [255, 67, 0], unplayed: [255, 255, 255], label: [0, 0, 0] };
/** The bar canvas and the label canvas. The canvas between them (.waveformCommentsNode) holds commenters' avatars. */
const SELECTOR = ".waveform__layer > canvas:not(.waveformCommentsNode)";
const FILTER_ID = "t";
const HEX = /^#([0-9a-f]{6})$/i;

function parse(hex) {
  const m = typeof hex === "string" ? HEX.exec(hex) : null;
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) : null;
}

/**
 * The 4x5 colour matrix (20 numbers, row by row, as feColorMatrix takes them) that turns SoundCloud's played colour
 * into `played`, and optionally its white bars into `unplayed` and its black label boxes into `label` ("#rrggbb").
 * null when any colour given is not a colour.
 */
function tintMatrix(colours) {
  const c = colours || {};
  const accent = parse(c.played);
  const white = c.unplayed === undefined ? [1, 1, 1] : parse(c.unplayed);
  const black = c.label === undefined ? [0, 0, 0] : parse(c.label);
  if (!accent || !white || !black) return null;
  const o = SOURCE.played.map((v) => v / 255);
  const s = o[0] + o[1] + o[2], n = o[0] * o[0] + o[1] * o[1] + o[2] * o[2], det = 3 * n - s * s;
  const p = o.map((v) => (n - s * v) / det); // 1 at white, 0 at orange
  const q = o.map((v) => (3 * v - s) / det); // 0 at white, 1 at orange
  const out = [];
  for (let i = 0; i < 3; i++) {
    const dK = black[i], dW = white[i] - 1, dA = accent[i] - o[i];
    for (let j = 0; j < 3; j++) out.push((i === j ? 1 : 0) + dW * p[j] + dA * q[j] - dK * (p[j] + q[j]));
    out.push(0, dK);
  }
  out.push(0, 0, 0, 1, 0);
  return out;
}

/** What the matrix does to one colour ([r, g, b] 0-255, clamped as the filter clamps). */
function applyMatrix(m, rgb) {
  const c = rgb.map((v) => v / 255);
  return [0, 1, 2].map((i) => Math.max(0, Math.min(255, 255 * (m[i * 5] * c[0] + m[i * 5 + 1] * c[1] + m[i * 5 + 2] * c[2] + m[i * 5 + 4]))));
}

/** The matrix as a CSS filter value: an SVG filter in a data URL (sRGB, so the numbers mean what they say). */
function filterValue(matrix) {
  const values = matrix.map((v) => String(+v.toFixed(4))).join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><filter id="${FILTER_ID}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${values}"/></filter></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}#${FILTER_ID}")`;
}

/** One CSS rule for the SoundCloud page, or "" when the colours are not usable (the waveform then stays as it is). */
function filterCss(colours) {
  const m = tintMatrix(colours);
  return m ? `${SELECTOR}{filter:${filterValue(m)} !important;}` : "";
}

module.exports = { SOURCE, SELECTOR, tintMatrix, applyMatrix, filterValue, filterCss };
})();
