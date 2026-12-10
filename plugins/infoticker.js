// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
window.__bsc = window.__bsc || function (type, value) { try { if (window.__tunelyBus) window.__tunelyBus.send(type, value); } catch (_) { /* not on soundcloud.com, or bus unavailable */ } };
// Info ticker: reads the player bar and tells the shell what is playing (bus types in core/bus.js). It runs after a page
// change (plugins/page-watch.js: DOM mutations + the media elements' play/pause), never on a timer, and sends a field
// only when it changed. While playing, SoundCloud's clock text changes every second, and each of those updates also
// re-sends "Playing": the shell treats "playing" as live only while it keeps hearing it (app.js isPlayingNow, 4 s).
let tick = 0;

let songinfostate;
let songinfocurrentdur;
let songinfoenddur;
let songinfocursongtitle;
let songinfocursongcoverurl;
let songinfoartist;
const __tunelyTickerSent = {};

// Injected before the watcher? Queue up: it subscribes us when it loads.
(function (sub) { if (window.__tunelyPage) sub(window.__tunelyPage); else (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push(sub); })((page) => {
  page.onChange(() => {
    // No player on the page yet (logged out / nothing played): skip quietly.
    if (!document.querySelector(".playbackSoundBadge__titleLink")) return;
    try { tickOnce(); } catch (e) { /* DOM mid-update; the next change retries */ }
  });
});

function tickOnce() {
  var playbtn = document.querySelector(".playControls__elements .playControl");
  var endduration = document.querySelectorAll(
    ".playbackTimeline__duration span",
  )[1];
  var currentduration = document.querySelectorAll(
    ".playbackTimeline__timePassed span",
  )[1];
  var currentsongtitle = document.querySelector(".playbackSoundBadge__title");
  var currentsongcover = document
    .querySelector(".playControls__soundBadge .image__lightOutline span")
    .getAttribute("style")
    .split(";")[0]
    .split('"')[1]
    .replace("120x120", "500x500");
  var currentsongurl = document
    .querySelector(".playbackSoundBadge__titleLink")
    .getAttribute("href");
  var currentartist = document.querySelector(".playbackSoundBadge__lightLink");
  var currentsongliked = document.querySelector(
    ".playbackSoundBadge__actions .playbackSoundBadge__like",
  );
  currentsongliked = currentsongliked.getAttribute("title") == "Unlike";

  tick = tick + 1;
  songinfocurrentdur = currentduration.innerText;
  songinfoenddur = endduration.innerText;
  songinfocursongtitle = currentsongtitle.innerText.split("\n")[1];
  songinfocursongcoverurl = currentsongcover;
  songinfoartist = currentartist.innerText;
  songinfostate = playbtn.classList.contains("playing") ? "playing" : "paused";

  const fields = [
    ["CurSongTitle", songinfocursongtitle],
    ["CurrentDur", songinfocurrentdur],
    ["EndDur", songinfoenddur],
    ["CurSongCoverUrl", songinfocursongcoverurl],
    ["CurSongArtist", songinfoartist],
    ["CurSongLiked", currentsongliked],
    ["CurSongUrl", currentsongurl],
  ];
  let changed = false;
  const out = [];
  for (const [type, value] of fields) {
    if (__tunelyTickerSent[type] === value) continue;
    __tunelyTickerSent[type] = value;
    changed = true;
    out.push([type, value]);
  }
  const state = songinfostate === "playing" ? "Playing" : "Paused";
  if (__tunelyTickerSent.state !== state || (state === "Playing" && changed)) {
    __tunelyTickerSent.state = state;
    __bsc(state);
  }
  for (const [type, value] of out) __bsc(type, value);
}
