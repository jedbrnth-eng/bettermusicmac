// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Parses yt-dlp stdout (--newline --progress --print-after?) into small job events. Line by line on
// purpose: the parser is a pure reducer, so a whole session can be replayed in a test.
//   [download] Destination: /x/y.mp3   -> { stage:"file", file }
//   [ExtractAudio] Destination: /x/y.mp3, [Merger] Merging formats into "/x/y.mp4",
//   [download] /x/y.mp3 has already been downloaded -> { stage:"file", file } (the LAST file event is
//   the real output: with -x the first Destination is a temp .m4a that yt-dlp deletes after converting)
//   [download]  42.3% of ~ 12.34MiB ... -> { stage:"progress", pct }
//   [Extracted from metadata] ...       (ignored; metadata goes to ffmpeg postprocess)
//   [Merger] ... / [Embedd...           -> { stage:"postprocess", what }
//   [download] Finished downloading...  (end marker; exit code is the real finish)

const PCT = /^\[download\]\s+([0-9.]+)%/;
const DEST = /^\[(?:download|ExtractAudio)\] Destination:\s+(.+)$/;
const MERGED = /^\[Merger\] Merging formats into "(.+)"$/;
const ALREADY = /^\[download\] (.+?) has already been downloaded(?: and converted)?$/;
const SKIP = /^\[download\] (?:(?:\S+) has already downloaded|Fragment download of \S+ completed)/;
const POST = /^\[(Merger|Embed ?thumbnail|Fixup\w*|Migrate\w*|Metadata)\]/i;

/** Feed one stdout line. Returns an event object or null when the line carries nothing we show. */
function parseLine(line) {
  if (typeof line !== "string") return null;
  const s = line.trim();
  if (!s) return null;
  let m = DEST.exec(s);
  if (m) return { stage: "file", file: m[1] };
  m = MERGED.exec(s) || ALREADY.exec(s);
  if (m) return { stage: "file", file: m[1] };
  m = PCT.exec(s);
  if (m) {
    const pct = Math.min(100, Math.max(0, Number(m[1])));
    return { stage: "progress", pct };
  }
  m = POST.exec(s);
  if (m) return { stage: "postprocess", what: m[1].toLowerCase() };
  if (SKIP.test(s) || /^\[download\] \100%/.test(s) || /^(\[hls|m3u8|ffmpeg|Extractor|[gg]eneric|soundcloud:)/i.test(s)) return null;
  return null;
}

/** Split a stdout chunk into complete lines; returns { events, rest } (rest = trailing partial, raw bytes).
 *  Splitting at \\n bytes is always character-aligned in UTF-8 (continuation bytes are >= 0x80), so a
 *  multi-byte title split across chunks can never corrupt a captured path. */
function feedText(buf, rest) {
  const all = Buffer.concat([Buffer.isBuffer(rest) ? rest : Buffer.alloc(0), Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf))]);
  const cut = all.lastIndexOf(10);
  if (cut === -1) return { events: [], rest: all };
  const lines = all.subarray(0, cut + 1).toString("utf8").split(/\r?\n/);
  const events = [];
  for (const l of lines) { const e = parseLine(l); if (e) events.push(e); }
  return { events, rest: all.subarray(cut + 1) };
}

module.exports = { parseLine, feedText };
