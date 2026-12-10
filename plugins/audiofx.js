// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Injected into the SoundCloud page (guest). Tier 2 audio: a 10-band EQ, a make-up/normalise gain and
// podcast playback speed, applied with Web Audio on top of SoundCloud's own (detached) media elements, behind a limiter.
// The band table, presets and clamps come from core/audiofx.js — startup.js injects window.__tunelyFxSpec
// as plain data before this file loads, so the numbers live in exactly one place.
// Nothing here touches the network, and settings live in the page's own localStorage.
(function () {
  const SPEC = window.__tunelyFxSpec;
  const KEY = "tunely.fx";
  const CHIP_ID = "tunely-fx-chip";
  const POP_ID = "tunely-fx-pop";
  if (!SPEC || !Array.isArray(SPEC.BANDS) || !SPEC.PRESETS) return; // no spec, no inventing frequencies

  const BANDS = SPEC.BANDS, PRESETS = SPEC.PRESETS, MAX_DB = SPEC.MAX_DB;
  const MAX_MAKEUP = SPEC.MAX_MAKEUP, RATE = SPEC.RATE, TARGET_PEAK = SPEC.TARGET_PEAK;
  if (document.getElementById(CHIP_ID)) return; // injected twice into one page context

  const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

  function sanitize(s) {
    const src = s && typeof s === "object" ? s : {};
    const id = PRESETS[src.preset] ? src.preset : "flat";
    const base = PRESETS[id];
    return {
      preset: id,
      gains: (Array.isArray(src.gains) && src.gains.length === BANDS.length ? src.gains : base.gains)
        .map((g) => clamp(g, -MAX_DB, MAX_DB, 0)),
      makeupDb: clamp(src.makeupDb == null ? base.makeupDb : src.makeupDb, 0, MAX_MAKEUP, 0),
      rate: clamp(src.rate, RATE[0], RATE[1], 1),
      normalise: src.normalise === true,
    };
  }

  let settings = sanitize(readSaved());
  // audioEl: the element that is (or last was) playing. ctx/filters/makeup/limiter/meter form ONE shared chain;
  // every element we have ever wrapped stays connected to its input, so whichever one SoundCloud plays is heard
  // through the EQ (a paused element contributes silence).
  let audioEl = null, ctx = null, filters = [], fade = null, makeup = null, limiter = null, meter = null, bins = null;
  let normalGain = 0, headroomDb = Infinity, attached = false;
  let apMix = 0, apTilt = null; // Afterparty warm tilt (see apStep below)
  const sources = new WeakMap(); // element -> its one-and-only MediaElementSourceNode
  const recentPeaks = [];        // { at, peak }: pre-makeup peaks over the last HOLD_MS (peak hold)
  // The tick runs on the playing element's own timeupdate events (~every 250 ms, plugins/page-watch.js), never while
  // nothing plays; TICK_MS is the shortest gap between two ticks.
  const TICK_MS = 200, HOLD_MS = 3000;

  function readSaved() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (_) { return null; } }
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (_) { /* storage full: FX still applies */ } }

  // ---- Web Audio chain -------------------------------------------------------------------------
  //   source(s) -> 10 x biquad -> [meter: pre-makeup AnalyserNode]
  //                            \-> Smooth Mix fade gain -> makeup gain -> limiter (DynamicsCompressor) -> destination
  // The meter sits BEFORE the make-up gain: measuring after it would read our own boost back and settle at
  // roughly half the needed gain.
  // `inCtx`: build the chain inside the page's own AudioContext (SoundCloud's player graph), so its nodes can feed it.
  function buildChain(inCtx) {
    if (ctx) return !inCtx || inCtx === ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!inCtx && !AC) return false;
    ctx = inCtx || new AC();
    filters = BANDS.map((freq, i) => {
      const f = ctx.createBiquadFilter();
      f.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking";
      f.frequency.value = freq;
      f.Q.value = 0.9;
      f.gain.value = 0;
      return f;
    });
    for (let i = 1; i < filters.length; i++) filters[i - 1].connect(filters[i]);
    const last = filters[filters.length - 1];
    meter = ctx.createAnalyser();
    meter.fftSize = 8192; // ~170 ms window, read every tick (~250 ms): transients between reads are the limiter's job
    bins = new Float32Array(meter.fftSize);
    last.connect(meter);
    // Smooth Mix fade (core/smooth-mix.js): unity gain between the EQ and the make-up gain. AFTER the meter, so
    // fades never read back into normalisation; never written while Smooth Mix is off (a fresh GainNode is 1).
    fade = ctx.createGain();
    last.connect(fade);
    makeup = ctx.createGain();
    fade.connect(makeup);
    // Brickwall-ish limiter: whatever the EQ/boost does, the output is held just under 0 dBFS.
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.1;
    makeup.connect(limiter);
    nativeConnect.call(limiter, ctx.destination); // the one connection to the speakers that must NOT be re-routed
    return true;
  }

  // ---- SoundCloud's own Web Audio graph ---------------------------------------------------------
  // SoundCloud's player (fade on pause/seek) already wraps its media element in a MediaElementSource of its OWN
  // AudioContext:  source -> pausePlay gain -> seek gain -> glitchCoverup gain -> ctx.destination.
  // An element can have only one source node ever, so our createMediaElementSource on it throws, and if we wrap an
  // element FIRST (e.g. an encrypted stream that SoundCloud only wraps once its DRM key arrives), SoundCloud's own
  // call throws instead and its player breaks. So: never race it for the element. Instead, any page node that
  // connects to the speakers (an AudioDestinationNode) is re-routed into the EQ chain built in that same context,
  // and its disconnect(destination) is mapped to the chain input. Our own limiter uses the native connect.
  const AN = window.AudioNode && window.AudioNode.prototype;
  const nativeConnect = AN && typeof AN.connect === "function" ? AN.connect : function (d) { return this.connect(d); };
  const pageWrapped = new WeakSet(); // media elements the PAGE wrapped in a source node (never wrap these ourselves)
  const routed = new WeakSet();      // page nodes whose speaker connection we re-routed into the chain
  let ownCreate = false;
  const isDest = (n) => !!n && !!window.AudioDestinationNode && n instanceof window.AudioDestinationNode;

  // Chromium defines createMediaElementSource on AudioContext.prototype (BaseAudioContext lacks it).
  const BAC = [window.AudioContext, window.webkitAudioContext, window.BaseAudioContext]
    .map((C) => C && C.prototype).find((pr) => pr && typeof pr.createMediaElementSource === "function");
  if (BAC && typeof BAC.createMediaElementSource === "function" && !BAC.createMediaElementSource.__tunelyFx) {
    const origCreate = BAC.createMediaElementSource;
    const hookedCreate = function createMediaElementSource(el) {
      const node = origCreate.apply(this, arguments); // throws exactly as before if the element is taken
      if (!ownCreate) {
        try { pageWrapped.add(el); } catch (_) { /* not an object */ }
        // an encrypted stream SoundCloud wraps only once its key arrives (after play()): it is the one playing
        if (el === pending) { pending = null; select(el); }
      }
      return node;
    };
    hookedCreate.__tunelyFx = true;
    BAC.createMediaElementSource = hookedCreate;
  }
  if (AN && !AN.connect.__tunelyFx) {
    const hookedConnect = function connect(dest) {
      if (isDest(dest) && dest === (this && this.context && this.context.destination) && this !== limiter) {
        try {
          if (buildChain(this.context)) {
            const r = arguments.length > 1 ? nativeConnect.call(this, filters[0], arguments[1]) : nativeConnect.call(this, filters[0]);
            if (!routed.has(this)) resetPeaks(); // a new player graph = a new track: the old track's peaks must not clamp it
            routed.add(this);
            attached = true;
            setNote("");
            apply();
            return r === filters[0] ? dest : r; // callers chain on the destination they asked for
          }
          // Our chain already lives in another context (a plain player was wrapped first): this page audio reaches
          // the speakers without the EQ. Say so rather than showing FX as on.
          attached = false;
          setNote("FX not available on this player");
        } catch (_) { /* fall through: connect exactly as the page asked */ }
      }
      return nativeConnect.apply(this, arguments);
    };
    hookedConnect.__tunelyFx = true;
    AN.connect = hookedConnect;
    const nativeDisconnect = AN.disconnect;
    if (typeof nativeDisconnect === "function") {
      AN.disconnect = function disconnect(dest) {
        if (routed.has(this) && (arguments.length === 0 || typeof dest === "number")) {
          routed.delete(this); // disconnect() / disconnect(output): that also drops the link into the chain
          return nativeDisconnect.apply(this, arguments);
        }
        if (routed.has(this) && isDest(dest)) {
          routed.delete(this);
          // disconnect(destination[, output[, input]]) -> the same overload on the chain input
          const args = [filters[0]].concat(Array.prototype.slice.call(arguments, 1));
          try { return nativeDisconnect.apply(this, args); } catch (_) { return undefined; }
        }
        return nativeDisconnect.apply(this, arguments);
      };
    }
  }

  function resetPeaks() { recentPeaks.length = 0; headroomDb = Infinity; }
  const clockMs = () => { const pf = window.performance; return pf && typeof pf.now === "function" ? pf.now() : Date.now(); };
  // The element that is playing now (speed control target). A different element = a different track: drop the
  // previous track's peak hold so its loud ending cannot clamp this one.
  function select(el) {
    if (el !== audioEl) resetPeaks();
    audioEl = el;
    try { el.playbackRate = settings.rate; } catch (_) { /* element gone */ }
  }

  function isMedia(el) {
    return !!el && typeof el === "object" && (el.tagName === "AUDIO" || el.tagName === "VIDEO" ||
      (window.HTMLMediaElement && el instanceof window.HTMLMediaElement));
  }

  // Route `el` through the shared chain. A MediaElementSource can be created once per element, ever:
  // cache it so swapping back to an element SoundCloud already used just re-selects it.
  function attach(el) {
    if (!isMedia(el)) return attached;
    if (el.muted && audioEl && el !== audioEl) return attached; // muted visuals/ads never steal the speed control
    if (pageWrapped.has(el)) {
      // SoundCloud owns this element's source node; its graph reaches us through the speaker re-route above.
      select(el);
      if (!attached) setNote("FX not available on this player");
      return attached;
    }
    try {
      if (!sources.has(el)) {
        // Commit to a context only once the element really accepted a source node: a failed attempt (an element the
        // page wrapped before we were injected) must not leave our own context behind, or SoundCloud's next track
        // (in ITS context) could no longer be routed into the chain.
        const AC = window.AudioContext || window.webkitAudioContext;
        const use = ctx || (AC ? new AC() : null);
        if (!use) return false;
        let src;
        ownCreate = true;
        try { src = use.createMediaElementSource(el); }
        catch (e) { if (use !== ctx && typeof use.close === "function") use.close().catch(() => {}); throw e; }
        finally { ownCreate = false; }
        if (!buildChain(use)) return false;
        src.connect(filters[0]);
        sources.set(el, src);
      }
      select(el);
      attached = true;
      setNote("");
      apply();
      if (ctx.state === "suspended" && typeof ctx.resume === "function") ctx.resume().catch(() => {});
      return true;
    } catch (err) {
      // Most likely cause: another script already owns this element's source node. Say so, keep the chip
      // honest, and leave playback exactly as it was. An element we already wrap still counts.
      if (sources.has(el)) { audioEl = el; attached = true; return true; }
      attached = false;
      setNote("FX not available on this player");
      return false;
    }
  }

  function measuredPeak() {
    if (!meter || !bins) return 0;
    if (typeof meter.getFloatTimeDomainData === "function") meter.getFloatTimeDomainData(bins);
    else if (typeof meter.getByteTimeDomainData === "function") {
      const b = new Uint8Array(meter.fftSize);
      meter.getByteTimeDomainData(b);
      for (let i = 0; i < b.length; i++) bins[i] = (b[i] - 128) / 128;
    }
    let peak = 0;
    for (let i = 0; i < bins.length; i++) { const v = Math.abs(bins[i]); if (v > peak) peak = v; }
    return peak > 1 ? 1 : peak;
  }

  // Total boost = max(user loudness, normalise target), never above MAX_MAKEUP. The normalise target comes
  // from the PRE-makeup peak held over the last few seconds, so it is an absolute answer, not a feedback loop.
  // Fall instantly (a loud drop must not clip for seconds), rise gently (no pumping between quiet bars).
  function normaliseStep() {
    if (!settings.normalise || !attached) { normalGain = 0; headroomDb = Infinity; recentPeaks.length = 0; return; }
    const peak = measuredPeak();
    if (peak <= 0.001) return; // silence/paused: hold the current gain rather than boosting to the ceiling
    const at = clockMs();
    recentPeaks.push({ at, peak });
    while (recentPeaks.length > 1 && at - recentPeaks[0].at > HOLD_MS) recentPeaks.shift();
    let held = 0;
    for (const r of recentPeaks) if (r.peak > held) held = r.peak;
    // With normalise on, the manual Loudness boost is also held under 0 dBFS (the limiter only catches the
    // transients between reads, it should not be compressing a whole drop).
    headroomDb = Math.max(0, 20 * Math.log10(0.98 / held));
    const wantTotal = Math.min(MAX_MAKEUP, Math.max(0, 20 * Math.log10(TARGET_PEAK / held)));
    const target = Math.max(0, wantTotal - settings.makeupDb);
    if (target < normalGain) normalGain = target;
    else normalGain += (target - normalGain) * 0.35;
    normalGain = Math.round(normalGain * 100) / 100;
  }

  function apply() {
    if (audioEl) {
      try { audioEl.playbackRate = settings.rate; } catch (_) { /* element gone */ }
    }
    if (!attached) return;
    for (let i = 0; i < filters.length; i++) filters[i].gain.value = bandGain(i);
    let totalDb = Math.min(MAX_MAKEUP, settings.makeupDb + (settings.normalise ? normalGain : 0));
    if (settings.normalise) totalDb = Math.min(totalDb, headroomDb);
    if (makeup) makeup.gain.value = Math.pow(10, totalDb / 20);
  }

  // ---- UI ---------------------------------------------------------------------------------------
  const chip = document.createElement("button");
  chip.type = "button";
  chip.id = CHIP_ID;
  chip.textContent = "\u266A FX";
  chip.title = "Audio FX: EQ, loudness and speed";
  // In SoundCloud's player bar, in its layout flow (like Player+'s chip): a fixed chip floated over the page covered
  // cover art, tags and links at narrow widths and sat above SoundCloud's own modals (user report: "overlaid over other stuff").
  const CHIP_CSS = "cursor:pointer;font:600 11px/1 system-ui;color:#0B1417;background:rgba(134,197,224,.92);border:0;" +
    "border-radius:6px;padding:6px 9px;margin:0 6px;align-self:center;flex:none";
  chip.style.cssText = CHIP_CSS;
  chip.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); togglePop(); });
  function mountChip() {
    const bar = document.querySelector && document.querySelector(".playControls__elements");
    if (!bar || (bar.contains && bar.contains(chip))) return;
    bar.appendChild(chip);
  }

  let pop = null;
  function togglePop() {
    if (pop) { pop.remove(); pop = null; return; }
    pop = document.createElement("div");
    pop.id = POP_ID;
    // opened on click, so it may sit above the page; anchored just above the player bar at the chip
    const cr = chip.getBoundingClientRect ? chip.getBoundingClientRect() : null;
    const left = cr && cr.width ? Math.max(8, Math.min(Math.round(cr.left), (window.innerWidth || 1e4) - 262)) : 10;
    pop.style.cssText = "position:fixed;left:" + left + "px;bottom:60px;z-index:2147483001;width:246px;padding:10px;" +
      "background:#16151d;color:#e9e7f4;border:1px solid #2c2e3d;border-radius:10px;" +
      "font:12px/1.45 system-ui;box-shadow:0 12px 32px rgba(0,0,0,.5)";
    pop.addEventListener("click", (e) => e.stopPropagation());

    const head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px";
    const title = document.createElement("strong");
    title.textContent = "Audio FX";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "\u00D7";
    close.style.cssText = "all:unset;cursor:pointer;padding:0 4px;color:#9d99b5";
    close.addEventListener("click", (e) => { e.stopPropagation(); togglePop(); });
    head.appendChild(title); head.appendChild(close);
    pop.appendChild(head);

    const note = document.createElement("div");
    note.id = "tunely-fx-note";
    note.style.cssText = "color:#9d99b5;margin-bottom:8px;min-height:14px";
    note.textContent = attached ? "" : "FX not available on this player";
    pop.appendChild(note);

    // presets
    const row = document.createElement("div");
    row.style.cssText = "display:flex;flex-wrap:wrap;gap:5px;margin-bottom:9px";
    for (const [id, p] of Object.entries(PRESETS)) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = p.label;
      const on = settings.preset === id;
      b.style.cssText = "cursor:pointer;font:600 11px/1 system-ui;padding:5px 8px;border-radius:6px;border:1px solid transparent;" +
        (on ? "color:#0B1417;background:#86C5E0" : "color:#e9e7f4;background:#242232");
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        settings = sanitize({ ...settings, preset: id, gains: PRESETS[id].gains, makeupDb: PRESETS[id].makeupDb });
        persist(); apply(); togglePop();
      });
      row.appendChild(b);
    }
    pop.appendChild(row);

    pop.appendChild(slider("Speed", settings.rate, RATE[0], RATE[1], 0.05, (v) => String(v.toFixed(2)) + "\u00D7", (v) => {
      settings.rate = v; persist(); apply();
    }));
    pop.appendChild(slider("Loudness", settings.makeupDb, 0, MAX_MAKEUP, 1, (v) => "+" + v + " dB", (v) => {
      settings.makeupDb = v; persist(); apply();
    }));

    const normRow = document.createElement("label");
    normRow.style.cssText = "display:flex;align-items:center;gap:7px;margin-top:8px;cursor:pointer";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = settings.normalise;
    cb.addEventListener("change", (e) => { e.stopPropagation(); settings.normalise = cb.checked; persist(); apply(); });
    const lbl = document.createElement("span");
    lbl.textContent = "Normalise loudness (boosts quiet tracks)";
    normRow.appendChild(cb); normRow.appendChild(lbl);
    pop.appendChild(normRow);

    document.body.appendChild(pop);
  }

  function slider(label, value, min, max, step, fmt, onInput) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "margin-top:7px";
    const top = document.createElement("div");
    top.style.cssText = "display:flex;justify-content:space-between;color:#9d99b5";
    const l = document.createElement("span"); l.textContent = label;
    const v = document.createElement("span"); v.textContent = fmt(value);
    top.appendChild(l); top.appendChild(v);
    const range = document.createElement("input");
    range.type = "range";
    range.min = String(min); range.max = String(max); range.step = String(step); range.value = String(value);
    range.style.cssText = "width:100%;accent-color:#86C5E0";
    range.addEventListener("input", (e) => {
      e.stopPropagation();
      const n = clamp(range.value, min, max, value);
      v.textContent = fmt(n);
      onInput(n);
    });
    wrap.appendChild(top); wrap.appendChild(range);
    return wrap;
  }

  function setNote(text) {
    const n = document.getElementById("tunely-fx-note");
    if (n) n.textContent = text;
  }

  // ---- lifecycle --------------------------------------------------------------------------------
  // SoundCloud plays through DETACHED media elements (createElement, never appended), so the DOM cannot find
  // them and 'play' events never reach document. Hook HTMLMediaElement.prototype.play in this (main) world:
  // every play() — first track, resume, track change, swap between SoundCloud's two elements — hands us the
  // element that is about to sound. Elements already playing before injection are picked up on their next play().
  const MP = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
  if (MP && typeof MP.play === "function" && !MP.play.__tunelyFx) {
    const origPlay = MP.play;
    const hooked = function play() {
      try { onPlay(this); } catch (_) { /* never break playback */ }
      return origPlay.apply(this, arguments);
    };
    hooked.__tunelyFx = true;
    MP.play = hooked;
  }
  // Wrapping an element ourselves is only safe once it is audibly playing (its clock moves): by then the page has
  // had its chance to wrap it (SoundCloud wraps encrypted streams only after the DRM key arrives, before any audio).
  // "Audibly playing" = the media CLOCK has run forward > 0.25 s across our ticks, not "currentTime > 0.25":
  // an encrypted stream resumed or seeked mid-track sits at e.g. 30 s with a frozen clock while its key is pending.
  // A jump (seek) restarts the count; so does a pause.
  let pending = null;
  const clocks = new WeakMap(); // element -> { last, run }
  function audible(el) {
    if (!el || el.paused) { if (el) clocks.delete(el); return false; }
    const t = Number(el.currentTime) || 0;
    const c = clocks.get(el);
    if (!c) { clocks.set(el, { last: t, run: 0 }); return false; }
    const d = t - c.last;
    c.last = t;
    if (d > 0 && d < 2.5) c.run += d;      // <= 3x speed between two ticks
    else if (d !== 0) c.run = 0;           // a jump either way is a seek: count again from there
    return c.run > 0.25;
  }
  function onPlay(el) {
    if (!isMedia(el)) return;
    if (el.muted && audioEl && el !== audioEl) return;
    if (sources.has(el)) attach(el);       // ours already: just re-select it
    else if (!pageWrapped.has(el)) { pending = el; clocks.delete(el); }
    else select(el);
    try { el.playbackRate = settings.rate; } catch (_) { /* element gone */ }
  }


  // ---- Afterparty mode (core/afterparty.js, setting "afterparty", default OFF) ------------------------------------
  // The shell writes window.__tunelyAfterparty = { on, tilt: [10 dB], rampSec } while the late-night window is on. A
  // warm tilt is ADDED to the user's EQ in apply(), mixed 0..1 and ramped over rampSec both ways. settings.gains are
  // never changed or saved, so mix 0 is the user's EQ exactly. No flag = nothing changes. Only the EQ biquads move:
  // the make-up gain, limiter and system volume are untouched.
  function apFlag() { const f = window.__tunelyAfterparty; return f && typeof f === "object" ? f : null; }
  // the ramp runs on wall time between ticks (ticks only run while playing; a pause restarts the measure, so a resume
  // does not jump the tilt by the paused time)
  let apLastMs = null;
  function apDt() {
    const pf = window.performance;
    const t = pf && typeof pf.now === "function" ? pf.now() : null;
    if (t == null) return TICK_MS / 1000;
    const dt = apLastMs == null ? TICK_MS / 1000 : Math.max(0, Math.min(5, (t - apLastMs) / 1000));
    apLastMs = t;
    return dt;
  }
  function apStep(dtSec) {
    const f = apFlag();
    if (f && Array.isArray(f.tilt) && f.tilt.length === BANDS.length) apTilt = f.tilt.map((g) => clamp(g, -6, 6, 0));
    const to = f && f.on === true && apTilt ? 1 : 0;
    const ramp = f && Number.isFinite(f.rampSec) && f.rampSec >= 0 ? f.rampSec : 30;
    if (!(ramp > 0)) apMix = to;
    else apMix = apMix < to ? Math.min(to, apMix + dtSec / ramp) : Math.max(to, apMix - dtSec / ramp);
  }
  function bandGain(i) {
    const g = settings.gains[i];
    return apMix > 0 && apTilt ? clamp(g + apTilt[i] * apMix, -MAX_DB, MAX_DB, g) : g;
  }

  // One tick per media clock step: the playing element's timeupdate (Chromium: ~every 250 ms), throttled to TICK_MS.
  // `seen`: elements that ticked since the last run (an element in the DOM that played before we were injected is
  // picked up here too: plugins/page-watch.js catches its events with a capture listener on document).
  const seen = new Set();
  let lastTickMs = -Infinity;
  function tick() {
    apStep(apDt());
    if (pending && audible(pending)) { const p = pending; pending = null; attach(p); } // attach() handles page-wrapped
    for (const el of seen) if (el !== pending && el !== audioEl && !el.muted && audible(el) && !pageWrapped.has(el)) attach(el);
    seen.clear();
    if (attached) { normaliseStep(); apply(); }
  }
  function wirePage(page) {
    page.onChange(mountChip);
    page.onMedia((type, el) => {
      if (type === "pause" || type === "ended") { apLastMs = null; if (el === pending || el === audioEl) clocks.delete(el); smUpdateTimer(); return; }
      if (type === "play" || type === "playing") smUpdateTimer();
      if (type !== "timeupdate" || el.paused) return;
      seen.add(el);
      const t = clockMs();
      if (t - lastTickMs < TICK_MS) return;
      lastTickMs = t;
      try { tick(); } catch (_) { /* never break playback */ }
    });
  }
  if (window.__tunelyPage) wirePage(window.__tunelyPage);
  else { mountChip(); (window.__tunelyPageQueue = window.__tunelyPageQueue || []).push(wirePage); } // injected before the watcher: it wires us on arrival

  // ---- Smooth Mix (AutoMix-lite, setting "smoothmix", default OFF) ------------------------------------------
  // Fade-only: it moves the fade gain above and, rarely, the playhead of the ONE element SoundCloud is playing
  // (skip a silent intro; jump over a silent tail so the element ends and SoundCloud advances by itself). It never
  // creates a player, never touches SoundCloud's queue, and never writes the gain while off.
  const SM_TICK_MS = 100, SM_LOG_MAX = 1200;
  const smLib = () => { const l = window.__tunelySmoothLib; return l && typeof l.createTrack === "function" ? l : null; };
  let smOn = window.__tunelySmoothOn === true, smWrote = false;
  let smKey = null, smCtl = null, smLastT = 0, smGain = 1, smLastTick = 0;
  const smLog = [];

  function smSetGain(g, rampSec) {
    if (!fade || !fade.gain) return;
    const p = fade.gain;
    smWrote = true;
    smGain = g;
    const now = ctx && typeof ctx.currentTime === "number" ? ctx.currentTime : null;
    if (now != null && typeof p.linearRampToValueAtTime === "function" && typeof p.cancelScheduledValues === "function") {
      try {
        const cur = p.value;
        p.cancelScheduledValues(now);
        p.setValueAtTime(cur, now);
        p.linearRampToValueAtTime(g, now + Math.max(0.02, rampSec));
        return;
      } catch (_) { /* fall back to a step */ }
    }
    p.value = g;
  }
  // Back to unity once (setting switched off, chain lost): the only write Smooth Mix makes while off.
  function smRestore() {
    smKey = null; smCtl = null;
    if (smWrote && fade && fade.gain) {
      try { if (typeof fade.gain.cancelScheduledValues === "function" && ctx) fade.gain.cancelScheduledValues(ctx.currentTime); } catch (_) { /* */ }
      fade.gain.value = 1;
    }
    smWrote = false; smGain = 1;
  }
  // Rave's beat clock, only while Rave is actually running and locked (otherwise the fade is time-based).
  function smBpm() {
    try {
      const r = window.__tunelyRave;
      const st = r && typeof r.state === "function" ? r.state() : null;
      return st && (st.open || st.popout) && st.locked && Number.isFinite(st.bpm) ? st.bpm : null;
    } catch (_) { return null; }
  }
  // The element's duration, cross-checked with Player+'s view of the page when it has one (a wrong duration
  // would fade the wrong seconds): disagreeing by > 5 s = no duration = nothing planned.
  function smDuration(el) {
    const d = Number(el.duration);
    if (!Number.isFinite(d) || d <= 0) return NaN;
    try {
      const pp = window.__tunelyPlayer && window.__tunelyPlayer.state();
      if (pp && Number.isFinite(pp.domD) && pp.domD > 0 && Math.abs(pp.domD - d) > 5) return NaN;
    } catch (_) { /* Player+ absent */ }
    return d;
  }
  function smTick() {
    if (!smOn) { if (smWrote) smRestore(); return; }
    const lib = smLib();
    if (!lib || !attached || !fade || !audioEl) return;
    const el = audioEl;
    const wall = Date.now();
    const dtSec = smLastTick ? Math.min(1, Math.max(0.05, (wall - smLastTick) / 1000)) : SM_TICK_MS / 1000;
    smLastTick = wall;
    if (el.paused) return; // nothing audible; the plan resumes with the media clock
    const t = Number(el.currentTime);
    if (!Number.isFinite(t)) return;
    let src = ""; try { src = String(el.currentSrc || el.src || ""); } catch (_) { /* */ }
    // A new track = another element or source, or the same one restarted from the top (repeat / replay).
    const restarted = smCtl && t < 1 && smLastT > 5;
    if (!smCtl || smKey === null || smKey.el !== el || smKey.src !== src || restarted) {
      smKey = { el, src };
      smCtl = lib.createTrack({ fadeIn: smGain < 0.999 });
    }
    smLastT = t;
    const d = smDuration(el);
    const level = measuredPeak();
    // a seeking / starving element reads as silence too: the planner must not take that as the track's own silence
    const stalled = el.seeking === true || (typeof el.readyState === "number" && el.readyState < 3);
    const r = smCtl.step({ t, d, level, now: wall, bpm: smBpm(), rate: Number(el.playbackRate) || 1, stalled });
    if (r.gain !== smGain || (smWrote && r.gain < 1)) smSetGain(r.gain, dtSec / (Number(el.playbackRate) || 1));
    if (r.seek != null) { try { el.currentTime = r.seek; smLastT = r.seek; } catch (_) { /* element gone */ } }
    smLog.push({ w: wall, t: Math.round(t * 1000) / 1000, d: Number.isFinite(d) ? Math.round(d * 10) / 10 : null,
      g: r.gain, lv: Math.round(level * 10000) / 10000, ph: r.phase, s: r.seek });
    if (smLog.length > SM_LOG_MAX) smLog.splice(0, smLog.length - SM_LOG_MAX);
  }
  // The planner needs a 100 ms clock, but only while Smooth Mix is on AND something plays.
  let smTimer = null;
  function smUpdateTimer() {
    const page = window.__tunelyPage; // the watcher, once it is in the page (wirePage subscribed us to its media events)
    const need = smOn && !!page && page.playing();
    if (need && !smTimer) smTimer = setInterval(() => { try { smTick(); } catch (_) { /* never break playback */ } }, SM_TICK_MS);
    else if (!need && smTimer) { clearInterval(smTimer); smTimer = null; smLastTick = 0; }
  }
  smUpdateTimer();

  window.__tunelyAudioFx = {
    get: () => ({ ...settings, gains: settings.gains.slice() }),
    set: (patch) => { settings = sanitize({ ...settings, ...(patch || {}) }); persist(); apply(); return window.__tunelyAudioFx.get(); },
    available: () => attached,
    // Rave mode (plugins/rave.js): the chain's output node in SoundCloud's own AudioContext, for analysers to hang off.
    // null until SoundCloud's player graph has been routed into the chain.
    tap: () => (attached && ctx && limiter ? { context: ctx, node: limiter } : null),
    // true while the element that is playing is an EME (DRM) stream
    playingEncrypted: () => !!(audioEl && audioEl.mediaKeys),
    // Afterparty proof hook: the tilt mix (0..1) and the gains on the filters vs the user's own.
    afterparty: {
      state: () => ({ on: !!(apFlag() && apFlag().on === true), mix: +apMix.toFixed(3), filters: filters.map((f) => +f.gain.value.toFixed(3)), user: settings.gains.slice() }),
    },
    // Smooth Mix: the shell's setting toggle + proof hooks (state, gain envelope log).
    smooth: {
      setEnabled: (on) => { smOn = on === true; window.__tunelySmoothOn = smOn; if (!smOn) smRestore(); smUpdateTimer(); return smOn; },
      enabled: () => smOn,
      state: () => ({ on: smOn, gain: smGain, wrote: smWrote, node: fade && fade.gain ? fade.gain.value : null, plan: smCtl ? smCtl.state() : null, lib: !!smLib() }),
      log: (clear) => { const out = smLog.slice(); if (clear) smLog.length = 0; return out; },
    },
  };

  // A player already in the DOM and playing is picked up by its next timeupdate.
})();
