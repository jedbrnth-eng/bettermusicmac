// Discord "Listen along" button: the same SoundCloud track URL with SoundCloud's time fragment (#t=M:SS / #t=H:MM:SS)
// at the position when the activity is (re)sent. Max 2 buttons, labels <= 32 chars, URL validated like the plain one.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildActivity, listenAlongFragment, listenAlongUrl, SC_TRACK, LISTEN_URL } = require("../core/discord-activity");
const { createDiscord } = require("../src/main/discord");

const URL0 = "https://soundcloud.com/platform/trevor-jackson-2-hour-boiler";
const base = { version: "0.8.0", now: 1_000_000 };
const track = { playing: true, title: "Trevor Jackson 2 hour Boiler Room mix", artist: "Boiler Room", cur: "1:30", dur: "1:57:53", url: URL0 };

test("fragment: m:ss under an hour, h:mm:ss from an hour, whole seconds, 0 s", () => {
  assert.equal(listenAlongFragment(90), "#t=1:30");
  assert.equal(listenAlongFragment(0), "#t=0:01", "0 s: SoundCloud ignores #t=0 (no autoplay), so 1 s");
  assert.equal(listenAlongFragment(5), "#t=0:05");
  assert.equal(listenAlongFragment(599), "#t=9:59");
  assert.equal(listenAlongFragment(3599), "#t=59:59");
  assert.equal(listenAlongFragment(3600), "#t=1:00:00");
  assert.equal(listenAlongFragment(3723), "#t=1:02:03");
  assert.equal(listenAlongFragment(90.6), "#t=1:31", "rounded to whole seconds");
  assert.equal(listenAlongFragment(-3), null);
  assert.equal(listenAlongFragment(NaN), null);
  assert.equal(listenAlongFragment("90"), null, "numbers only");
});

test("fragment round-trips through SoundCloud's own #t= parser (copied from its web bundle, a-v2.sndcdn.com, Nov 2026)", () => {
  // dateTimeHelper.stringToTime, verbatim logic: plain seconds, [[H:]M:]SS, or [Hh][Mm]Ss -> ms; anything else 0.
  function stringToTime(e) {
    if (/^\d+(\.\d+)?$/.test(e)) return 1e3 * parseFloat(e);
    const t = /^(?:npt:)?(?:(?:(\d+):)?(\d\d?):)?(\d\d?)(\.\d+)?$/.exec(e) || /^(?:(\d\d?)[hH])?(?:(\d\d?)[mM])?(\d\d?)[sS]$/.exec(e);
    return t ? 1e3 * (3600 * (parseInt(t[1], 10) || 0) + 60 * (parseInt(t[2], 10) || 0) + parseInt(t[3], 10) + (parseFloat(t[4]) || 0)) : 0;
  }
  for (const s of [1, 5, 59, 60, 90, 599, 600, 3599, 3600, 3723, 7073, 9398, 36000]) {
    assert.equal(stringToTime(listenAlongFragment(s).slice(3)), s * 1000, String(s));
  }
  assert.equal(stringToTime("0:00"), 0, "why 0 s is sent as 0:01: SoundCloud reads 0 as no seek");
  // long-mix links: plain seconds would not help, SoundCloud reads both forms as the same seek
  for (const s of [5110, 5560, 6065]) assert.equal(stringToTime(String(s)), stringToTime(listenAlongFragment(s).slice(3)), String(s));
});

test("listen-along URL: validated track URL + fragment; null past the end, without a duration, or off SoundCloud", () => {
  assert.equal(listenAlongUrl(URL0, "1:02:03", "1:57:53"), URL0 + "#t=1:02:03");
  assert.equal(listenAlongUrl(URL0, "0:00", "1:57:53"), URL0 + "#t=0:01");
  assert.equal(listenAlongUrl(URL0 + "?in=x#t=5", "0:10", "1:00"), URL0 + "#t=0:10", "query/old fragment dropped");
  assert.equal(listenAlongUrl(URL0, "2:00:00", "1:57:53"), null, "over the duration");
  assert.equal(listenAlongUrl(URL0, "1:57:53", "1:57:53"), null, "at the very end");
  assert.equal(listenAlongUrl(URL0, "0:10", ""), null, "no duration: can't range-check");
  assert.equal(listenAlongUrl(URL0, "<img>", "1:00"), URL0 + "#t=0:01", "garbage clock reads as 0 (toSeconds)");
  assert.equal(listenAlongUrl("https://evil.com/a/b", "0:10", "1:00"), null);
  assert.equal(listenAlongUrl("https://soundcloud.com/discover", "0:10", "1:00"), null);
  assert.equal(listenAlongUrl("javascript:alert(1)", "0:10", "1:00"), null);
  for (const u of [URL0 + "#t=0:00", URL0 + "#t=59:59", URL0 + "#t=1:02:03"]) assert.match(u, LISTEN_URL);
  for (const u of [URL0 + "#t=1:2", URL0 + "#t=90", "https://evil.com/a/b#t=1:00", URL0 + "#t=1:00&x"]) assert.doesNotMatch(u, LISTEN_URL);
});

