const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { allowedHost, pickTranscoding, parseM3u8, createDownloader } = require("../src/main/downloader");

test("allowedHost: only https soundcloud.com / sndcdn.com hosts", () => {
  for (const u of ["https://soundcloud.com/a/b", "https://api-v2.soundcloud.com/resolve", "https://cf-media.sndcdn.com/x.mp3", "https://a-v2.sndcdn.com/assets/1.js"]) assert.equal(allowedHost(u), true, u);
  for (const u of ["http://soundcloud.com/a", "https://evilsoundcloud.com/a", "https://soundcloud.com.evil.io/a", "https://example.com/", "file:///etc/hosts", "not a url", "https://sndcdn.com.attacker.net/"]) assert.equal(allowedHost(u), false, u);
});

// SoundCloud's API now hands out stream playlists and segments on playback.media-streaming.soundcloud.cloud (all 60
// requests of a real download went there). Only that streaming zone is added, not the rest of soundcloud.cloud.
test("allowedHost: SoundCloud's streaming host media-streaming.soundcloud.cloud, and nothing else under .cloud", () => {
  for (const u of ["https://playback.media-streaming.soundcloud.cloud/x/playlist.m3u8", "https://media-streaming.soundcloud.cloud/seg"]) assert.equal(allowedHost(u), true, u);
  for (const u of ["http://playback.media-streaming.soundcloud.cloud/x", "https://soundcloud.cloud/", "https://evil.soundcloud.cloud/", "https://media-streaming.soundcloud.cloud.evil.io/", "https://xmedia-streaming.soundcloud.cloud/"]) assert.equal(allowedHost(u), false, u);
});

test("pickTranscoding prefers progressive mp3, then hls mp3, then hls aac", () => {
  const t = (protocol, mime, url = "https://api-v2.soundcloud.com/media/" + protocol + mime) => ({ format: { protocol, mime_type: mime }, url });
  assert.equal(pickTranscoding([t("hls", "audio/mp4; codecs=\"mp4a.40.2\""), t("progressive", "audio/mpeg"), t("hls", "audio/mpeg")]).ext, ".mp3");
  assert.equal(pickTranscoding([t("hls", "audio/mp4; codecs=\"mp4a.40.2\""), t("hls", "audio/mpeg")]).protocol, "hls");
  assert.equal(pickTranscoding([t("hls", "audio/mp4; codecs=\"mp4a.40.2\"")]).ext, ".m4a");
  assert.equal(pickTranscoding([t("hls", "audio/ogg; codecs=\"opus\"")]), null);
  assert.equal(pickTranscoding(undefined), null);
});

