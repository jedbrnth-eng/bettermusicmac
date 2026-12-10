// Violet is not one of the app's colours. The rule, in numbers: a colour literal is violet when its HSL hue is between
// 250 and 320 degrees (inclusive) and its HSL saturation is 0.15 or more (below that it is a grey with a cast).
// Every colour literal (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), hsla()) in every tracked stylesheet,
// script, page and SVG under app/, core/, plugins/, src/ and themes/ is checked, comments included.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const HUE = [250, 320];
const MIN_SATURATION = 0.15;

function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (d === 0) return { h: 0, s: 0, l };
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s: Math.min(1, d / (1 - Math.abs(2 * l - 1))), l };
}
const isViolet = ({ h, s }) => h >= HUE[0] && h <= HUE[1] && s >= MIN_SATURATION;

const LITERAL = /#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])|rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})|hsla?\(\s*(-?[\d.]+)(?:deg)?\s*[, ]\s*([\d.]+)%\s*[, ]\s*([\d.]+)%/gi;
/** Every violet colour literal in `text`, as written. */
function violetsIn(text) {
  const out = [];
  for (const m of text.matchAll(LITERAL)) {
    let c;
    if (m[1]) {
      const x = m[1].length <= 4 ? [...m[1].slice(0, 3)].map((ch) => ch + ch).join("") : m[1].slice(0, 6);
      c = hsl([0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)));
    } else if (m[2] !== undefined) c = hsl([+m[2], +m[3], +m[4]]);
    else c = { h: ((+m[5] % 360) + 360) % 360, s: +m[6] / 100 };
    if (isViolet(c)) out.push(m[0]);
  }
  return out;
}

test("the violet rule itself: hue 250-320 with saturation from 0.15 is violet, greys and neighbours are not", () => {
  assert.deepEqual(violetsIn("a{color:#8b5cf6}"), ["#8b5cf6"]);
  assert.deepEqual(violetsIn("#7c3aed #a78bfa #c4b5fd #b446aa #f0f"), ["#7c3aed", "#a78bfa", "#c4b5fd", "#b446aa", "#f0f"]);
  assert.deepEqual(violetsIn("rgba(160, 140, 255, 0.16) rgb(139 92 246) hsl(270, 60%, 50%) hsla(280deg 40% 30% / 0.5)").length, 4);
  assert.deepEqual(violetsIn("#8b5cf680"), ["#8b5cf680"], "eight-digit hex: the alpha is ignored");
  // not violet: blue below 250, pink above 320, greys, black, white
  assert.deepEqual(violetsIn("#3b82f6 #22d3ee #fb7185 #e11d74 #808080 #000 #fff #86C5E0 #4BE37C #F2C14E rgb(120,120,121) hsl(249, 90%, 60%) hsl(321, 90%, 60%) hsl(280, 10%, 50%)"), []);
  // edges of the band
  assert.equal(violetsIn("hsl(250, 15%, 50%) hsl(320, 15%, 50%)").length, 2);
});

test("no tracked stylesheet, script, page or SVG under app/, core/, plugins/, src/ or themes/ holds a violet colour", () => {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "app", "core", "plugins", "src", "themes"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\0").filter((f) => /\.(js|cjs|mjs|css|html|svg)$/i.test(f) && fs.existsSync(path.join(ROOT, f)));
  assert.ok(files.length > 60, "the scan found only " + files.length + " files");
  for (const must of ["core/themes.js", "themes/tunely-base.css", "app/lib/css/glass.css", "plugins/rave.js", "src/mini/mini.css", "app/index.html"]) assert.ok(files.includes(must), must + " was not scanned");
  const hits = [];
  for (const f of files) {
    fs.readFileSync(path.join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
      for (const v of violetsIn(line)) hits.push(`${f}:${i + 1} ${v}`);
    });
  }
  assert.deepEqual(hits, []);
});

test("the theme registry resolves no violet either: every preset with every accent, every custom property", () => {
  const T = require("../core/themes");
  const hits = [];
  for (const t of T.THEMES) for (const a of T.ACCENTS) {
    for (const [k, v] of Object.entries(T.resolve(t.id, a.id).vars)) for (const lit of violetsIn(String(v))) hits.push(`${t.id}/${a.id} ${k}: ${lit}`);
  }
  assert.deepEqual(hits, []);
  for (const t of T.THEMES) for (const c of t.swatch) assert.deepEqual(violetsIn(c), [], `${t.id} swatch`);
});
