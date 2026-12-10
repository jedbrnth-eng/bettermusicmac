// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// Message bus from the SoundCloud view to the local shell. Every message is a (type, value) pair sent by the
// guest preload with ipcRenderer.sendToHost (top frame, soundcloud.com only). The shell treats the page as
// UNTRUSTED: types are an allow-list, values are shape-checked here, and no type can quit, relaunch or
// run anything. Pure; shared by the shell (via the require shim) and the tests.

const CLOCK = /^\d{1,2}(:\d{2}){1,2}$/;
// SoundCloud's right-hand clock shows the time LEFT ("-3:21") once the listener clicks it, and keeps that choice.
const LEFT = /^[-\u2212](\d{1,2}(?::\d{2}){1,2})$/;
const SNDCDN = /^https:\/\/([a-z0-9-]+\.)+sndcdn\.com\/[^\s"'<>\\]{0,500}$/i;
const SC_PATH = /^[\w.~%\-\/]{0,300}$/;

const text = (v, n = 300) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, n);

/** Messages that stand for something the user just clicked in the page (the guest preload also
 *  requires transient user activation for these). */
const ACTIONS = new Set([
  "UISettingMaximizeApp", "UISettingMinimizeApp", "UISettingCloseApp", "UISettingShowRequest",
  "UIActivateLyricShowCase", "UIActivateShowCase", "UISettingPreviousFrame", "UISettingNextFrame",
  "PlayerPlus", // Player+ panel button: value is a command name; the shell checks core/player-plus.js COMMANDS
  "RaveMode", // Rave mode chip in the player bar: value "toggle"; the overlay's "Pop out" button: value "popout"
  "RaveLive", // "Open in RAVE LIVE" button inside Rave mode: value "open"
]);
const DATA = new Set([
  "Playing", "Paused", "CurrentDur", "EndDur", "CurSongTitle", "CurSongArtist", "CurSongLiked",
  "CurSongCoverUrl", "CurSongUrl", "MouseClicked", "DlAdd",
  "CurChapter", // Mix chapters: the playing sub-track as JSON { i, n, start, artist, title }, or "" for none
  "PlayerState", // Player+: plugins/player-plus.js pushes its state as JSON on play/pause/seek and ~1/s while playing
]);

/** -> { kind:"data", field, value } | { kind:"action", name, arg } | { kind:"ui", name } | null */
function parseBusMessage(type, value) {
  if (typeof type !== "string") return null;
  if (ACTIONS.has(type)) {
    if (type === "UISettingShowRequest") {
      const arg = String(value);
      return arg === "1" || arg === "2" ? { kind: "action", name: type, arg } : null;
    }
    if (type === "PlayerPlus") {
      const arg = String(value);
      return /^[a-z]+(?:-[a-z]+){0,2}$/.test(arg) && arg.length <= 24 ? { kind: "action", name: type, arg } : null;
    }
    if (type === "RaveMode") {
      const v = String(value);
      return v === "toggle" ? { kind: "action", name: type } : v === "popout" ? { kind: "action", name: type, arg: "popout" } : null;
    }
    if (type === "RaveLive") return String(value) === "open" ? { kind: "action", name: type } : null;
    return { kind: "action", name: type };
  }
  if (!DATA.has(type)) return null;
  switch (type) {
    case "MouseClicked": return { kind: "ui", name: type };
    case "Playing": return { kind: "data", field: "songstate", value: "playing" };
    case "Paused": return { kind: "data", field: "songstate", value: "paused" };
    case "CurrentDur": return CLOCK.test(String(value)) ? { kind: "data", field: "songcurrentdur", value: String(value) } : null;
    case "EndDur": {
      // the length ("3:21"), or the time left ("-3:21"): the shell works the length out from it (core/time.js trackLength)
      const v = String(value);
      if (CLOCK.test(v)) return { kind: "data", field: "songduration", value: v };
      const left = LEFT.exec(v);
      return left ? { kind: "data", field: "songremaining", value: left[1] } : null;
    }
    case "CurSongTitle": return { kind: "data", field: "songtitle", value: text(value) };
    case "CurSongArtist": return { kind: "data", field: "songartist", value: text(value) };
    case "CurSongLiked": return { kind: "data", field: "songliked", value: String(value) === "true" };
    case "CurSongCoverUrl": {
      const v = String(value);
      return { kind: "data", field: "songcover", value: SNDCDN.test(v) ? v.replace("t50x50", "t500x500") : "" };
    }
    case "CurSongUrl": {
      const v = String(value).replace(/^\/+/, "");
      return { kind: "data", field: "songurl", value: SC_PATH.test(v) ? ("https://soundcloud.com/" + v).replace("t50x50", "t500x500") : "" };
    }
    case "CurChapter": {
      // Shape + size only here; the shell re-cleans the text with core/chapters.js sanitiseChapterInfo.
      const v = String(value == null ? "" : value);
      if (!v) return { kind: "data", field: "songchapter", value: null };
      if (v.length > 600) return null;
      let o;
      try { o = JSON.parse(v); } catch (_) { return null; }
      if (!o || typeof o !== "object" || Array.isArray(o)) return null;
      const { i, n, start } = o;
      if (!Number.isSafeInteger(i) || !Number.isSafeInteger(n) || i < 0 || i >= n || n > 500) return null;
      if (typeof start !== "number" || !Number.isFinite(start) || start < 0 || start > 48 * 3600) return null;
      if ((o.artist != null && typeof o.artist !== "string") || (o.title != null && typeof o.title !== "string")) return null;
      return { kind: "data", field: "songchapter", value: { i, n, start, artist: text(o.artist, 120), title: text(o.title, 200) } };
    }
    case "PlayerState": {
      // One plain JSON object; the shell Player+ cleans every field with core/player-plus.js sanitizeState.
      const v = String(value == null ? "" : value);
      if (!v || v.length > 600) return null;
      let o;
      try { o = JSON.parse(v); } catch (_) { return null; }
      if (!o || typeof o !== "object" || Array.isArray(o)) return null;
      return { kind: "data", field: "playerstate", value: o };
    }
    case "DlAdd": {
      // A plugin asking to queue the page/row URL. Shape-checked here, classified strictly in main.
      const v = String(value).slice(0, 600);
      return /^https:\/\/soundcloud\.com\/[\w.~%\-/]{1,300}$/.test(v) ? { kind: "data", field: "dladd", value: v } : null;
    }
  }
  return null;
}

module.exports = { parseBusMessage, ACTIONS, DATA, SNDCDN };
})();
