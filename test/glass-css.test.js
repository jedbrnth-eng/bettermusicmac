// The glass language in the stylesheets: BetterMusicMac's own surfaces (shell, mini-player) and the rules injected into the
// SoundCloud page use the --cx-* tokens from core/themes.js (no literal colours), the concentric radii, the spacing
// scale and the one 240 ms motion curve; nothing animates continuously; every glass surface has its solid fallback.
// Layout facts that need a real page (the capsule not covering content) are in test/e2e/glass-capsule.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../core/themes");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
/** Declarations that hold a literal colour. Masks are exempt: their colour is only an alpha channel. */
function literalColours(css) {
  const out = [];
  for (const m of strip(css).matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
    const [, prop, value] = m;
    if (/mask/.test(prop)) continue;
    if (/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|red|orange|purple|violet|blue|green|grey|gray)\b/i.test(value)) out.push(`${prop}: ${value.trim().slice(0, 70)}`);
  }
  return out;
}
/** The text of every rule whose selector list mentions `needle` (media blocks flattened). */
function rulesFor(css, needle) {
  const out = [];
  for (const m of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].includes(needle)) out.push(m[2]);
  return out.join("\n");
}

const GLASS_THEME = read("themes", "tunely-liquid-glass.css");
const BASE = read("themes", "tunely-base.css");
const SHELL = read("app", "lib", "css", "glass.css");
const MINI = read("src", "mini", "mini.css");

test("both glass presets share one stylesheet, and it holds no literal colour", () => {
  assert.equal(T.getTheme("liquid-glass").file, "tunely-liquid-glass.css");
  assert.equal(T.getTheme("liquid-glass-light").file, "tunely-liquid-glass.css");
  assert.ok(!fs.existsSync(path.join(ROOT, "themes", "tunely-liquid-glass-light.css")), "the duplicate light stylesheet is gone");
  assert.deepEqual(literalColours(GLASS_THEME), []);
});

test("SoundCloud page: the player bar is a full capsule and the page keeps clear of it", () => {
  const bar = rulesFor(GLASS_THEME, ".playControls__inner");
  assert.match(bar, /border-radius:\s*999px\s*!important/);
  assert.match(bar, /box-shadow:[^;]*var\(--cx-glass-shadow\)/);
  // room at the end of the page and for keyboard focus / anchors: more than the capsule zone (34 + bar + 12)
  const html = rulesFor(GLASS_THEME, "html");
  const pad = /scroll-padding-bottom:\s*(\d+)px/.exec(html);
  assert.ok(pad && Number(pad[1]) >= 110, "scroll-padding-bottom on <html>: " + (pad && pad[0]));
  const content = rulesFor(GLASS_THEME, ".l-content");
  const bottom = /padding-bottom:\s*(\d+)px/.exec(content);
  assert.ok(bottom && Number(bottom[1]) >= 96, "bottom padding of the page column: " + (bottom && bottom[0]));
  // content fades out under the capsule zone instead of being sliced by it
  assert.match(rulesFor(GLASS_THEME, ".playControls.m-visible::before"), /linear-gradient\([^;]*var\(--cx-bg\)/);
});

test("SoundCloud page: the top bar is a toolbar capsule (inset, fully rounded), by CSS only", () => {
  const head = rulesFor(GLASS_THEME, "header.header");
  assert.match(head, /border-radius:\s*999px\s*!important/);
  assert.match(head, /top:\s*8px\s*!important/);
  assert.match(head, /left:\s*12px\s*!important/);
  assert.match(head, /right:\s*12px\s*!important/);
  assert.match(rulesFor(GLASS_THEME, "html"), /scroll-padding-top:\s*\d+px/);
});

test("SoundCloud page: the BPM / key and chapter readouts sit together above the progress line", () => {
  assert.match(rulesFor(GLASS_THEME, ".tunely-bpm"), /top:\s*\d+px\s*!important/);
  assert.match(rulesFor(GLASS_THEME, ".tunely-chapters__chip"), /top:\s*\d+px\s*!important/);
  for (const sel of [".tunely-bpm", ".tunely-chapters__chip"]) assert.match(rulesFor(GLASS_THEME, sel), /font-variant-numeric:\s*tabular-nums/);
});

// What the header's backdrop can be once the scrim is on it. Flat presets: SoundCloud's gradient from the cover (any
// colour, so white, black and a pale blue stand in). Glass presets: SoundCloud's gradient is hidden and the header is a
// clear pane over the page's colour field, so the backdrops are the page colour, the cover-art veil over a white and a
// black cover, and each colour glow over those.
function heroBackdrops(t, v) {
  const { parseHex, over } = T.color;
  if (!t.tokens || !t.tokens.glassy) return [[255, 255, 255], [0, 0, 0], [200, 215, 235]];
  const g = t.tokens.glass, rgba = (s) => { const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(s); assert.ok(m, s); return [[+m[1], +m[2], +m[3]], +m[4]]; };
  const base = [parseHex(t.tokens.bg)];
  for (const back of [[255, 255, 255], [0, 0, 0]]) base.push(over(parseHex(g.veilTint), g.veilAlpha, back.map((c) => Math.min(255, c * g.veilBrightness))));
  const out = [...base];
  for (let i = 1; i <= 4; i++) { const [c, a] = rgba(v[`--cx-field-${i}`]); for (const b of base) out.push(over(c, a, b)); }
  return out;
}
const scrimOf = (v, name) => { const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v[name]); assert.ok(m, name + ": " + v[name]); return [[+m[1], +m[2], +m[3]], +m[4]]; };