test("buttons: 'Play on SoundCloud' + 'Listen along'; never more than 2; labels <= 32; both URLs validated", () => {
  const a = buildActivity(track, base);
  assert.deepEqual(a.buttons, [{ label: "Play on SoundCloud", url: URL0 }, { label: "Listen along", url: URL0 + "#t=1:30" }]);
  assert.equal(a.detailsUrl, URL0, "the title link stays the plain track");
  const hours = buildActivity({ ...track, cur: "1:02:03" }, base);
  assert.equal(hours.buttons[1].url, URL0 + "#t=1:02:03");
  const zero = buildActivity({ ...track, cur: "0:00" }, base);
  assert.equal(zero.buttons[1].url, URL0 + "#t=0:01");
  const over = buildActivity({ ...track, cur: "2:00:00" }, base);
  assert.deepEqual(over.buttons, [{ label: "Play on SoundCloud", url: URL0 }], "past the end: only the plain button");
  const nodur = buildActivity({ ...track, dur: "" }, base);
  assert.equal(nodur.buttons.length, 1);
  assert.equal(buildActivity({ ...track, url: "https://evil.com/a/b" }, base).buttons, undefined, "no valid URL: no buttons at all");
  for (const t of [track, { ...track, cur: "1:02:03" }, { ...track, chapter: { i: 1, n: 4, start: 60, artist: "A", title: "B" } }]) {
    const b = buildActivity(t, base).buttons;
    assert.ok(b.length <= 2, "max 2 buttons");
    for (const x of b) { assert.ok(x.label.length >= 1 && x.label.length <= 32, x.label); assert.ok(SC_TRACK.test(x.url.split("#")[0])); }
  }
});

test("mix chapters: 'Play this mix' + 'Listen along' (the listen-along lands in the playing chapter)", () => {
  const a = buildActivity({ ...track, cur: "4:00", chapter: { i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" } }, base);
  assert.equal(a.details, "Dom Dolla - Saving Up");
  assert.deepEqual(a.buttons, [{ label: "Play this mix", url: URL0 }, { label: "Listen along", url: URL0 + "#t=4:00" }]);
});

test("paused clears (no listen-along for a track that isn't playing)", () => {
  assert.equal(buildActivity({ ...track, playing: false }, base), null);
});

function fakeClient(sent) {
  const events = {};
  class Client {
    constructor() { this.user = { setActivity: async (a) => sent.push(a), clearActivity: async () => sent.push("clear") }; }
    on(e, f) { events[e] = f; }
    async login() { events.ready(); }
    async destroy() {}
  }
  return Client;
}

test("dedupe: the position advancing alone does not resend; a seek, pause or the slow refresh does", async (tt) => {
  const sent = [];
  let clock = 1_000_000;
  let t = { ...track, cur: "1:30" };
  const d = createDiscord({ getTrack: () => t, version: "9", loadLib: () => ({ Client: fakeClient(sent) }), now: () => clock, intervalMs: 1_000_000, listenRefreshMs: 60_000 });
  tt.after(() => d.close());
  d.setEnabled(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].buttons[1].url, URL0 + "#t=1:30");
  // normal playback: position and clock advance together for 50 s -> same timestamps, only the fragment differs
  for (let s = 1; s <= 50; s++) { clock += 1000; t = { ...t, cur: `${Math.floor((90 + s) / 60)}:${String((90 + s) % 60).padStart(2, "0")}` }; await d._tick(); }
  assert.equal(sent.length, 1, "no update just because the position moved");
  // after the refresh interval the fragment catches up (one update), timestamps unchanged
  for (let s = 51; s <= 61; s++) { clock += 1000; t = { ...t, cur: `${Math.floor((90 + s) / 60)}:${String((90 + s) % 60).padStart(2, "0")}` }; await d._tick(); }
  assert.equal(sent.length, 2, "one slow refresh after 60 s");
  assert.equal(sent[1].buttons[1].url, URL0 + "#t=2:30");
  assert.equal(Math.round(sent[1].startTimestamp / 2000), Math.round(sent[0].startTimestamp / 2000), "same progress bar");
  await d._tick();
  assert.equal(sent.length, 2, "and not again right after");
  // a seek moves the timestamps: sent with the new position (here > 4 s after the last update: at once)
  clock += 5000; t = { ...t, cur: "1:00:00" };
  await d._tick();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].buttons[1].url, URL0 + "#t=1:00:00");
  // pause clears once
  t = { ...t, playing: false };
  await d._tick(); await d._tick();
  assert.deepEqual(sent.slice(3), ["clear"]);
  await d.close();
});

test("dedupe: the drift tolerance absorbs jitter, and a track change still resends", async (tt) => {
  const sent = [];
  let clock = 2_000_000;
  let t = { ...track, cur: "1:30" };
  const d = createDiscord({ getTrack: () => t, version: "9", loadLib: () => ({ Client: fakeClient(sent) }), now: () => clock, intervalMs: 1_000_000 });
  tt.after(() => d.close());
  d.setEnabled(true);
  await new Promise((r) => setTimeout(r, 10));
  clock += 400; await d._tick(); // sub-second jitter, same cur
  assert.equal(sent.length, 1);
  clock += 4000; // past the 4 s rate-limit gap
  t = { ...t, title: "Another", url: "https://soundcloud.com/platform/another-mix", cur: "0:01" };
  await d._tick();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].buttons[1].url, "https://soundcloud.com/platform/another-mix#t=0:01");
  await d.close();
});
