// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// The Cover theme takes the whole room from the playing track's cover: page, surfaces, text, accent, waveform. This
// module is the pure part: pixels (or hues already read from them) in, a complete palette out. It is a port of the
// designer's reference implementation (cover_palette.py); the numbers below are that script's numbers and the tests
// hold this file to its outputs. No DOM, no network, no storage, nothing to load: the shell hands in the pixels.
//
// Why any cover is readable: the cover decides hue and how much colour, never how light a surface is. Surfaces sit at
// fixed OKLCH lightness, text starts far from them, and ensure() moves a colour away from the surfaces until the WCAG
// ratio it needs holds on every one of them (each surface also under the hover wash and the selected-row wash).
// The accent is never violet and never saturated orange; a violet or orange cover may tint the room at half strength.
//
//   derive(source, scheme)   -> palette      source: { data, width, height } | { seeds } | analyse()'s result
//   analyse(data, w, h)      -> { count, share, seeds }   the cover's reading, small enough to cache
//   mix(a, b, t)             -> palette      the cross-fade between two palettes, readable at every t
//   fallbackPalette(scheme)  -> palette      no cover (Graphite's tokens with Sea Glass)

// ------------------------------------------------------------------ constants (cover_palette.py, same names)
const BINS = 24;                 // hue histogram, 15 degrees per bin (OKLCH hue)
const MIN_PIXEL_CHROMA = 0.04;   // OKLCH C below this = a grey pixel, it carries no hue vote
const MIN_CHROMA_SHARE = 0.05;   // under 5% coloured pixels the cover counts as greyscale
const KEEP_RATIO = 0.20;         // candidate hues: bins with at least 20% of the heaviest bin's weight
const SURF = {                   // OKLCH lightness of bg / raise / panel, tint chroma cap, tint = seed chroma * k
  dark: { L: [0.165, 0.205, 0.245], capC: 0.035, k: 0.50, step: [1.0, 1.1, 1.2] },
  light: { L: [0.955, 0.915, 0.985], capC: 0.022, k: 0.25, step: [1.0, 1.2, 0.6] },
};
const BANNED_BG_FACTOR = 0.5;    // violet / orange covers tint the room at half strength
const TEXT = {                   // [L, C] starting points; ensure() only ever moves them away from the surfaces
  dark: { text: [0.955, 0.012], muted: [0.78, 0.030], faint: [0.62, 0.030] },
  light: { text: [0.20, 0.020], muted: [0.42, 0.030], faint: [0.56, 0.030] },
};
const ACCENT = { dark: { L: 0.80, Cmin: 0.07, Cmax: 0.14 }, light: { L: 0.45, Cmin: 0.07, Cmax: 0.13 } };
const ACCENT_MIN_SEED_C = 0.05;
const ROTATE_STEP = 2, ROTATE_MAX = 60, ROTATE_MARGIN = 6; // degrees: "snap to the nearest allowed hue"
const WASH_HOVER = 0.06, WASH_PRESSED = 0.10, WASH_SELECTED = 0.14; // hover / pressed = white or black wash; selected = accent wash
const HERO_ALPHA = 0.80;         // scrim over SoundCloud's cover gradient (always dark)
const WAVE_ALPHA = 0.75;         // SoundCloud paints its bars at 75% opacity
const LINE_ALPHA = { dark: 0.10, light: 0.12 };
const NEED = Object.freeze({ text: 4.5, muted: 4.5, faint: 3.0, accent: 3.0, accentInk: 4.5, onAccent: 4.5, status: 4.5, hero: 4.5, waveform: 3.0 });
const FALLBACK_ACCENT = Object.freeze({ dark: "#86C5E0", light: "#175872" }); // Sea Glass (core/artwork-accent.js)
const FALLBACK = {               // no cover, or the read failed: the Graphite tokens
  dark: { bg: "#0F1011", raise: "#16171A", panel: "#1D1E22", text: "#EDEDEF", muted: "#9C9DA3", faint: "#74757B" },
  light: { bg: "#F4F4F5", raise: "#EAEAEC", panel: "#FFFFFF", text: "#18181B", muted: "#55565E", faint: "#74757D" },
};
const STATUS = {                 // the fixed status colours (SPEC B.4); each is run through ensure() on the derived surfaces
  dark: { error: "#FFA08F", warn: "#E5C46B", ok: "#7FD6A4" },
  light: { error: "#A8321F", warn: "#7A5C00", ok: "#0B6B4A" },
};
const HERO_TEXT = [255, 255, 255], HERO_MUTED = [227, 232, 234]; // SoundCloud's header text is white: #FFFFFF, #E3E8EA
// The accent clamp, in HSL like core/artwork-accent.js. VIOLET is deliberately wider than the app's 244-322 (and the
// owner's 250-320): periwinkle and hot pink still read as violet at accent lightness. ORANGE is 13-37 around the
// owner's 15-35, at saturation 0.55 where the rule says 0.6, so rounding cannot land inside.
const VIOLET = [228, 335], ORANGE = [13, 37], ORANGE_MIN_S = 0.55, MIN_S = 0.15;
const MAX_SEED_CHROMA = 0.5;     // beyond anything sRGB holds (about 0.32); only tames hand-made seeds
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
const HEX = /^#([0-9a-f]{6})$/i;
const COLOUR_KEYS = ["bg", "raise", "panel", "text", "muted", "faint", "accent", "accentInk", "onAccent", "waveform", "heroBg", "heroText", "heroMuted", "error", "warn", "ok"];
const ACCENT_FAMILY = { accent: true, accentInk: true, waveform: true };