test("track header: the scrim follows the preset and its text keeps 4.5:1 on every backdrop", () => {
  assert.match(rulesFor(BASE, ".backgroundGradient::after"), /background:\s*var\(--cx-hero-scrim\)/);
  assert.match(rulesFor(BASE, ".fullHero__uploadTime"), /color:\s*var\(--cx-hero-muted\)\s*!important/);
  assert.match(rulesFor(BASE, ".fullHero .soundTitle__username"), /color:\s*var\(--cx-hero-muted\)\s*!important/);
  const { parseHex, over, contrast } = T.color;
  for (const t of T.THEMES) for (const accent of T.usesAccent(t.id) ? T.ACCENTS.map((a) => a.id) : [T.DEFAULT_ACCENT]) {
    const r = T.resolve(t.id, accent), v = r.vars; // Vanilla and third-party themes resolve to the default preset's tokens
    const [tint, alpha] = scrimOf(v, "--cx-hero-scrim");
    for (const back of heroBackdrops(T.getTheme(r.tokensFrom), v)) {
      const surface = over(tint, alpha, back);
      for (const name of ["--cx-hero-text", "--cx-hero-muted"]) {
        const c = contrast(parseHex(v[name]), surface);
        assert.ok(c >= 4.5, `${t.id}/${accent}: ${name} ${v[name]} on the scrim over rgb(${back.map(Math.round)}) is ${c.toFixed(2)}:1`);
      }
    }
  }
});

test("track header: light presets get a light header with dark text, not a dark slab", () => {
  const { parseHex, over, luminance } = T.color;
  for (const t of T.THEMES.filter((x) => x.tokens)) {
    const v = T.resolve(t.id, T.DEFAULT_ACCENT).vars, light = t.tokens.scheme === "light" && !t.tokens.adaptive;
    const [tint, alpha] = scrimOf(v, "--cx-hero-scrim");
    // the header as painted over the page colour (glass) or a mid-grey cover (flat)
    const surface = over(tint, alpha, t.tokens.glassy ? parseHex(t.tokens.bg) : [128, 128, 128]);
    assert.equal(luminance(surface) > 0.4, light, `${t.id}: header surface rgb(${surface.map(Math.round)})`);
    assert.equal(luminance(parseHex(v["--cx-hero-text"])) < 0.2, light, `${t.id}: header text ${v["--cx-hero-text"]}`);
  }
});

test("track header on glass: a clear pane, so the cover's colour field shows through instead of a grey slab", () => {
  for (const id of ["liquid-glass", "liquid-glass-light"]) {
    const t = T.getTheme(id), v = T.resolve(id, T.DEFAULT_ACCENT).vars;
    const [, alpha] = scrimOf(v, "--cx-hero-scrim");
    assert.ok(alpha <= 0.4, `${id}: the header scrim is ${alpha} opaque`);
    assert.equal(v["--cx-hero-text"], t.tokens.text, id + ": the header reads like the page");
    assert.equal(v["--cx-hero-muted"], t.tokens.muted, id);
  }
  // SoundCloud's own opaque gradient is what hid the field: the glass stylesheet takes it away
  assert.match(rulesFor(GLASS_THEME, ".backgroundGradient__buffer"), /visibility:\s*hidden\s*!important/);
  // the flat dark presets keep the dark scrim over SoundCloud's gradient
  assert.ok(scrimOf(T.resolve("tunely-night", T.DEFAULT_ACCENT).vars, "--cx-hero-scrim")[1] >= 0.6);
});

