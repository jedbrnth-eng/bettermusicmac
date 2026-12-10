// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Player+ in the shell: resume long tracks, seek / speed / pitch, A-B loop, like, copy link, track-change
// notifications. Decisions come from core/player-plus.js; the SoundCloud page pushes its state over the bus
// ("PlayerState", validated by sanitizeState; onState below) and executes plain JSON commands.
// Triggered by the app menu / Dock (appReqPlayer), and by the in-page Player+ panel (bus action "PlayerPlus").
const tunelyPP = tunelyRequire("../core/player-plus");

const playerPlus = (() => {
  const RESUME_KEY = "tunely.resume";
  let resume = tunelyPP.reviveResume(localStorage.getItem(RESUME_KEY));
  let dirty = false;
  let lastKey = "";        // track key of the previous pushed state
  let pending = "";        // track key whose resume decision is still open
  let notifiedKey = "";
  let last = null;         // last validated state
  let lastAt = 0;          // Date.now() when `last` arrived from the page (the lyrics clock runs on from it)
  const arrivedAt = new WeakMap();
  let loop = { a: null, b: null };
  const STATE_GAP_MS = 250;     // at most 4 pushed states a second are judged (onState)
  const NOTIFY_GAP_MS = 4000;   // at most one track-change notification per 4 s
  let lastTakenAt = -Infinity, held = null, heldTimer = null, lastNotifyAt = -Infinity;

  function saveResume() {
    if (!dirty) return;
    dirty = false;
    try { localStorage.setItem(RESUME_KEY, JSON.stringify(resume)); } catch (_) { /* quota: keep in memory */ }
  }

  async function state() {
    const raw = await guestExec("player+ state", "window.__tunelyPlayer ? window.__tunelyPlayer.state() : null");
    return tunelyPP.sanitizeState(raw);
  }
  function exec(cmd) {
    return guestExec("player+ exec", "window.__tunelyPlayer ? window.__tunelyPlayer.exec(" + JSON.stringify(cmd) + ") : false");
  }
  const toast = (text, action) => exec({ op: "toast", text, action });

  function wantedRate() { return tunelyPP.clampRate(parseFloat(settings.pprate)); }
  function pushConfig(toFx) { return exec({ op: "config", rate: wantedRate(), pitch: settings.pppitch !== false, toFx: !!toFx }); }

  async function setRate(r) {
    r = tunelyPP.clampRate(r);
    changeSettings("pprate", String(r));
    await pushConfig(true);
    toast("Speed " + r + "\u00D7");
  }

  async function command(cmd) {
    if (!tunelyPP.isCommand(cmd)) return;
    switch (cmd) {
      case "play-pause": return exec({ op: "click", what: "play" });
      case "next": return exec({ op: "click", what: "next" });
      case "previous": return exec({ op: "click", what: "prev" });
      case "like": {
        const ok = await exec({ op: "click", what: "like" });
        if (!ok) toast("Nothing to like yet");
        return;
      }
      case "panel": return exec({ op: "panel" });
      case "copy-link": {
        const st = await state();
        const url = (st && st.url) || tunelyPP.trackKey(cursonginfo.songurl || "");
        if (!url) { toast("Nothing playing"); return; }
        tunelyApi.copyText(url);
        toast("Track link copied");
        return;
      }
      case "speed-up": case "speed-down": {
        const st = await state();
        return setRate(tunelyPP.nextSpeed(st ? st.rate : wantedRate(), cmd === "speed-up" ? 1 : -1));
      }
      case "speed-reset": return setRate(1);
      case "pitch-toggle": {
        changeSettings("pppitch", settings.pppitch === false);
        await pushConfig(false);
        toast(settings.pppitch ? "Keep pitch: on" : "Keep pitch: off (speed changes pitch, like a turntable)");
        return;
      }
    }
    const st = await state();
    if (!st || !st.hasMedia) { toast("Nothing playing"); return; }
    switch (cmd) {
      case "seek-back": case "seek-forward": {
        const t = tunelyPP.seekTarget(st.t, cmd === "seek-back" ? -tunelyPP.SEEK_STEP : tunelyPP.SEEK_STEP, st.d);
        if (t != null) await exec({ op: "seek", t });
        return;
      }
      case "restart": {
        if (tunelyPP.forget(resume, st.url)) { dirty = true; saveResume(); }
        pending = "";
        await exec({ op: "seek", t: 0 });
        return;
      }
      case "loop-a": case "loop-b": {
        loop = tunelyPP.setLoopPoint(loop, cmd === "loop-a" ? "a" : "b", st.t, st.d);
        await exec({ op: "loop", a: loop.a, b: loop.b });
        toast(tunelyPP.loopLabel(loop));
        return;
      }
      case "loop-clear": {
        loop = { a: null, b: null };
        await exec({ op: "loop", a: null, b: null });
        toast("Loop cleared");
        return;
      }
    }
  }

  // The page pushes its state over the bus (plugins/player-plus.js -> "PlayerState" -> app.js): on play / pause / seek /
  // speed, on a new track, and about once a second while playing. Nothing arrives while paused, so nothing runs.
  async function handle(st) {
    last = st;
    lastAt = arrivedAt.get(st) || Date.now();
    const key = st.url;
    if (key !== lastKey) {
      // new track: open its resume decision, drop a loop that belonged to the previous one
      lastKey = key;
      pending = key;
      if (loop.a != null || loop.b != null) { loop = { a: null, b: null }; exec({ op: "loop", a: null, b: null }); }
    }
    if (!st.hasMedia || !tunelyPP.sampleConsistent(st)) return;
    // Audio FX's own speed slider changed the speed: remember it as the wanted speed
    if (st.fx && !st.paused && Math.abs(st.rate - wantedRate()) > 0.01) changeSettings("pprate", String(st.rate));
    if (pending === key) {
      if (st.paused && st.t < 1) return; // not started yet
      const at = settings.resumelong !== false ? tunelyPP.resumePoint(resume, key, st.d, st.t) : null;
      pending = "";
      if (at != null) {
        await exec({ op: "seek", t: at });
        toast("Resumed at " + tunelyPP.clock(at), { label: "Start over", cmd: "restart" });
        return;
      }
    }
    if (settings.resumelong !== false && tunelyPP.recordPosition(resume, key, st.t, st.d, Date.now())) dirty = true;
    if (settings.trackchangenotify === true) {
      const n = tunelyPP.trackNotification(notifiedKey, st);
      // at most one OS notification per NOTIFY_GAP_MS: a fast skip (or a page script spamming "new tracks") is not a
      // notification each; the track still playing once the gap passed is announced by its next state
      if (n && Date.now() - lastNotifyAt >= NOTIFY_GAP_MS) {
        notifiedKey = n.key;
        lastNotifyAt = Date.now();
        try { new Notification(n.title, { body: n.body, silent: true }); } catch (_) { /* notifications unavailable */ }
      }
    }
  }
  // one state at a time, in arrival order (a resume seek must finish before the next state is judged)
  let queue = Promise.resolve();
  const failed = new Set();
  function take(st) {
    lastTakenAt = Date.now();
    queue = queue.then(() => handle(st)).catch((e) => {
      const kind = String((e && e.message) || e).slice(0, 80);
      if (!failed.has(kind)) { failed.add(kind); console.warn("[player+] state handling failed: " + kind); }
    });
  }
  // The page pushes about once a second, but any script in the soundcloud.com frame can push at the guest preload's
  // data budget (60/s). Judge at most one state per STATE_GAP_MS; the newest state of a burst is held and judged when
  // the gap ends, so a burst is never dropped whole and the last word (e.g. "paused") always lands.
  function onState(raw) {
    const st = tunelyPP.sanitizeState(raw);
    if (!st) return;
    arrivedAt.set(st, Date.now()); // a held state still counts from when it came in
    const wait = STATE_GAP_MS - (Date.now() - lastTakenAt);
    if (wait <= 0 && !heldTimer) { take(st); return; }
    held = st;
    if (!heldTimer) heldTimer = setTimeout(() => { heldTimer = null; const s = held; held = null; if (s) take(s); }, Math.max(0, wait));
  }

  setInterval(saveResume, 10000);
  window.addEventListener("beforeunload", () => { dirty = true; saveResume(); });

  // the page reloaded / navigated: tell the fresh plugin what we want
  function onInjected() { loop = { a: null, b: null }; pushConfig(false); }

  return { command, onInjected, onState, saveResume, get last() { return last; }, get lastAt() { return lastAt; }, get resume() { return resume; } };
})();

tunelyApi.on("appReqPlayer", (cmd) => { playerPlus.command(cmd); });
