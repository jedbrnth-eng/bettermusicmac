// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Builds the Discord rich-presence payload from the validated now-playing snapshot. Pure.
// Discord shows "Listening to BetterMusicMac" with the track title, the artist, the cover art, a live progress bar
// and two buttons (Discord's maximum; friends can click them, you can't click your own): "Play on SoundCloud" (or
// "Play this mix" while Mix chapters names a sub-track) and "Listen along" = the same track URL with SoundCloud's
// time fragment (#t=M:SS, #t=H:MM:SS from an hour) at the position when the activity is (re)sent. That position
// lags: presence is only resent on a real change (track, pause, seek, chapter) or a slow refresh in
// src/main/discord.js, never on every tick. Nothing is shown while paused or idle: the presence is cleared, so
// Discord never says you are listening when you are not.
// Not Discord's "Ask to Join": that needs a join secret plus a session server that hands the joiner a live
// position (a Rave Party-style backend), and it only works between Discord clients running the app.
const { calcTimestamps, toSeconds, formatClock } = require("./time");
const { SNDCDN } = require("./bus");
const { sanitiseChapterInfo, chapterLabel } = require("./chapters");

const LISTENING = 2; // ActivityType.Listening
const STATUS_DETAILS = 2; // StatusDisplayType.DETAILS: the member list reads the track title
const APP_NAME = "BetterMusicMac";
const SC_TRACK = /^https:\/\/soundcloud\.com\/[\w-]+\/[\w-]+(\/[\w-]+)?$/;
// A listen-along URL: a SC_TRACK URL plus exactly "#t=M:SS" / "#t=MM:SS" / "#t=H:MM:SS".
const LISTEN_URL = /^https:\/\/soundcloud\.com\/[\w-]+\/[\w-]+(\/[\w-]+)?#t=(\d{1,2}:[0-5]\d|\d+:[0-5]\d:[0-5]\d)$/;
const LABEL_PLAY = "Play on SoundCloud";
const LABEL_MIX = "Play this mix";
const LABEL_LISTEN = "Listen along";

/** SoundCloud's time fragment for a position in seconds (rounded to whole seconds), or null.
 *  Measured in SoundCloud's web bundle (listen page setup -> dateTimeHelper.stringToTime): "#t=" accepts plain
 *  seconds, "M:SS", "H:MM:SS" and "1h2m3s"; a parsed time > 0 autoplays the track seeked there, while 0 is
 *  treated as "no fragment" (no autoplay). So 0 s is sent as 0:01: one second ahead, but the link still plays.
 *  Long mixes opening at 0:00 (live tries) are SoundCloud's player, not the format: the parsed ms is handed
 *  once to playAudible(sound, { seek }) and the fragment is stripped, then the sound wrapper seeks to
 *  Math.min(seek, player.getDuration()), and getDuration() is null until the stream is ready, so a seek that lands
 *  before ready becomes 0. "#t=5110" and "#t=1:25:10" parse to the same 5 110 000 ms and take the same path (measured
 *  in a-v2.sndcdn.com bundles, Nov 2026), so the readable clock form stays. Deep links are best effort. */
function listenAlongFragment(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return null;
  return "#t=" + formatClock(Math.max(1, Math.round(seconds)));
}

/** The track URL at the given position ("m:ss" clocks), or null if the URL isn't a track or the position isn't
 *  inside the known duration (no duration, at/after the end). */
function listenAlongUrl(url, cur, dur) {
  const plain = typeof url === "string" ? url.split(/[?#]/)[0] : "";
  if (!SC_TRACK.test(plain)) return null;
  const at = toSeconds(cur);
  const total = toSeconds(dur);
  if (!(total > 0) || at >= total) return null;
  const out = plain + listenAlongFragment(at);
  return LISTEN_URL.test(out) ? out : null;
}

// Discord rejects text fields shorter than 2 characters.
const atLeast2 = (s) => (s.length >= 2 ? s : s + "  ".slice(s.length));

/** "in <mix> by <uploader>" within Discord's 128 characters (the mix title gives way first). */
function fitState(title, artist) {
  const tail = " by " + artist.slice(0, 60);
  const room = 128 - 3 - tail.length;
  const t = title.length > room ? title.slice(0, room - 1).trimEnd() + "…" : title;
  return ("in " + t + tail).slice(0, 128);
}

/** Activity for Discord, or null when the presence should be cleared (paused, idle, no title). */
function buildActivity(track, { version, now = Date.now() } = {}) {
  if (!track || !track.playing) return null;
  const title = String(track.title || "").trim().slice(0, 128);
  if (!title) return null;
  const artist = String(track.artist || "").trim().slice(0, 120) || "SoundCloud";
  // Mix chapters: the sub-track playing inside a long mix leads ("Artist - Title"), the mix goes on the second line.
  const ch = sanitiseChapterInfo(track.chapter);
  const details = ch ? chapterLabel(ch).slice(0, 128) : title;
  const state = ch ? fitState(title, artist) : ("by " + artist).slice(0, 128);
  const activity = {
    type: LISTENING,
    name: APP_NAME,
    details: atLeast2(details),
    state: atLeast2(state),
    instance: false,
    statusDisplayType: STATUS_DETAILS,
  };
  if (typeof track.cover === "string" && SNDCDN.test(track.cover)) {
    activity.largeImageKey = track.cover;
    activity.largeImageText = APP_NAME + (version ? " v" + version : "");
  }
  const url = typeof track.url === "string" ? track.url.split(/[?#]/)[0] : "";
  if (SC_TRACK.test(url)) {
    activity.detailsUrl = url;
    activity.buttons = [{ label: ch ? LABEL_MIX : LABEL_PLAY, url }];
    const along = listenAlongUrl(url, track.cur, track.dur);
    if (along) activity.buttons.push({ label: LABEL_LISTEN, url: along });
  }
  const ts = calcTimestamps(track.cur, track.dur, now);
  if (ts) { activity.startTimestamp = ts.start; activity.endTimestamp = ts.end; }
  return activity;
}

module.exports = { buildActivity, listenAlongFragment, listenAlongUrl, APP_NAME, SC_TRACK, LISTEN_URL, LABEL_LISTEN };
