// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Song showcase controls (Cmd+Shift+S): previous, play/pause, next, volume down, mute and volume up at the bottom of
// the showcase. They show while the pointer moves and fade once it rests; Space, ← / →, - / + and M work while the
// showcase is open. Play and skip use app.js's tunelyMediaCommand (the media keys' path); the volume is SoundCloud's
// own (core/showcase-controls.js). Idea from BetterSoundCloud 0.9.x (MIT), Showcase.svelte @ 0d0bc32; our code.
(function () {
  "use strict";
  const sc = tunelyRequire("../core/showcase-controls");
  const root = document.getElementById("songshowcase");
  if (!root) return;

  const SVG = "http://www.w3.org/2000/svg";
  // Material Icons (Apache-2.0), the set the app's other icons come from.
  const ICONS = {
    prev: "M6 6h2v12H6zm3.5 6 8.5 6V6z",
    play: "M8 5v14l11-7z",
    pause: "M6 19h4V5H6v14zm8-14v14h4V5h-4z",
    next: "M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z",
    voldown: "M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z",
    volup: "M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
    mute: "M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z",
  };
  function setIcon(btn, name) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", ICONS[name]);
    svg.appendChild(p);
    btn.replaceChildren(svg);
  }

  const bar = document.createElement("div");
  bar.className = "sscctl";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Playback");
  const buttons = {};
  const make = (action, label, keyHint, extra) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sscbtn" + (extra ? " " + extra : "");
    b.dataset.ssc = action;
    b.setAttribute("aria-label", label);
    b.title = label + " (" + keyHint + ")";
    setIcon(b, action === "playpause" ? "play" : action);
    b.addEventListener("click", () => act(action));
    buttons[action] = b;
    return b;
  };
  const sep = document.createElement("span");
  sep.className = "sscsep";
  bar.append(
    make("prev", "Previous", "←"), make("playpause", "Play", "Space", "sscmain"), make("next", "Next", "→"),
    sep,
    make("voldown", "Volume down", "-"), make("mute", "Mute", "M"), make("volup", "Volume up", "+"));
  const level = document.createElement("div");
  level.className = "ssclevel";
  level.setAttribute("role", "status");
  level.setAttribute("aria-live", "polite");
  root.append(level, bar);

  const isOpen = () => !root.classList.contains("fadesongshowcase");
  let hideTimer = 0, levelTimer = 0, poll = 0;

  function show() {
    bar.classList.add("sscshow");
    root.classList.remove("sscidle");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(rest, sc.HIDE_MS);
  }
  function rest() {
    // stays while the pointer is on it or a button has keyboard focus
    if (bar.matches(":hover") || bar.querySelector(":focus-visible")) { hideTimer = setTimeout(rest, sc.HIDE_MS); return; }
    bar.classList.remove("sscshow");
    if (isOpen()) root.classList.add("sscidle");
  }
  function showLevel(text) {
    level.textContent = text;
    level.classList.add("sscshow");
    clearTimeout(levelTimer);
    levelTimer = setTimeout(() => level.classList.remove("sscshow"), 1400);
  }
  function syncPlay() {
    const playing = typeof isPlayingNow === "function" && isPlayingNow();
    const b = buttons.playpause;
    if (b.dataset.state === (playing ? "pause" : "play")) return;
    b.dataset.state = playing ? "pause" : "play";
    setIcon(b, playing ? "pause" : "play");
    b.setAttribute("aria-label", playing ? "Pause" : "Play");
    b.title = (playing ? "Pause" : "Play") + " (Space)";
  }
  function syncMute(v) {
    const muted = !!(v && (v.muted || v.level <= 0));
    buttons.mute.setAttribute("aria-pressed", muted ? "true" : "false");
    buttons.mute.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    buttons.mute.title = (muted ? "Unmute" : "Mute") + " (M)";
  }

  function act(action) {
    show();
    const b = buttons[action];
    if (b) { b.classList.add("sscpress"); setTimeout(() => b.classList.remove("sscpress"), 160); }
    const op = sc.mediaOp(action);
    if (op) {
      if (typeof tunelyMediaCommand === "function") tunelyMediaCommand(op);
      setTimeout(syncPlay, 350);
      return;
    }
    const code = sc.volumeScript(action);
    if (!code || typeof guestExec !== "function") return;
    guestExec("showcase volume", code).then((r) => {
      const v = sc.parseVolume(r);
      syncMute(v);
      showLevel(sc.volumeLabel(v));
    });
  }

  // Keys while the showcase is open, and only when nothing else has the keyboard: a text field anywhere, or a panel
  // opened over the showcase (Settings, the command palette) keeps its keys. Cmd/Ctrl/Alt shortcuts pass through.
  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    const t = e.target;
    if (t && t !== document.body && t !== document.documentElement && !root.contains(t)) return;
    const action = sc.keyAction(e);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    act(action);
  }, true);

  root.addEventListener("pointermove", show);
  root.addEventListener("pointerdown", show);

  // Opened or closed (app.js toggles .fadesongshowcase): take the keyboard so Space reaches us and not SoundCloud,
  // and hand it back to the SoundCloud view on close.
  let wasOpen = isOpen();
  new MutationObserver(() => {
    if (isOpen() === wasOpen) return; // our own classes (sscidle) change too
    wasOpen = isOpen();
    clearInterval(poll);
    if (wasOpen) {
      syncPlay();
      poll = setInterval(syncPlay, 500);
      guestExec("showcase volume", sc.volumeScript("read")).then((r) => syncMute(sc.parseVolume(r)));
      // focus once the sheet is visible (a hidden element can't take focus), unless a text field already has it
      const take = () => { if (isOpen() && !sc.isTextTarget(document.activeElement)) { try { root.focus({ preventScroll: true }); } catch (_) { /* gone */ } } };
      take();
      setTimeout(take, 60);
      show();
    } else {
      clearTimeout(hideTimer);
      bar.classList.remove("sscshow");
      root.classList.remove("sscidle");
      const a = document.activeElement;
      if ((!a || a === document.body || root.contains(a)) && typeof webview !== "undefined") { try { webview.focus(); } catch (_) { /* view gone */ } }
    }
  }).observe(root, { attributes: true, attributeFilter: ["class"] });

  // Reduce Motion: no fades (the CSS drops the transitions); the controls still show and hide.
  window.tunelyShowcaseControls = { act, bar, reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches };
})();
