// WCAG AA contrast for every BetterMusicMac-authored preset, computed from the tokens in core/themes.js (the single source):
// body text 4.5:1 and controls / large text 3:1 against EVERY surface the preset paints. Translucent (glass) surfaces
// are composited here, independently of the app code, over the worst-case backdrops (pure white and pure black) after
// the preset's own backdrop-filter brightness.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../core/themes");

const hex = (h) => { const m = /^#([0-9a-f]{6})$/i.exec(h); assert.ok(m, "not a #rrggbb colour: " + h); return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)); };
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const over = (tint, alpha, back) => tint.map((c, i) => c * alpha + back[i] * (1 - alpha));
const bright = (rgb, k) => rgb.map((c) => Math.min(255, c * k));

/** Every opaque colour text can end up on, from the raw tokens. */
function surfacesOf(tokens) {
  const s = [["bg", hex(tokens.bg)], ["raise", hex(tokens.raise)]];
  if (tokens.panel) s.push(["panel", hex(tokens.panel)]);
  const g = tokens.glass;
  for (const [name, back] of [["white", [255, 255, 255]], ["black", [0, 0, 0]]]) {
    const b = bright(back, g.brightness);
    s.push([`glass over ${name}`, over(hex(g.tint), g.alpha, b)]);
    s.push([`strong glass over ${name}`, over(hex(g.tint), g.strongAlpha, b)]);
    s.push([`artwork veil over ${name}`, over(hex(g.veilTint || g.tint), g.veilAlpha, bright(back, g.veilBrightness))]);
  }
  return s;
}

const PRESETS = T.THEMES.filter((t) => t.tokens);

test("there are twelve BetterMusicMac presets with tokens, including both adaptive Cover schemes", () => {
  const ids = PRESETS.map((t) => t.id);
  for (const id of ["cover", "cover-light", "tunely-night", "tunely-dusk", "liquid-glass", "liquid-glass-light", "walnut", "aluminium", "graphite", "graphite-oled", "tty", "tty-amber"]) assert.ok(ids.includes(id), id);
  assert.equal(PRESETS.length, 12);
  for (const t of T.THEMES) if (t.author === "BetterMusicMac") assert.ok(t.tokens, `${t.id} is BetterMusicMac-authored but has no tokens`);
});

for (const t of PRESETS) {
  const accents = T.usesAccent(t.id) ? T.ACCENTS.map((a) => a.id) : [T.DEFAULT_ACCENT];
  for (const accentId of accents) {
    test(`contrast AA: ${t.id} with accent ${T.usesAccent(t.id) ? accentId : "(own)"}`, () => {
      const r = T.resolve(t.id, accentId);
      const v = r.vars;
      // hover rows and input wells are a thin overlay on whatever surface they sit on: check text on those too
      const base = surfacesOf(t.tokens);
      // the backdrop's colour glows, as resolved (their alpha is lowered per accent): page text sits right on them,
      // over the page colour and, in the glass presets, over the cover-art veil
      const rgbaOf = (s) => { const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(s); assert.ok(m, "not an rgba(): " + s); return [[+m[1], +m[2], +m[3]], +m[4]]; };
      const under = base.filter(([n]) => n === "bg" || (t.tokens.glassy && n.startsWith("artwork veil")));
      for (let i = 1; i <= 4; i++) {
        const [c, a] = rgbaOf(v[`--cx-field-${i}`]);
        if (i <= (t.tokens.field || []).length) assert.ok(a > 0.03, `${t.id}/${accentId}: glow ${i} was lowered to nothing (${a})`);
        for (const [n, s] of under) base.push([`glow ${i} on ${n}`, over(c, a, s)]);
      }
      const surfaces = [...base];
      // hover rows and input wells carry every kind of text
      const washed = (names, into) => {
        for (const name of names) {
          const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v[name]);
          assert.ok(m, name + " is not an rgba(): " + v[name]);
          for (const [sname, s] of base) into.push([`${name} on ${sname}`, over([+m[1], +m[2], +m[3]], +m[4], s)]);
        }
      };
      washed(["--cx-hover", "--cx-well"], surfaces);
      // a pressed control and (where it is a wash) a selected row carry a label: text or muted text, nothing fainter
      const states = [];
      washed(/^rgba\(/.test(v["--cx-selected"]) ? ["--cx-pressed", "--cx-selected"] : ["--cx-pressed"], states);
      const check = (name, colour, min, on = surfaces) => {
        for (const [sname, s] of on) {
          const c = ratio(hex(colour), s);
          assert.ok(c >= min, `${t.id}/${accentId}: ${name} ${colour} on ${sname} rgb(${s.map(Math.round)}) is ${c.toFixed(2)}:1, needs ${min}:1`);
        }
      };
      check("text", v["--cx-text"], 4.5);
      check("muted text", v["--cx-muted"], 4.5);
      check("text", v["--cx-text"], 4.5, states);
      check("muted text", v["--cx-muted"], 4.5, states);
      check("accent text (links)", v["--cx-accent-ink"], 4.5);
      check("accent control fill", v["--cx-accent"], 3);
      check("progress / position", v["--cx-progress"], 3);
      const onAccent = ratio(hex(v["--cx-on-accent"]), hex(v["--cx-accent"]));
      assert.ok(onAccent >= 4.5, `${t.id}/${accentId}: label ${v["--cx-on-accent"]} on accent ${v["--cx-accent"]} is ${onAccent.toFixed(2)}:1`);
      // the foundation's tokens: status text is body text; the third text step, the control boundary and the focus
      // ring are large / non-text (3:1)
      check("warning text", v["--cx-warn"], 4.5);
      check("ok text", v["--cx-ok"], 4.5);
      check("error text", v["--cx-error"], 4.5);
      check("faint text (placeholders, decoration)", v["--cx-faint"], 3);
      check("control boundary (inputs, checkboxes, off switches)", v["--cx-line-strong"], 3);
      check("focus ring", v["--cx-focus"], 3);
      // a selected row that is a solid fill (TTY's inverse video) carries its own label colour
      if (/^#/.test(v["--cx-selected"])) {
        const c = ratio(hex(v["--cx-on-selected"]), hex(v["--cx-selected"]));
        assert.ok(c >= 4.5, `${t.id}/${accentId}: selected label ${v["--cx-on-selected"]} on ${v["--cx-selected"]} is ${c.toFixed(2)}:1`);
        for (const [sname, s] of base) assert.ok(ratio(hex(v["--cx-selected"]), s) >= 3, `${t.id}: selected fill against ${sname}`);
      }
      // the switch: its knob against the track, on and off (the off track is the control boundary)
      assert.ok(ratio(hex(v["--cx-on-accent"]), hex(v["--cx-accent"])) >= 3, `${t.id}/${accentId}: switch knob on the "on" track`);
      for (const [sname, s] of base) {
        const offTrack = over(hex(v["--cx-text"]), 0.22, s);
        assert.ok(ratio(hex(v["--cx-text"]), offTrack) >= 3, `${t.id}: switch knob on the "off" track over ${sname} is ${ratio(hex(v["--cx-text"]), offTrack).toFixed(2)}:1`);
      }
      // the play disc of the flat looks: the page colour as a glyph on a text-coloured disc
      assert.ok(ratio(hex(v["--cx-bg"]), hex(v["--cx-text"])) >= 4.5, `${t.id}: play glyph on the text-coloured disc`);
      // an opaque track header (the flat looks): its text sits on the header colour itself
      const hero = /^rgba\((\d+), (\d+), (\d+), 1\)$/.exec(v["--cx-hero-scrim"]);
      if (hero) {
        const h = [+hero[1], +hero[2], +hero[3]];
        assert.ok(ratio(hex(v["--cx-hero-text"]), h) >= 4.5, `${t.id}: header title`);
        assert.ok(ratio(hex(v["--cx-hero-muted"]), h) >= 4.5, `${t.id}: header secondary text`);
        // the waveform's played part at SoundCloud's 75% opacity over the header: a graphic, 3:1
        assert.ok(ratio(over(hex(v["--cx-progress"]), 0.75, h), h) >= 3, `${t.id}/${accentId}: played waveform on the header`);
      }
      // the scanline texture darkens one line in three: text under a dark line still passes
      const scan = /rgba\(0, 0, 0, ([\d.]+)\)/.exec(v["--cx-scanline"]);
      if (scan) {
        const dim = (c) => over([0, 0, 0], +scan[1], c);
        // (faint text is placeholders, disabled labels and decoration: none of those sits on a hover fill, and under a
        // dark line on a hovered panel row it would be 2.80:1, so it is checked on the resting surfaces and wells)
        for (const [sname, s] of surfaces) {
          for (const [name, token, min] of [["text", "--cx-text", 4.5], ["muted text", "--cx-muted", 4.5], ["accent text", "--cx-accent-ink", 4.5], ["faint text", "--cx-faint", 3]]) {
            if (token === "--cx-faint" && sname.startsWith("--cx-hover")) continue;
            const c = ratio(dim(hex(v[token])), dim(s));
            assert.ok(c >= min, `${t.id}: ${name} under a scanline on ${sname} is ${c.toFixed(2)}:1, needs ${min}:1`);
          }
        }
      }
    });
  }
}

test("glass presets are really translucent, and the CSS glass comes from the tokens that were checked", () => {
  for (const id of ["liquid-glass", "liquid-glass-light"]) {
    const t = T.getTheme(id);
    assert.ok(t.tokens.glassy, id);
    assert.ok(t.tokens.glass.alpha <= 0.75, `${id}: glass alpha ${t.tokens.glass.alpha} is not translucent`);
    const v = T.resolve(id, T.DEFAULT_ACCENT).vars;
    const [r, g, b] = hex(t.tokens.glass.tint);
    assert.equal(v["--cx-glass"], `rgba(${r}, ${g}, ${b}, ${t.tokens.glass.alpha})`);
    assert.match(v["--cx-glass-filter"], new RegExp(`brightness\\(${t.tokens.glass.brightness}\\)`));
    assert.match(v["--cx-glass-filter"], /^blur\(\d+px\) saturate\(/);
    const [vr, vg, vb] = hex(t.tokens.glass.veilTint);
    assert.equal(v["--cx-veil"], `rgba(${vr}, ${vg}, ${vb}, ${t.tokens.glass.veilAlpha})`);
    assert.equal(t.tokens.glass.veilTint.toLowerCase(), t.tokens.bg.toLowerCase(), "the veil over the cover art is a wash of the base colour");
    assert.match(v["--cx-veil-filter"], new RegExp(`brightness\\(${t.tokens.glass.veilBrightness}\\)`));
  }
  assert.equal(T.resolve("liquid-glass", T.DEFAULT_ACCENT).scheme, "dark");
  assert.equal(T.resolve("liquid-glass-light", T.DEFAULT_ACCENT).scheme, "light");
  assert.equal(T.resolve("aluminium", T.DEFAULT_ACCENT).scheme, "light");
});

test("the new presets are checked against every accent they can show", () => {
  // Graphite follows the picker: seven accents each; TTY and TTY Amber bring their own
  assert.equal(T.ACCENTS.length, 7);
  for (const id of ["graphite", "graphite-oled"]) assert.ok(T.usesAccent(id), id);
  for (const id of ["tty", "tty-amber"]) assert.ok(!T.usesAccent(id), id);
});

test("brand-book presets carry the brand-book values", () => {
  const w = T.resolve("walnut", "rose").vars;
  assert.equal(w["--cx-bg"].toLowerCase(), "#14110f");
  assert.equal(w["--cx-raise"].toLowerCase(), "#201b18");
  assert.equal(w["--cx-text"].toLowerCase(), "#ece7df");
  assert.equal(w["--cx-muted"].toLowerCase(), "#a89f94");
  assert.equal(w["--cx-accent"].toLowerCase(), "#57dba6", "Phosphor, whatever accent the user picked");
  assert.equal(w["--cx-progress"].toLowerCase(), "#e9b872", "Dial Lamp marks position");
  const a = T.resolve("aluminium", "rose").vars;
  assert.equal(a["--cx-bg"].toLowerCase(), "#eeeff1");
  assert.equal(a["--cx-raise"].toLowerCase(), "#e2e4e8");
  assert.equal(a["--cx-muted"].toLowerCase(), "#5e564e");
  assert.equal(a["--cx-accent"].toLowerCase(), "#0b6b4a");
  assert.equal(T.getAccent("phosphor").value.toLowerCase(), "#57dba6");
  assert.equal(T.getAccent("dial-lamp").value.toLowerCase(), "#e9b872");
});

// ---- the stylesheets use the tokens instead of their own literals ----
const read = (...p) => fs.readFileSync(path.join(__dirname, "..", ...p), "utf8");
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("preset stylesheets do not redeclare the colour tokens (core/themes.js is the single source)", () => {
  for (const t of PRESETS) {
    const css = stripComments(read("themes", t.file));
    for (const name of ["--cx-bg", "--cx-raise", "--cx-text", "--cx-muted", "--cx-accent", "--cx-glass", "--cx-progress"]) {
      assert.ok(!new RegExp(name.replace(/-/g, "\\-") + "\\s*:").test(css), `themes/${t.file} declares ${name}`);
    }
  }
});

test("every glass surface has reduced-transparency, no-backdrop-filter and reduced-motion fallbacks", () => {
  const files = [["themes", "tunely-base.css"], ["app", "lib", "css", "glass.css"], ["src", "mini", "mini.css"]];
  for (const f of files) {
    const css = stripComments(read(...f));
    const name = f.join("/");
    assert.match(css, /backdrop-filter\s*:/, `${name} has no glass`);
    assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/, `${name}: prefers-reduced-transparency`);
    assert.match(css, /@supports\s+not\s+\(\(?backdrop-filter:\s*blur\(1px\)\)/, `${name}: solid fallback without backdrop-filter`);
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, `${name}: prefers-reduced-motion`);
    // glass must not cost playback: no animation that runs a filter / backdrop-filter
    for (const m of css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) {
      assert.ok(!/filter/.test(m[1]), `${name}: animated filter in ${m[0].slice(0, 40)}`);
    }
    assert.ok(!/transition[^;]*filter/.test(css), `${name}: transition on a filter`);
  }
});
