// Mix chapters: the pure tracklist parser (core/chapters.js). Samples are made up but shaped like real SoundCloud
// mix descriptions (Experts Only, Boiler Room, label radio shows).
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../core/chapters");

const simple = (chs) => chs.map((c) => [c.start, c.artist, c.title]);

test("Experts Only shape: '1. Artist - Title (Edit) 00:00:07' (numbered, timestamp at the END)", () => {
  const d = [
    "Experts Only Radio 061 with John Summit",
    "",
    "Tracklist:",
    "1. Shirley Bassey - Diamonds Are Forever (John Summit Edit) 00:00:07",
    "2. Dom Dolla - Saving Up 00:03:41",
    "3. ID - ID 00:07:58",
    "4. John Summit & HAYLA - Where You Are 00:11:20",
    "",
    "Follow: https://instagram.com/expertsonly #housemusic #techhouse",
  ].join("\n");
  const chs = C.parseChapters(d, { durationSec: 3600 });
  assert.deepEqual(simple(chs), [
    [7, "Shirley Bassey", "Diamonds Are Forever (John Summit Edit)"],
    [221, "Dom Dolla", "Saving Up"],
    [478, "ID", "ID"],
    [680, "John Summit & HAYLA", "Where You Are"],
  ]);
  assert.equal(chs[0].label, "Shirley Bassey - Diamonds Are Forever (John Summit Edit)");
});

test("leading timestamps: 00:00, 0:00, 1:02:03, [12:34], (5:00), '12:34 -', '01) 0:00 ...', '|' separators", () => {
  const d = [
    "00:00 Intro",
    "0:45 Artist One - Song One",
    "[12:34] Artist Two – Song Two",
    "(15:00) Artist Three — Song Three",
    "20:10 - Artist Four - Song Four",
    "01) 25:00 Artist Five - Song Five",
    "#7 30:00 | Artist Six | Song Six",
    "1:02:03 Artist Seven - Song Seven",
  ].join("\n");
  assert.deepEqual(simple(C.parseChapters(d)), [
    [0, "", "Intro"],
    [45, "Artist One", "Song One"],
    [754, "Artist Two", "Song Two"],
    [900, "Artist Three", "Song Three"],
    [1210, "Artist Four", "Song Four"],
    [1500, "Artist Five", "Song Five"],
    [1800, "Artist Six", "Song Six"],
    [3723, "Artist Seven", "Song Seven"],
  ]);
});

test("Windows / old Mac line endings, unicode (accents, CJK, emoji, NFD) and hyphenated names stay intact", () => {
  const d = "0:00 Beyonce\u0301 - Cuff It (Wetter Remix) 🔥\r\n4:10 Jay-Z - Run-This-Town\r\n8:20 坂本龍一 – 戦場のメリークリスマス\r11:00 Røyksopp – Ēra";
  const chs = C.parseChapters(d);
  assert.deepEqual(simple(chs), [
    [0, "Beyoncé", "Cuff It (Wetter Remix) 🔥"],
    [250, "Jay-Z", "Run-This-Town"],
    [500, "坂本龍一", "戦場のメリークリスマス"],
    [660, "Røyksopp", "Ēra"],
  ]);
  assert.equal(chs[0].artist.normalize("NFC"), chs[0].artist, "NFC normalised");
});

test("no tracklist / a single timestamp / prose with a time of day -> no chapters", () => {
  assert.deepEqual(C.parseChapters(""), []);
  assert.deepEqual(C.parseChapters(null), []);
  assert.deepEqual(C.parseChapters("Recorded live at Fabric, London. Thanks for listening! #house"), []);
  assert.deepEqual(C.parseChapters("Doors 22:00 till late\nhttps://ra.co/events/1"), [], "one timestamp is not a tracklist");
  assert.deepEqual(C.parseChapters({ toString() { throw new Error("x"); } }), [], "hostile input never throws");
});

test("timestamps beyond the track's duration are dropped; fewer than 2 left -> none", () => {
  const d = "0:00 A - One\n10:00 B - Two\n59:00 C - Three\n1:30:00 D - Four";
  assert.deepEqual(C.parseChapters(d, { durationSec: 3000 }).map((c) => c.start), [0, 600]);
  assert.deepEqual(C.parseChapters(d, { durationSec: 500 }), [], "only one chapter inside a 500 s track");
  assert.equal(C.parseChapters(d).length, 4, "duration unknown: keep all");
});

test("a list of track LENGTHS (not start times) is rejected: not monotonic in document order", () => {
  const d = "1. A - One 3:45\n2. B - Two 4:12\n3. C - Three 3:30\n4. D - Four 5:01\n5. E - Five 2:58";
  assert.deepEqual(C.parseChapters(d), []);
});

test("duplicates dropped, one out-of-order typo in a long list tolerated (sorted), lines without a title skipped", () => {
  const lines = [];
  for (let i = 0; i < 12; i++) lines.push(`${i * 5}:00 Artist ${i} - Track ${i}`);
  lines.splice(4, 0, "3:00 Typo - Late Line"); // one inversion in 13 lines
  lines.push("55:00 Artist 11 - Track 11"); // duplicate start + label of the line above
  lines.push("57:00"); // a bare timestamp
  lines.push("58:00 https://soundcloud.com/x/y"); // URL only
  lines.push("59:00 #tech #house"); // hashtags only
  const chs = C.parseChapters(lines.join("\n"));
  assert.equal(chs.length, 13);
  assert.deepEqual(chs.slice(0, 2).map((c) => c.start), [0, 180]);
  for (let i = 1; i < chs.length; i++) assert.ok(chs[i].start > chs[i - 1].start, "strictly increasing");
  const mixed = "0:00 A - a\n20:00 B - b\n10:00 C - c\n30:00 D - d";
  assert.deepEqual(C.parseChapters(mixed), [], "1 inversion in 4 lines: too messy to trust");
});