// ------------------------------------------------------------------ colour maths (written to give Python's numbers)
const DEG = 180 / Math.PI, RAD = Math.PI / 180;
/** Python's %: the result takes the sign of the divisor. */
const mod = (x, m) => { const r = x % m; return r < 0 ? r + m : r; };
/** Python's round(): halves go to the even neighbour. */
function round(x) {
  const f = Math.floor(x), d = x - f;
  return d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1;
}
const linear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) LIN[i] = linear(i);
/** sRGB channel 0-255 (whole or not: a wash over a surface is not whole) to linear light. */
const lin = (c) => (Number.isInteger(c) && c >= 0 && c <= 255 ? LIN[c] : linear(c));
const unlin = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const parse = (hex) => { const m = typeof hex === "string" ? HEX.exec(hex) : null; return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
const toHex = (c) => "#" + c.map((v) => Math.max(0, Math.min(255, round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
/** WCAG 2.x contrast ratio of two [r, g, b] colours. */
function cr(a, b) {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const over = (fg, a, bg) => [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
const cbrt = (x) => { const r = Math.pow(Math.abs(x), 1 / 3); return x < 0 ? -r : r; };
function rgbToOklab(c) {
  const r = lin(c[0]), g = lin(c[1]), b = lin(c[2]);
  const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
/** OKLCH to sRGB [r, g, b] 0-255 (whole numbers); chroma is reduced in 5% steps until the colour is inside sRGB. */
function oklch(L, C, H) {
  L = Math.max(0, Math.min(1, L));
  let r = 0, g = 0, bl = 0;
  for (let i = 0; i < 200; i++) {
    const a = C * Math.cos(H * RAD), b = C * Math.sin(H * RAD);
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
    r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    if (Math.min(r, g, bl) >= -1e-4 && Math.max(r, g, bl) <= 1 + 1e-4) break;
    C *= 0.95;
  }
  return [r, g, bl].map((v) => Math.max(0, Math.min(255, round(unlin(Math.max(0, Math.min(1, v)))))));
}
function toLch(c) {
  const [L, a, b] = rgbToOklab(c);
  return [L, Math.hypot(a, b), mod(Math.atan2(b, a) * DEG, 360)];
}
function hsl(c) {
  const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? mod((g - b) / d, 6) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [mod(h * 60, 360), Math.min(1, s), l];
}
const isViolet = (c) => { const [h, s] = hsl(c); return s >= MIN_S && h >= VIOLET[0] && h <= VIOLET[1]; };
const isOrange = (c) => { const [h, s] = hsl(c); return h >= ORANGE[0] && h <= ORANGE[1] && s >= ORANGE_MIN_S; };
/** True for an accent the owner's rule forbids: the violet family, or saturated (SoundCloud) orange. */
const bannedRgb = (c) => isViolet(c) || isOrange(c);
const minCr = (fg, list) => { let r = Infinity; for (const s of list) r = Math.min(r, cr(fg, s)); return r; };

// ------------------------------------------------------------------ step 1: read the cover
const EMPTY = () => ({ n: 0, share: 0, cands: [] });
const isBytes = (d) => { const t = Object.prototype.toString.call(d); return t === "[object Uint8ClampedArray]" || t === "[object Uint8Array]"; };
const isSize = (n) => Number.isInteger(n) && n > 0;

/** RGBA bytes to { n: counted pixels, share: coloured / counted, cands: [{ h, C, w }] heaviest first }. */
function read(data, width, height) {
  if (!isBytes(data) || !isSize(width) || !isSize(height) || data.length !== width * height * 4) return EMPTY();
  const w = new Float64Array(BINS), sa = new Float64Array(BINS), sb = new Float64Array(BINS), cnt = new Float64Array(BINS);
  let n = 0, chromaN = 0;
  for (let i = 0; i < data.length - 3; i += 4) {
    if (data[i + 3] < 128) continue;
    n++;
    const r = LIN[data[i]], g = LIN[data[i + 1]], b = LIN[data[i + 2]];
    const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    const C = Math.hypot(A, B);
    if (C < MIN_PIXEL_CHROMA) continue;
    chromaN++;
    const k = Math.min(BINS - 1, Math.trunc(mod(Math.atan2(B, A) * DEG, 360) / (360 / BINS)));
    w[k] += C; sa[k] += A; sb[k] += B; cnt[k]++;
  }
  if (n === 0) return EMPTY();
  const share = chromaN / n;
  if (share < MIN_CHROMA_SHARE) return { n, share, cands: [] };
  const live = [];
  for (let k = 0; k < BINS; k++) if (w[k] > 0) live.push(k);
  live.sort((x, y) => w[y] - w[x]);
  const cands = live.filter((k) => w[k] >= w[live[0]] * KEEP_RATIO).map((k) => ({ h: mod(Math.atan2(sb[k], sa[k]) * DEG, 360), C: w[k] / cnt[k], w: w[k] }));
  return { n, share, cands };
}

/** Seeds from outside are cleaned, not trusted: finite numbers only, hue wrapped to 0-360, chroma capped. */
function cleanSeeds(seeds) {
  const out = [];
  for (const s of seeds) {
    if (!s || typeof s.h !== "number" || typeof s.C !== "number" || !Number.isFinite(s.h) || !Number.isFinite(s.C) || s.C < 0) continue;
    out.push({ h: mod(s.h, 360), C: Math.min(MAX_SEED_CHROMA, s.C), w: typeof s.w === "number" && Number.isFinite(s.w) ? s.w : 0 });
  }
  return out;
}

/** Whatever derive() was handed, as a reading. Anything unusable is "no cover". */
function infoOf(source) {
  if (!source || typeof source !== "object") return EMPTY();
  if (source.seeds !== undefined) {
    if (!Array.isArray(source.seeds)) return EMPTY();
    if (source.count !== undefined && !(typeof source.count === "number" && source.count > 0)) return EMPTY();
    const cands = cleanSeeds(source.seeds);
    if (source.seeds.length && !cands.length) return EMPTY();
    const share = typeof source.share === "number" && source.share >= 0 && source.share <= 1 ? source.share : 1;
    return { n: typeof source.count === "number" ? source.count : 1, share, cands };
  }
  return read(source.data, source.width, source.height);
}

// ------------------------------------------------------------------ steps 2-6: build the palette
/** Move L toward white (toward = true) or black in 0.01 steps until `need`:1 holds on every surface. */
function ensure(L, C, H, surfaces, need, toward) {
  for (let i = 0; i < 101; i++) {
    const c = oklch(L, C, H);
    if (minCr(c, surfaces) >= need) return c;
    L += toward ? 0.01 : -0.01;
    if (L > 1 || L < 0) break;
  }
  return toward ? WHITE : BLACK;
}

function pickAccent(cands, scheme) {
  const A = ACCENT[scheme];
  const vivid = cands.filter((c) => c.C >= ACCENT_MIN_SEED_C).sort((x, y) => y.C - x.C);
  const make = (c, h) => oklch(A.L, Math.max(A.Cmin, Math.min(A.Cmax, c.C)), h);
  for (const c of vivid) {                             // pass 1: the most vivid hue that is allowed as it is
    const col = make(c, c.h);
    if (!bannedRgb(col)) return [col, "cover"];
  }
  if (vivid.length) {                                  // pass 2: the nearest allowed hue to the most vivid one
    const c = vivid[0];
    for (let d = ROTATE_STEP; d <= ROTATE_MAX; d += ROTATE_STEP) {
      for (const sign of [1, -1]) {
        let h = mod(c.h + sign * d, 360);
        if (!bannedRgb(make(c, h))) {
          h = mod(h + sign * ROTATE_MARGIN, 360);
          const col = make(c, h);
          if (!bannedRgb(col)) return [col, "cover-rotated"];
        }
      }
    }
  }
  return [parse(FALLBACK_ACCENT[scheme]), "fallback"];
}

/** Every opaque colour text can sit on: the 3 surfaces, each also under the hover wash and the selected-row wash. */
function allSurfaces(base, scheme, accent) {
  const wash = scheme === "dark" ? WHITE : BLACK;
  return base.concat(base.map((s) => over(wash, WASH_HOVER, s)), base.map((s) => over(accent, WASH_SELECTED, s)));
}
const heroOf = (heroBg) => [over(heroBg, HERO_ALPHA, WHITE), over(heroBg, HERO_ALPHA, BLACK)];
const waveRatio = (wave, hero) => Math.min(cr(over(wave, WAVE_ALPHA, hero[0]), hero[0]), cr(over(wave, WAVE_ALPHA, hero[1]), hero[1]));
const bestOn = (accent) => (cr(BLACK, accent) >= cr(WHITE, accent) ? BLACK : WHITE);

/** The reference's derive(), colours as [r, g, b]. `darkSide` = the finished dark colours, for the light scheme's header. */
function build(info, scheme, darkSide) {
  const dark = scheme === "dark", toward = dark;
  let bg, rs, pn, H = 0, tintC = 0, source, t0;
  if (info.n === 0) {                                  // no cover / unreadable: the fixed fallback palette
    const F = FALLBACK[scheme];
    bg = parse(F.bg); rs = parse(F.raise); pn = parse(F.panel); source = "fallback (no cover)";
    t0 = { text: toLch(parse(F.text)), muted: toLch(parse(F.muted)), faint: toLch(parse(F.faint)) };
  } else {
    const S = SURF[scheme];
    if (info.cands.length) {
      const top = info.cands[0];
      H = top.h;
      const seed = oklch(0.6, top.C, H);
      tintC = Math.min(S.capC, top.C * S.k) * (isViolet(seed) || isOrange(seed) ? BANNED_BG_FACTOR : 1);
      source = "cover";
    } else source = "cover (greyscale)";
    bg = oklch(S.L[0], tintC * S.step[0], H); rs = oklch(S.L[1], tintC * S.step[1], H); pn = oklch(S.L[2], tintC * S.step[2], H);
    const tc = tintC === 0 ? 0 : 1, T = TEXT[scheme];
    t0 = { text: [T.text[0], T.text[1] * tc, H], muted: [T.muted[0], T.muted[1] * tc, H], faint: [T.faint[0], T.faint[1] * tc, H] };
  }
  const base = [bg, rs, pn];
  let [accent, accentSource] = pickAccent(info.cands, scheme);
  accent = ensure(...toLch(accent), allSurfaces(base, scheme, accent), NEED.accent, toward);
  const surf = allSurfaces(base, scheme, accent);
  const st = STATUS[scheme];
  const c = {
    bg, raise: rs, panel: pn,
    text: ensure(...t0.text, surf, NEED.text, toward),
    muted: ensure(...t0.muted, surf, NEED.muted, toward),
    faint: ensure(...t0.faint, base, NEED.faint, toward),
    accent,
    accentInk: ensure(...toLch(accent), surf, NEED.accentInk, toward),
    onAccent: bestOn(accent),
    // the header: SoundCloud draws white text and a white waveform over its own gradient, so the scrim is always the
    // dark palette's bg and the played bars always take the dark palette's accent
    waveform: dark ? accent : darkSide.waveform,
    heroBg: dark ? bg : darkSide.bg,
    heroText: HERO_TEXT, heroMuted: HERO_MUTED,
    error: ensure(...toLch(parse(st.error)), surf, NEED.status, toward),
    warn: ensure(...toLch(parse(st.warn)), surf, NEED.status, toward),
    ok: ensure(...toLch(parse(st.ok)), surf, NEED.status, toward),
  };
  return { c, meta: { source, accentSource, chromaShare: +info.share.toFixed(3), seedHue: info.cands.length ? +H.toFixed(1) : null, tintChroma: +tintC.toFixed(4) } };
}

// ------------------------------------------------------------------ the guard: what the reference does not check
/** Move `c` away from the surfaces (and, failing that, toward grey) until ok(c). White / black is the last resort. */
function repair(c, ok, toward) {
  let [L, C, H] = toLch(c);
  for (let k = 0; k < 14; k++) {
    let l = L;
    for (let i = 0; i < 101; i++) {
      const x = oklch(l, C, H);
      if (ok(x)) return x;
      l += toward ? 0.01 : -0.01;
      if (l > 1 || l < 0) break;
    }
    C *= 0.5;
  }
  return toward ? WHITE : BLACK;
}

/**
 * Hold a set of colours to every promise, in place; returns the names of the colours it had to change. On what
 * build() returns for the designer's inputs this changes nothing. It is here for the inputs his sweep did not reach
 * and for the steps of a cross-fade, where two readable palettes do not by themselves give a readable one in between.
 */
function guard(c, scheme, tieWaveform) {
  const dark = scheme === "dark", fired = [];
  const base = [c.bg, c.raise, c.panel];
  const fix = (key, ok, toward) => { if (!ok(c[key])) { c[key] = repair(c[key], ok, toward); fired.push(key); } };
  // the pressed wash (10%) is a surface too. The reference checks hover and selected only; body text, muted text and
  // the accent are held on pressed as well (they never needed a change there), accent-ink and status are not
  const pressed = base.map((s) => over(dark ? WHITE : BLACK, WASH_PRESSED, s));
  fix("accent", (x) => !bannedRgb(x) && minCr(x, allSurfaces(base, scheme, x)) >= NEED.accent && minCr(x, pressed) >= NEED.accent, dark);
  const surf = allSurfaces(base, scheme, c.accent);
  fix("text", (x) => minCr(x, surf) >= NEED.text && minCr(x, pressed) >= NEED.text, dark);
  fix("muted", (x) => minCr(x, surf) >= NEED.muted && minCr(x, pressed) >= NEED.muted, dark);
  fix("faint", (x) => minCr(x, base) >= NEED.faint, dark);
  fix("accentInk", (x) => !bannedRgb(x) && minCr(x, surf) >= NEED.accentInk, dark);
  for (const key of ["error", "warn", "ok"]) fix(key, (x) => minCr(x, surf) >= NEED.status, dark);
  if (!(cr(c.onAccent, c.accent) >= NEED.onAccent)) { c.onAccent = bestOn(c.accent); fired.push("onAccent"); }
  fix("heroBg", (x) => { const h = heroOf(x); return minCr(c.heroText, h) >= NEED.hero && minCr(c.heroMuted, h) >= NEED.hero; }, false);
  if (tieWaveform) c.waveform = c.accent;
  const hero = heroOf(c.heroBg);
  fix("waveform", (x) => !bannedRgb(x) && waveRatio(x, hero) >= NEED.waveform, true);
  return fired;
}

// ------------------------------------------------------------------ the palette object
const rgba = (c, alpha) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha.toFixed(2)})`;
const TOKENS = Object.freeze(["--cx-bg", "--cx-raise", "--cx-glass", "--cx-glass-solid", "--cx-panel", "--cx-glass-strong", "--cx-text", "--cx-muted",
  "--cx-faint", "--cx-line", "--cx-line-strong", "--cx-accent", "--cx-progress", "--cx-focus", "--cx-accent-ink", "--cx-on-accent", "--cx-waveform",
  "--cx-hero-scrim", "--cx-hero-text", "--cx-hero-muted", "--cx-hover", "--cx-pressed", "--cx-selected", "--cx-error", "--cx-warn", "--cx-ok",
  "--cx-bg-rgb", "--cx-raise-rgb", "--cx-text-rgb", "--cx-muted-rgb", "--cx-accent-rgb"]);

/** Colours ([r, g, b]) to the object the shell gets: hex colours, the custom properties, the measured ratios. */
function assemble(scheme, c, meta, guards, fallback) {
  const dark = scheme === "dark", wash = dark ? WHITE : BLACK;
  const base = [c.bg, c.raise, c.panel], surf = allSurfaces(base, scheme, c.accent), hero = heroOf(c.heroBg);
  const colours = {};
  for (const k of COLOUR_KEYS) colours[k] = toHex(c[k]);
  const contrast = {
    text: minCr(c.text, surf), muted: minCr(c.muted, surf), faint: minCr(c.faint, base), accent: minCr(c.accent, surf),
    accentInk: minCr(c.accentInk, surf), onAccent: cr(c.onAccent, c.accent), heroText: minCr(c.heroText, hero), heroMuted: minCr(c.heroMuted, hero),
    waveform: waveRatio(c.waveform, hero), error: minCr(c.error, surf), warn: minCr(c.warn, surf), ok: minCr(c.ok, surf),
  };
  const check = (pair, ratio, need) => ({ pair, ratio: +ratio.toFixed(2), need, ok: ratio >= need });
  const checks = [
    check("text on all surfaces (+hover, +selected)", contrast.text, NEED.text),
    check("muted on all surfaces (+hover, +selected)", contrast.muted, NEED.muted),
    check("faint on bg/raise/panel (placeholder, disabled)", contrast.faint, NEED.faint),
    check("accent on all surfaces (controls, progress)", contrast.accent, NEED.accent),
    check("accent-ink on all surfaces (accent as text)", contrast.accentInk, NEED.accentInk),
    check("on-accent glyph on accent fill", contrast.onAccent, NEED.onAccent),
    check("hero text on scrim (white + black cover)", contrast.heroText, NEED.hero),
    check("hero muted on scrim (white + black cover)", contrast.heroMuted, NEED.hero),
    check("waveform played bar at 75% on hero scrim", contrast.waveform, NEED.waveform),
    { pair: "accent passes the violet/orange clamp", ratio: 0, need: 0, ok: !bannedRgb(c.accent) },
    check("error on all surfaces (+hover, +selected)", contrast.error, NEED.status),
    check("warn on all surfaces (+hover, +selected)", contrast.warn, NEED.status),
    check("ok on all surfaces (+hover, +selected)", contrast.ok, NEED.status),
    { pair: "accent-ink and waveform pass the violet/orange clamp", ratio: 0, need: 0, ok: !bannedRgb(c.accentInk) && !bannedRgb(c.waveform) },
  ];
  const vars = {
    "--cx-bg": colours.bg,
    "--cx-raise": colours.raise, "--cx-glass": colours.raise, "--cx-glass-solid": colours.raise,
    "--cx-panel": colours.panel, "--cx-glass-strong": colours.panel,
    "--cx-text": colours.text, "--cx-muted": colours.muted, "--cx-faint": colours.faint,
    "--cx-line": rgba(c.text, LINE_ALPHA[scheme]), "--cx-line-strong": colours.muted,
    "--cx-accent": colours.accent, "--cx-progress": colours.accent, "--cx-focus": colours.accent,
    "--cx-accent-ink": colours.accentInk, "--cx-on-accent": colours.onAccent,
    "--cx-waveform": colours.waveform,
    "--cx-hero-scrim": rgba(c.heroBg, HERO_ALPHA), "--cx-hero-text": colours.heroText, "--cx-hero-muted": colours.heroMuted,
    "--cx-hover": rgba(wash, WASH_HOVER), "--cx-pressed": rgba(wash, WASH_PRESSED), "--cx-selected": rgba(c.accent, WASH_SELECTED),
    "--cx-error": colours.error, "--cx-warn": colours.warn, "--cx-ok": colours.ok,
    "--cx-bg-rgb": c.bg.join(","), "--cx-raise-rgb": c.raise.join(","), "--cx-text-rgb": c.text.join(","),
    "--cx-muted-rgb": c.muted.join(","), "--cx-accent-rgb": c.accent.join(","),
  };
  return { scheme, fallback, source: meta.source, accentSource: meta.accentSource, chromaShare: meta.chromaShare, seedHue: meta.seedHue,
    tintChroma: meta.tintChroma, colours, vars, contrast, checks, ok: checks.every((x) => x.ok), guards };
}

function paletteOf(info, scheme) {
  let darkSide = null;
  if (scheme !== "dark") { darkSide = build(info, "dark", null).c; guard(darkSide, "dark", true); }
  const { c, meta } = build(info, scheme, darkSide);
  const guards = guard(c, scheme, scheme === "dark");
  return assemble(scheme, c, meta, guards, info.n === 0);
}
const schemeOf = (scheme) => (scheme === "light" ? "light" : "dark");

// ------------------------------------------------------------------ public
/**
 * The palette for a cover.
 *   source: { data, width, height }  RGBA bytes (Uint8ClampedArray or Uint8Array, e.g. canvas ImageData), any size;
 *                                    the shell should hand in the cover drawn at 64x64
 *           { seeds: [{ h, C }] }    hues already read: OKLCH hue in degrees and chroma, heaviest first; [] = a grey cover
 *           what analyse() returned
 *   scheme: "dark" | "light" (anything else is "dark"). It comes from the app's appearance, never from the cover.
 * Never throws. No cover, no opaque pixel, or anything that is not pixel data gives the fallback palette (fallback: true).
 * Returns { scheme, fallback, source, accentSource, chromaShare, seedHue, tintChroma, colours, vars, contrast, checks, ok, guards }:
 * colours are "#RRGGBB" by role, vars the same colours under the --cx-* names (TOKENS), contrast the lowest WCAG ratio
 * of each role over every surface it sits on, guards the roles this port had to correct beyond the reference ([] normally).
 */
function derive(source, scheme) {
  const s = schemeOf(scheme);
  try { return paletteOf(infoOf(source), s); } catch (_) { return paletteOf(EMPTY(), s); }
}

/** The palette when there is no cover: Graphite's tokens with the Sea Glass accent. */
function fallbackPalette(scheme) {
  return paletteOf(EMPTY(), schemeOf(scheme));
}

/**
 * Read a cover once: { count: opaque pixels, share: coloured / counted, seeds: [{ h, C, w }] heaviest first }.
 * derive() takes this object as its source, so a cache can keep the reading instead of the pixels.
 * Anything that is not width x height RGBA bytes reads as { count: 0, share: 0, seeds: [] }.
 */
function analyse(data, width, height) {
  let info;
  try { info = read(data, width, height); } catch (_) { info = EMPTY(); }
  return { count: info.n, share: info.share, seeds: info.cands };
}

const lerp = (a, b, t) => a + (b - a) * t;
function mixLab(ca, cb, t) {
  if (ca[0] === cb[0] && ca[1] === cb[1] && ca[2] === cb[2]) return ca.slice();
  const x = rgbToOklab(ca), y = rgbToOklab(cb);
  const a = lerp(x[1], y[1], t), b = lerp(x[2], y[2], t);
  return oklch(lerp(x[0], y[0], t), Math.hypot(a, b), mod(Math.atan2(b, a) * DEG, 360));
}
/** Accent colours: the straight line when nothing on it is banned; otherwise fade the first out to grey and the second in. */
function mixAccent(ca, cb, t) {
  let clean = true;
  for (let i = 1; i < 10 && clean; i++) clean = !bannedRgb(mixLab(ca, cb, i / 10));
  if (clean) return mixLab(ca, cb, t);
  const x = toLch(ca), y = toLch(cb), L = lerp(x[0], y[0], t);
  return t < 0.5 ? oklch(L, x[1] * (1 - 2 * t), x[2]) : oklch(L, y[1] * (2 * t - 1), y[2]);
}
function usable(p) {
  if (!p || typeof p !== "object" || (p.scheme !== "dark" && p.scheme !== "light") || !p.colours || typeof p.colours !== "object") return false;
  return COLOUR_KEYS.every((k) => parse(p.colours[k]));
}

/**
 * The cross-fade: the palette at `t` (0 = a, 1 = b) between two palettes from derive().
 * Same scheme: every colour moves on a straight line in Oklab, then the step is held to the same promises as a derived
 * palette (text and controls are nudged away from the surfaces where a step would fall short; on-accent is black or
 * white, whichever reads; an accent whose straight line crosses violet or orange goes through grey instead).
 * Different schemes (dark <-> light): there is no readable half-way room, mid-grey surfaces leave no text colour that
 * reads on all of them, so the palette swaps at t = 0.5: a below it, b from it on. Fade something else across that cut.
 * t outside 0..1 is clamped; a t that is not a number is 0. A palette that is not one is ignored (both: the fallback).
 * Never throws. Returns a itself at t <= 0 and b itself at t >= 1.
 */
function mix(a, b, t) {
  try {
    const ua = usable(a), ub = usable(b);
    if (!ua && !ub) return fallbackPalette("dark");
    if (!ua) return b;
    if (!ub) return a;
    t = typeof t === "number" ? t : NaN;
    if (!(t > 0)) return a;
    if (t >= 1) return b;
    if (a.scheme !== b.scheme) return t < 0.5 ? a : b;
    const c = {};
    for (const k of COLOUR_KEYS) {
      const x = parse(a.colours[k]), y = parse(b.colours[k]);
      c[k] = k === "onAccent" ? (t < 0.5 ? x : y) : ACCENT_FAMILY[k] ? mixAccent(x, y, t) : mixLab(x, y, t);
    }
    const guards = guard(c, a.scheme, false);
    return assemble(a.scheme, c, { source: "mix", accentSource: "mix", chromaShare: null, seedHue: null, tintChroma: null }, guards, (t < 0.5 ? a : b).fallback === true);
  } catch (_) {
    return fallbackPalette("dark");
  }
}

/** WCAG 2.x contrast ratio of two "#rrggbb" colours; NaN when either is not one. */
function contrast(hexA, hexB) {
  const a = parse(hexA), b = parse(hexB);
  return a && b ? cr(a, b) : NaN;
}
/** True for a colour that may not be an accent: violet family, saturated orange, or not a "#rrggbb" colour at all. */
function banned(hex) {
  const c = parse(hex);
  return !c || bannedRgb(c);
}

module.exports = { derive, analyse, mix, fallbackPalette, contrast, banned, TOKENS, NEED, FALLBACK_ACCENT };
})();
