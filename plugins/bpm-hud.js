// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// BetterMusicMac BPM and key HUD (runs in the SoundCloud page). A small "BPM 124 · 8A" (Camelot key) in the player bar for
// the track that is playing, worked out locally from the audio itself: two AnalyserNodes on the Audio FX chain output
// (window.__tunelyAudioFx.tap(), the same tap Rave mode reads) give dB spectra; the maths is core/bpm-key.js, which the
// shell injects as window.__tunelyBpmLib. No requests, no track metadata, nothing leaves the page.
// Shows an em dash until a reading is stable (tempo: 5 agreeing estimates; key: the same key 4 checks in a row after
// >= 15 s of music). Tempo is folded into 70-180 BPM. It is the HEARD tempo/key: Player+ speed changes move it.
// Setting `bpmhud`, OFF by default (it costs some CPU). Off (window.__tunelyBpmOn !== true): no timers, no analysers,
// nothing drawn. On but paused: one 1 s status poll; the analysers are only connected while the track plays.
// Text is fixed words + numbers via textContent only.
(function () {
  "use strict";
  if (window.__tunelyBpm) {
    try { window.__tunelyBpm.setEnabled(window.__tunelyBpmOn === true); } catch (_) { /* */ }
    return;
  }
  const lib = window.__tunelyBpmLib;
  if (!lib) return; // library not injected (old shell): do nothing

  const HOST = ".playControls .playbackTimeline";
  const BADGE = ".playbackSoundBadge__titleLink";
  const NODE_CLASS = "tunely-bpm";
  const POLL_MS = 1000, SAMPLE_MS = 20;
  const ONSET_FFT = 2048, KEY_FFT = 16384, KEY_EVERY_SEC = 0.5, KEY_CHECK_SEC = 2, TEMPO_EVERY_SEC = 1;
  const SEEK_JUMP_SEC = 3;
  const fin = (v) => typeof v === "number" && Number.isFinite(v);

  let enabled = window.__tunelyBpmOn === true;
  let poll = null, sampler = null, tap = null, hud = null, curPath = null, lastPos = null;
  const tempo = lib.createTempoTracker();
  let key = lib.createKeyTracker();
  let flux = null, chroma = null, lastAudioT = -1, nextTempo = 0, lastKeyT = null, nextKeyCheck = 0, reads = 0;

  // ---- what is playing (path of the player bar's title link) ----
  function trackPath(href) {
    const m = /^(?:https?:\/\/(?:www\.|m\.)?soundcloud\.com)?(\/[^?#]*)/i.exec(String(href || ""));
    if (!m) return "";
    const segs = m[1].split("/").filter(Boolean);
    if (segs.length !== 2 || !/^[\w-]{1,64}$/.test(segs[0]) || !/^[\w.%~-]{1,200}$/.test(segs[1])) return "";
    return ("/" + segs[0] + "/" + segs[1]).toLowerCase();
  }
  function playingPath() {
    const a = document.querySelector(BADGE);
    return a ? trackPath(a.getAttribute("href")) : "";
  }
  function playerState() {
    const p = window.__tunelyPlayer;
    try { return p && typeof p.state === "function" ? p.state() : null; } catch (_) { return null; }
  }

  // ---- audio: two analysers on the Audio FX output, connected only while playing ----
  function openTap() {
    const fx = window.__tunelyAudioFx;
    let t = null;
    try { t = fx && typeof fx.tap === "function" ? fx.tap() : null; } catch (_) { t = null; }
    if (!t || !t.context || !t.node) return null;
    const c = t.context;
    try {
      const aOn = c.createAnalyser(), aKey = c.createAnalyser();
      aOn.fftSize = ONSET_FFT; aOn.smoothingTimeConstant = 0;
      aKey.fftSize = KEY_FFT; aKey.smoothingTimeConstant = 0;
      t.node.connect(aOn);
      t.node.connect(aKey);
      const sr = fin(c.sampleRate) && c.sampleRate > 0 ? c.sampleRate : 48000;
      flux = lib.createFlux({ sampleRate: sr, fftSize: ONSET_FFT });
      chroma = lib.createChroma({ sampleRate: sr, fftSize: KEY_FFT });
      if (key.result().sec === 0) key = lib.createKeyTracker({ shape: chroma.shape }); // noise shape for this rate
      const bOn = new Float32Array(ONSET_FFT / 2), bKey = new Float32Array(KEY_FFT / 2);
      return {
        context: c, node: t.node,
        onset() { aOn.getFloatFrequencyData(bOn); return bOn; },
        keyFrame() { aKey.getFloatFrequencyData(bKey); return bKey; },
        close() { for (const a of [aOn, aKey]) { try { t.node.disconnect(a); } catch (_) { /* already gone */ } } },
      };
    } catch (_) { return null; }
  }
  function closeTap() { if (tap) tap.close(); tap = null; lastAudioT = -1; lastKeyT = null; }
  /** The FX chain can be rebuilt (new context/limiter): follow it. */
  function tapCurrent() {
    const fx = window.__tunelyAudioFx;
    let t = null;
    try { t = fx && typeof fx.tap === "function" ? fx.tap() : null; } catch (_) { t = null; }
    return !!(tap && t && t.node === tap.node && t.context === tap.context);
  }

  function sample() {
    if (!tap) return;
    let t;
    try { t = tap.context.currentTime; } catch (_) { return; }
    if (!fin(t) || !(t > lastAudioT)) return; // same audio block as the last read
    lastAudioT = t;
    let v = null;
    try { v = flux.step(tap.onset()); } catch (_) { v = null; }
    if (v === null) return;
    tempo.push(t, v);
    reads++;
    if (t >= nextTempo) { nextTempo = t + TEMPO_EVERY_SEC; tempo.update(); render(); }
    if (lastKeyT === null || t - lastKeyT >= KEY_EVERY_SEC) {
      const dt = lastKeyT === null ? 0 : t - lastKeyT;
      lastKeyT = t;
      let f = null;
      try { f = chroma.frame(tap.keyFrame()); } catch (_) { f = null; }
      if (f && dt > 0) key.add(f, dt);
      if (t >= nextKeyCheck) { nextKeyCheck = t + KEY_CHECK_SEC; key.update(); render(); }
    }
  }
  function startSampler() { if (!sampler) sampler = setInterval(sample, SAMPLE_MS); }
  function stopSampler() { if (sampler) clearInterval(sampler); sampler = null; }

  // ---- HUD ----
  function ensureHud() {
    const host = document.querySelector(HOST);
    if (!host) { clearHud(); return null; }
    if (hud && host.contains(hud)) return hud;
    clearHud();
    try {
      const cs = window.getComputedStyle ? window.getComputedStyle(host) : null;
      if (cs && cs.position === "static") host.style.position = "relative";
    } catch (_) { /* */ }
    hud = document.createElement("span");
    hud.className = NODE_CLASS;
    const s = hud.style;
    // under the elapsed-time label, inside the 48 px bar (the chapters chip takes the same spot on the right)
    s.position = "absolute"; s.left = "0"; s.bottom = "3px"; s.zIndex = "3"; s.pointerEvents = "none"; s.whiteSpace = "nowrap";
    s.padding = "1px 5px"; s.borderRadius = "3px"; s.font = "600 9px/1.2 system-ui, sans-serif"; s.letterSpacing = "0.04em";
    s.fontVariantNumeric = "tabular-nums"; s.color = "rgba(255,255,255,0.92)"; s.background = "rgba(20,20,28,0.72)";
    host.appendChild(hud);
    return hud;
  }
  function clearHud() { if (hud) hud.remove(); hud = null; }
  function render() {
    const h = enabled ? ensureHud() : null;
    if (!h) return;
    const tr = tempo.result(), kr = key.result();
    const text = lib.hudText(tr.bpm, kr.camelot);
    if (h.textContent !== text) h.textContent = text;
    const title = "Estimated locally from the audio" + (tr.bpm ? ": " + tr.bpm + " BPM" : ": tempo not stable yet") +
      (kr.camelot ? ", " + kr.name + " (" + kr.camelot + ")" : ", key not stable yet");
    if (h.getAttribute("title") !== title) h.setAttribute("title", title);
  }

  // ---- 1 s status poll (only while enabled) ----
  function status() {
    if (!enabled) return;
    const path = playingPath();
    if (path !== curPath) {
      curPath = path;
      tempo.reset(); key.reset();
      if (flux) flux.reset();
      lastPos = null; lastKeyT = null; nextTempo = 0; nextKeyCheck = 0;
    }
    const st = playerState();
    const playing = !!(st && st.hasMedia && !st.paused);
    if (playing && fin(st.t)) {
      const now = Date.now(), rate = fin(Number(st.rate)) && Number(st.rate) > 0 ? Number(st.rate) : 1;
      if (lastPos && Math.abs(st.t - (lastPos.t + ((now - lastPos.at) / 1000) * rate)) > SEEK_JUMP_SEC) {
        tempo.resetWindow(); // a seek: old and new audio don't make one rhythm (the shown value stays)
        if (flux) flux.reset();
      }
      lastPos = { t: st.t, at: now };
    } else lastPos = null;
    if (playing) {
      if (tap && !tapCurrent()) closeTap();
      if (!tap) tap = openTap(); // the FX chain appears once SoundCloud first plays
      if (tap) startSampler();
    } else {
      stopSampler();
      closeTap();
    }
    render();
  }

  function setEnabled(on) {
    enabled = on === true;
    window.__tunelyBpmOn = enabled;
    if (enabled) {
      if (!poll) poll = setInterval(status, POLL_MS);
      status();
    } else {
      if (poll) clearInterval(poll);
      poll = null;
      stopSampler();
      closeTap();
      clearHud();
      tempo.reset(); key.reset();
      curPath = null; lastPos = null;
    }
    return enabled;
  }

  window.__tunelyBpm = {
    setEnabled,
    state: () => ({
      enabled, polling: !!poll, sampling: !!sampler, tap: !!tap, path: curPath, reads,
      text: hud ? hud.textContent : "", tempo: tempo.result(), key: key.result(),
    }),
  };
  setEnabled(enabled);
})();