// SoundCloud (Oct 2026) lists an adaptive playlist "abr_sq" with mime "audio/mpegurl" next to the AAC streams, and no
// MP3 at all. "audio/mpegurl".startsWith("audio/mpeg") made the picker treat it as HLS MP3, pick it, and every
// download failed with "SoundCloud answered HTTP 404" (seen on two CC tracks, both with exactly this list).
test("pickTranscoding never takes the adaptive 'audio/mpegurl' playlist for MP3; today's list gives AAC (.m4a)", () => {
  const live = [
    { preset: "aac_160k", quality: "sq", format: { protocol: "hls", mime_type: "audio/mp4; codecs=\"mp4a.40.2\"" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/a160/stream/hls" },
    { preset: "aac_96k", quality: "lq", format: { protocol: "hls", mime_type: "audio/mp4; codecs=\"mp4a.40.2\"" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/a96/stream/hls" },
    { preset: "abr_sq", quality: "sq", format: { protocol: "hls", mime_type: "audio/mpegurl" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/abr/stream/hls" },
  ];
  const pick = pickTranscoding(live);
  assert.equal(pick.url, "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/a160/stream/hls", "the better AAC stream, listed first");
  assert.equal(pick.ext, ".m4a");
  assert.equal(pickTranscoding([live[2]]), null, "the adaptive playlist alone is not a downloadable format");
  const mp3 = { format: { protocol: "hls", mime_type: "audio/mpeg" }, url: "https://api-v2.soundcloud.com/media/x/mp3/stream/hls" };
  assert.equal(pickTranscoding([live[2], mp3]).url, mp3.url, "a real HLS MP3 still wins over AAC");
});

test("parseM3u8 resolves segments and the init map against the playlist URL and drops comments", () => {
  const txt = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:10,\nseg1.m4s\n#EXTINF:10,\nhttps://cf-media.sndcdn.com/seg2.m4s\n#EXT-X-ENDLIST\n";
  const r = parseM3u8(txt, "https://cf-hls-media.sndcdn.com/playlist/abc/def.m3u8?x=1");
  assert.equal(r.init, "https://cf-hls-media.sndcdn.com/playlist/abc/init.mp4");
  assert.deepEqual(r.segments, ["https://cf-hls-media.sndcdn.com/playlist/abc/seg1.m4s", "https://cf-media.sndcdn.com/seg2.m4s"]);
});

// ---- end to end with a fake network ----
function res(body, { status = 200, url, type = "application/json" } = {}) {
  const buf = typeof body === "string" || Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(JSON.stringify(body));
  return { ok: status < 400, status, url, headers: { get: (h) => (h.toLowerCase() === "content-type" ? type : null) }, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), text: async () => buf.toString(), json: async () => JSON.parse(buf.toString()), body: null };
}
function fakeNet({ track, transcodingResult = "https://cf-media.sndcdn.com/audio.mp3", seen = [], overrides = {} }) {
  return async (u) => {
    u = String(u);
    seen.push(u);
    if (overrides[u]) return overrides[u](u);
    if (u === "https://soundcloud.com/") return res("<script src=\"https://a-v2.sndcdn.com/assets/9-abc.js\"></script>", { url: u, type: "text/html" });
    if (u.startsWith("https://a-v2.sndcdn.com/assets/")) return res("var x={client_id:\"" + "k".repeat(32) + "\"}", { url: u, type: "application/javascript" });
    if (u.startsWith("https://api-v2.soundcloud.com/resolve")) return res(track, { url: u });
    if (u.startsWith("https://api-v2.soundcloud.com/media/")) return res({ url: transcodingResult }, { url: u });
    if (u.startsWith("https://cf-media.sndcdn.com/audio.mp3")) return res(Buffer.from("MP3DATA"), { url: u, type: "audio/mpeg" });
    throw new Error("unexpected fetch " + u);
  };
}
const TRACK = { title: "../../evil/Song?", media: { transcodings: [{ format: { protocol: "progressive", mime_type: "audio/mpeg" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/abc/stream/progressive" }] }, track_authorization: "AUTH" };

test("download writes the file inside the destination with a sanitised name and contacts only allowed hosts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const seen = [];
  const dl = createDownloader({ fetchImpl: fakeNet({ track: TRACK, seen }) });
  const out = await dl.download("https://soundcloud.com/some/track", dir);
  assert.equal(path.dirname(out.target), fs.realpathSync(dir));
  assert.match(path.basename(out.target), /\.mp3$/);
  assert.doesNotMatch(path.basename(out.target), /[\/\\]/);
  const bytes = fs.readFileSync(out.target);
  assert.equal(bytes.toString("latin1", 0, 3), "ID3", "tagged");
  assert.equal(bytes.subarray(bytes.length - 7).toString(), "MP3DATA", "audio after the tag");
  assert.ok(seen.every(allowedHost), seen.join("\n"));
  assert.ok(seen.some((u) => u.includes("track_authorization=AUTH")));
});

test("download rejects non-soundcloud input before touching the network", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const seen = [];
  const dl = createDownloader({ fetchImpl: fakeNet({ track: TRACK, seen }) });
  for (const bad of ["https://example.com/a/b", "file:///etc/passwd", "javascript:alert(1)", "", 42, null, "https://soundcloud.com.evil.io/a/b"]) {
    await assert.rejects(() => dl.download(bad, dir), /SoundCloud/i, String(bad));
  }
  assert.deepEqual(seen, []);
});

test("download refuses a redirect that leaves the allowed hosts and removes the partial file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const dl = createDownloader({ fetchImpl: fakeNet({ track: TRACK, overrides: { "https://cf-media.sndcdn.com/audio.mp3": (u) => res("EVIL", { url: "https://attacker.example/x.mp3" }) } }) });
  await assert.rejects(() => dl.download("https://soundcloud.com/a/b", dir), /not allowed|host/i);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("download refuses a transcoding URL on a foreign host", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const evil = { ...TRACK, media: { transcodings: [{ format: { protocol: "progressive", mime_type: "audio/mpeg" }, url: "https://attacker.example/media" }] } };
  const dl = createDownloader({ fetchImpl: fakeNet({ track: evil }) });
  await assert.rejects(() => dl.download("https://soundcloud.com/a/b", dir), /not allowed|host/i);
});

test("download enforces a size cap", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const dl = createDownloader({ fetchImpl: fakeNet({ track: TRACK }), maxBytes: 3 });
  await assert.rejects(() => dl.download("https://soundcloud.com/a/b", dir), /too large/i);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("hls download concatenates init + segments into an .m4a", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const hls = { ...TRACK, media: { transcodings: [{ format: { protocol: "hls", mime_type: "audio/mp4; codecs=\"mp4a.40.2\"" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/x/stream/hls" }] } };
  const dl = createDownloader({ fetchImpl: fakeNet({ track: hls, transcodingResult: "https://cf-hls-media.sndcdn.com/p/a.m3u8", overrides: {
    "https://cf-hls-media.sndcdn.com/p/a.m3u8": (u) => res("#EXTM3U\n#EXT-X-MAP:URI=\"i.mp4\"\ns1.m4s\ns2.m4s\n", { url: u, type: "application/x-mpegURL" }),
    "https://cf-hls-media.sndcdn.com/p/i.mp4": (u) => res("INIT", { url: u }),
    "https://cf-hls-media.sndcdn.com/p/s1.m4s": (u) => res("AAA", { url: u }),
    "https://cf-hls-media.sndcdn.com/p/s2.m4s": (u) => res("BBB", { url: u }),
  } }) });
  const out = await dl.download("https://soundcloud.com/a/b", dir);
  assert.match(out.target, /\.m4a$/);
  assert.equal(fs.readFileSync(out.target, "utf8"), "INITAAABBB");
});

test("network failure gives a human message, not 'fetch failed'", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const dl = createDownloader({ fetchImpl: async () => { const e = new TypeError("fetch failed"); e.cause = { code: "ENOTFOUND" }; throw e; } });
  await assert.rejects(() => dl.download("https://soundcloud.com/a/b", dir), /could not reach soundcloud.*offline/i);
});

// ---- live-audit regressions (Nov 2026) ----
const { refusal, metaFromTrack } = require("../src/main/downloader");
const id3 = require("../core/dl/id3");
const AAC = (preset, url, extra = {}) => ({ preset, quality: "sq", format: { protocol: "hls", mime_type: "audio/mp4; codecs=\"mp4a.40.2\"" }, url, ...extra });

test("pickTranscoding: highest bitrate wins whatever the list order; label says what it is", () => {
  const p = pickTranscoding([AAC("aac_96k", "https://api-v2.soundcloud.com/media/x/96/stream/hls"), AAC("aac_160k", "https://api-v2.soundcloud.com/media/x/160/stream/hls")]);
  assert.match(p.url, /\/160\//);
  assert.equal(p.label, "AAC 160 kbps");
  const mp3 = { preset: "mp3_0_0", format: { protocol: "progressive", mime_type: "audio/mpeg" }, url: "https://api-v2.soundcloud.com/media/x/mp3/stream/progressive" };
  assert.match(pickTranscoding([mp3, AAC("aac_160k", "https://api-v2.soundcloud.com/media/x/160/stream/hls")]).url, /\/160\//, "AAC 160 beats MP3 128");
  assert.equal(pickTranscoding([mp3, AAC("aac_96k", "https://api-v2.soundcloud.com/media/x/96/stream/hls")]).label, "MP3 128 kbps", "MP3 128 beats AAC 96");
  assert.equal(pickTranscoding([AAC("aac_256k", "https://api-v2.soundcloud.com/media/x/hq/stream/hls", { quality: "hq" }), AAC("aac_160k", "https://api-v2.soundcloud.com/media/x/160/stream/hls")]).label, "AAC 256 kbps", "Go+ subscribers' hq stream when served");
});

// Live: taylorswiftofficial/cruel-summer logged out = policy SNIP, two snipped /preview/ transcodings. The old code
// saved the 30 s preview as "Cruel Summer.mp3" and recorded it as downloaded.
const GOPLUS = { kind: "track", title: "Cruel Summer", policy: "SNIP", media: { transcodings: [
  { preset: "mp3_0_0", snipped: true, format: { protocol: "hls", mime_type: "audio/mpeg" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/x/preview/hls" },
  { preset: "mp3_0_0", snipped: true, format: { protocol: "progressive", mime_type: "audio/mpeg" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/x/preview/progressive" },
] } };

test("Go+ preview-only track is refused politely: no stream request, no file, permanent (no retry)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const seen = [];
  const dl = createDownloader({ fetchImpl: fakeNet({ track: GOPLUS, seen }) });
  await assert.rejects(() => dl.download("https://soundcloud.com/taylorswiftofficial/cruel-summer", dir), (err) => {
    assert.match(err.message, /Cruel Summer.*Go\+.*30-second preview.*won't download/);
    assert.equal(err.permanent, true);
    assert.equal(err.code, "PREVIEW_ONLY");
    return true;
  });
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.ok(!seen.some((u) => u.includes("/media/")), "never asked for any stream");
  assert.equal(pickTranscoding(GOPLUS.media.transcodings), null, "previews are never a candidate");
});

test("refusal: snipped-only lists and region blocks are refused even without policy; normal tracks pass", () => {
  assert.equal(refusal({ ...GOPLUS, policy: undefined }).code, "PREVIEW_ONLY");
  assert.equal(refusal({ title: "x", policy: "BLOCK", media: { transcodings: [] } }).code, "BLOCKED");
  assert.equal(refusal({ policy: "ALLOW", media: { transcodings: [AAC("aac_160k", "https://api-v2.soundcloud.com/media/x/stream/hls")] } }), null);
  assert.equal(refusal(null), null);
});

test("a 404 link gives a human, permanent error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const net = fakeNet({ track: TRACK });
  const dl404 = createDownloader({ fetchImpl: async (u) => (String(u).startsWith("https://api-v2.soundcloud.com/resolve") ? res({}, { status: 404, url: String(u) }) : net(u)) });
  await assert.rejects(() => dl404.download("https://soundcloud.com/nosuch/thing", dir), (e) => /can't find that link/.test(e.message) && e.permanent === true);
});

test("download names the file from the template, makes set folders, and tags title/artist/album/track/cover/URL", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
  const track = { ...TRACK, kind: "track", title: "Flicker/mood", genre: "Electronic", release_date: "2003-06-02T00:00:00Z", permalink_url: "https://soundcloud.com/forss/flickermood",
    user: { username: "Forss" }, artwork_url: "https://i1.sndcdn.com/artworks-1-large.jpg" };
  const seen = [];
  const dl = createDownloader({ fetchImpl: fakeNet({ track, seen, overrides: { "https://i1.sndcdn.com/artworks-1-t500x500.jpg": (u) => res(jpeg, { url: u, type: "image/jpeg" }) } }) });
  const out = await dl.download("https://soundcloud.com/forss/flickermood", dir, () => {}, { template: "{artist}/{track} - {title}", subdirs: ["Soul/hack"], album: "Soulhack", albumArtist: "Forss", track: 3, trackTotal: 11 });
  assert.equal(path.relative(fs.realpathSync(dir), out.target), path.join("Soul_hack", "Forss", "03 - Flicker_mood.mp3"));
  assert.equal(out.tagged, true);
  assert.equal(out.quality, "MP3 128 kbps");
  const t = id3.parse(fs.readFileSync(out.target));
  assert.deepEqual([t.title, t.artist, t.album, t.track, t.genre, t.picture], ["Flicker/mood", "Forss", "Soulhack", "3", "Electronic", true]);
  assert.ok(fs.readFileSync(out.target).includes(Buffer.from("https://soundcloud.com/forss/flickermood", "utf16le")));
  assert.ok(seen.every(allowedHost));
});

test("listSet: keeps set order, fills stub tracks in batches, flags Go+ previews", async () => {
  const full = (id, extra = {}) => ({ id, title: "T" + id, permalink_url: "https://soundcloud.com/a/t" + id, policy: "ALLOW", media: { transcodings: [] }, ...extra });
  const set = { kind: "playlist", title: "My EP", user: { username: "A" }, permalink_url: "https://soundcloud.com/a/sets/ep", tracks: [full(1), { id: 2, kind: "track" }, { id: 3, kind: "track" }] };
  const asked = [];
  const net = fakeNet({ track: set });
  const dl = createDownloader({ fetchImpl: async (u) => {
    u = String(u);
    if (u.startsWith("https://api-v2.soundcloud.com/tracks?ids=")) { asked.push(u); return res([full(3), full(2, { policy: "SNIP" })], { url: u }); }
    return net(u);
  } });
  const r = await dl.listSet("https://soundcloud.com/a/sets/ep");
  assert.equal(r.title, "My EP");
  assert.deepEqual(r.tracks.map((t) => [t.index, t.url, t.preview]), [[1, "https://soundcloud.com/a/t1", false], [2, "https://soundcloud.com/a/t2", true], [3, "https://soundcloud.com/a/t3", false]]);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /ids=2,3&/);
  await assert.rejects(() => createDownloader({ fetchImpl: fakeNet({ track: TRACK }) }).listSet("https://soundcloud.com/a/b"), /not a SoundCloud set/);
});

test("metaFromTrack prefers publisher artist/album and caps junk", () => {
  const m = metaFromTrack({ title: "x".repeat(900), user: { username: "u" }, publisher_metadata: { artist: "Real Artist", album_title: "LP" }, created_at: "2019-01-01" });
  assert.equal(m.title.length, 300);
  assert.deepEqual([m.artist, m.uploader, m.album, m.year], ["Real Artist", "u", "LP", "2019"]);
});

test("hls segments are fetched in parallel but written in playlist order", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tunely-dl-"));
  const hls = { ...TRACK, media: { transcodings: [{ format: { protocol: "hls", mime_type: "audio/mp4; codecs=\"mp4a.40.2\"" }, url: "https://api-v2.soundcloud.com/media/soundcloud:tracks:1/x/stream/hls" }] } };
  let live = 0, peak = 0;
  const seg = (body, ms) => async (u) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, ms)); live--; return res(body, { url: u }); };
  const dl = createDownloader({ fetchImpl: fakeNet({ track: hls, transcodingResult: "https://cf-hls-media.sndcdn.com/p/a.m3u8", overrides: {
    "https://cf-hls-media.sndcdn.com/p/a.m3u8": (u) => res("#EXTM3U\ns1\ns2\ns3\ns4\ns5\n", { url: u }),
    "https://cf-hls-media.sndcdn.com/p/s1": seg("1", 40), "https://cf-hls-media.sndcdn.com/p/s2": seg("2", 5),
    "https://cf-hls-media.sndcdn.com/p/s3": seg("3", 25), "https://cf-hls-media.sndcdn.com/p/s4": seg("4", 1), "https://cf-hls-media.sndcdn.com/p/s5": seg("5", 1),
  } }) });
  const steps = [];
  const out = await dl.download("https://soundcloud.com/a/b", dir, (p) => { if (p.stage === "segment") steps.push(p.done); });
  assert.equal(fs.readFileSync(out.target, "utf8"), "12345");
  assert.deepEqual(steps, [1, 2, 3, 4, 5]);
  assert.ok(peak > 1 && peak <= 4, "peak in flight " + peak);
});
