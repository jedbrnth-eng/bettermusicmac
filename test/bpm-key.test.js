// BPM and key HUD maths (core/bpm-key.js) against synthetic signals: click tracks at known tempos run through the
// same chain the page uses (dB spectra like AnalyserNode -> spectral flux -> tracker), sine chords for keys, the
// Camelot table, the confidence gate (noise/silence stay "—") and the page library script.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const B = require("../core/bpm-key");
const S = require("./bpm-signals");

const SR = 48000;

/** PCM -> what the page does: an onset analyser (fftSize 2048) read every `hop` samples (or at jittered times),
 *  the audio time of each read, tracker.update() once a second. */
function runTempo(pcm, { fft = 2048, hop = 1024, jitter = false, seed = 5 } = {}) {
  const flux = B.createFlux({ sampleRate: SR, fftSize: fft });
  const tr = B.createTempoTracker();
  const rnd = S.prng(seed);
  const seen = [];
  let pos = fft, nextUpdate = 1;
  while (pos <= pcm.length) {
    const t = pos / SR;
    const v = flux.step(S.spectrumDb(pcm, pos, fft));
    if (v !== null) tr.push(t, v);
    if (t >= nextUpdate) { seen.push(tr.update()); nextUpdate += 1; }
    if (jitter) {
      // setInterval(20 ms) that fires 15-25 ms apart; the audio clock moves in 128-sample render quanta
      const ms = 15 + rnd() * 10;
      pos = Math.ceil((pos + (ms / 1000) * SR) / 128) * 128;
    } else pos += hop;
  }
  return { last: seen[seen.length - 1], seen, tr };
}

test("Camelot: all 24 keys match the wheel (C major 8B, A minor 8A, fifths clockwise)", () => {
  const majors = { C: "8B", G: "9B", D: "10B", A: "11B", E: "12B", B: "1B", "F#": "2B", Db: "3B", Ab: "4B", Eb: "5B", Bb: "6B", F: "7B" };
  const minors = { A: "8A", E: "9A", B: "10A", "F#": "11A", Db: "12A", Ab: "1A", Eb: "2A", Bb: "3A", F: "4A", C: "5A", G: "6A", D: "7A" };
  const pcOf = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
  for (const [n, c] of Object.entries(majors)) assert.equal(B.camelot(pcOf[n], "major"), c, n + " major");
  for (const [n, c] of Object.entries(minors)) assert.equal(B.camelot(pcOf[n], "minor"), c, n + " minor");
  const all = new Set();
  for (let t = 0; t < 12; t++) for (const m of ["major", "minor"]) all.add(B.camelot(t, m));
  assert.equal(all.size, 24, "24 distinct codes");
  for (const bad of [[-1, "major"], [12, "minor"], [1.5, "major"], [0, "dorian"], ["0", "major"]]) assert.equal(B.camelot(...bad), null);
  assert.equal(B.keyName(9, "minor"), "A minor");
  assert.equal(B.keyName(6, "major"), "F# major");
});