test("Rave overlay: always dark, with its own tokens; Reduce Transparency keeps white text on a dark solid (hover too) and really turns the blur off", () => {
  const { parseHex, over, contrast } = T.color;
  const css = strip(BASE);
  const reduced = /@media\s*\(prefers-reduced-transparency:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/.exec(css);
  assert.ok(reduced, "a reduced-transparency block");
  const pick = (block, needle) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(",").some((s) => s.trim() === needle)).map((m) => m[2]).join("\n");
  const normal = pick(css.replace(reduced[0], ""), "#tunely-rave-close"), solid = pick(reduced[1], "#tunely-rave-close");
  const hoverNormal = pick(css.replace(reduced[0], ""), "#tunely-rave-close:hover"), hoverSolid = pick(reduced[1], "#tunely-rave-close:hover");
  assert.match(normal, /background:\s*var\(--cx-overlay-scrim\)\s*!important/);
  assert.match(normal, /color:\s*var\(--cx-overlay-text\)\s*!important/);
  assert.match(solid, /background:\s*var\(--cx-overlay-solid\)\s*!important/);
  // the normal rule's blur is !important, so the fallback has to be too
  assert.match(normal, /backdrop-filter:\s*var\(--cx-glass-filter\)\s*!important/);
  assert.match(solid, /(^|[;\s])backdrop-filter:\s*none\s*!important/);
  assert.match(solid, /-webkit-backdrop-filter:\s*none\s*!important/);
  // hover never lightens the surface under the label (that is where contrast was lost): it draws a ring instead, the
  // same in both modes, so no hover rule can out-rank the solid fallback's background
  for (const h of [hoverNormal, hoverSolid]) assert.ok(!/background/.test(h), "a hover rule changes the background: " + h);
  assert.match(hoverNormal, /box-shadow:[^;]*var\(--cx-overlay-text\)[^;]*!important/);
  assert.ok(!/--cx-hero-/.test(pick(css, "#tunely-rave-close") + pick(css, "#tunely-rave-hint") + hoverNormal), "the overlay does not borrow the track header's colours (they are light on a light preset)");
  for (const t of T.THEMES) {
    const v = T.resolve(t.id, T.DEFAULT_ACCENT).vars;
    const text = parseHex(v["--cx-overlay-text"]), muted = parseHex(v["--cx-overlay-muted"]), solidRgb = parseHex(v["--cx-overlay-solid"]);
    const [tint, alpha] = scrimOf(v, "--cx-overlay-scrim");
    const surfaces = { "solid (Reduce Transparency)": solidRgb };
    // translucent: over the brightest and darkest visuals, after the preset's glass filter has dimmed / brightened them
    const dim = /brightness\(([\d.]+)\)/.exec(v["--cx-glass-filter"]); // the opaque looks have no filter at all
    const k = dim ? +dim[1] : 1;
    for (const back of [[255, 255, 255], [0, 0, 0]]) {
      const b = back.map((c) => Math.min(255, c * k)), s = over(tint, alpha, b);
      surfaces[`scrim over rgb(${back})`] = s;
    }
    for (const [name, s] of Object.entries(surfaces)) {
      assert.ok(contrast(text, s) >= 4.5, `${t.id}: Rave label ${v["--cx-overlay-text"]} on ${name} rgb(${s.map(Math.round)}) is ${contrast(text, s).toFixed(2)}:1`);
      assert.ok(contrast(muted, s) >= 4.5, `${t.id}: Rave hint on ${name} is ${contrast(muted, s).toFixed(2)}:1`);
    }
  }
});

