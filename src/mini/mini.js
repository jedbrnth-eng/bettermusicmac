// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
const $ = (id) => document.getElementById(id);
const PLAY = "M8 5v14l11-7z";
const PAUSE = "M6 5h4v14H6zm8 0h4v14h-4z";

for (const [id, cmd] of [["prev", "prev"], ["play", "playpause"], ["next", "next"], ["show", "show"], ["close", "close"]]) {
  $(id).addEventListener("click", () => window.tunelyMini.cmd(cmd));
}

// Real cover on top of the placeholder; if it is missing or fails to load (offline), the placeholder stays.
let coverSrc = "";
$("coverimg").addEventListener("load", () => $("cover").classList.add("loaded"));
$("coverimg").addEventListener("error", () => $("cover").classList.remove("loaded"));
$("backdropimg").addEventListener("load", () => $("backdrop").classList.add("loaded"));
$("backdropimg").addEventListener("error", () => $("backdrop").classList.remove("loaded"));
function setCover(url) {
  if (url === coverSrc) return;
  coverSrc = url;
  // the same picture twice: the tile, and (glass presets) the field behind the glass sheet
  for (const [box, img] of [["cover", "coverimg"], ["backdrop", "backdropimg"]]) {
    $(box).classList.remove("loaded");
    if (url) $(img).src = url; else $(img).removeAttribute("src");
  }
}

// Preset colours from the main process (core/themes.js miniTheme). Only known names and plain colour values are applied.
const COLOUR = /^(#[0-9a-f]{6}|rgba\(\d{1,3}, \d{1,3}, \d{1,3}, [\d.]{1,6}\))$/i;
const FILTER = /^(none|blur\(\d{1,3}px\) saturate\([\d.]{1,5}\) brightness\([\d.]{1,5}\))$/;
const LOOKS = ["glass", "flat", "clean", "tty"];
let themeKey = "";
function setTheme(th) {
  if (!th || typeof th !== "object" || !th.vars) return;
  const key = JSON.stringify(th);
  if (key === themeKey) return;
  themeKey = key;
  const root = document.documentElement;
  for (const [k, v] of Object.entries(th.vars)) {
    if (/^--cx-[a-z-]{1,24}$/.test(k) && COLOUR.test(String(v))) root.style.setProperty(k, v);
  }
  if (FILTER.test(String(th.filter))) root.style.setProperty("--cx-glass-filter", th.filter);
  root.dataset.scheme = th.scheme === "light" ? "light" : "dark";
  root.dataset.cover = th.adaptive === true ? "on" : "off";
  root.dataset.glass = th.glass === true ? "on" : "off";
  root.dataset.look = LOOKS.includes(th.look) ? th.look : th.glass === true ? "glass" : "flat";
}

// TTY: position as a 20-cell block meter. It is decoration for the eye (aria-hidden); the <progress> carries the value.
const CELLS = 20;
function setMeter(progress) {
  const p = Math.max(0, Math.min(1, Number(progress) || 0)), n = Math.round(p * CELLS);
  $("meterfill").textContent = "\u2588".repeat(n);
  $("meterrest").textContent = "\u2591".repeat(CELLS - n);
  $("prog").value = p;
}

window.tunelyMini.onTrack((t) => {
  const has = !!(t && t.title);
  $("card").classList.toggle("idle", !has);
  // Mix chapters: the sub-track playing inside a mix leads; the mix and the chapter number go underneath.
  const ch = has && t.chapter && (t.chapter.artist || t.chapter.title) ? t.chapter : null;
  const chLabel = ch ? (ch.artist && ch.title ? ch.artist + " - " + ch.title : ch.artist || ch.title) : "";
  $("title").textContent = has ? (ch ? chLabel : t.title) : "Nothing playing";
  $("artist").textContent = has ? (ch ? `${ch.i + 1}/${ch.n} · in ${t.title}` : t.artist || "") : "Start a track in BetterMusicMac";
  $("title").title = has ? (ch ? chLabel : t.title) : "";
  $("artist").title = has && ch ? `${t.title}${t.artist ? " — " + t.artist : ""}` : "";
  // The current lyric line (only sent while that option is on): untrusted text, set as text. It takes the artist
  // line's place while a line is showing, so the card keeps its size.
  const lyric = has && typeof t.lyric === "string" ? t.lyric.slice(0, 200).trim() : "";
  $("lyric").textContent = lyric;
  $("lyric").title = lyric;
  $("lyric").hidden = !lyric;
  $("artist").hidden = !!lyric;
  if (lyric && !ch && t.artist) $("title").textContent = t.title + " \u00b7 " + t.artist; // the artist moves up beside the title
  // sndcdn.com or a subdomain of it, nothing that merely ends in those letters (same rule as core/bus.js and the page CSP)
  setCover(t && /^https:\/\/([a-z0-9-]+\.)*sndcdn\.com\//.test(t.cover || "") ? t.cover : "");
  $("playicon").firstElementChild.setAttribute("d", t && t.playing ? PAUSE : PLAY);
  $("fill").style.width = `${Math.round((t && t.progress ? t.progress : 0) * 100)}%`;
  setMeter(t && t.progress);
  $("time").textContent = has && t.cur && t.dur ? `${t.cur} / ${t.dur}` : "";
  setTheme(t && t.theme);
});
