// Mix chapters parser hardening: real-world description shapes seen on SoundCloud mixes (samples are made up but
// shaped like them): bracketed clocks, "TRACKLIST:" headers (incl. a prelude with a time of day above them),
// numbered lines without a timestamp, and hour clocks written three ways (1:02:03 / 62:03 / 1:02 after the hour).
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../core/chapters");

const simple = (chs) => chs.map((c) => [c.start, c.artist, c.title]);

test("brackets: [00:00], [00:00:00], '1. [03:12]', '01 [03:12]' (number + space), '[03:12 - 06:40]' ranges, trailing [mm:ss]", () => {
  const d = [
    "[00:00] Intro",
    "[00:03:12] Artist One - Song One",
    "1. [06:40] Artist Two - Song Two",
    "04 [10:05] Artist Three - Song Three",
    "[12:00 - 15:30] Artist Four - Song Four",
    "Artist Five - Song Five [18:45]",
    "(21:00) - Artist Six - Song Six",
  ].join("\n");
  assert.deepEqual(simple(C.parseChapters(d)), [
    [0, "", "Intro"],
    [192, "Artist One", "Song One"],
    [400, "Artist Two", "Song Two"],
    [605, "Artist Three", "Song Three"],
    [720, "Artist Four", "Song Four"],
    [1125, "Artist Five", "Song Five"],
    [1260, "Artist Six", "Song Six"],
  ]);
});

test("'TRACKLIST:' headers in their usual spellings are not chapters; a first entry on the header line still counts", () => {
  for (const h of ["TRACKLIST:", "Tracklist :", "TRACK LIST", "Tracklisting:", "Track-list -", "TL:", "Setlist:", "🎶 TRACKLIST 🎶", "Full tracklist (timestamps):"]) {
    const chs = C.parseChapters(`${h}\n0:00 A - One\n4:00 B - Two\n8:00 C - Three`);
    assert.deepEqual(chs.map((c) => c.start), [0, 240, 480], h);
    assert.ok(chs.every((c) => !/track|list|setlist|^tl$/i.test(c.label)), h + ": header never becomes a label");
  }
  assert.deepEqual(simple(C.parseChapters("TRACKLIST: 00:00 A - One\n04:00 B - Two")), [[0, "A", "One"], [240, "B", "Two"]]);
  assert.deepEqual(simple(C.parseChapters("Tracklist - 1. A - One 00:00:10\n2. B - Two 00:04:00")), [[10, "A", "One"], [240, "B", "Two"]]);
});

test("a header wins over a prelude with times of day above it ('Recorded at Printworks 23:30')", () => {
  const d = [
    "Recorded live at Printworks 23:30",
    "Doors - 22:00",
    "",
    "TRACKLIST:",
    "00:00 A - One",
    "05:00 B - Two",
    "10:00 C - Three",
    "15:00 D - Four",
  ].join("\n");
  assert.deepEqual(C.parseChapters(d, { durationSec: 3600 }).map((c) => c.start), [0, 300, 600, 900],
    "without the header rule the 23:30 / 22:00 lines make the list non-monotonic and it is thrown away");
  // a header with fewer than 2 entries after it does not discard a real list above it
  const above = "0:00 A - One\n5:00 B - Two\n10:00 C - Three\nTracklist:\nsee comments";
  assert.equal(C.parseChapters(above).length, 3);
});

test("numbered lines without a timestamp are ignored; a mostly UNTIMED numbered tracklist yields no chapters", () => {
  const partial = "1. A - One 00:00\n2. B - Two\n3. C - Three 08:00\n4. ID - ID\n5. E - Five 16:00";
  assert.deepEqual(simple(C.parseChapters(partial)), [[0, "A", "One"], [480, "C", "Three"], [960, "E", "Five"]],
    "untimed entries just fall inside the chapter before them");
  const untimed = [
    "1. Shy FX - Original Nuttah",
    "2. DJ Zinc - 138 Trek",
    "3. Kanye West - Nights",
    "4. Prince - 1999",
    "5. Night Bus - Back At 9:30",
    "6. Last Train - Home By 11:45",
    "7. Burial - Archangel",
  ].join("\n");
  assert.deepEqual(C.parseChapters(untimed), [], "two clocks inside titles of a 7-line untimed list are not chapters");
});

test("hour clocks are consistent: 1:02:03 == 01:02:03 == 62:03; mixed styles stay in order", () => {
  for (const t of ["1:02:03", "01:02:03", "62:03", "[62:03]", "(1:02:03)"]) {
    assert.equal(C.parseChapters(`0:00 A - One\n${t} B - Two`)[1].start, 3723, t);
  }
  const mixed = "0:00 A - a\n30:00 B - b\n59:30 C - c\n62:03 D - d\n1:05:00 E - e\n1:10:00 F - f";
  assert.deepEqual(C.parseChapters(mixed, { durationSec: 5400 }).map((c) => c.start), [0, 1800, 3570, 3723, 3900, 4200]);
});

test("'1:02' after the hour mark means 1 h 02 min (h:mm shorthand), never a jump back to 62 s", () => {
  const d = "0:00 A - a\n30:00 B - b\n58:00 C - c\n1:02 D - d\n1:10 E - e\n1:21 F - f";
  assert.deepEqual(C.parseChapters(d, { durationSec: 5400 }).map((c) => c.start), [0, 1800, 3480, 3720, 4200, 4860]);
  assert.deepEqual(C.parseChapters(d).map((c) => c.start), [0, 1800, 3480, 3720, 4200, 4860], "duration unknown: same");
  // the shorthand never rescues a list of track LENGTHS (all short, nowhere near an hour)
  assert.deepEqual(C.parseChapters("1. A - One 3:45\n2. B - Two 4:12\n3. C - Three 3:30\n4. D - Four 5:01\n5. E - Five 2:58"), []);
  // and never reaches past the track's end: 1:30 stays 90 s, so the list goes backwards and is not trusted
  assert.deepEqual(C.parseChapters("0:00 A - a\n55:00 B - b\n1:30 C - c", { durationSec: 3600 }), []);
});