test("key: every rotated Krumhansl profile is detected as its own key", () => {
  for (let t = 0; t < 12; t++) {
    for (const [mode, prof] of [["major", B.KK_MAJOR], ["minor", B.KK_MINOR]]) {
      const c = new Array(12);
      for (let i = 0; i < 12; i++) c[(i + t) % 12] = prof[i];
      const k = B.detectKey(c);
      assert.equal(k.tonic, t); assert.equal(k.mode, mode);
      assert.ok(k.corr > 0.99);
    }
  }
  assert.equal(B.detectKey([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), null, "silence");
  assert.equal(B.detectKey([1, 2, 3]), null);
  assert.equal(B.detectKey(new Array(12).fill(NaN)), null);
});

function runKey(pcm, { fft = 16384, everySec = 0.5 } = {}) {
  const ch = B.createChroma({ sampleRate: SR, fftSize: fft });
  const kt = B.createKeyTracker({ shape: ch.shape });
  const step = Math.round(everySec * SR);
  let lastUpd = 0, res = kt.result();
  for (let pos = fft; pos <= pcm.length; pos += step) {
    const f = ch.frame(S.spectrumDb(pcm, pos, fft));
    if (f) kt.add(f, everySec);
    const t = pos / SR;
    if (t - lastUpd >= 2) { res = kt.update(); lastUpd = t; }
  }
  return res;
}

test("key: sine-chord progressions through the analyser chain land on the right Camelot code", () => {
  // MIDI: C4 = 60. Triads plus a bass note an octave below the root.
  const tri = (root, minor) => [root - 12, root, root + (minor ? 3 : 4), root + 7];
  const cases = [
    { name: "C major (I-IV-V-I)", chords: [tri(60, 0), tri(65, 0), tri(67, 0), tri(60, 0)], want: "8B" },
    { name: "A minor (i-iv-V-i)", chords: [tri(57, 1), tri(62, 1), tri(64, 0), tri(57, 1)], want: "8A" },
    { name: "F# minor (i-iv-V-i)", chords: [tri(54, 1), tri(59, 1), tri(61, 0), tri(54, 1)], want: "11A" },
    { name: "Eb major (I-IV-V-I)", chords: [tri(63, 0), tri(68, 0), tri(70, 0), tri(63, 0)], want: "5B" },
  ];
  for (const c of cases) {
    const r = runKey(S.chordTrack({ chords: c.chords, chordSec: 2, seconds: 32, sr: SR }));
    assert.equal(r.camelot, c.want, c.name + " -> " + JSON.stringify(r));
    assert.equal(r.stable, true);
  }
});

test("key: gated — nothing before 15 s of music, nothing for noise or silence", () => {
  const tri = (root, minor) => [root - 12, root, root + (minor ? 3 : 4), root + 7];
  const short = runKey(S.chordTrack({ chords: [tri(60, 0), tri(65, 0), tri(67, 0)], seconds: 12, sr: SR }));
  assert.equal(short.camelot, null, "12 s is not enough");
  const noise = runKey(S.whiteNoise({ seconds: 30, sr: SR }));
  assert.equal(noise.camelot, null, "noise has no key");
  assert.ok(noise.contrast < 0.05, "noise contrast " + noise.contrast);
  const drums = runKey(S.clickTrack({ bpm: 124, seconds: 30, sr: SR, offbeat: 0.5, noise: 0.05 }));
  assert.equal(drums.camelot, null, "a drum loop has no key");
  assert.equal(runKey(new Float32Array(SR * 20)).camelot, null, "silence has no key");
});

test("tempo: click tracks at known BPM read back within 1 BPM (and the shown value is the rounded tempo)", () => {
  for (const bpm of [70, 95, 124, 128, 140, 174, 180]) {
    const r = runTempo(S.clickTrack({ bpm, seconds: 20, sr: SR }));
    assert.ok(r.last.stable, bpm + " stable");
    assert.ok(Math.abs(r.last.raw - bpm) <= 1, `${bpm}: raw ${r.last.raw}`);
    assert.equal(r.last.bpm, bpm, `${bpm}: shown ${r.last.bpm}`);
  }
});

test("tempo: half/double folds into 70-180 (60 -> 120, 200 -> 100, 160 stays 160 not 80, 87 stays 87)", () => {
  assert.equal(runTempo(S.clickTrack({ bpm: 60, seconds: 20, sr: SR })).last.bpm, 120);
  assert.equal(runTempo(S.clickTrack({ bpm: 200, seconds: 20, sr: SR })).last.bpm, 100);
  assert.equal(runTempo(S.clickTrack({ bpm: 160, seconds: 20, sr: SR })).last.bpm, 160);
  assert.equal(runTempo(S.clickTrack({ bpm: 87, seconds: 20, sr: SR })).last.bpm, 87);
});

test("tempo: off-beat hats and background noise don't move a 124 BPM kick", () => {
  const r = runTempo(S.clickTrack({ bpm: 124, seconds: 20, sr: SR, offbeat: 0.45, noise: 0.02 }));
  assert.equal(r.last.bpm, 124, JSON.stringify(r.last));
});

test("tempo: page-like jittered reads (15-25 ms timer, 128-sample audio clock) still give 124", () => {
  const r = runTempo(S.clickTrack({ bpm: 124, seconds: 20, sr: SR }), { jitter: true });
  assert.equal(r.last.bpm, 124, JSON.stringify(r.last));
});

test("tempo: confidence gate — '—' before 6 s + 5 agreeing estimates; noise and silence never show a number", () => {
  const early = runTempo(S.clickTrack({ bpm: 124, seconds: 9, sr: SR }));
  assert.equal(early.last.bpm, null, "9 s: 6 s window + 5 agreeing seconds not reached yet");
  assert.equal(runTempo(S.whiteNoise({ seconds: 30, sr: SR })).last.bpm, null, "noise");
  const silent = runTempo(new Float32Array(SR * 20));
  assert.equal(silent.last.bpm, null, "silence");
  assert.equal(silent.last.conf, 0, "silence scores nothing");
});

test("tempo tracker: gaps are spliced out, seek reset keeps the shown value until new audio agrees, reset clears", () => {
  const tr = B.createTempoTracker();
  const period = 60 / 124;
  // 30 s of an ideal onset envelope at ~47 fps, with a 3 s pause in the middle (audio clock keeps going)
  let t = 0;
  for (; t < 10; t += 1024 / SR) tr.push(t, (t % period) < 0.022 ? 10 : 0);
  for (t = 13; t < 30; t += 1024 / SR) tr.push(t, ((t - 13) % period) < 0.022 ? 10 : 0);
  let r;
  for (let i = 0; i < 6; i++) r = tr.update();
  assert.equal(r.bpm, 124);
  tr.resetWindow();
  assert.equal(tr.result().bpm, 124, "shown value kept across a seek");
  assert.equal(tr.update().bpm, 124, "an empty window doesn't clear it");
  tr.reset();
  assert.equal(tr.result().bpm, null);
  tr.push(NaN, 1); tr.push(1, Infinity);
  assert.equal(tr.size(), 0, "junk ignored");
});

test("hudText: 'BPM 124 · 8A', em dashes until stable, junk never rendered", () => {
  assert.equal(B.hudText(124, "8A"), "BPM 124 \u00b7 8A");
  assert.equal(B.hudText(null, null), "BPM \u2014 \u00b7 \u2014");
  assert.equal(B.hudText(124, null), "BPM 124 \u00b7 \u2014");
  assert.equal(B.hudText(300, "<b>"), "BPM \u2014 \u00b7 \u2014");
  assert.equal(B.hudText(12.5, "13A"), "BPM \u2014 \u00b7 \u2014");
});

test("pageLibScript: self-contained factory (runs in an empty realm), sets the flag, idempotent", () => {
  const win = {};
  vm.createContext(win);
  vm.runInContext(B.pageLibScript(true).replace(/window\./g, "globalThis."), win);
  assert.equal(win.__tunelyBpmOn, true);
  const lib = win.__tunelyBpmLib;
  assert.equal(lib.camelot(9, "minor"), "8A");
  assert.equal(typeof lib.createTempoTracker, "function");
  vm.runInContext(B.pageLibScript(false).replace(/window\./g, "globalThis."), win);
  assert.equal(win.__tunelyBpmLib, lib, "library kept");
  assert.equal(win.__tunelyBpmOn, false);
  assert.doesNotMatch(B.factory.toString(), /fetch\(|XMLHttpRequest|innerHTML|require\(/);
});
