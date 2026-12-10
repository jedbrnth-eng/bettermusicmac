// The shared foundation every BetterMusicMac preset stands on (the fixes from the design critique): a strict three-step
// surface hierarchy, the type scale and system font stack, one control set built from tokens, the warn / ok status
// colours instead of orange status text, and the Preferences layout (one-line summaries, grouped rows).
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
    if (/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|red|orange|purple|violet|blue|green|grey|gray|yellow|pink)\b/i.test(value)) out.push(`${prop}: ${value.trim().slice(0, 70)}`);
  }
  return out;
}
/** Every rule as [selectorList, declarations], media and supports blocks flattened. */
function rules(css) {
  return [...strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].replace(/^[^@]*@[^{]*$/, "").trim() || m[1].trim(), m[2]]).filter(([sel]) => sel && !sel.startsWith("@"));
}
const rulesFor = (css, needle) => rules(css).filter(([sel]) => sel.split(",").some((s) => s.trim() === needle || s.includes(needle))).map(([, body]) => body).join("\n");

const CONTROLS = read("app", "lib", "css", "controls.css");
const LOOKS = read("app", "lib", "css", "looks.css");
const BASE = read("themes", "tunely-base.css");
const HTML = read("app", "index.html");
const SHELL_SHEETS = ["main.css", "ui.css", "downloads.css", "cleaner.css", "glass.css", "lyrics-messages.css", "lyrics-stage.css", "sidebar.css", "showcase-controls.css", "controls.css", "looks.css"];

