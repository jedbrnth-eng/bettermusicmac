"use strict";
// core/cover-palette.js: the Cover theme's palette, derived from the playing track's cover. A port of the designer's
// reference (cover_palette.py); the fixtures under test/fixtures/cover-palette/ are that script's own outputs.
// Every contrast figure asserted here is recomputed in this file (WCAG 2.x), never read back from the module.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const vm = require("node:vm");
const crypto = require("node:crypto");
const P = require("../core/cover-palette");

const FIX = path.join(__dirname, "fixtures", "cover-palette");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8"));
const COVERS = fs.readdirSync(FIX).filter((f) => /^cover-\d+\.json$/.test(f)).sort().map((f) => {
  const fx = readJson(f);
  return { ...fx, data: new Uint8ClampedArray(zlib.inflateSync(Buffer.from(fx.pixels, "base64"))) };
});
const cover = (prefix) => COVERS.find((c) => c.name.startsWith(prefix));
const SCHEMES = ["dark", "light"];

// ---------------------------------------------------------------- independent colour maths (the checker)
const HEX = /^#[0-9A-F]{6}$/;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const cr = (a, b) => { const la = lum(a), lb = lum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
const over = (fg, a, bg) => fg.map((v, i) => v * a + bg[i] * (1 - a));
const hsl = ([r, g, b]) => {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (d === 0) return { h: 0, s: 0, l };
  // the sextant is wrapped before it is scaled, as the reference does: a hue on a band edge (335 exactly) must fall
  // on the same side here and there
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  if (h < 0) h += 6;
  return { h: (h * 60) % 360, s: Math.min(1, d / (1 - Math.abs(2 * l - 1))), l };
};
/** The designer's clamp (stricter): violet family 228-335 at saturation >= 0.15, orange 13-37 at saturation >= 0.55. */
const bannedDesign = (hex) => { const { h, s } = hsl(rgb(hex)); return (s >= 0.15 && h >= 228 && h <= 335) || (h >= 13 && h <= 37 && s >= 0.55); };
/** The owner's rule as the brief states it: violet 250-320 (a colour with a hue at all: saturation >= 0.15), orange 15-35 at >= 0.6. */
const bannedRule = (hex) => { const { h, s } = hsl(rgb(hex)); return (s >= 0.15 && h >= 250 && h <= 320) || (h >= 15 && h <= 35 && s >= 0.6); };
const W = [255, 255, 255], K = [0, 0, 0];
const min = (fg, list) => Math.min(...list.map((s) => cr(fg, s)));

const COLOUR_KEYS = ["bg", "raise", "panel", "text", "muted", "faint", "accent", "accentInk", "onAccent", "waveform", "heroBg", "heroText", "heroMuted", "error", "warn", "ok"];

