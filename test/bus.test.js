const test = require("node:test");
const assert = require("node:assert/strict");
const { parseBusMessage } = require("../core/bus");
const { buildActivity, APP_NAME } = require("../core/discord-activity");

test("unknown or non-string types are ignored (no generic command bus)", () => {
  for (const t of ["", "UISettingQuit", "appReqCloseApp", "__proto__", "constructor", "toString", "UISettingCloseApp|x", undefined, null, 5]) {
    assert.equal(parseBusMessage(t, "1"), null, String(t));
  }
});

test("close/maximize/minimize are 'action' kinds (shell asks for confirmation); nothing maps to quit directly", () => {
  assert.deepEqual(parseBusMessage("UISettingCloseApp", ""), { kind: "action", name: "UISettingCloseApp" });
  assert.deepEqual(parseBusMessage("UISettingShowRequest", "2"), { kind: "action", name: "UISettingShowRequest", arg: "2" });
  assert.equal(parseBusMessage("UISettingShowRequest", "9"), null);
  assert.equal(parseBusMessage("UISettingShowRequest", "../../"), null);
});

test("cover URLs must be https sndcdn; hostile ones become empty", () => {
  const good = parseBusMessage("CurSongCoverUrl", "https://i1.sndcdn.com/artworks-abc-t50x50.jpg");
  assert.equal(good.value, "https://i1.sndcdn.com/artworks-abc-t500x500.jpg");
  for (const bad of ["file:///etc/hosts", "http://i1.sndcdn.com/a.jpg", "https://evil.example/https://x.sndcdn.com/a.jpg", "https://sndcdn.com.evil.io/a.jpg", "javascript:alert(1)", "https://i1.sndcdn.com/a.jpg\" onerror=\"x"]) {
    assert.equal(parseBusMessage("CurSongCoverUrl", bad).value, "", bad);
  }
});

test("track url is a plain path under soundcloud.com", () => {
  assert.equal(parseBusMessage("CurSongUrl", "/artist/track").value, "https://soundcloud.com/artist/track");
  assert.equal(parseBusMessage("CurSongUrl", "evil.com@x/..\\y?z").value, "");
});

test("title/artist are stripped of control characters and capped; clocks are validated", () => {
  assert.equal(parseBusMessage("CurSongTitle", "a\u0000b\nc").value, "abc");
  assert.equal(parseBusMessage("CurSongTitle", "x".repeat(5000)).value.length, 300);
  assert.equal(parseBusMessage("CurrentDur", "1:02").value, "1:02");
  assert.equal(parseBusMessage("CurrentDur", "<img>"), null);
  assert.equal(parseBusMessage("EndDur", "1:02:03").value, "1:02:03");
});

test("discord activity: 'Listening to BetterMusicMac' with title, artist, cover, progress and a SoundCloud button", () => {
  const base = { version: "9.9.9", now: 1_000_000 };
  const url = "https://soundcloud.com/expertsonly/experts-only-radio-061";
  const p = buildActivity({ playing: true, title: "Experts Only Radio #061", artist: "Experts Only", cover: "https://i1.sndcdn.com/a-t500x500.jpg", cur: "0:10", dur: "1:00", url: url + "?in=x" }, base);
  assert.equal(p.type, 2);
  assert.equal(p.name, "BetterMusicMac");
  assert.equal(APP_NAME, "BetterMusicMac");
  assert.equal(p.details, "Experts Only Radio #061");
  assert.equal(p.state, "by Experts Only");
  assert.equal(p.largeImageKey, "https://i1.sndcdn.com/a-t500x500.jpg");
  assert.equal(p.largeImageText, "BetterMusicMac v9.9.9");
  assert.equal(p.endTimestamp - p.startTimestamp, 60000);
  assert.equal(p.startTimestamp, 1_000_000 - 10_000);
  assert.deepEqual(p.buttons, [{ label: "Play on SoundCloud", url }, { label: "Listen along", url: url + "#t=0:10" }]);
  assert.equal(p.detailsUrl, url);
});

test("discord activity: cleared when paused, idle or untitled; hostile cover/url dropped; short text padded", () => {
  const base = { version: "1", now: 5 };
  assert.equal(buildActivity({ playing: false, title: "T", artist: "A" }, base), null);
  assert.equal(buildActivity({ playing: true, title: "  " }, base), null);
  assert.equal(buildActivity(null, base), null);
  const h = buildActivity({ playing: true, title: "T", cover: "file:///etc/passwd", url: "javascript:alert(1)" }, base);
  assert.equal(h.largeImageKey, undefined);
  assert.equal(h.buttons, undefined);
  assert.equal(h.details.length, 2);
  assert.equal(h.state, "by SoundCloud");
  assert.equal(buildActivity({ playing: true, title: "T", url: "https://evil.com/a/b" }, base).buttons, undefined);
  assert.equal(buildActivity({ playing: true, title: "T", url: "https://soundcloud.com/discover" }, base).buttons, undefined, "not a track page");
});
