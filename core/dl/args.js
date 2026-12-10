// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The single paved path from a download job to a yt-dlp argv. Everything about WHAT we download and
// HOW (format policy, output template, tagging, sections) is decided here, as pure data, so the
// behaviour is testable without spawning anything. `dir` is an absolute directory chosen by the caller.

// yt-dlp lists SoundCloud's 30-second Go+ previews as formats whose id contains "preview"; every policy excludes
// them, so a preview-only track fails ("Requested format is not available") instead of saving 30 s as the track.
const NP = "[format_id!*=preview]";
const POLICIES = {
  // Highest quality SoundCloud serves, whatever container comes out.
  best: { fmt: `bestaudio${NP}/best${NP}`, post: [] },
  // Always an MP3 file: transcoded down from Opus/AAC (yt-dlp -x needs ffmpeg; without it this acts as "best").
  mp3: { fmt: `bestaudio${NP}/best${NP}`, post: ["-x", "--audio-format", "mp3", "--audio-quality", "0"], needsFfmpeg: true },
  // Lossless when the upload has it (WAV/FLAC from distributors), otherwise best.
  lossless: { fmt: `bestaudio[ext=wav|flac|alac]${NP}/bestaudio${NP}/best${NP}`, post: [] },
};

/**
 * @param {object} job { url, dir, outTemplate, policy?, section?, playlist? }
 *   - url: https soundcloud.com URL (validated upstream)
 *   - dir: absolute output directory
 *   - outTemplate: yt-dlp -o template (absolute), e.g. `${dir}/${artist}/${title}.%(ext)s`
 *   - policy: key of POLICIES (default "best")
 *   - section: optional A-B seconds { start, end } -> --download-sections (forces a re-mux, needs ffmpeg)
 *   - playlist: false keeps a set URL to one file (--no-playlist)
 *   - ffmpeg: absolute path to ffmpeg, or null. Without it the embed/transcode/section steps are left out (they
 *     would fail AFTER the download and leave an orphan file); the caller tags the file in pure JS instead.
 */
function buildArgs(job) {
  if (!job || typeof job.url !== "string" || !/^https:\/\/soundcloud\.com\//i.test(job.url)) {
    throw new Error("download url must be an https soundcloud.com URL");
  }
  if (typeof job.dir !== "string" || !job.dir.startsWith("/")) throw new Error("output dir must be absolute");
  const policy = POLICIES[job.policy || "best"] ? (job.policy || "best") : "best";
  const fmt = POLICIES[policy];
  const args = [
    "--no-warnings",
    "--newline",
    "--progress",
    "--retries", "3",
    "--fragment-retries", "3",
    "--restrict-filenames",
    "--windows-filenames",
    "--format", fmt.fmt,
  ];
  const ff = typeof job.ffmpeg === "string" && job.ffmpeg.startsWith("/") ? job.ffmpeg : null;
  if (ff) args.push("--ffmpeg-location", ff, "--embed-thumbnail", "--embed-metadata");
  if (fmt.post.length && (ff || !fmt.needsFfmpeg)) args.push(...fmt.post);
  if (job.playlist === true) args.push("--parse-metadata", "%(playlist_index)s:%(track_number)s"); // set position as track no.
  if (job.playlist !== true) args.push("--no-playlist");
  if (typeof job.outTemplate === "string" && job.outTemplate.includes("%(ext)s")) {
    args.push("--output", job.outTemplate);
  }
  if (ff && job.section && Number.isFinite(job.section.start) && Number.isFinite(job.section.end) && job.section.end > job.section.start) {
    args.push("--download-sections", `*${job.section.start}-${job.section.end}`, "--force-keyframes-at-cuts");
  }
  args.push("--", job.url);
  return args;
}

/** Map our {artist}/{album}/{title} pattern to a yt-dlp -o template under `dir`. */
function toYtdlTemplate(dir, pattern) {
  const map = {
    title: "%(title)s", artist: "%(artist)s", album: "%(album)s", uploader: "%(uploader)s",
    uploader_id: "%(uploader_id)s", track: "%(track_number|00)s", year: "%(upload_date>%Y)s", id: "%(id)s",
  };
  const body = String(pattern).replace(/\{([a-z_]+)\}/gi, (whole, name) => {
    const key = name.toLowerCase();
    return map[key] !== undefined ? map[key] : whole.replace(/[{}]/g, "");
  });
  const clean = body.split("/").filter(Boolean).join("/");
  return `${dir.replace(/\/+$/, "")}/${clean || "%(title)s"}.%(ext)s`;
}

/** yt-dlp / network errors -> a sentence a person can act on. */
function friendlyError(msg) {
  const s = String(msg || "");
  if (/Requested format is not available/i.test(s)) {
    return "This is a Go+ track: SoundCloud only plays a 30-second preview here, so BetterMusicMac won't download it.";
  }
  if (/HTTP Error 404|Unable to download JSON metadata: HTTP Error 404|404: Not Found/i.test(s)) return "SoundCloud can't find that link: it was deleted, made private, or mistyped.";
  if (/ffmpeg not found|ffprobe and ffmpeg not found/i.test(s)) return "yt-dlp needs ffmpeg for this; install ffmpeg (brew install ffmpeg) or use the built-in downloader";
  return s;
}
/** Errors that a retry cannot fix. */
function isPermanentError(msg) {
  return /Go\+ track|can't find that link|not available in your country|Whole profiles|not a SoundCloud set|no downloadable audio/i.test(String(msg || ""));
}

module.exports = { buildArgs, toYtdlTemplate, friendlyError, isPermanentError, POLICIES };