/** Every promise the module makes about one palette, checked from its hex values alone. Returns the lowest ratios. */
function assertInvariants(p, label) {
  assert.ok(p && typeof p === "object", label + ": a palette object");
  assert.ok(p.scheme === "dark" || p.scheme === "light", label + ": scheme");
  assert.equal(typeof p.fallback, "boolean", label + ": fallback flag");
  for (const k of COLOUR_KEYS) assert.match(p.colours[k], HEX, `${label}: colours.${k} is #RRGGBB`);
  const c = Object.fromEntries(COLOUR_KEYS.map((k) => [k, rgb(p.colours[k])]));
  const wash = p.scheme === "dark" ? W : K;
  const base = [c.bg, c.raise, c.panel];
  const surf = base.concat(base.map((s) => over(wash, 0.06, s)), base.map((s) => over(c.accent, 0.14, s)));
  const hero = [W, K].map((b) => over(c.heroBg, 0.8, b));
  const r = {
    text: min(c.text, surf), muted: min(c.muted, surf), accentInk: min(c.accentInk, surf),
    error: min(c.error, surf), warn: min(c.warn, surf), ok: min(c.ok, surf),
    accent: min(c.accent, surf), faint: min(c.faint, base), onAccent: cr(c.onAccent, c.accent),
    heroText: min(c.heroText, hero), heroMuted: min(c.heroMuted, hero),
    waveform: Math.min(...hero.map((h) => cr(over(c.waveform, 0.75, h), h))),
  };
  for (const k of ["text", "muted", "accentInk", "error", "warn", "ok", "onAccent", "heroText", "heroMuted"]) {
    assert.ok(r[k] >= 4.5, `${label}: ${k} ${p.colours[k]} is ${r[k].toFixed(3)}:1, needs 4.5 (bg ${p.colours.bg}, accent ${p.colours.accent})`);
  }
  for (const k of ["accent", "faint", "waveform"]) {
    assert.ok(r[k] >= 3, `${label}: ${k} ${p.colours[k]} is ${r[k].toFixed(3)}:1, needs 3 (bg ${p.colours.bg})`);
  }
  // the pressed wash (10%): outside the reference's checks, held by the port for body text, muted text and controls
  const pressed = base.map((s) => over(wash, 0.10, s));
  assert.ok(min(c.text, pressed) >= 4.5 && min(c.muted, pressed) >= 4.5, `${label}: text / muted under the pressed wash`);
  assert.ok(min(c.accent, pressed) >= 3, `${label}: accent under the pressed wash`);
  for (const k of ["accent", "accentInk", "waveform"]) {
    assert.ok(!bannedDesign(p.colours[k]), `${label}: ${k} ${p.colours[k]} is violet or saturated orange (designer's clamp)`);
    assert.ok(!bannedRule(p.colours[k]), `${label}: ${k} ${p.colours[k]} is violet 250-320 or orange 15-35`);
  }
  // the ratios the module reports are the same numbers
  for (const k of Object.keys(r)) assert.ok(Math.abs(p.contrast[k] - r[k]) < 1e-9, `${label}: contrast.${k} reported ${p.contrast[k]}, is ${r[k]}`);
  assert.equal(p.ok, true, label + ": ok");
  assert.ok(p.checks.every((x) => x.ok), label + ": every check ok");
  // the custom properties carry the same colours
  const v = p.vars;
  const same = { "--cx-bg": "bg", "--cx-raise": "raise", "--cx-glass": "raise", "--cx-glass-solid": "raise", "--cx-panel": "panel", "--cx-glass-strong": "panel",
    "--cx-text": "text", "--cx-muted": "muted", "--cx-faint": "faint", "--cx-line-strong": "muted", "--cx-accent": "accent", "--cx-progress": "accent",
    "--cx-focus": "accent", "--cx-accent-ink": "accentInk", "--cx-on-accent": "onAccent", "--cx-waveform": "waveform", "--cx-hero-text": "heroText",
    "--cx-hero-muted": "heroMuted", "--cx-error": "error", "--cx-warn": "warn", "--cx-ok": "ok" };
  for (const [name, key] of Object.entries(same)) assert.equal(v[name], p.colours[key], `${label}: ${name}`);
  const dark = p.scheme === "dark";
  assert.equal(v["--cx-line"], `rgba(${c.text.join(", ")}, ${dark ? "0.10" : "0.12"})`, label + ": --cx-line");
  assert.equal(v["--cx-hero-scrim"], `rgba(${c.heroBg.join(", ")}, 0.80)`, label + ": --cx-hero-scrim");
  assert.equal(v["--cx-hover"], `rgba(${wash.join(", ")}, 0.06)`, label + ": --cx-hover");
  assert.equal(v["--cx-pressed"], `rgba(${wash.join(", ")}, 0.10)`, label + ": --cx-pressed");
  assert.equal(v["--cx-selected"], `rgba(${c.accent.join(", ")}, 0.14)`, label + ": --cx-selected");
  for (const k of ["bg", "raise", "text", "muted", "accent"]) assert.equal(v[`--cx-${k}-rgb`], c[k].join(","), `${label}: --cx-${k}-rgb`);
  for (const [name, value] of Object.entries(v)) assert.equal(typeof value, "string", `${label}: ${name} is a string`);
  return r;
}

/** A palette in the shape of the designer's JSON, for an exact comparison. */
function asReference(p) {
  const c = p.colours;
  return { scheme: p.scheme, source: p.source, accent_source: p.accentSource, chroma_share: p.chromaShare, seed_hue: p.seedHue, tint_chroma: p.tintChroma,
    bg: c.bg, raise_: c.raise, panel: c.panel, text: c.text, muted: c.muted, faint: c.faint, line: p.vars["--cx-line"], accent: c.accent,
    accent_ink: c.accentInk, on_accent: c.onAccent, waveform: c.waveform, hero_scrim: p.vars["--cx-hero-scrim"], hero_text: c.heroText,
    hero_muted: c.heroMuted, checks: p.checks.slice(0, 10), ok: p.ok };
}
const fromCover = (c, scheme) => P.derive({ data: c.data, width: c.width, height: c.height }, scheme);

