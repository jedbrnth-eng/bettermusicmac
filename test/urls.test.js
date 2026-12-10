const test = require("node:test");
const assert = require("node:assert/strict");
const { isInApp, isSafeExternal, normaliseSoundCloudUrl } = require("../core/urls");

test("isInApp allows SoundCloud + sign-in providers, rejects lookalikes", () => {
  assert.ok(isInApp("https://soundcloud.com/discover"));
  assert.ok(isInApp("https://api-auth.soundcloud.com/x"));
  assert.ok(isInApp("https://accounts.google.com/o/oauth2"));
  assert.ok(!isInApp("http://soundcloud.com/"));
  assert.ok(!isInApp("https://soundcloud.com.evil.io/"));
  assert.ok(!isInApp("https://notsoundcloud.com/"));
  assert.ok(!isInApp("garbage"));
});
test("isSafeExternal blocks dangerous schemes", () => {
  assert.ok(isSafeExternal("https://last.fm/api/auth"));
  assert.ok(isSafeExternal("mailto:a@b.c"));
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "vscode://x", "smb://h/s", ""]) assert.ok(!isSafeExternal(bad), bad);
});
test("normaliseSoundCloudUrl", () => {
  assert.equal(normaliseSoundCloudUrl("soundcloud.com/sleeptoken"), "https://soundcloud.com/sleeptoken");
  assert.equal(normaliseSoundCloudUrl("  https://on.soundcloud.com/abc "), "https://on.soundcloud.com/abc");
  assert.equal(normaliseSoundCloudUrl("https://evil.com/soundcloud.com"), null);
  assert.equal(normaliseSoundCloudUrl("http://soundcloud.com/x"), "https://soundcloud.com/x");
  assert.equal(normaliseSoundCloudUrl("javascript:alert(1)"), null);
  assert.equal(normaliseSoundCloudUrl(""), null);
});

const { isShellUrl } = require("../core/urls");
test("isShellUrl: only the packaged shell page (hash ignored) may load in the shell window", () => {
  const shell = "file:///Applications/BetterMusicMac.app/Contents/Resources/app/app/index.html";
  assert.equal(isShellUrl(shell, shell), true);
  assert.equal(isShellUrl(shell + "#stats", shell), true);
  assert.equal(isShellUrl("file:///Applications/BetterMusicMac.app/Contents/Resources/app/app/other.html", shell), false);
  assert.equal(isShellUrl("file:///etc/passwd", shell), false);
  assert.equal(isShellUrl("https://evil.example/", shell), false);
  assert.equal(isShellUrl("javascript:alert(1)", shell), false);
  assert.equal(isShellUrl(shell + "?x=1", shell), false);
  assert.equal(isShellUrl("", shell), false);
  assert.equal(isShellUrl(shell, ""), false);
});
