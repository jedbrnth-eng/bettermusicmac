// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Song showcase controls (Cmd+Shift+S): which key does what, and the fixed scripts that change SoundCloud's own
// volume. Pure, shared by the shell (app/lib/js/showcase-controls.js, through tunelyRequire) and the tests.
// Idea from BetterSoundCloud 0.9.x (MIT, Copyright (c) 2023 Alireza Karimi Jafari): its showcase controls,
// src/renderer/showcase/Showcase.svelte at commit 0d0bc32 (PR #131 by Jeter361). Our code: play and skip use the
// media-key path the tray and Playback menu use; the volume is SoundCloud's own (its Shift+arrow keys and its mute
// button), because BetterMusicMac has no volume of its own.

/** Play, pause and skip go to app.js's tunelyMediaCommand(op), the path the media keys, tray and Playback menu use. */
const MEDIA_OPS = Object.freeze({ playpause: "play", next: "next", prev: "prev" });
function mediaOp(action) { return Object.prototype.hasOwnProperty.call(MEDIA_OPS, action) ? MEDIA_OPS[action] : null; }

/** A text field, where typed keys belong to the field. Buttons, sliders and checkboxes are not. */
function isTextTarget(t) {
  if (!t || typeof t !== "object") return false;
  if (t.isContentEditable) return true;
  const tag = String(t.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  return !/^(button|checkbox|radio|range|color|file|image|reset|submit)$/i.test(String(t.type || ""));
}

/** The action for a keydown while the showcase is open, or null to leave the key alone. */
function keyAction(e) {
  if (!e || typeof e.key !== "string") return null;
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return null; // menu shortcuts and IME input pass through
  if (isTextTarget(e.target)) return null;
  const k = e.key;
  let a = null;
  if (k === " " || k === "Spacebar") a = "playpause";
  else if (k === "ArrowLeft" && !e.shiftKey) a = "prev";
  else if (k === "ArrowRight" && !e.shiftKey) a = "next";
  else if (k === "-" || k === "_") a = "voldown";
  else if (k === "+" || k === "=") a = "volup";
  else if (k === "m" || k === "M") a = "mute";
  if (!a) return null;
  if (e.repeat && a !== "volup" && a !== "voldown") return null; // a held key changes the volume, never toggles or skips
  return a;
}

// The page's answer: SoundCloud's volume slider level (0..1, aria-valuenow) and whether it is muted.
const READ = "var v=document.querySelector(\".playControls__volume .volume\"),s=document.querySelector(\".playControls__volume .volume__sliderWrapper\");" +
  "if(!v||!s)return null;return {level:Number(s.getAttribute(\"aria-valuenow\")),muted:v.classList.contains(\"muted\")};";
// SoundCloud's own volume keys (its slider says "Use shift and the arrow up and down keys"), as the page hears them.
const shiftKey = (key, code) => "if(!document.querySelector(\".playControls__volume .volume\"))return null;" +
  `document.body.dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},code:${JSON.stringify(key)},keyCode:${code},which:${code},shiftKey:true,bubbles:true,cancelable:true}));`;
const VOLUME_SCRIPTS = Object.freeze({
  volup: `(function(){${shiftKey("ArrowUp", 38)}${READ}})()`,
  voldown: `(function(){${shiftKey("ArrowDown", 40)}${READ}})()`,
  mute: `(function(){var b=document.querySelector(".playControls__volume .volume__button");if(!b)return null;b.click();${READ}})()`,
  read: `(function(){${READ}})()`,
});
function volumeScript(action) { return Object.prototype.hasOwnProperty.call(VOLUME_SCRIPTS, action) ? VOLUME_SCRIPTS[action] : null; }

/** Re-check the page's answer (untrusted): a level clamped to 0..1 and a boolean, or null. */
function parseVolume(v) {
  if (!v || typeof v !== "object" || typeof v.level !== "number" || !Number.isFinite(v.level)) return null;
  return { level: Math.min(1, Math.max(0, v.level)), muted: !!v.muted };
}
function volumeLabel(v) {
  if (!v) return "Volume isn't available until something plays";
  if (v.muted || v.level <= 0) return "Muted";
  return "Volume " + Math.round(v.level * 100) + "%";
}

/** How long the controls stay after the pointer stops moving. */
const HIDE_MS = 2500;

module.exports = { MEDIA_OPS, mediaOp, isTextTarget, keyAction, volumeScript, parseVolume, volumeLabel, HIDE_MS };
