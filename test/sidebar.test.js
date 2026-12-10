// The left sidebar: the route table, which item is active for a URL, when the sidebar is on, and the single place the
// app's name comes from. Pure logic (core/sidebar.js, core/app-name.js) plus the static facts about the shell markup,
// stylesheets and settings. What it looks like in the real window is test/e2e/sidebar.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const S = require("../core/sidebar");
const { APP_NAME } = require("../core/app-name");
const T = require("../core/themes");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const sc = (p) => "https://soundcloud.com" + p;

test("route table: the seven items, in order, five SoundCloud routes and two panels", () => {
  assert.deepEqual(S.ITEMS.map((i) => i.id), ["home", "feed", "library", "likes", "playlists", "downloads", "stats"]);
  assert.deepEqual(S.ITEMS.map((i) => i.label), ["Home", "Feed", "Library", "Likes", "Playlists", "Downloads", "Stats"]);
  assert.deepEqual(S.ITEMS.filter((i) => i.path).map((i) => [i.id, i.path]), [["home", "/discover"], ["feed", "/feed"], ["library", "/you/library"], ["likes", "/you/likes"], ["playlists", "/you/sets"]]);
  assert.deepEqual(S.ITEMS.filter((i) => i.panel).map((i) => [i.id, i.panel]), [["downloads", "downloads"], ["stats", "stats"]]);
  for (const i of S.ITEMS) {
    assert.ok(!!i.path !== !!i.panel, i.id + " is a route or a panel, not both");
    assert.match(i.icon, /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/, i.id + " icon is plain path data");
  }
  assert.ok(Object.isFrozen(S.ITEMS) && S.ITEMS.every(Object.isFrozen));
  assert.equal(S.getItem("likes").path, "/you/likes");
  assert.equal(S.getItem("nope"), null);
});

test("active item follows the URL of the SoundCloud view", () => {
  const cases = [
    ["/discover", "home"], ["/", "home"], ["", "home"], ["/discover/", "home"], ["/discover?x=1#y", "home"],
    ["/feed", "feed"], ["/feed/", "feed"],
    ["/you/library", "library"], ["/you/albums", "library"], ["/you/following", "library"], ["/you/history", "library"], ["/you", "library"], ["/you/stations", "library"],
    ["/you/likes", "likes"], ["/you/likes/", "likes"],
    ["/you/sets", "playlists"],
    ["/forss/flickermood", null], ["/forss", null], ["/search?q=you", null], ["/upload", null], ["/discover/sets/charts", null], ["/feedback", null], ["/yours", null], ["/you-and-me", null],
  ];
  for (const [p, want] of cases) assert.equal(S.activeItem(sc(p)), want, p);
  assert.equal(S.activeItem("https://www.soundcloud.com/feed"), "feed");
  assert.equal(S.activeItem("https://m.soundcloud.com/feed"), "feed");
});

test("active item: signed out, SoundCloud redirects to its sign-in page; the item that was asked for stays marked", () => {
  assert.equal(S.activeItem(sc("/signin?redirect_url=%2Fyou%2Flikes")), "likes");
  assert.equal(S.activeItem(sc("/signin?redirect_url=%2Ffeed")), "feed");
  assert.equal(S.activeItem(sc("/signin?redirect_url=%2Fyou%2Flibrary")), "library");
  assert.equal(S.activeItem(sc("/signin?redirect_url=https%3A%2F%2Fsoundcloud.com%2Fyou%2Fsets")), "playlists");
  assert.equal(S.activeItem(sc("/signin")), null);
  assert.equal(S.activeItem(sc("/signin?redirect_url=%2Fsignin%3Fredirect_url%3D%252Ffeed")), null, "one hop only");
  assert.equal(S.activeItem(sc("/signin?redirect_url=https%3A%2F%2Fevil.example%2Ffeed")), null, "another site's /feed is not our Feed");
});

test("active item: an open panel wins over the page behind it; anything that is not SoundCloud marks nothing", () => {
  assert.equal(S.activeItem(sc("/discover"), "downloads"), "downloads");
  assert.equal(S.activeItem(sc("/you/likes"), "stats"), "stats");
  assert.equal(S.activeItem("", "stats"), "stats");
  assert.equal(S.activeItem(sc("/feed"), "preferences"), "feed", "a panel the sidebar has no item for");
  for (const bad of ["", null, undefined, 42, "about:blank", "not a url", "https://example.com/feed", "https://soundcloud.com.evil.example/feed", "https://evilsoundcloud.com/feed", "javascript:alert(1)", "file:///feed"]) {
    assert.equal(S.activeItem(bad), null, String(bad));
  }
});