/** Deterministic PRNG (mulberry32): the sweeps must give the same inputs on every run. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randomSeeds(rand) {
  const n = [0, 1, 1, 2, 2, 3, 3, 4, 5, 6][Math.floor(rand() * 10)];
  const seeds = [];
  for (let i = 0; i < n; i++) {
    const kind = rand();
    // mostly what a cover can produce (C 0.04-0.33), plus seeds no real pixel gives: nearly grey, and far outside sRGB
    const C = kind < 0.7 ? 0.04 + rand() * 0.29 : kind < 0.85 ? rand() * 0.05 : 0.3 + rand() * 0.3;
    seeds.push({ h: rand() * 360, C, w: 1 / (i + 1) });
  }
  return seeds;
}

// ---------------------------------------------------------------- parity with the designer's reference
test("parity: the 14 test covers give the designer's palettes exactly, in both schemes (28 palettes)", () => {
  assert.equal(COVERS.length, 14);
  for (const c of COVERS) {
    assert.equal(c.data.length, 64 * 64 * 4, c.name);
    for (const scheme of SCHEMES) {
      const p = fromCover(c, scheme);
      assert.deepEqual(asReference(p), c.expected[scheme], `${c.name} / ${scheme}`);
      assert.deepEqual(p.guards, [], `${c.name} / ${scheme}: the port's own guards had nothing to repair`);
      assertInvariants(p, `${c.name} / ${scheme}`);
    }
  }
});

const pyFloat = (x) => (Number.isInteger(x) ? x + ".0" : String(x));
/** One palette as the fixture's row: 10 colours, scrim, line, accent source, source, tint chroma, 10 ratios, ok. */
function row(p) {
  const r = asReference(p);
  return [r.bg, r.raise_, r.panel, r.text, r.muted, r.faint, r.accent, r.accent_ink, r.on_accent, r.waveform, r.hero_scrim, r.line, r.accent_source,
    r.source, r.tint_chroma, ...r.checks.map((x) => x.ratio), r.ok];
}

test("parity: 60 random seed lists give the reference's colours, sources and ratios exactly", () => {
  const { cases } = readJson("seed-reference.json");
  assert.equal(cases.length, 60);
  for (const [seeds, scheme, expected] of cases) {
    const p = P.derive({ seeds: seeds.map(([h, C]) => ({ h, C })) }, scheme);
    assert.deepEqual(row(p), expected, `${JSON.stringify(seeds)} / ${scheme}`);
  }
});

test("parity: the designer's whole sweep grid (15,552 palettes) hashes to the reference's digest, colours and ratios", () => {
  const { grid } = readJson("seed-reference.json");
  const all = crypto.createHash("sha256"), colours = crypto.createHash("sha256");
  let n = 0, failed = 0;
  for (const scheme of SCHEMES) {
    for (let h1 = 0; h1 < 360; h1 += 10) for (const c1 of [0.04, 0.08, 0.15, 0.32]) {
      for (let h2 = 0; h2 < 360; h2 += 20) for (const c2 of [0.05, 0.12, 0.32]) {
        const p = P.derive({ seeds: [{ h: h1, C: c1, w: 1 }, { h: h2, C: c2, w: 0.5 }] }, scheme);
        n++; if (!p.ok) failed++;
        const r = row(p);
        colours.update(r.slice(0, 10).join("|") + "\n");
        all.update(r.map((x, i) => (typeof x === "number" ? (i === 24 ? String(x) : pyFloat(x)) : x === true ? "True" : x === false ? "False" : x)).join("|") + "\n");
      }
    }
  }
  assert.equal(n, grid.palettes);
  assert.equal(n, 15552);
  assert.equal(failed, 0);
  assert.equal(colours.digest("hex"), grid.sha256Colours, "every colour of every palette");
  assert.equal(all.digest("hex"), grid.sha256, "colours, scrim, line, sources, tint chroma and the ten ratios");
});

// ---------------------------------------------------------------- the hard cases, by name
test("pure white and pure black covers: the neutral greys with Sea Glass, not the fallback", () => {
  for (const name of ["01", "02"]) {
    const d = fromCover(cover(name), "dark"), l = fromCover(cover(name), "light");
    assert.equal(d.fallback, false);
    assert.equal(d.source, "cover (greyscale)");
    assert.deepEqual([d.colours.bg, d.colours.raise, d.colours.panel], ["#0E0E0E", "#171717", "#202020"]);
    assert.equal(d.colours.accent, "#86C5E0");
    assert.equal(d.accentSource, "fallback");
    assert.equal(l.colours.accent, "#175872");
    assert.equal(l.colours.waveform, "#86C5E0", "the waveform is the dark palette's accent in the light scheme too");
    for (const k of ["bg", "raise", "panel", "text", "muted", "faint"]) {
      for (const p of [d, l]) { const [r, g, b] = rgb(p.colours[k]); assert.ok(r === g && g === b, `${name} ${p.scheme} ${k} ${p.colours[k]} is a pure grey`); }
    }
    assertInvariants(d, name + " dark"); assertInvariants(l, name + " light");
  }
  assert.deepEqual(fromCover(cover("01"), "dark").colours, fromCover(cover("02"), "dark").colours, "white and black covers dress the room the same");
});

test("neon stripes: the accent keeps a cover hue but is tamed, and everything still reads", () => {
  for (const scheme of SCHEMES) {
    const p = fromCover(cover("03"), scheme);
    assert.equal(p.source, "cover");
    assert.notEqual(p.accentSource, "fallback");
    assert.ok(hsl(rgb(p.colours.bg)).l < 0.12 || hsl(rgb(p.colours.bg)).l > 0.88, "the room stays near black / near white under a neon cover");
    assertInvariants(p, "neon " + scheme);
  }
});