test("ranges '00:00 - 03:45 Artist - Title' use the start; bad clocks (0:75, 1:61:00) are ignored", () => {
  const d = "00:00 - 03:45 A - One\n03:45 - 07:00 B - Two\n0:75 C - Bad\n1:61:00 D - Bad";
  assert.deepEqual(simple(C.parseChapters(d)), [[0, "A", "One"], [225, "B", "Two"]]);
});

test("untrusted text: URLs, @handles, control/bidi chars stripped; lengths capped", () => {
  const evil = "\u202E";
  const d = [
    `0:00 DJ @evilhandle - Free DL https://bit.ly/x www.evil.com ${evil}<img src=x onerror=alert(1)>`,
    "5:00 Artist (@artist) - Song [soundcloud.com/artist/song]",
    "9:00 " + "X".repeat(180) + " - " + "Y".repeat(200),
    "12:00 Artist @ Fabric - Live",
  ].join("\n");
  const chs = C.parseChapters(d);
  assert.equal(chs[0].artist, "DJ");
  assert.equal(chs[0].title, "Free DL <img src=x onerror=alert(1)>", "kept as TEXT; the UI only ever uses textContent");
  assert.ok(!/[\u202A-\u202E\u2066-\u2069]/.test(chs[0].label));
  assert.deepEqual([chs[1].artist, chs[1].title], ["Artist", "Song"]);
  assert.ok(chs[2].artist.length <= C.LIMITS.artist && chs[2].title.length <= C.LIMITS.title);
  assert.ok(chs[2].label.length <= C.LIMITS.label);
  assert.equal(chs[3].artist, "Artist @ Fabric", "a lone '@' (venue) is not a handle");
  assert.equal(C.cleanText("@a @b https://x.y"), "");
});

test("huge inputs are bounded (chars, lines, chapters)", () => {
  const lines = [];
  for (let i = 0; i < 3000; i++) lines.push(`${Math.floor(i / 60)}:${String(i % 60).padStart(2, "0")}:00 A${i} - T${i}`);
  const chs = C.parseChapters(lines.join("\n"));
  assert.ok(chs.length <= C.LIMITS.chapters, "chapter cap");
  assert.ok(chs.length >= 2);
});

test("chapterAt / nextChapter / prevChapter from a position", () => {
  const chs = C.parseChapters("0:30 A - a\n10:00 B - b\n20:00 C - c");
  assert.equal(C.chapterAt(chs, 0), -1, "before the first chapter: none (intro)");
  assert.equal(C.chapterAt(chs, 30), 0);
  assert.equal(C.chapterAt(chs, 599.9), 0);
  assert.equal(C.chapterAt(chs, 600), 1);
  assert.equal(C.chapterAt(chs, 99999), 2);
  assert.equal(C.chapterAt([], 5), -1);
  assert.equal(C.chapterAt(chs, NaN), -1);
  assert.equal(C.nextChapter(chs, 0).start, 30);
  assert.equal(C.nextChapter(chs, 30).start, 600, "standing on a chapter start -> the next one");
  assert.equal(C.nextChapter(chs, 599.6).start, 1200, "a seek landing just short of a start counts as on it");
  assert.equal(C.nextChapter(chs, 1300), null);
  assert.equal(C.prevChapter(chs, 615).start, 600, "a few seconds into a chapter -> its own start");
  assert.equal(C.prevChapter(chs, 602).start, 30, "right at a start -> the chapter before");
  assert.equal(C.prevChapter(chs, 10), null);
});

test("snapshot shape for the shell/main: sanitiseChapterInfo accepts only a well-formed chapter", () => {
  const ok = C.sanitiseChapterInfo({ i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up", extra: "x" });
  assert.deepEqual(ok, { i: 1, n: 4, start: 221, artist: "Dom Dolla", title: "Saving Up" });
  assert.equal(C.sanitiseChapterInfo(null), null);
  assert.equal(C.sanitiseChapterInfo({ i: 5, n: 4, start: 1, title: "x" }), null, "index out of range");
  assert.equal(C.sanitiseChapterInfo({ i: 0, n: 4, start: -1, title: "x" }), null);
  assert.equal(C.sanitiseChapterInfo({ i: 0, n: 4, start: 1, title: "" , artist: ""}), null, "nothing to show");
  assert.equal(C.sanitiseChapterInfo({ i: 0, n: 4, start: 1, title: "x https://e.vil @h".repeat(30) }).title.length <= C.LIMITS.title, true);
  assert.equal(C.sanitiseChapterInfo({ i: 0, n: 4, start: 1, title: "Song https://e.vil" }).title, "Song");
  assert.equal(C.chapterLabel({ artist: "A", title: "T" }), "A - T");
  assert.equal(C.chapterLabel({ artist: "", title: "T" }), "T");
});

test("pageLibScript: the page gets the same factory source and it works there", () => {
  const vm = require("node:vm");
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(C.pageLibScript(), ctx);
  const lib = ctx.window.__tunelyChaptersLib;
  assert.equal(lib.parseChapters("0:00 A - a\n1:00 B - b").length, 2);
});