test("navigation: a script for SoundCloud's own router (pushState + popstate), only for clean same-site paths", () => {
  const js = S.navScript("/you/likes");
  assert.match(js, /history\.pushState\(\{\}, "", "\/you\/likes"\)/);
  assert.match(js, /dispatchEvent\(new PopStateEvent\("popstate"/);
  assert.ok(!/location\s*=|location\.href|location\.assign|loadURL/.test(js), "no reload: playback must go on");
  // it really runs: a fake page records what the router would see
  const seen = [];
  const ctx = { history: { pushState: (s, t, u) => seen.push(["push", u]) }, window: { dispatchEvent: (e) => seen.push(["event", e.type]) }, PopStateEvent: function (type) { this.type = type; } };
  vm.runInNewContext(js, ctx);
  assert.deepEqual(seen, [["push", "/you/likes"], ["event", "popstate"]]);
  for (const bad of ["", "you/likes", "//evil.example/x", "https://evil.example/", "/a\\b", "/a\nb", "/x\"y", "/x'y", "/x<y", null, undefined, 7, "/" + "a".repeat(600)]) {
    assert.equal(S.navScript(bad), null, String(bad).slice(0, 30));
  }
  for (const i of S.ITEMS.filter((x) => x.path)) assert.equal(typeof S.navScript(i.path), "string", i.id);
  assert.equal(S.pageUrl("/feed"), "https://soundcloud.com/feed");
  assert.equal(S.pageUrl("//evil.example"), null);
  assert.equal(S.isSoundCloud("https://soundcloud.com/x"), true);
  assert.equal(S.isSoundCloud("https://soundcloud.com.evil.example/x"), false);
  assert.equal(S.isSoundCloud("chrome-error://chromewebdata/"), false);
});

test("setting: on by default, shown on every BetterMusicMac preset (styled per look), never on Vanilla or a third-party theme, and off is off", () => {
  const own = T.THEMES.filter((t) => t.tokens).map((t) => t.id);
  for (const id of ["liquid-glass", "liquid-glass-light", "graphite", "graphite-oled", "tty", "tty-amber", "tunely-night", "tunely-dusk", "walnut", "aluminium"]) assert.ok(own.includes(id), id);
  for (const id of own) {
    assert.equal(S.enabled({ setting: true, theme: T.resolve(id, T.DEFAULT_ACCENT) }), true, id);
    assert.equal(S.enabled({ setting: undefined, theme: T.resolve(id, T.DEFAULT_ACCENT) }), true, id + ": never saved = on");
    assert.equal(S.enabled({ setting: false, theme: T.resolve(id, T.DEFAULT_ACCENT) }), false, id + ": switched off");
  }
  for (const id of ["vanilla", "darkcloud"]) {
    assert.equal(S.enabled({ setting: true, theme: T.resolve(id, T.DEFAULT_ACCENT) }), false, id + ": keeps SoundCloud's own bar");
  }
  assert.equal(S.enabled(), false);
  assert.equal(S.enabled({ setting: true }), false);
  // per look: the shell stylesheet has a flush column for the opaque looks, lowercase labels and a "> " marker on TTY,
  // a quiet selected row with a thin accent bar on Graphite
  const looks = strip(read("app", "lib", "css", "looks.css"));
  const rule = (sel) => { const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); const m = new RegExp("(?:^|[},])\\s*" + esc + "\\s*(?:,[^{]*)?\\{([^}]*)\\}").exec(looks); assert.ok(m, "no rule for " + sel); return m[1]; };
  assert.match(rule('html[data-sidebar="on"][data-look="tty"] #appnav button'), /text-transform:\s*lowercase/);
  assert.match(rule('html[data-sidebar="on"][data-look="tty"] #appnav button[aria-current="page"] .navlabel::before'), /content:\s*"> "/);
  const ttySel = rule('html[data-sidebar="on"][data-look="tty"] #appnav button[aria-current="page"]');
  assert.match(ttySel, /background(-color)?:\s*var\(--cx-selected\)/);
  assert.match(ttySel, /color:\s*var\(--cx-on-selected\)/);
  const cleanSel = rule('html[data-sidebar="on"][data-look="clean"] #appnav button[aria-current="page"]');
  assert.match(cleanSel, /background(-color)?:\s*var\(--cx-selected\)/);
  assert.match(cleanSel, /font-weight:\s*600/);
  const bar = rule('html[data-sidebar="on"][data-look="clean"] #appnav button[aria-current="page"]::before');
  assert.match(bar, /width:\s*2px/);
  assert.match(bar, /height:\s*16px/);
  assert.match(bar, /background:\s*var\(--cx-accent\)/);
  // the opaque looks: a flush column with a hairline at its right, no glass, no cover behind it
  const flush = rule('html[data-sidebar="on"]:not([data-glass="on"]) #appnav');
  assert.match(flush, /border-right:\s*1px solid var\(--cx-line\)/);
  assert.match(flush, /backdrop-filter:\s*none/);
  assert.match(flush, /box-shadow:\s*none/);
  assert.match(flush, /border-radius:\s*0/);
  assert.match(looks, /html\[data-sidebar="on"\]:not\(\[data-glass="on"\]\)\s*\{[^}]*--nav-w:\s*220px/);
  assert.match(looks, /@media\s*\(max-width:\s*900px\)\s*\{[^@]*html\[data-sidebar="on"\]:not\(\[data-glass="on"\]\)\s*\{[^}]*--nav-w:\s*44px/);
  // the saved setting: default true, written back, and a toggle in Preferences
  const settings = read("app", "lib", "js", "settings.js");
  assert.match(settings, /sidebar: dbResolve\("settings\.sidebar", true\)/);
  assert.match(settings, /dbSetItem\("settings\.sidebar", settings\.sidebar\)/);
  assert.match(read("app", "index.html"), /<div class="name">Sidebar<\/div>[\s\S]{0,900}<input name="sidebar" type="checkbox">/);
});

test("the app's name: one constant, and the sidebar takes its header from it", () => {
  assert.equal(APP_NAME, "BetterMusicMac");
  assert.equal((read("core", "app-name.js").match(/"BetterMusicMac"/g) || []).length, 1);
  const js = read("app", "lib", "js", "sidebar.js"), css = read("app", "lib", "css", "sidebar.css"), guest = read("themes", "tunely-sidebar.css"), core = read("core", "sidebar.js");
  assert.match(js, /tunelyRequire\("\.\.\/core\/app-name"\)/);
  assert.match(js, /APP_NAME/);
  for (const [name, text] of [["app/lib/js/sidebar.js", js], ["app/lib/css/sidebar.css", css], ["themes/tunely-sidebar.css", guest], ["core/sidebar.js", core]]) {
    assert.ok(!/["'`>]BetterMusicMac["'`<]/.test(text), name + " writes the name out");
    assert.ok(!/spike|tgsb|tuner/i.test(text), name + " carries prototype names");
  }
  // the markup holds an empty header; the script fills it
  const nav = /<nav id="appnav"[^>]*>([\s\S]*?)<\/nav>/.exec(read("app", "index.html"));
  assert.ok(nav, "a <nav id=appnav> in the shell page");
  assert.match(nav[0], /aria-label="Main"/);
  assert.ok(!/BetterMusicMac/.test(nav[1]));
});

test("shell page: the sidebar is ours (in index.html, before the view), loaded with its modules, built from buttons", () => {
  const html = read("app", "index.html");
  assert.ok(html.indexOf('<nav id="appnav"') < html.indexOf('<div id="view">'), "first in keyboard order");
  for (const src of ["../core/app-name.js", "../core/sidebar.js", "../core/waveform-tint.js", "lib/js/sidebar.js"]) assert.ok(html.includes(`<script src="${src}"></script>`), src);
  assert.ok(html.indexOf("../core/waveform-tint.js") < html.indexOf("../core/themes.js"), "themes.js needs the waveform module first");
  assert.ok(html.includes('<link rel="stylesheet" href="lib/css/sidebar.css">'));
  const js = read("app", "lib", "js", "sidebar.js");
  assert.match(js, /createElement\("button"\)/);
  assert.match(js, /"aria-current"/);
  assert.match(js, /aria-label/);
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(js), "built with DOM calls, no HTML strings");
  assert.ok(!/cloud/i.test(js.replace(/SoundCloud|soundcloud/g, "")), "no cloud icon");
  assert.match(js, /navScript\(/, "navigates through SoundCloud's router");
});

test("stylesheets: tokens only, the glass recipe with its fallbacks, a 44 px rail under 900 px, and everything scoped to the switch", () => {
  const literal = (css) => {
    const out = [];
    for (const m of strip(css).matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
      if (/mask/.test(m[1])) continue;
      if (/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|red|orange|purple|violet|blue|green|grey|gray)\b/i.test(m[2])) out.push(`${m[1]}: ${m[2].trim().slice(0, 60)}`);
    }
    return out;
  };
  const shell = strip(read("app", "lib", "css", "sidebar.css")), guest = strip(read("themes", "tunely-sidebar.css"));
  assert.deepEqual(literal(shell), []);
  assert.deepEqual(literal(guest), []);
  assert.match(shell, /background:\s*var\(--cx-glass\)/);
  assert.match(shell, /backdrop-filter:\s*var\(--cx-glass-filter\)/);
  assert.match(shell, /box-shadow:\s*var\(--cx-pane-shadow\)/);
  assert.match(shell, /border-radius:\s*var\(--cx-r-pane\)/);
  assert.match(shell, /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--cx-accent\)/);
  assert.match(shell, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/);
  assert.match(shell, /@supports\s+not\s+\(\(?backdrop-filter:\s*blur\(1px\)\)/);
  assert.match(shell, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.ok(!/infinite/.test(shell) && !/transition[^;]*filter/.test(shell));
  assert.match(shell, /@media\s*\(max-width:\s*900px\)\s*\{[^@]*--nav-w:\s*56px/, "the rail: a 44 px pane in a 56 px column");
  assert.match(shell, /--nav-pane:\s*44px/);
  // every rule that changes the layout hangs on html[data-sidebar="on"]; without the flag only "hidden" applies
  for (const m of shell.matchAll(/(?:^|\})\s*([^{}@]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!sel || /^(from|to|\d+%)$/.test(sel)) continue;
    for (const one of sel.split(",")) {
      if (/html\[data-sidebar="on"\]/.test(one)) continue;
      assert.match(m[2].replace(/\s+/g, " ").trim(), /^display:\s*none;?$/, `rule "${one.trim()}" applies with the sidebar off: ${m[2].trim().slice(0, 80)}`);
    }
  }
  // the SoundCloud page: only what the sidebar duplicates is hidden (logo, home, feed, library)
  const hidden = [...guest.matchAll(/([^{}]+)\{[^{}]*display:\s*none\s*!important[^{}]*\}/g)].map((m) => m[1].trim()).join(", ");
  assert.match(hidden, /\.header__logo/);
  assert.match(hidden, /a\[href="\/discover"\]/);
  assert.match(hidden, /a\[href="\/feed"\]/);
  assert.match(hidden, /\.header__collection-wrapper/);
  // besides those, only the app's own three shortcut buttons in the player bar (never anything else of SoundCloud's)
  const own = /\.playControls__(pluginbtn|themebtn|showcasebtn)\b/g;
  assert.equal((hidden.match(own) || []).length, 3);
  assert.ok(!/search|login|signin|upload|more|playControls|playback|apppreviousbtn|appnextbtn/i.test(hidden.replace(own, "")), "something else of theirs is hidden: " + hidden);
});

test("wiring: the page gets the sidebar's rules only while it is on, and the right-click menu allows for the offset", () => {
  const startup = read("app", "lib", "js", "startup.js");
  assert.match(startup, /themes\/tunely-sidebar\.css/);
  assert.match(startup, /sidebarOn\(\)\s*\)\s*css\.push\(await readfile\("themes\/tunely-sidebar\.css"\)\)/);
  assert.match(startup, /dataset\.sidebar/);
  const ui = read("app", "lib", "js", "ui.js");
  assert.match(ui, /e\.params\.x \+ viewOffset\.left/);
  assert.match(ui, /this\.name == "sidebar"/);
});