test("greyscale photo: no hue anywhere except the Sea Glass accent", () => {
  for (const scheme of SCHEMES) {
    const p = fromCover(cover("04"), scheme);
    assert.equal(p.source, "cover (greyscale)");
    assert.equal(p.seedHue, null);
    assert.equal(p.tintChroma, 0);
    assert.equal(p.accentSource, "fallback");
    assert.equal(p.fallback, false);
    assertInvariants(p, "greyscale " + scheme);
  }
});

test("multi-colour quadrants: one hue seeds the room, the most vivid allowed hue is the accent", () => {
  for (const scheme of SCHEMES) {
    const p = fromCover(cover("05"), scheme);
    assert.equal(p.source, "cover");
    assert.equal(p.accentSource, "cover");
    assert.equal(typeof p.seedHue, "number");
    assertInvariants(p, "multi " + scheme);
  }
  const a = P.analyse(cover("05").data, 64, 64);
  assert.equal(a.count, 4096);
  assert.equal(a.share, 1);
  assert.equal(a.seeds.length, 4, "four quadrants, four candidate hues");
  for (let i = 1; i < a.seeds.length; i++) assert.ok(a.seeds[i - 1].w >= a.seeds[i].w, "heaviest first");
});

test("SoundCloud orange cover: a coral accent (never orange), the room carries the cast at half strength", () => {
  const d = fromCover(cover("06"), "dark"), l = fromCover(cover("06"), "light");
  assert.equal(d.colours.accent, "#FFA193");
  assert.equal(d.accentSource, "cover-rotated");
  assert.equal(d.colours.bg, "#150C09");
  assert.equal(d.tintChroma, 0.0175, "half of the 0.035 cap");
  assert.equal(l.tintChroma, 0.011, "half of the 0.022 cap");
  for (const p of [d, l]) {
    assert.ok(!bannedDesign(p.colours.accent) && !bannedRule(p.colours.accent));
    assertInvariants(p, "orange " + p.scheme);
  }
});

test("violet cover: a blue accent (never violet), the room carries the cast at half strength", () => {
  const d = fromCover(cover("07"), "dark"), l = fromCover(cover("07"), "light");
  assert.equal(d.colours.accent, "#A1BCFE");
  assert.equal(d.accentSource, "cover-rotated");
  assert.equal(d.colours.bg, "#0E0D15");
  assert.equal(d.tintChroma, 0.0175);
  for (const p of [d, l]) {
    const h = hsl(rgb(p.colours.accent)).h;
    assert.ok(h < 228 || h > 335, `accent hue ${h} is outside the violet family`);
    assertInvariants(p, "violet " + p.scheme);
  }
  // violet + orange only: both hues are banned for the accent, the result is still neither
  for (const scheme of SCHEMES) assertInvariants(fromCover(cover("12"), scheme), "violet+orange " + scheme);
});

test("fully transparent cover: the fallback palette (Graphite's tokens), flagged", () => {
  const want = {
    dark: { bg: "#0F1011", raise: "#16171A", panel: "#1D1E22", text: "#EDEDEF", muted: "#9C9DA3", faint: "#74757B", accent: "#86C5E0" },
    light: { bg: "#F4F4F5", raise: "#EAEAEC", panel: "#FFFFFF", text: "#18181B", muted: "#55565E", faint: "#74757D", accent: "#175872" },
  };
  for (const scheme of SCHEMES) {
    const p = fromCover(cover("11"), scheme);
    assert.equal(p.fallback, true);
    assert.equal(p.source, "fallback (no cover)");
    for (const [k, hex] of Object.entries(want[scheme])) assert.equal(p.colours[k], hex, `${scheme} ${k}`);
    assert.deepEqual(p, P.fallbackPalette(scheme));
    assertInvariants(p, "transparent " + scheme);
  }
  // half-transparent pixels are skipped, opaque ones still count
  const data = new Uint8ClampedArray(8 * 8 * 4);
  for (let i = 0; i < 64; i++) data.set(i < 60 ? [255, 0, 0, 127] : [20, 160, 90, 255], i * 4);
  const p = P.derive({ data, width: 8, height: 8 }, "dark");
  assert.equal(p.fallback, false);
  assert.deepEqual(p.colours, P.derive({ data: new Uint8ClampedArray(Array(16).fill([20, 160, 90, 255]).flat()), width: 4, height: 4 }, "dark").colours);
});

