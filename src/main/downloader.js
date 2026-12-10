// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// SoundCloud downloader, main process only. Replaces the unmaintained soundcloud-downloader package
// (axios 0.21 with open advisories). Every request is pinned to https soundcloud.com / sndcdn.com hosts (and
// SoundCloud's streaming zone media-streaming.soundcloud.cloud),
// redirects that leave those hosts are refused, and the output file is created with openNewFile()
// (O_EXCL | O_NOFOLLOW, sanitised name, never overwrites).
//
// What it will and will not fetch: only the streams SoundCloud's own player is given for this (logged-out)
// client. A Go+ track that SoundCloud only previews (policy SNIP, "snipped" 30 s transcodings) is refused with a
// clear message: BetterMusicMac never saves a preview as if it were the track, and never asks for the paid full stream.
const fs = require("node:fs");
const { openNewFile, renderTemplate, ensureSubdirs, DEFAULT_TEMPLATE } = require("../../core/filename");
const { normaliseSoundCloudUrl } = require("../../core/urls");
const { tagFile, pictureMime } = require("../../core/dl/tags");

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const MAX_BYTES = 600 * 1024 * 1024;
const TIMEOUT_MS = 20000;
const MAX_ART = 3 * 1024 * 1024;
const MAX_SET = 500;
const SEGMENT_PARALLEL = 4;

function parse(u) { try { return new URL(u); } catch (_) { return null; } }
function hostIs(h, base) { return h === base || h.endsWith("." + base); }

/** https + soundcloud.com / sndcdn.com (and subdomains) + SoundCloud's streaming zone media-streaming.soundcloud.cloud,
 *  where api-v2 now points stream playlists and segments. Nothing else under soundcloud.cloud. */
function allowedHost(url) {
  const u = parse(url);
  return !!u && u.protocol === "https:" &&
    (hostIs(u.hostname, "soundcloud.com") || hostIs(u.hostname, "sndcdn.com") || hostIs(u.hostname, "media-streaming.soundcloud.cloud"));
}

/** An error the queue must not retry (the answer will not change): preview-only, not found, blocked. */
function permanent(message, code) { const e = new Error(message); e.permanent = true; e.code = code; return e; }

/** A 30-second Go+ preview, not the track: SoundCloud marks it "snipped" and serves it from /preview/. */
function isPreviewTranscoding(t) {
  return !!t && (t.snipped === true || /\/preview\//.test(String(t.url || "")));
}

/** kbps of a transcoding, from its preset ("aac_160k"; "mp3_0_0" is MP3 128) or a sensible default. */
function bitrateOf(t, kind) {
  const m = /_(\d{2,3})k\b/.exec(String(t.preset || ""));
  if (m) return Number(m[1]);
  if (String(t.quality || "") === "hq") return kind === "aac" ? 256 : 320;
  return 128;
}

/**
 * Choose the best audio we can write as a plain file, never a Go+ preview. Highest bitrate first (SoundCloud
 * serves AAC 160 kbps HLS to most clients now, AAC 256 "hq" to Go+ subscribers, MP3 128 progressive on some
 * tracks); on a tie MP3 wins (plays everywhere), then progressive over HLS. Opus (64 kbps, Ogg) is not used.
 * The adaptive "audio/mpegurl" master playlist is never picked.
 */
function pickTranscoding(list) {
  if (!Array.isArray(list)) return null;
  const rows = list
    .filter((t) => t && t.format && typeof t.url === "string" && !isPreviewTranscoding(t))
    .map((t) => {
      // Exact base type: "audio/mpegurl" (SoundCloud's adaptive "abr" playlist) must not read as "audio/mpeg".
      const mime = String(t.format.mime_type || "").split(";")[0].trim().toLowerCase();
      const protocol = String(t.format.protocol || "");
      const kind = mime === "audio/mpeg" ? "mp3" : mime === "audio/mp4" ? "aac" : null;
      return { url: t.url, protocol, kind, ext: kind === "mp3" ? ".mp3" : ".m4a", kbps: kind ? bitrateOf(t, kind) : 0 };
    })
    .filter((t) => t.kind && (t.protocol === "progressive" || t.protocol === "hls"));
  const mp3First = (t) => (t.kind === "mp3" ? 0 : 1), progFirst = (t) => (t.protocol === "progressive" ? 0 : 1);
  rows.sort((a, b) => (b.kbps - a.kbps) || (mp3First(a) - mp3First(b)) || (progFirst(a) - progFirst(b)));
  const best = rows[0];
  return best ? { ...best, label: (best.kind === "mp3" ? "MP3 " : "AAC ") + best.kbps + " kbps" } : null;
}

/**
 * Can this resolved track be downloaded as itself? -> null when fine, or a permanent Error saying why not.
 * Go+ (policy SNIP, or only snipped transcodings): refused. Region-blocked (BLOCK): refused.
 */
function refusal(track) {
  const t = track && typeof track === "object" ? track : {};
  const title = typeof t.title === "string" && t.title ? "\u201c" + t.title.slice(0, 120) + "\u201d" : "This track";
  const list = t.media && Array.isArray(t.media.transcodings) ? t.media.transcodings : [];
  if (t.policy === "SNIP" || (list.length && list.every(isPreviewTranscoding))) {
    return permanent(`${title} is a Go+ track: SoundCloud only plays a 30-second preview here, so BetterMusicMac won't download it.`, "PREVIEW_ONLY");
  }
  if (t.policy === "BLOCK") return permanent(`${title} is not available in your country.`, "BLOCKED");
  return null;
}

function parseM3u8(text, baseUrl) {
  const lines = String(text).split(/\r?\n/);
  let init = null;
  const segments = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const m = /^#EXT-X-MAP:.*URI="([^"]+)"/.exec(line);
      if (m) init = new URL(m[1], baseUrl).href;
      continue;
    }
    segments.push(new URL(line, baseUrl).href);
  }
  return { init, segments };
}

