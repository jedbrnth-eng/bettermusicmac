// Sign-in regression (user report 2026-10-29: "not letting me log in the way BetterSoundCloud did").
// Probe evidence: SoundCloud's web-auth iframe opens provider popups as window.open("about:blank") and then navigates
// them; the old handler denied about:blank, so the page said "Please enable popup windows and try again".
const test = require("node:test");
const assert = require("node:assert/strict");
const { isInApp, popupAction, chromeUserAgent } = require("../core/urls");

test("popupAction: SoundCloud view may open the blank sign-in popup it then navigates", () => {
  assert.equal(popupAction("about:blank", "guest"), "allow");
  assert.equal(popupAction("about:blank", "popup"), "allow");
  assert.equal(popupAction("https://accounts.google.com/o/oauth2/v2/auth?x", "guest"), "allow");
  assert.equal(popupAction("https://example.com/", "guest"), "external");
  // our own pages never open in-app windows, not even blank ones
  for (const role of ["shell", "mini"]) {
    assert.equal(popupAction("about:blank", role), "external");
    assert.equal(popupAction("https://soundcloud.com/", role), "external");
  }
  // only the exact blank page; other about:/data:/file:/javascript: popups are not in-app
  for (const u of ["about:srcdoc", "about:blank#x", "data:text/html,hi", "file:///etc/hosts", "javascript:alert(1)", "blob:https://soundcloud.com/x", ""]) {
    assert.notEqual(popupAction(u, "guest"), "allow", u);
  }
});

test("popupAction: a blank popup only from an in-app frame (no ad-frame phishing windows)", () => {
  assert.equal(popupAction("about:blank", "guest", "https://soundcloud.com/discover"), "allow");
  assert.equal(popupAction("about:blank", "guest", "https://secure.soundcloud.com/web-auth?x=1"), "allow");
  assert.equal(popupAction("about:blank", "popup", "https://accounts.google.com/v3/signin"), "allow");
  for (const opener of ["https://ads.example.com/frame", "about:blank", "about:srcdoc", "", null, "http://soundcloud.com/", "https://soundcloud.com.evil.example/"]) {
    assert.equal(popupAction("about:blank", "guest", opener), "external", String(opener));
  }
  // in-app targets are judged by the target, whatever frame asks
  assert.equal(popupAction("https://accounts.google.com/o/oauth2/v2/auth?x", "guest", "https://ads.example.com/"), "allow");
});

test("main.js passes the opening frame's URL to popupAction", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "main.js"), "utf8");
  assert.match(src, /setWindowOpenHandler\(\(\{ url, frame, referrer \}\)/);
  assert.match(src, /openerUrl = referrer\.url/);
  assert.match(src, /popupAction\(url, role, openerUrl\)/);
});

test("isInApp: every hop of the provider sign-in chains stays in-app", () => {
  for (const u of [
    "https://secure.soundcloud.com/web-auth?x",
    "https://api-auth.soundcloud.com/connect/callback",
    "https://accounts.google.com/v3/signin/identifier?x",
    "https://accounts.google.co.th/accounts/SetSID",
    "https://accounts.google.de/accounts/SetSID",
    "https://accounts.google.com.br/accounts/SetSID",
    "https://accounts.youtube.com/accounts/SetSID",
    "https://appleid.apple.com/auth/authorize?x",
    "https://idmsa.apple.com/appleauth/auth/authorize/signin",
    "https://www.facebook.com/v19.0/dialog/oauth?x",
    "https://m.facebook.com/login.php",
    "https://web.facebook.com/login.php",
  ]) assert.ok(isInApp(u), u);
});

test("isInApp: lookalikes and the rest of Google/Apple stay out", () => {
  for (const u of [
    "https://accounts.google.evil.com/", "https://accounts.google.com.evil.io/", "https://evilaccounts.google.com/",
    "https://accounts.google.c0m/", "https://accounts.google.co.th.evil.io/", "https://accounts.google.xyz.th/",
    "https://www.google.com/search?q=x", "https://drive.google.com/", "https://mail.google.com/",
    "https://www.youtube.com/watch?v=x", "https://apple.com/", "https://www.icl" + "oud.com/",
    "https://facebook.com.evil.io/", "https://notfacebook.com/",
    "http://accounts.google.com/", "file:///etc/hosts", "about:blank",
  ]) assert.ok(!isInApp(u), u);
});

test("chromeUserAgent: a real Chrome UA matching the engine and OS (no Electron/app tokens)", () => {
  const mac = chromeUserAgent("darwin", "148.0.7778.97");
  assert.equal(mac, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36");
  assert.match(chromeUserAgent("win32", "148.0.1.2"), /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) .* Chrome\/148\.0\.0\.0 Safari\/537\.36$/);
  assert.match(chromeUserAgent("linux", "148.0.1.2"), /\(X11; Linux x86_64\) .* Chrome\/148\.0\.0\.0 /);
  for (const ua of [mac, chromeUserAgent("win32", "148"), chromeUserAgent("linux", "148")]) assert.doesNotMatch(ua, /Electron|BetterMusicMac|tunely/);
  assert.match(chromeUserAgent("darwin", "garbage"), /Chrome\/\d+\.0\.0\.0 /); // falls back to a sane version
});

test("blocker exceptions: sign-in pages and SoundCloud's bot check are never filtered (trackers still are)", async () => {
  const { BLOCKER_EXCEPTIONS } = require("../core/blocker-allow");
  const { FiltersEngine, Request } = require("@ghostery/adblocker");
  // a tiny stand-in for the prebuilt lists: the rules that blocked sign-in in the 2026-10-29 probe
  const engine = FiltersEngine.parse(["||datadome.co^", "||play.google.com/log", "||facebook.com/ajax/qm/", "||facebook.com/tr/", "||quantserve.com^"].join("\n"));
  engine.updateFromDiff({ added: BLOCKER_EXCEPTIONS });
  const blocked = (url, sourceUrl, type) => engine.match(Request.fromRawDetails({ url, sourceUrl, type })).match;
  assert.equal(blocked("https://js.datadome.co/tags.js", "https://secure.soundcloud.com/web-auth?x", "script"), false);
  assert.equal(blocked("https://play.google.com/log?format=json", "https://accounts.google.com/v3/signin/identifier", "xhr"), false);
  assert.equal(blocked("https://www.facebook.com/ajax/qm/?__a=1", "https://www.facebook.com/login.php", "xhr"), false);
  assert.equal(blocked("https://www.facebook.com/tr/", "https://soundcloud.com/discover", "image"), true);
  assert.equal(blocked("https://secure.quantserve.com/quant.js", "https://soundcloud.com/discover", "script"), true);
});