test("theme picker: the Vanilla card is neutral, and no swatch is SoundCloud orange", () => {
  const A = require("../core/artwork-accent");
  for (const c of T.getTheme("vanilla").swatch) assert.ok(A.rgbToHsl(T.color.parseHex(c)).s < 0.1, "Vanilla swatch " + c + " has a colour");
  assert.ok(!/#ff[3-6][0-9a-f]00\b/i.test(read("core", "themes.js")), "core/themes.js names SoundCloud's orange");
});

test("Rave overlay chrome and the player-bar chips are re-skinned from the tokens", () => {
  for (const sel of ["#tunely-rave-close", "#tunely-rave-popout", "#tunely-rave-note", "#tunely-rave-chip", "#tunely-fx-chip"]) {
    const rule = rulesFor(BASE, sel);
    assert.match(rule, /var\(--cx-/, sel + " uses the tokens");
  }
  assert.match(rulesFor(BASE, "#tunely-rave-close"), /backdrop-filter:\s*var\(--cx-glass-filter\)/);
  assert.deepEqual(literalColours(BASE), [], "tunely-base.css holds no literal colour");
});

test("shell surfaces: every surface the app owns is in the glass sheet, from tokens only", () => {
  assert.deepEqual(literalColours(SHELL), []);
  for (const sel of [".interface .sidebar", ".interface .mainbar", ".themeitem", ".statcard", "#dlpanel", "#cmdbar .cmdbox", "#dltoast", "#lyricshowcase .lyricpanel", "#songshowcase", ".mousectx", ".offlinecard"]) {
    assert.ok(rulesFor(SHELL, sel).length > 0, "no rule for " + sel);
  }
  // concentric radii and the spacing scale are used, not ad-hoc pixel values
  for (const token of ["--cx-r-window", "--cx-r-pane", "--cx-r-control", "--cx-r-chip", "--cx-s-2", "--cx-s-4", "--cx-s-6"]) {
    assert.ok(strip(SHELL).includes(`var(${token})`), "glass.css never uses " + token);
  }
  const radii = [...strip(SHELL).matchAll(/border-radius:\s*([^;}]+)/g)].map((m) => m[1].trim());
  for (const r of radii) assert.match(r, /^(inherit|0|50%|999px|var\(--cx-r-(window|pane|control|chip)\)|calc\(var\(--cx-r-(window|pane|control|chip)\) - var\(--cx-s-\d\)\))( !important)?$/, "ad-hoc radius: " + r);
});

test("motion: one 240 ms curve, glass panes scale in from 0.98, nothing animates continuously", () => {
  for (const [name, css] of [["glass.css", SHELL], ["mini.css", MINI], ["tunely-liquid-glass.css", GLASS_THEME]]) {
    const s = strip(css);
    assert.ok(!/infinite/.test(s), name + ": a continuous animation");
    for (const m of s.matchAll(/transition:\s*([^;}]+)/g)) {
      if (/^none/.test(m[1].trim())) continue;
      assert.match(m[1], /var\(--cx-dur\)|var\(--cx-motion\)|var\(--cx-field-dur\)|linear/, `${name}: transition without the motion token: ${m[1].trim().slice(0, 80)}`);
    }
    assert.ok(!/transition[^;]*filter/.test(s), name + ": a transition on a filter");
  }
  assert.match(strip(SHELL), /scale\(0\.98\)/);
  assert.match(strip(SHELL), /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test("mini-player: tokens only; the values shown before the first update are the default preset's", () => {
  const root = /:root\s*\{([^}]*)\}/.exec(strip(MINI));
  assert.ok(root, "a :root block with the start-up values");
  const want = T.miniTheme(T.DEFAULT_THEME, undefined);
  for (const [k, v] of Object.entries(want.vars)) {
    const m = new RegExp(k.replace(/-/g, "\\-") + ":\\s*([^;]+);").exec(root[1]);
    assert.ok(m, "mini.css :root has no " + k);
    assert.equal(m[1].trim().toLowerCase(), v.toLowerCase(), k);
  }
  assert.ok(root[1].includes(`--cx-glass-filter: ${want.filter};`), "start-up glass filter");
  assert.deepEqual(literalColours(strip(MINI).replace(root[0], "")), []);
  assert.match(strip(MINI), /border-radius:\s*var\(--cx-r-pane\)/);
});

test("the rejected violet is not written into any stylesheet or page plugin", () => {
  const files = [["themes", "tunely-base.css"], ["themes", "tunely-liquid-glass.css"], ["app", "lib", "css", "glass.css"], ["app", "lib", "css", "ui.css"],
    ["app", "lib", "css", "downloads.css"], ["app", "lib", "css", "main.css"], ["app", "lib", "css", "cleaner.css"], ["src", "mini", "mini.css"], ["app", "lib", "js", "ui.js"],
    ["plugins", "audiofx.js"], ["plugins", "downloads.js"], ["plugins", "player-plus.js"], ["plugins", "rave.js"]];
  for (const f of files) {
    const hits = read(...f).match(/#(8b5cf6|5b3df5|7c3aed|a78bfa|6d28d9|c4b5fd)\b/gi) || [];
    assert.deepEqual(hits, [], f.join("/") + " still names a violet");
  }
});