// ---------------------------------------------------------------- any cover: the sweeps
test("sweep: 16,000 random seed lists keep every contrast floor and the accent clamp", () => {
  const rand = prng(0xc0ffee);
  const worst = {};
  let rotated = 0, fellBack = 0, guarded = 0;
  for (let i = 0; i < 16000; i++) {
    const seeds = randomSeeds(rand), scheme = SCHEMES[i % 2];
    const p = P.derive({ seeds }, scheme);
    const r = assertInvariants(p, `sweep #${i} ${scheme} ${JSON.stringify(seeds)}`);
    for (const k of Object.keys(r)) if (!(r[k] >= worst[k])) worst[k] = r[k];
    if (p.accentSource === "cover-rotated") rotated++;
    if (p.accentSource === "fallback") fellBack++;
    if (p.guards.length) guarded++;
    assert.equal(p.fallback, false);
  }
  assert.equal(guarded, 0, "the reference algorithm alone held every promise: the port's guard never had to step in");
  assert.ok(rotated > 500 && fellBack > 500, `the sweep reaches the rotated (${rotated}) and Sea Glass (${fellBack}) accent paths`);
  assert.ok(worst.text >= 4.5 && worst.muted >= 4.5 && worst.accent >= 3, JSON.stringify(worst));
  if (process.env.COVER_PALETTE_REPORT) console.log("seed sweep worst ratios", JSON.stringify(worst), "guarded", guarded, "rotated", rotated, "sea glass", fellBack);
});

test("sweep: 1,500 random pixel covers (flat, two-tone, noise, part transparent) keep the same promises", () => {
  const rand = prng(20261115);
  const byte = () => Math.floor(rand() * 256);
  for (let i = 0; i < 1500; i++) {
    const w = 1 + Math.floor(rand() * 12), h = 1 + Math.floor(rand() * 12), data = new Uint8ClampedArray(w * h * 4);
    const kind = i % 4, a = [byte(), byte(), byte()], b = [byte(), byte(), byte()];
    for (let j = 0; j < w * h; j++) {
      const c = kind === 0 ? a : kind === 1 ? (j % 3 ? a : b) : [byte(), byte(), byte()];
      data.set([c[0], c[1], c[2], kind === 3 ? byte() : 255], j * 4);
    }
    for (const scheme of SCHEMES) {
      const p = P.derive({ data, width: w, height: h }, scheme);
      assertInvariants(p, `pixels #${i} ${scheme} ${w}x${h} kind ${kind} a ${a} b ${b}`);
      assert.deepEqual(p.guards, []);
    }
  }
});

test("every flat cover on a 12-step RGB lattice (2,197 colours, both schemes)", () => {
  for (let r = 0; r <= 255; r += 21) for (let g = 0; g <= 255; g += 21) for (let b = 0; b <= 255; b += 21) {
    const data = new Uint8ClampedArray([r, g, b, 255]);
    for (const scheme of SCHEMES) {
      const p = P.derive({ data, width: 1, height: 1 }, scheme);
      assertInvariants(p, `flat ${r},${g},${b} ${scheme}`);
      assert.deepEqual(p.guards, []);
    }
  }
});

// ---------------------------------------------------------------- bad input
test("bad input never throws and gives the fallback palette", () => {
  const good = new Uint8ClampedArray([200, 30, 30, 255]);
  const throwing = { get data() { throw new Error("no"); }, width: 1, height: 1 };
  const bad = [
    undefined, null, 0, 1, "", "cover", true, [], {}, () => {}, Symbol("x"),
    { data: null, width: 1, height: 1 }, { data: new Uint8ClampedArray(0), width: 0, height: 0 },
    { data: good }, { data: good, width: 1 }, { data: good, width: 2, height: 2 }, { data: good, width: NaN, height: 1 },
    { data: good, width: -1, height: -1 }, { data: good, width: 0.5, height: 2 }, { data: good, width: "1", height: "1" },
    { data: good, width: Infinity, height: 1 }, { data: new Uint8ClampedArray(5), width: 1, height: 1 },
    { data: [200, 30, 30, 255], width: 1, height: 1 }, // a plain array is not pixel data
    { data: [NaN, NaN, NaN, NaN], width: 1, height: 1 }, { data: new Float32Array([NaN, 1, 2, 255]), width: 1, height: 1 },
    { data: "abcd", width: 1, height: 1 }, { data: { length: 4, 0: 200, 1: 30, 2: 30, 3: 255 }, width: 1, height: 1 },
    { data: new ArrayBuffer(4), width: 1, height: 1 }, { data: new Uint8ClampedArray(4), width: 1, height: 1 }, // one transparent pixel
    { seeds: null }, { seeds: "x" }, { seeds: {} }, { seeds: 5 }, { seeds: [null] }, { seeds: [{}] }, { seeds: [{ h: NaN, C: NaN }] },
    { seeds: [{ h: 10, C: -1 }] }, { seeds: [{ h: Infinity, C: 0.1 }] }, { seeds: [{ h: "10", C: "0.1" }] }, { seeds: [], count: 0 },
    throwing, new Proxy({}, { get() { throw new Error("no"); } }),
  ];
  for (const [i, source] of bad.entries()) {
    for (const scheme of SCHEMES) {
      let p;
      assert.doesNotThrow(() => { p = P.derive(source, scheme); }, `bad #${i}`);
      assert.equal(p.fallback, true, `bad #${i} / ${scheme} is flagged as the fallback`);
      assert.deepEqual(p, P.fallbackPalette(scheme), `bad #${i} / ${scheme}`);
    }
  }
  assertInvariants(P.fallbackPalette("dark"), "fallback dark");
  assertInvariants(P.fallbackPalette("light"), "fallback light");
  // an unknown scheme is the dark one; missing arguments do not throw
  for (const s of [undefined, null, "", "DARK", "sepia", 7, {}]) assert.deepEqual(P.derive({ data: good, width: 1, height: 1 }, s), P.derive({ data: good, width: 1, height: 1 }, "dark"));
  assert.deepEqual(P.derive(), P.fallbackPalette("dark"));
  assert.deepEqual(P.fallbackPalette("nope"), P.fallbackPalette("dark"));
  // analyse: same rules, an empty reading instead of a throw
  for (const args of [[], [null], [good], [good, 2, 2], [[1, 2, 3, 255], 1, 1], ["abcd", 1, 1]]) {
    assert.deepEqual(P.analyse(...args), { count: 0, share: 0, seeds: [] });
  }
});

