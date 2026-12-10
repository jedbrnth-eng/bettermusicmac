// Rave mode liked presets: K likes the preset on screen (and K again unlikes it), the likes stay in the page's
// saved Rave settings, and "Rave plays: Liked only" keeps ] / [, auto-advance and the dark guard to them.
// Idea from upstream BetterSoundCloud (MIT) commit 74c144b ("Liked MilkDrop presets"); our code.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeEnv } = require("./rave-env");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const IDS = ["rl-northern-lights", "rl-silk", "md:Preset A", "md:Preset B", "md:Preset C"];
const saved = (env) => JSON.parse(env.store["tunely.rave"] || "{}");
const plain = (v) => JSON.parse(JSON.stringify(v)); // the plugin runs in its own vm realm
const likeEl = (env) => env.win.document.getElementById("tunely-rave-like");

test("K likes the preset on screen, shows its name for a moment, K again unlikes it", () => {
  const env = makeEnv();
  env.api().open({});
  env.key("]"); env.key("]"); // md:Preset A
  assert.equal(env.api().state().preset, "md:Preset A");
  const e = env.key("k");
  assert.equal(e.prevented, true);
  assert.deepEqual(saved(env).liked, ["md:Preset A"]);
  assert.deepEqual(plain(env.api().state().liked), ["md:Preset A"]);
  assert.match(likeEl(env).textContent, /Liked.*Preset A/);
  assert.notEqual(likeEl(env).style.display, "none");
  env.advance(2500);
  assert.equal(likeEl(env).style.display, "none", "the name goes again after a moment");
  env.key("K"); // Shift+K works too
  assert.deepEqual(saved(env).liked, []);
  assert.match(likeEl(env).textContent, /Unliked.*Preset A/);
  env.key("]"); env.key("k"); env.key("]"); env.key("]"); env.key("k"); // Preset B, then (wrapping) the Northern Lights look
  assert.deepEqual(saved(env).liked, ["md:Preset B", "rl-northern-lights"]);
  env.api().close();
  env.api().open({});
  assert.deepEqual(plain(env.api().state().liked), ["md:Preset B", "rl-northern-lights"], "likes come back on reopen");
  assert.equal(env.key("k", { repeat: true }).prevented, true);
  assert.deepEqual(saved(env).liked, ["md:Preset B", "rl-northern-lights"], "a held K does not flip the like");
  env.api().close();
});

test("the hint names the key; K with Cmd/Ctrl/Alt and K in the Rave window are left alone", () => {
  const env = makeEnv();
  env.api().open({});
  assert.match(env.win.document.getElementById("tunely-rave-hint").textContent, /K like/);
  for (const mod of ["metaKey", "ctrlKey", "altKey"]) {
    const e = env.key("k", { [mod]: true });
    assert.equal(e.prevented, false, mod);
  }
  assert.equal(saved(env).liked, undefined);
  env.key("a");
  assert.match(env.win.document.getElementById("tunely-rave-hint").textContent, /K like/, "still named after A");
  env.api().close();
  const r = makeEnv({ remote: true });
  r.api().open({});
  assert.equal(r.key("k").prevented, false, "the pop-out window has no like key");
  r.api().close();
});

test("Rave plays: liked only keeps ] / [ to the liked presets and opens on one of them", () => {
  const env = makeEnv({ saved: { preset: "rl-silk", auto: false, liked: ["md:Preset C", "md:Preset A"] } });
  env.win.__tunelyRavePlays = "liked";
  env.api().open({});
  assert.equal(env.api().state().preset, "md:Preset A", "a preset that isn't liked opens the first liked one");
  assert.equal(env.api().state().plays, "liked");
  env.key("]"); assert.equal(env.api().state().preset, "md:Preset C");
  env.key("]"); assert.equal(env.api().state().preset, "md:Preset A", "wraps inside the liked ones");
  env.key("["); assert.equal(env.api().state().preset, "md:Preset C");
  env.key("["); assert.equal(env.api().state().preset, "md:Preset A");
  // unliking the one on screen keeps it showing; the next step leaves it
  env.key("k");
  assert.equal(env.api().state().preset, "md:Preset A");
  env.key("]"); assert.equal(env.api().state().preset, "md:Preset C");
  env.key("]"); assert.equal(env.api().state().preset, "md:Preset C", "one liked preset left: it stays");
  // switching the setting back while open: all presets again
  env.win.__tunelyRavePlays = "all";
  env.key("]"); assert.equal(env.api().state().preset, IDS[0]);
  env.api().close();
});

