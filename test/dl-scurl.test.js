"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { classify, canonicalUrl } = require("../core/dl/scurl");

test("track, set and user pages classify", () => {
  assert.deepEqual(classify("https://soundcloud.com/artist/my-track?in=foo/bar"), { kind: "track", user: "artist", slug: "my-track" });
  assert.deepEqual(classify("https://soundcloud.com/artist/sets/ep-one"), { kind: "set", user: "artist", slug: "ep-one" });
  assert.deepEqual(classify("https://soundcloud.com/artist"), { kind: "user", user: "artist", slug: "" });
});

test("non-pages and hostile input are refused", () => {
  assert.strictEqual(classify("http://soundcloud.com/a/b"), null); // not https
  assert.strictEqual(classify("https://evil.com/a/b"), null);
  assert.strictEqual(classify("https://soundcloud.com/search?q=x"), null); // reserved word
  assert.strictEqual(classify("https://soundcloud.com//a/b"), null);
  assert.strictEqual(classify("https://soundcloud.com/a/b/extra"), null);
  assert.strictEqual(classify("not a url"), null);
  assert.strictEqual(classify("https://soundcloud.com/%E0%A4%A/track"), null); // malformed %xx must not throw
});

test("canonical form drops query/fragment and lower-cases the key", () => {
  assert.strictEqual(canonicalUrl("https://SoundCloud.com/A/Track?in=x#y"), "https://soundcloud.com/a/track");
  assert.strictEqual(canonicalUrl("https://www.soundcloud.com/a/sets/E#p"), "https://soundcloud.com/a/sets/e");
});

test("profile tabs and site sections are never classified as tracks", () => {
  for (const tab of ["tracks", "likes", "reposts", "albums", "popular-tracks", "followers", "following"]) {
    assert.strictEqual(classify("https://soundcloud.com/forss/" + tab), null, tab);
  }
  for (const u of ["/tags/electronic", "/pages/privacy", "/charts/top", "/company/newsroom"]) {
    assert.strictEqual(classify("https://soundcloud.com" + u), null, u);
  }
  assert.strictEqual(classify("https://soundcloud.com/forss/flickermood").kind, "track");
  assert.strictEqual(classify("https://soundcloud.com/forss/sets/soulhack").kind, "set");
});