/** Tag/file-name fields from a resolved api-v2 track (+ optional set context). Plain data, capped. */
function metaFromTrack(track, ctx = {}) {
  const pm = track.publisher_metadata && typeof track.publisher_metadata === "object" ? track.publisher_metadata : {};
  const user = track.user && typeof track.user === "object" ? track.user : {};
  const cap = (v, n = 300) => (typeof v === "string" ? v.slice(0, n) : "");
  return {
    title: cap(track.title),
    artist: cap(pm.artist) || cap(user.username),
    uploader: cap(user.username),
    album: cap(ctx.album) || cap(pm.album_title),
    albumArtist: cap(ctx.albumArtist),
    track: Number.isInteger(ctx.track) ? ctx.track : 0,
    trackTotal: Number.isInteger(ctx.trackTotal) ? ctx.trackTotal : 0,
    year: cap(track.release_date || track.display_date || track.created_at, 4),
    genre: cap(track.genre, 100),
    url: typeof track.permalink_url === "string" ? track.permalink_url.split(/[?#]/)[0] : "",
    id: track.id != null ? String(track.id).slice(0, 20) : "",
    artwork: cap(track.artwork_url, 600) || cap(user.avatar_url, 600),
  };
}

function createDownloader({ fetchImpl = (...a) => globalThis.fetch(...a), maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS } = {}) {
  let clientId = null;

  async function get(url, expect = "json") {
    if (!allowedHost(url)) throw new Error("request to a host that is not allowed: " + (parse(url) ? parse(url).hostname : "invalid URL"));
    let res;
    try {
      res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "*/*" }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new Error(err && err.name === "TimeoutError" ? "SoundCloud took too long to answer" : "Could not reach SoundCloud (are you offline?)");
    }
    if (res.url && !allowedHost(res.url)) throw new Error("redirect to a host that is not allowed: " + (parse(res.url) ? parse(res.url).hostname : "invalid URL"));
    if (!res.ok) { const e = new Error("SoundCloud answered HTTP " + res.status); e.status = res.status; throw e; }
    return res;
  }

  async function findClientId() {
    const home = await (await get("https://soundcloud.com/")).text();
    const scripts = [...home.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
    for (const s of scripts.slice(0, 8)) {
      try {
        const js = await (await get(s)).text();
        const m = /client_id\s*[:=]\s*"([A-Za-z0-9]{32})"/.exec(js);
        if (m) return m[1];
      } catch (_) { /* try the next bundle */ }
    }
    throw new Error("could not obtain a SoundCloud API key");
  }

  async function withKey(fn) {
    if (!clientId) clientId = await findClientId();
    try { return await fn(clientId); } catch (err) {
      if (err.status === 401 || err.status === 403) { clientId = await findClientId(); return fn(clientId); }
      throw err;
    }
  }

  async function readBody(res, onChunk) {
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; await onChunk(Buffer.from(value)); }
    } else {
      await onChunk(Buffer.from(await res.arrayBuffer()));
    }
  }

  /** GET an api-v2 path (e.g. /users/42/tracks?limit=10) with the shared client-id retry. JSON only. */
  async function apiGet(p) {
    return withKey(async (id) => (await get(`https://api-v2.soundcloud.com${p}${p.includes("?") ? "&" : "?"}client_id=${id}`)).json());
  }

  /** Resolve a soundcloud.com URL to its api-v2 object, with human errors for the usual failures. */
  async function resolve(inputUrl) {
    const url = typeof inputUrl === "string" ? normaliseSoundCloudUrl(inputUrl) : null;
    if (!url) throw permanent("Enter a SoundCloud track URL (https://soundcloud.com/...)", "BAD_URL");
    try {
      return await apiGet(`/resolve?url=${encodeURIComponent(url)}`);
    } catch (err) {
      if (err.status === 404) throw permanent("SoundCloud can't find that link: it was deleted, made private, or mistyped.", "NOT_FOUND");
      throw err;
    }
  }

  /** Cover art (500x500) from SoundCloud's CDN; null on any problem (tags are best effort). */
  async function fetchArtwork(url) {
    if (typeof url !== "string" || !allowedHost(url)) return null;
    const big = url.replace(/-(large|t\d+x\d+|crop)\.(jpg|jpeg|png)$/i, "-t500x500.$2");
    for (const u of big === url ? [url] : [big, url]) {
      try {
        const chunks = [];
        let n = 0;
        await readBody(await get(u), (b) => { n += b.length; if (n > MAX_ART) throw new Error("artwork too large"); chunks.push(b); });
        const data = Buffer.concat(chunks);
        if (pictureMime(data)) return data;
      } catch (_) { /* try the smaller size, then give up */ }
    }
    return null;
  }

  /**
   * A set (playlist/album) as track URLs in order, each marked whether SoundCloud only previews it.
   * -> { title, artist, url, total, tracks: [{ url, title, index, preview }] }
   */
  async function listSet(inputUrl) {
    const set = await resolve(inputUrl);
    if (!set || set.kind !== "playlist" || !Array.isArray(set.tracks)) throw permanent("That link is not a SoundCloud set or album", "NOT_SET");
    const ids = set.tracks.slice(0, MAX_SET).map((t) => t && t.id).filter((id) => Number.isInteger(id));
    // api-v2 inlines only the first few tracks in full; the rest are { id } stubs fetched 50 at a time
    const full = new Map(set.tracks.filter((t) => t && typeof t.permalink_url === "string").map((t) => [t.id, t]));
    const missing = ids.filter((id) => !full.has(id));
    for (let i = 0; i < missing.length; i += 50) {
      const batch = await apiGet(`/tracks?ids=${missing.slice(i, i + 50).join(",")}`);
      for (const t of Array.isArray(batch) ? batch : []) if (t && t.id != null) full.set(t.id, t);
    }
    const user = set.user && typeof set.user === "object" ? set.user : {};
    const tracks = [];
    ids.forEach((id, i) => {
      const t = full.get(id);
      if (!t || typeof t.permalink_url !== "string") return;
      tracks.push({ url: t.permalink_url.split(/[?#]/)[0], title: String(t.title || "").slice(0, 300), index: i + 1, preview: !!refusal(t) });
    });
    return { title: String(set.title || "").slice(0, 300), artist: String(user.username || "").slice(0, 300), url: String(set.permalink_url || inputUrl), total: ids.length, tracks };
  }

  /**
   * Resolve `inputUrl`, write the audio into `dir`, then tag it (title, artist, album/set, track no., year, genre,
   * cover, SoundCloud URL). opts: { template, subdirs: [folder...], album, albumArtist, track, trackTotal, tag }.
   * Returns { target, title, quality, tagged }.
   */
  async function download(inputUrl, dir, onProgress = () => {}, opts = {}) {
    const track = await resolve(inputUrl);
    if (!track || typeof track !== "object") throw permanent("That link is not a downloadable track", "NOT_TRACK");
    if (track.kind === "playlist") throw permanent("That link is a set: use Download set, which queues every track", "IS_SET");
    if (!track.media) throw permanent("That link is not a downloadable track", "NOT_TRACK");
    const no = refusal(track);
    if (no) throw no;
    const choice = pickTranscoding(track.media.transcodings);
    if (!choice) throw permanent("SoundCloud offers no downloadable audio format for this track", "NO_FORMAT");
    const meta = metaFromTrack(track, opts);
    const title = meta.title || "audio";
    onProgress({ stage: "resolved", title, quality: choice.label });
    const auth = track.track_authorization ? "&track_authorization=" + encodeURIComponent(track.track_authorization) : "";
    const direct = await withKey(async (id) => (await get(`${choice.url}${choice.url.includes("?") ? "&" : "?"}client_id=${id}${auth}`)).json());
    if (!direct || typeof direct.url !== "string") throw new Error("SoundCloud did not return a stream URL");
    if (/\/preview\//.test(direct.url)) throw refusal({ ...track, policy: "SNIP" }); // belt and braces

    const segs = renderTemplate(opts.template || DEFAULT_TEMPLATE, meta);
    const folder = ensureSubdirs(dir, [...(Array.isArray(opts.subdirs) ? opts.subdirs : []), ...segs.slice(0, -1)]);
    const { fd, target } = openNewFile(folder, segs[segs.length - 1] + choice.ext);
    let written = 0;
    try {
      const write = async (buf) => {
        written += buf.length;
        if (written > maxBytes) throw new Error("download is too large (over " + Math.round(maxBytes / 1048576) + " MB)");
        let off = 0;
        while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
      };
      if (choice.protocol === "progressive") {
        await readBody(await get(direct.url), write);
      } else {
        const playlist = parseM3u8(await (await get(direct.url)).text(), direct.url);
        if (!playlist.segments.length) throw new Error("empty stream playlist");
        if (playlist.init) await readBody(await get(playlist.init), write);
        // up to SEGMENT_PARALLEL segments in flight (SoundCloud's CDN answers each one slowly), written in order
        const fetchSeg = async (u) => { const parts = []; await readBody(await get(u), (b) => { parts.push(b); }); return Buffer.concat(parts); };
        const inflight = [];
        let i = 0, next = 0;
        while (i < playlist.segments.length) {
          while (next < playlist.segments.length && inflight.length < SEGMENT_PARALLEL) {
            const p = fetchSeg(playlist.segments[next++]);
            p.catch(() => {}); // awaited below in order; avoid an unhandled rejection while it waits its turn
            inflight.push(p);
          }
          await write(await inflight.shift());
          onProgress({ stage: "segment", done: ++i, total: playlist.segments.length });
        }
      }
      if (written === 0) throw new Error("SoundCloud sent an empty file");
    } catch (err) {
      try { fs.closeSync(fd); } catch (_) { /* already closed */ }
      try { fs.unlinkSync(target); } catch (_) { /* we created it; best effort */ }
      throw err;
    }
    fs.closeSync(fd);
    let tagged = false;
    if (opts.tag !== false) {
      onProgress({ stage: "tagging" });
      const picture = await fetchArtwork(meta.artwork);
      tagged = tagFile(fs, target, { ...meta, picture: picture ? { data: picture } : null }).ok;
    }
    return { target, title, quality: choice.label, tagged };
  }

  /** Tag a file another helper (yt-dlp without ffmpeg) wrote, from the track's SoundCloud metadata. Best effort. */
  async function tagExisting(file, inputUrl, ctx = {}) {
    try {
      const track = await resolve(inputUrl);
      if (!track || !track.media) return { ok: false, reason: "not a track" };
      const meta = metaFromTrack(track, ctx);
      const picture = await fetchArtwork(meta.artwork);
      return tagFile(fs, file, { ...meta, picture: picture ? { data: picture } : null });
    } catch (err) { return { ok: false, reason: String((err && err.message) || err).slice(0, 200) }; }
  }

  return { download, apiGet, resolve, listSet, tagExisting };
}

module.exports = { allowedHost, pickTranscoding, parseM3u8, createDownloader, refusal, isPreviewTranscoding, metaFromTrack };