test("stylesheets: the control set and the per-look rules are loaded last, and hold no colour literal", () => {
  const order = [...HTML.matchAll(/<link rel="stylesheet" href="lib\/css\/([\w.-]+)">/g)].map((m) => m[1]);
  assert.deepEqual(order, SHELL_SHEETS);
  assert.deepEqual(literalColours(CONTROLS), []);
  assert.deepEqual(literalColours(LOOKS), []);
  for (const f of ["tunely-graphite.css", "tunely-tty.css"]) assert.deepEqual(literalColours(read("themes", f)), [], "themes/" + f);
  // the two literals the older sheets still had are tokens now
  assert.ok(!/#f87171/i.test(read("app", "lib", "css", "ui.css")));
});

// ---- 1. surface hierarchy ----
// Page (--cx-bg) < resting content (a --cx-well / --cx-raise wash with a 1px --cx-line: no rim, no shadow) <
// floating chrome (glass + rim + shadow). Only these may carry the rim light or a drop shadow:
const FLOATING = [
  // SoundCloud's page: the two bars, menus and popovers, dialogs, the app's popovers, the Rave overlay's controls
  "header", ".playControls", ".dropdownMenu", ".moreActions", ".linkMenu", ".headerMenu__list", ".profileMenu", ".shortcutList", ".queue", ".volume__sliderWrapper",
  ".playbackSoundBadge__actionsMenu", ".searchAutocomplete", ".dropbar__content", ".modal__modal", "#tunely-pp-pop", "#tunely-pp-toast", "#tunely-fx-pop", "#tunely-rave-",
  // the app's own window: overlay panes, the palette, toasts, menus, the sidebar pane, the mini-player card
  ".interface .sidebar", ".interface .mainbar", "#dlpanel::before", "#cmdbar .cmdbox", "#dltoast", ".mousectx", "#gotourlslide .opendiv", "#lyricshowcase .lyricpanel",
  "#songshowcase::before", "#songshowcase .sscctl", "#songshowcase .ssclevel", ".offlinecard", "#scrollerbtn", ".scrlbtnactive", "#appnav", ".card", "#vibepanel .vibebox",
];
const RESTING = [".sidebarModule", ".infoStats", ".listenLogin", ".commentForm__input", ".settingitem", ".statcard", ".dlrow", ".themeitem", ".playableTile__artwork", ".fullHero"];
const ELEVATION = /var\(--cx-(rim|rim-low|glass-shadow|pane-shadow|shadow)\)/;

test("hierarchy: the rim light and drop shadows are on floating chrome only, in every stylesheet", () => {
  const sheets = [...SHELL_SHEETS.map((f) => ["app/lib/css/" + f, read("app", "lib", "css", f)]), ["src/mini/mini.css", read("src", "mini", "mini.css")],
    ...fs.readdirSync(path.join(ROOT, "themes")).filter((f) => f.startsWith("tunely-")).map((f) => ["themes/" + f, read("themes", f)])];
  const hits = [];
  for (const [name, css] of sheets) {
    for (const [sel, body] of rules(css)) {
      const lit = [...body.matchAll(/(^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)].filter((m) => !m[2].startsWith("--") && ELEVATION.test(m[3]));
      if (!lit.length) continue;
      for (const one of sel.split(",").map((s) => s.trim())) {
        if (!FLOATING.some((f) => one.includes(f)) || RESTING.some((r) => one.includes(r))) hits.push(`${name}: ${one} { ${lit[0][2]}: ${lit[0][3].trim().slice(0, 60)} }`);
      }
    }
  }
  assert.deepEqual(hits, []);
});

test("hierarchy: resting cards are a wash with a hairline; the colour field is two glows at most", () => {
  for (const f of ["tunely-base.css", "tunely-liquid-glass.css"]) {
    const card = rulesFor(read("themes", f), ".sidebarModule");
    assert.ok(!ELEVATION.test(card), f + ": cards carry a rim or a shadow");
  }
  assert.match(rulesFor(BASE, ".sidebarModule"), /border:\s*1px solid var\(--cx-line\)/);
  for (const t of T.THEMES.filter((x) => x.tokens)) {
    const field = t.tokens.field || [];
    assert.ok(field.length <= 2, `${t.id}: ${field.length} glows`);
    field.forEach((f, i) => assert.ok(f.alpha <= (f.color === "accent" ? 0.2 : 0.25), `${t.id}: glow ${i + 1} alpha ${f.alpha}`));
  }
  // text-heavy panes sit on the stronger tint
  for (const sel of [".interface .mainbar", "#lyricshowcase .lyricpanel", "#dlpanel::before"]) assert.match(rulesFor(CONTROLS, sel), /background:\s*var\(--cx-glass-strong\)/, sel);
});

// ---- 2. type ----
test("type: the shell reads the font stack and the five steps from the tokens; Inter is no longer named", () => {
  const main = strip(read("app", "lib", "css", "main.css"));
  assert.match(main, /--uifont:\s*var\(--cx-font-ui\)/);
  for (const f of SHELL_SHEETS) assert.ok(!/["']Inter["']/.test(strip(read("app", "lib", "css", f))), f + " names Inter");
  assert.ok(!/["']Inter["']/.test(strip(read("src", "mini", "mini.css"))));
  for (const step of ["display", "title", "body", "label", "caption"]) assert.ok(strip(CONTROLS).includes(`var(--cx-type-${step})`), "controls.css never uses --cx-type-" + step);
  assert.match(strip(CONTROLS), /-webkit-font-smoothing:\s*antialiased/);
  assert.match(strip(CONTROLS), /text-wrap:\s*balance/);
  // descriptions keep a readable measure
  assert.match(rulesFor(CONTROLS, ".description"), /max-width:\s*68ch/);
  // times, counts and readouts line up
  const tab = rules(CONTROLS).filter(([, body]) => /font-variant-numeric:[^;]*tabular-nums/.test(body)).map(([sel]) => sel).join(", ");
  for (const sel of ['input[type="time"]', 'input[type="number"]', ".statcard b", ".dlmeta", "#cmdbar li .cmdhint", ".lyricoffset", "#songshowcase .timestampbar"]) assert.ok(tab.includes(sel), "no tabular numerals on " + sel);
});

test("type on the SoundCloud page: the preset's font, the display step on the track title, weight 500 chips, tabular times", () => {
  const css = strip(BASE);
  assert.match(css, /body[^{]*\{[^}]*font-family:\s*var\(--cx-font-ui\)\s*!important/);
  assert.match(rulesFor(BASE, ".fullHero .soundTitle__title"), /font:\s*var\(--cx-type-display\) var\(--cx-font-ui\)\s*!important/);
  for (const sel of ["#tunely-fx-chip", ".playControls__lyricbtn"]) {
    const r = rulesFor(BASE, sel);
    assert.match(r, /font:\s*var\(--cx-type-label\) var\(--cx-font-ui\)/, sel + ": chips use the label step (weight 500)");
    assert.ok(!/font:\s*[67]\d\d /.test(r), sel + " is still bold");
  }
  assert.match(rulesFor(BASE, ".playbackTimeline__timePassed"), /font-variant-numeric:\s*tabular-nums/);
  assert.ok(!/font:\s*600 1\dpx\/1(\.\d)? -apple-system/.test(css), "a hard-coded bold system font is left in tunely-base.css");
  // radii come from the preset: cover art and stateful chips
  assert.match(css, /\.sc-artwork[^{]*\{[^}]*border-radius:\s*var\(--cx-r-art\)\s*!important/);
  assert.match(rulesFor(BASE, "#tunely-fx-chip"), /border-radius:\s*var\(--cx-r-pill\)\s*!important/);
  assert.ok(!/999px/.test(rulesFor(BASE, "#tunely-fx-chip") + rulesFor(BASE, ".playControls__lyricbtn")));
});

// ---- 3. one control set ----
test("controls: a switch with a light knob, 36 x 20, from tokens", () => {
  const sw = rulesFor(CONTROLS, ".toggle .switch");
  assert.match(sw, /width:\s*36px/);
  assert.match(sw, /height:\s*20px/);
  const track = rulesFor(CONTROLS, ".toggle .slider");
  assert.match(track, /background:\s*color-mix\(in srgb, var\(--cx-text\) 22%, transparent\)/, "off track");
  assert.match(track, /box-shadow:\s*inset 0 0 0 1px var\(--cx-line-strong\)/, "off outline");
  const knob = rulesFor(CONTROLS, ".toggle .slider:before");
  assert.match(knob, /width:\s*16px/);
  assert.match(knob, /background(-color)?:\s*var\(--cx-text\)/, "the off knob is the text colour (light on a dark preset)");
  assert.match(rulesFor(CONTROLS, "input:checked + .slider"), /background:\s*var\(--cx-accent\)/);
  assert.match(rulesFor(CONTROLS, "input:checked + .slider:before"), /background(-color)?:\s*var\(--cx-on-accent\)/);
  assert.match(rulesFor(CONTROLS, "input:focus-visible + .slider"), /outline:\s*2px solid var\(--cx-focus\)/);
  assert.match(rulesFor(CONTROLS, "input:disabled + .slider"), /opacity:\s*0?\.5/);
});

test("controls: checkbox, select, text / number / time fields and buttons are drawn from tokens, not by the browser", () => {
  const box = rulesFor(CONTROLS, 'input[type="checkbox"]');
  assert.match(box, /appearance:\s*none/);
  assert.match(box, /width:\s*16px/);
  assert.match(box, /border:\s*1px solid var\(--cx-line-strong\)/);
  assert.match(box, /border-radius:\s*var\(--cx-r-chip\)/);
  const checked = rulesFor(CONTROLS, 'input[type="checkbox"]:checked');
  assert.match(checked, /background(-color)?:\s*var\(--cx-accent\)/);
  assert.match(rulesFor(CONTROLS, 'input[type="checkbox"]:checked::after'), /border-color:\s*var\(--cx-on-accent\)/, "the tick");
  const select = rulesFor(CONTROLS, "select");
  assert.match(select, /appearance:\s*none/);
  assert.match(select, /border:\s*1px solid var\(--cx-line-strong\)/);
  for (const type of ["time", "number", "text", "url"]) {
    const field = rulesFor(CONTROLS, `input[type="${type}"]`);
    assert.match(field, /height:\s*28px/, type);
    assert.match(field, /background:\s*var\(--cx-well\)/, type);
    assert.match(field, /border:\s*1px solid var\(--cx-line-strong\)/, type);
    assert.match(field, /border-radius:\s*var\(--cx-r-control\)/, type);
  }
  assert.match(rulesFor(CONTROLS, 'input[type="time"]'), /min-width:\s*96px/);
  assert.match(rulesFor(CONTROLS, 'input[type="time"]::-webkit-calendar-picker-indicator'), /display:\s*none/, "no native clock button");
  // buttons: one filled primary, secondary on the well with the control radius, never a full capsule of their own
  const primary = rulesFor(CONTROLS, ".dlprimary");
  assert.match(primary, /background:\s*var\(--cx-accent\)/);
  assert.match(primary, /color:\s*var\(--cx-on-accent\)/);
  const secondary = rulesFor(CONTROLS, "#dlpanel button");
  assert.match(secondary, /background:\s*var\(--cx-well\)/);
  assert.match(secondary, /border-radius:\s*var\(--cx-r-control\)/);
  assert.match(secondary, /font:\s*var\(--cx-type-label\) var\(--uifont\)/, "weight 500");
  assert.ok(!/999px/.test(strip(CONTROLS).replace(/\.toggle \.slider[^{]*\{[^}]*\}/g, "")), "a capsule outside the switch");
});

test("controls: one focus ring and one field focus, and disabled is the faint text step without a hover", () => {
  const css = strip(CONTROLS);
  const ring = rules(CONTROLS).filter(([sel]) => /:focus-visible/.test(sel));
  assert.ok(ring.length >= 3);
  for (const [sel, body] of ring) {
    if (/outline/.test(body)) assert.match(body, /outline:\s*2px solid var\(--cx-focus\)|outline:\s*none/, sel);
  }
  assert.match(css, /:focus\s*\{[^}]*border-color:\s*var\(--cx-focus\);[^}]*box-shadow:\s*0 0 0 3px color-mix\(in srgb, var\(--cx-focus\) 28%, transparent\)/);
  assert.match(css, /:disabled\s*\{[^}]*color:\s*var\(--cx-faint\)/);
  assert.match(css, /\.invalid\s*\{[^}]*border-color:\s*var\(--cx-error\)/);
  // no rule in the older sheets out-ranks the set with an accent-coloured outline of its own
  for (const f of ["ui.css", "glass.css", "downloads.css"]) assert.ok(!/outline:\s*2px solid var\(--(600|cx-accent)\)/.test(strip(read("app", "lib", "css", f))), f + " still draws its own focus ring");
});

// ---- 4. status colours ----
test("status text uses --cx-warn / --cx-ok / --cx-error: no orange, and the word carries the meaning too", () => {
  assert.ok(!/#ff9800/i.test(HTML), "index.html still has the orange status colour");
  assert.ok(!/style="[^"]*color:/i.test(HTML), "an inline colour in index.html");
  assert.match(HTML, /<div class="description statusnote" id="lastfm_warning" hidden><\/div>/);
  const app = read("app", "lib", "js", "app.js");
  assert.ok(!/style\.color\s*=/.test(app), "app.js sets a colour inline");
  assert.match(app, /dataset\.status = "ok"/);
  assert.match(app, /dataset\.status = "warn"/);
  assert.match(rulesFor(CONTROLS, '[data-status="warn"]'), /color:\s*var\(--cx-warn\)/);
  assert.match(rulesFor(CONTROLS, '[data-status="ok"]'), /color:\s*var\(--cx-ok\)/);
  assert.match(rulesFor(CONTROLS, '[data-status="error"]'), /color:\s*var\(--cx-error\)/);
  assert.match(app, /'Warning: the OS keychain is unavailable/, "the warning says it is one in words");
});

// ---- 5. preferences layout ----
test("preferences: rows are grouped under caption headings, 52 px high, with the control on the label's first line", () => {
  const row = rulesFor(CONTROLS, ".interface .mainbar .settingitem");
  assert.match(row, /min-height:\s*52px/);
  assert.match(row, /align-items:\s*start/);
  const group = rulesFor(CONTROLS, ".prefgroup");
  assert.match(group, /font:\s*var\(--cx-type-caption\) var\(--uifont\)/);
  assert.match(group, /text-transform:\s*uppercase/);
  assert.match(group, /color:\s*var\(--cx-muted\)/);
  assert.match(group, /margin:\s*var\(--cx-s-6\) 0/);
  const groups = [...HTML.matchAll(/<h5 class="prefgroup">([^<]+)<\/h5>/g)].map((m) => m[1]);
  assert.ok(groups.length >= 6, "group headings: " + groups.join(", "));
  for (const g of ["Listening", "Playback", "Start-up", "Window", "Advanced"]) assert.ok(groups.includes(g), "no group " + g);
  // every switch, field and select of the Preferences section still exists exactly once
  for (const name of ["statsenabled", "creatorpulse", "commentbubbles", "mixchapters", "bpmhud", "smoothmix", "afterparty", "afterpartystart", "afterpartymin", "resumelong", "trackchangenotify",
    "startupmini", "startupfullscreen", "custombg", "discordrpc", "startuplastpage", "scrollerbtn", "zoomfactorperc", "bindctrlr", "bindf5", "startupurl", "useragent", "themeauto", "artaccent", "sidebar", "crtscanlines"]) {
    assert.equal((HTML.match(new RegExp(`name="${name}"`, "g")) || []).length, 1, name);
  }
  // Close is an icon button at the pane's top right, not an item of the section list
  assert.match(HTML, /<button type="button" id="prefclose" class="iconbtn" data-click="closesettings" aria-label="Close preferences" title="Close">/);
  assert.ok(!/<a data-click="closesettings"/.test(HTML), "Close is still a list item");
  assert.match(rulesFor(CONTROLS, "#prefclose"), /position:\s*absolute/);
});

test("preferences: each description shows one summary sentence; the rest is behind a Details disclosure", () => {
  const { splitSummary } = require("../core/pref-summary");
  assert.deepEqual(splitSummary("Count what you listen to, on this computer only (no network). View it under Listening Stats."),
    { summary: "Count what you listen to, on this computer only (no network).", at: 61 });
  // a leading "Off by default." / "On by default." is a state, not a summary: the next sentence is taken with it
  const s = splitSummary("Off by default. A small \"BPM 124 · 8A\" (tempo and Camelot key) under the player bar's time, worked out on this computer. It shows a dash until the reading is steady.");
  assert.equal(s.summary, "Off by default. A small \"BPM 124 · 8A\" (tempo and Camelot key) under the player bar's time, worked out on this computer.");
  // abbreviations, decimals and a full stop inside brackets or quotes do not end the sentence
  assert.equal(splitSummary("Local time the calm window starts (24 h, default 01:00). A window may run past midnight.").summary, "Local time the calm window starts (24 h, default 01:00).");
  assert.equal(splitSummary("Skips at most 1.5 seconds, e.g. a silent intro. Then it fades.").summary, "Skips at most 1.5 seconds, e.g. a silent intro.");
  assert.equal(splitSummary("Uses soundcloud.com only. Nothing else.").summary, "Uses soundcloud.com only.");
  // one sentence, or nothing after it: no disclosure
  assert.deepEqual(splitSummary("Found on the same page as your API key."), { summary: "Found on the same page as your API key.", at: -1 });
  assert.deepEqual(splitSummary("No full stop at all"), { summary: "No full stop at all", at: -1 });
  assert.deepEqual(splitSummary(""), { summary: "", at: -1 });
  assert.deepEqual(splitSummary(null), { summary: "", at: -1 });
  // whitespace as it comes from the markup is collapsed before measuring
  assert.equal(splitSummary("\n\t\t\tFirst one.   \n\t\tSecond one.\n").summary, "First one.");
  // every real description in the page yields a summary of at most 200 characters
  const descs = [...HTML.matchAll(/<div class="description"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&\w+;/g, "x"));
  assert.ok(descs.length > 40);
  for (const d of descs) assert.ok(splitSummary(d).summary.length <= 200, "a summary is too long: " + splitSummary(d).summary.slice(0, 80));
  const ui = read("app", "lib", "js", "ui.js");
  assert.match(ui, /splitSummary\(/);
  assert.match(ui, /createElement\("details"\)/);
  assert.ok(!/innerHTML/.test(ui.slice(ui.indexOf("function foldDescriptions"), ui.indexOf("function foldDescriptions") + 2500)), "built with DOM calls");
  assert.match(rulesFor(CONTROLS, "details.prefmore"), /color:\s*var\(--cx-muted\)/);
});