test("accepted input: Uint8ClampedArray, Uint8Array / Buffer, ImageData-like objects; seeds are cleaned, not trusted", () => {
  const px = [200, 30, 30, 255, 30, 60, 200, 255];
  const a = P.derive({ data: new Uint8ClampedArray(px), width: 2, height: 1 }, "dark");
  assert.equal(a.fallback, false);
  assert.deepEqual(P.derive({ data: new Uint8Array(px), width: 2, height: 1 }, "dark"), a);
  assert.deepEqual(P.derive({ data: Buffer.from(px), width: 1, height: 2, colorSpace: "srgb" }, "dark"), a);
  // typed arrays from another realm (the shell hands ImageData from a canvas) are still typed arrays
  const foreign = vm.runInNewContext("new Uint8ClampedArray([200, 30, 30, 255, 30, 60, 200, 255])");
  assert.equal(foreign instanceof Uint8ClampedArray, false);
  assert.deepEqual(P.derive({ data: foreign, width: 2, height: 1 }, "dark"), a);
  // analyse() output can be kept and handed back
  const info = P.analyse(new Uint8ClampedArray(px), 2, 1);
  assert.deepEqual(P.derive(info, "light"), P.derive({ data: new Uint8ClampedArray(px), width: 2, height: 1 }, "light"));
  // seeds: bad entries dropped, hue wrapped, absurd chroma capped; no seeds at all is a greyscale cover
  const clean = P.derive({ seeds: [{ h: 150, C: 0.1 }] }, "dark");
  assert.deepEqual(P.derive({ seeds: [{ h: NaN, C: 1 }, null, { h: 150 + 720, C: 0.1 }, "x"] }, "dark").colours, clean.colours);
  assert.deepEqual(P.derive({ seeds: [{ h: -210, C: 0.1 }] }, "dark").colours, clean.colours);
  assertInvariants(P.derive({ seeds: [{ h: 300, C: 1e9 }, { h: 30, C: Number.MAX_VALUE }] }, "dark"), "absurd chroma");
  const grey = P.derive({ seeds: [] }, "dark");
  assert.equal(grey.source, "cover (greyscale)");
  assert.equal(grey.fallback, false);
});

test("deterministic: the same input gives the same palette, and inputs are not modified", () => {
  const c = cover("14"), copy = new Uint8ClampedArray(c.data);
  const seeds = [{ h: 200, C: 0.2, w: 1 }, { h: 20, C: 0.3, w: 0.5 }], seedsCopy = JSON.parse(JSON.stringify(seeds));
  for (const scheme of SCHEMES) {
    assert.deepEqual(fromCover(c, scheme), fromCover(c, scheme));
    assert.deepEqual(P.derive({ seeds }, scheme), P.derive({ seeds }, scheme));
    assert.notEqual(P.fallbackPalette(scheme), P.fallbackPalette(scheme), "a fresh object each time: a caller may keep or change it");
  }
  assert.deepEqual(c.data, copy);
  assert.deepEqual(seeds, seedsCopy);
});

test("fast: a 64x64 cover is far inside one frame (median of 40 runs under 16 ms, both schemes)", () => {
  const c = cover("14");
  for (const scheme of SCHEMES) {
    for (let i = 0; i < 5; i++) fromCover(c, scheme);
    const times = [];
    for (let i = 0; i < 40; i++) { const t = process.hrtime.bigint(); fromCover(c, scheme); times.push(Number(process.hrtime.bigint() - t) / 1e6); }
    times.sort((x, y) => x - y);
    if (process.env.COVER_PALETTE_REPORT) console.log(`derive 64x64 ${scheme}: median ${times[20].toFixed(3)} ms, max ${times[39].toFixed(3)} ms`);
    assert.ok(times[20] < 16, `median ${times[20]} ms`);
  }
});

