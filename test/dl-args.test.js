"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { buildArgs, toYtdlTemplate, POLICIES, friendlyError, isPermanentError } = require("../core/dl/args");

const base = { url: "https://soundcloud.com/artist/track", dir: "/Users/someone/Dl", outTemplate: "/Users/someone/Dl/{t}.%(ext)s", ffmpeg: "/opt/homebrew/bin/ffmpeg" };

test("default policy is best; safe flags always present", () => {
  const a = buildArgs(base);
  assert.strictEqual(a[a.indexOf("--format") + 1], POLICIES.best.fmt);
  assert.ok(a.includes("--embed-thumbnail") && a.includes("--embed-metadata"));
  assert.strictEqual(a[a.indexOf("--ffmpeg-location") + 1], "/opt/homebrew/bin/ffmpeg", "a Finder-launched app has no Homebrew PATH");
  assert.ok(a.includes("--no-playlist"));
  assert.ok(!a.includes("--parse-metadata"), "single tracks keep their own track number");
  assert.strictEqual(a[a.length - 1], base.url);
  assert.ok(a.includes("--"), "url after option terminator");
});

test("mp3 policy transcodes with -x; lossless prefers wav/flac", () => {
  const mp3 = buildArgs({ ...base, policy: "mp3" });
  assert.ok(mp3.includes("-x") && mp3.includes("--audio-format") && mp3[mp3.indexOf("--audio-format") + 1] === "mp3", "mp3 policy really transcodes");
  assert.ok(buildArgs({ ...base, policy: "lossless" }).join(" ").includes("wav|flac"));
});

test("section adds --download-sections with exact range", () => {
  const a = buildArgs({ ...base, section: { start: 10, end: 40 } });
  assert.strictEqual(a[a.indexOf("--download-sections") + 1], "*10-40");
  assert.ok(a.includes("--force-keyframes-at-cuts"));
});

test("set URLs keep the playlist and number tracks by set position", () => {
  const set = buildArgs({ ...base, playlist: true });
  assert.ok(!set.includes("--no-playlist"));
  assert.strictEqual(set[set.indexOf("--parse-metadata") + 1], "%(playlist_index)s:%(track_number)s");
  assert.throws(() => buildArgs({ ...base, url: "http://soundcloud.com/a/b" }), /https/);
  assert.throws(() => buildArgs({ ...base, url: "https://evil.com/x" }), /https/);
  assert.throws(() => buildArgs({ ...base, dir: "relative" }), /absolute/);
});

test("template maps our tokens to yt-dlp fields", () => {
  const t = toYtdlTemplate("/tmp/dl/", "{artist}/{track} {title}");
  assert.strictEqual(t, "/tmp/dl/%(artist)s/%(track_number|00)s %(title)s.%(ext)s");
});

// Live audit: yt-dlp spawned with a Finder-style PATH (no Homebrew) downloaded the audio, then failed at
// "--embed-thumbnail" (ffmpeg not found), leaving an orphan .m4a + .jpg and a failed job that retried.
test("without ffmpeg: no embed/transcode/section flags (they fail after the download); tagging is ours", () => {
  const a = buildArgs({ ...base, ffmpeg: null, policy: "mp3", section: { start: 1, end: 5 } });
  for (const f of ["--embed-thumbnail", "--embed-metadata", "--ffmpeg-location", "-x", "--download-sections"]) assert.ok(!a.includes(f), f);
  assert.ok(!buildArgs({ ...base, ffmpeg: "relative/ffmpeg" }).includes("--ffmpeg-location"));
});

// Live audit: yt-dlp saved Taylor Swift's "Cruel Summer" Go+ 30 s preview as the track.
test("every policy excludes SoundCloud's preview formats; the failure reads as a Go+ refusal and is not retried", () => {
  for (const k of Object.keys(POLICIES)) {
    const alts = POLICIES[k].fmt.split("/");
    assert.ok(alts.every((f) => f.includes("[format_id!*=preview]")), k);
  }
  const msg = friendlyError("ERROR: [soundcloud] 123: Requested format is not available. Use --list-formats for a list of available formats");
  assert.match(msg, /Go\+ track.*30-second preview/);
  assert.ok(isPermanentError(msg));
  assert.match(friendlyError("ERROR: Unable to download JSON metadata: HTTP Error 404: Not Found"), /can't find that link/);
  assert.ok(!isPermanentError("Could not reach SoundCloud (are you offline?)"), "offline is worth a retry");
  assert.equal(friendlyError("something else"), "something else");
});