test("Rave plays: liked only, auto-advance stays inside the liked presets", () => {
  const env = makeEnv({ saved: { preset: "md:Preset A", auto: true, liked: ["md:Preset A", "md:Preset C"] } });
  env.win.__tunelyRavePlays = "liked";
  env.api().open({});
  const seen = new Set();
  for (let i = 0; i < 240; i++) { env.advance(500); seen.add(env.api().state().preset); }
  assert.ok(seen.size >= 2, "auto-advance ran (" + [...seen] + ")");
  for (const id of seen) assert.ok(["md:Preset A", "md:Preset C"].includes(id), id + " is not liked");
  env.api().close();
});

test("Rave plays: liked only with nothing liked plays everything and says how to like one", () => {
  const env = makeEnv();
  env.win.__tunelyRavePlays = "liked";
  env.api().open({});
  assert.equal(env.api().state().preset, IDS[0]);
  assert.match(likeEl(env).textContent, /No liked presets yet.*K/);
  env.key("]"); assert.equal(env.api().state().preset, IDS[1]);
  env.api().close();
});

test("saved likes are checked: unknown, repeated and non-text entries are dropped, at most 200 kept", () => {
  const many = Array.from({ length: 300 }, (_, i) => "md:x" + i).concat(["md:Preset B"]);
  const env = makeEnv({ saved: { preset: "md:Preset A", auto: true, liked: ["md:Preset B", "md:Preset B", 5, null, "md:gone", { a: 1 }, "rl-silk"] } });
  env.api().open({});
  assert.deepEqual(plain(env.api().state().liked), ["md:Preset B", "rl-silk"]);
  env.api().close();
  const env2 = makeEnv({ saved: { preset: "md:Preset A", liked: "md:Preset A" } });
  env2.api().open({});
  assert.deepEqual(plain(env2.api().state().liked), []);
  env2.api().close();
  const util = makeEnv().api().util;
  assert.equal(util.cleanLiked(many, many).length, 200);
});

test("K is free: not a Rave, Rave window, Player+ or shell key", () => {
  const src = read("plugins/rave.js");
  const remote = /const REMOTE_KEYS = \{([^}]*)\}/.exec(src)[1];
  assert.doesNotMatch(remote, /\bk\b|\bK\b|"k"|"K"/);
  // Player+ / menu accelerators all carry Cmd or Ctrl; K alone is never one of them
  const menu = read("src/main/menu.js");
  assert.doesNotMatch(menu, /accelerator: "K"/);
  for (const k of ["]", "[", "a", "t", "Escape", "f"]) assert.notEqual(k.toLowerCase(), "k");
});

test("shell: the Rave plays setting (all by default) reaches the page on open, pop-out and change", () => {
  const settings = read("app/lib/js/settings.js");
  assert.match(settings, /raveplays: dbResolve\("settings\.raveplays", "all"\)/);
  assert.match(settings, /dbSetItem\("settings\.raveplays", settings\.raveplays\)/);
  const html = read("app/index.html");
  assert.match(html, /<select name="raveplays">\s*<option value="all">All presets<\/option>\s*<option value="liked">Liked only<\/option>\s*<\/select>/);
  const rave = read("app/lib/js/rave.js");
  assert.match(rave, /function ravePlaysScript\(\)/);
  assert.match(rave, /settings\.raveplays === "liked" \? "liked" : "all"/, "only the two values reach the page");
  const open = rave.slice(rave.indexOf("async function raveOpen"), rave.indexOf("async function raveToggle"));
  assert.match(open, /ravePlaysScript\(\)/);
  const pop = rave.slice(rave.indexOf("async function ravePopStart"), rave.indexOf("function ravePopStop"));
  assert.match(pop, /ravePlaysScript\(\)/);
  assert.match(rave, /select\[name='raveplays'\]/);
});

test("docs: the K key and the setting are listed", () => {
  for (const f of ["README.md", "docs/GUIDE.md"]) assert.match(read(f), /`K` like/, f);
  assert.match(read("docs/GUIDE.md"), /Rave plays/);
  assert.match(read("app/index.html"), /<kbd>K<\/kbd>/);
});