// ---------------------------------------------------------------- the cross-fade
const STEPS = Array.from({ length: 11 }, (_, i) => i / 10);

test("mix: the ends are the two palettes, the middle is in between", () => {
  const a = fromCover(cover("10"), "dark"), b = fromCover(cover("09"), "dark");
  assert.deepEqual(P.mix(a, b, 0), a);
  assert.deepEqual(P.mix(a, b, 1), b);
  assert.deepEqual(P.mix(a, b, -3), a);
  assert.deepEqual(P.mix(a, b, 7), b);
  assert.deepEqual(P.mix(a, b, NaN), a, "no usable t: stay where we are");
  assert.deepEqual(P.mix(a, a, 0.5).colours, a.colours, "a palette mixed with itself is itself");
  const m = P.mix(a, b, 0.5);
  assert.equal(m.scheme, "dark");
  assert.equal(m.source, "mix");
  assert.deepEqual(P.mix(a, b, 0.5), m, "deterministic");
  for (const k of ["bg", "raise", "panel", "text"]) {
    const [x, y, z] = [a, m, b].map((p) => rgb(p.colours[k]));
    for (let i = 0; i < 3; i++) assert.ok(y[i] >= Math.min(x[i], z[i]) - 3 && y[i] <= Math.max(x[i], z[i]) + 3, `${k} channel ${i} lies between the ends`);
  }
  assert.notDeepEqual(m.colours.bg, a.colours.bg);
});

test("mix: all 14 covers to all 14 covers, 11 steps, both schemes: no step loses contrast or shows a banned accent", () => {
  for (const scheme of SCHEMES) {
    const pals = COVERS.map((c) => fromCover(c, scheme));
    for (const [i, a] of pals.entries()) for (const [j, b] of pals.entries()) {
      for (const t of STEPS) assertInvariants(P.mix(a, b, t), `${COVERS[i].name} -> ${COVERS[j].name} / ${scheme} @ ${t}`);
    }
  }
});

test("mix: hard transitions by name (white -> black cover, orange -> violet, neon -> greyscale, fallback -> neon)", () => {
  const pairs = [["01", "02"], ["02", "01"], ["06", "07"], ["07", "06"], ["03", "04"], ["11", "03"], ["03", "11"], ["09", "06"], ["12", "05"]];
  for (const scheme of SCHEMES) for (const [x, y] of pairs) {
    const a = fromCover(cover(x), scheme), b = fromCover(cover(y), scheme);
    let last = null;
    for (const t of STEPS) {
      const m = P.mix(a, b, t);
      assertInvariants(m, `${x} -> ${y} / ${scheme} @ ${t}`);
      // no jump in the room: neighbouring steps of the surfaces stay close (10 steps across the whole fade)
      if (last) for (const k of ["bg", "raise", "panel"]) {
        const d = Math.max(...rgb(m.colours[k]).map((v, i) => Math.abs(v - rgb(last.colours[k])[i])));
        assert.ok(d <= 6, `${x} -> ${y} / ${scheme} @ ${t}: ${k} moved ${d} levels in one step`);
      }
      last = m;
    }
  }
});

test("mix: dark <-> light (white room to black room) swaps at the midpoint instead of fading through unreadable grey", () => {
  for (const [x, y] of [["01", "02"], ["02", "01"], ["03", "07"], ["11", "11"]]) {
    const a = fromCover(cover(x), "light"), b = fromCover(cover(y), "dark");
    for (const [from, to] of [[a, b], [b, a]]) {
      for (const t of STEPS) {
        const m = P.mix(from, to, t);
        assertInvariants(m, `${x} ${from.scheme} -> ${y} ${to.scheme} @ ${t}`);
        assert.deepEqual(m, t < 0.5 ? from : to, `@ ${t}`);
      }
    }
  }
});

test("mix sweep: 1,500 random palette pairs x 11 steps keep every promise", () => {
  const rand = prng(0xfade);
  let dipped = 0;
  for (let i = 0; i < 1500; i++) {
    const scheme = SCHEMES[i % 2];
    const a = P.derive({ seeds: randomSeeds(rand) }, scheme), b = P.derive({ seeds: randomSeeds(rand) }, scheme);
    for (const t of STEPS) {
      const m = P.mix(a, b, t);
      assertInvariants(m, `mix #${i} ${scheme} @ ${t}: ${a.colours.accent} -> ${b.colours.accent}, ${a.colours.bg} -> ${b.colours.bg}`);
      if (t === 0.5 && hsl(rgb(m.colours.accent)).s < 0.15) dipped++;
    }
  }
  assert.ok(dipped > 0, "some pairs (blue <-> red) have only violet between them: the accent passes through grey instead");
});

test("mix: bad palettes and bad t never throw", () => {
  const a = fromCover(cover("05"), "dark");
  const broken = { ...a, colours: { ...a.colours, bg: "red" } };
  for (const [x, y, t] of [[null, null, 0.5], [undefined, a, 0.5], [a, null, 0.5], [a, {}, 0.3], [broken, a, 0.5], [a, broken, 0.5], ["x", 5, 0.5], [a, a, "half"], [a, a, {}], [a, a, undefined]]) {
    let m;
    assert.doesNotThrow(() => { m = P.mix(x, y, t); });
    assertInvariants(m, "mix with bad input");
  }
  assert.deepEqual(P.mix(null, null, 0.5), P.fallbackPalette("dark"));
  assert.deepEqual(P.mix(null, a, 0.2), a, "one usable palette: that one");
  assert.deepEqual(P.mix(a, {}, 0.9), a);
});

// ---------------------------------------------------------------- helpers and the file itself
test("contrast and banned: the exported helpers agree with WCAG and with the clamp", () => {
  assert.ok(Math.abs(P.contrast("#000000", "#FFFFFF") - 21) < 1e-9);
  assert.ok(Math.abs(P.contrast("#ffffff", "#000000") - 21) < 1e-9, "either order, either case");
  assert.equal(P.contrast("#777777", "#777777"), 1);
  assert.ok(Math.abs(P.contrast("#86C5E0", "#0F1011") - cr(rgb("#86C5E0"), rgb("#0F1011"))) < 1e-12);
  assert.ok(Number.isNaN(P.contrast("red", "#000000")));
  for (const hex of ["#8B5CF6", "#FF5500", "#A78BFA", "#F97316", "#FF7A1A", "#C084FC", "#7C8CF8", "#F472B6"]) assert.equal(P.banned(hex), true, hex);
  for (const hex of ["#86C5E0", "#175872", "#A1BCFE", "#FFA193", "#E3B842", "#57DBA6", "#FFFFFF", "#000000", "#808080", "#B8860B"]) assert.equal(P.banned(hex), false, hex);
  assert.equal(P.banned("nope"), true, "not a colour: not allowed as an accent");
  const rand = prng(99);
  for (let i = 0; i < 3000; i++) {
    const hex = "#" + [0, 0, 0].map(() => Math.floor(rand() * 256).toString(16).padStart(2, "0")).join("").toUpperCase();
    assert.equal(P.banned(hex), bannedDesign(hex), hex);
    if (bannedRule(hex)) assert.equal(P.banned(hex), true, hex + ": the designer's clamp contains the owner's rule");
  }
});

test("pageLoadable: the file is a classic script for the sandboxed shell (shim) and a CommonJS module for Node", () => {
  const file = require.resolve("../core/cover-palette");
  const src = fs.readFileSync(file, "utf8");
  assert.match(src, /^\/\/ SPDX-License-Identifier: PolyForm-Noncommercial-1\.0\.0\n\/\/ Loaded both by Node/, "the licence line comes first");
  assert.doesNotMatch(src, /\brequire\(|\bimport\b|tunelyRequire/, "self-contained: nothing to load, in Node or in the shell");
  assert.doesNotMatch(src, /innerHTML|fetch\(|XMLHttpRequest|localStorage|sessionStorage|document\.|window\.|navigator\./, "pure: no DOM, no network, no storage");
  assert.doesNotMatch(src, /Math\.random|Date\.now|new Date|performance\.|process\.|setTimeout|setInterval/, "deterministic: no clock, no randomness, no environment");
  assert.doesNotMatch(src, /8b5cf6|ff5500/i, "no violet or SoundCloud orange literal");
  // as the shell loads it: a classic script, a `module` global from the shim, no `require`
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(src, sandbox, { filename: file });
  assert.deepEqual(Object.keys(sandbox.module.exports).sort(), Object.keys(P).sort());
  assert.deepEqual(Object.keys(sandbox).sort(), ["module"], "no globals leak into the page");
  const c = cover("10");
  const inPage = sandbox.module.exports.derive({ data: c.data, width: 64, height: 64 }, "dark");
  assert.deepEqual(JSON.parse(JSON.stringify(inPage)), JSON.parse(JSON.stringify(fromCover(c, "dark"))));
});

test("exports: the API the shell will wire", () => {
  assert.deepEqual(Object.keys(P).sort(), ["FALLBACK_ACCENT", "NEED", "TOKENS", "analyse", "banned", "contrast", "derive", "fallbackPalette", "mix"]);
  const p = P.fallbackPalette("dark");
  assert.deepEqual(Object.keys(p.vars).sort(), [...P.TOKENS].sort());
  assert.deepEqual(Object.keys(p).sort(), ["accentSource", "checks", "chromaShare", "colours", "contrast", "fallback", "guards", "ok", "scheme", "seedHue", "source", "tintChroma", "vars"]);
  assert.deepEqual(Object.keys(p.colours), COLOUR_KEYS);
  assert.deepEqual(P.FALLBACK_ACCENT, { dark: "#86C5E0", light: "#175872" });
  assert.equal(P.NEED.text, 4.5);
  assert.equal(P.NEED.accent, 3);
});
