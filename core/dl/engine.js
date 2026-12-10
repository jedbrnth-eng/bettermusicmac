// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// The download engine: a small serial queue with a manifest so finished tracks are never re-fetched,
// bounded retries, and watch-folder polling. Downloads go through the built-in downloader
// (src/main/downloader.js: no external tools, tags written in pure JS); a set is expanded into one job
// per track (album + track number), skipping Go+ previews. yt-dlp is an opt-in power-user helper
// (preferBuiltin: false) and is still used for A-B sections, which only it can cut.
// Everything impure (spawn, fs, time, scheduling, network) is injected, so this file runs in tests
// with no Electron and no network.

const path = require("node:path");
const argsMod = require("./args");
const progress = require("./progress");
const manifest = require("./manifest");
const watch = require("./watch");
const watchStore = require("./watch-store");
const { classify, canonicalUrl } = require("./scurl");

let nextId = 1;

function createEngine({
  fs, bin, downloadsDir, manifestFile,
  onEvent = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  unschedule = (t) => clearTimeout(t),
  retries = 2, backoffMs = 4000,
  spawn = () => { throw new Error("spawn not wired"); },
  fallbackDownload = null, // built-in: async (url, dir, ctx) -> { target, title, quality }
  expandSet = null, // built-in: async (setUrl) -> { title, artist, tracks: [{ url, title, index, preview }] }
  preferBuiltin = true, // false: use yt-dlp (when found) for tracks and sets too
  ffmpeg = null, // path to ffmpeg for yt-dlp (thumbnail/metadata embedding); null = yt-dlp runs without it
  postTag = null, // async (file, url, meta) -> {ok}: tags a yt-dlp file when ffmpeg was not available
  setFolders = true, // put each set's tracks in a folder named after the set
  apiGet = null, // async (pathWithQuery) -> json; api-v2 path for watch feeds
  watchIntervalMs = 60000,
  pathPattern = "{artist} - {title}",
  watchFile = path.join(path.dirname(manifestFile), "dl-watches.json"), // persisted watches + seen URLs
  inactivityMs = 5 * 60 * 1000, // kill a helper that prints nothing for this long (stalled network)
  log = (...a) => console.warn("[dl]", ...a),
  exists = (f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } },
}) {
  const data = manifest.load(fs, manifestFile);
  const jobs = [];
  const watches = new Map(); // canonical -> { url, kind, seen:Set, bootstrapped:boolean }
  let running = 0;
  let paused = false;
  let watchTimer = null;
  let stopped = false;

  // A throwing listener (renderer gone, IPC closed) must never escape into a child-process callback,
  // where it would become an uncaught exception and leave the job stuck in 'downloading'.
  const emit = (type, job, extra) => {
    try { onEvent({ type, id: job && job.id, url: job && job.url, ...extra }); } catch (err) { log("event listener failed:", (err && err.message) || err); }
  };

  for (const w of watchStore.load(fs, watchFile)) {
    if (!classify(w.url)) continue;
    watches.set(w.url, { url: w.url, kind: w.kind, seen: new Set(w.seen), bootstrapped: w.bootstrapped });
  }
  function persistWatches() {
    try { watchStore.save(fs, watchFile, watches.values()); } catch (err) { log("could not save watches:", (err && err.message) || err); }
  }
  function unsee(url) {
    let changed = false;
    for (const w of watches.values()) if (w.seen.delete(url)) changed = true;
    if (changed) persistWatches();
  }

  function enqueue(urls, opts = {}) {
    const added = [];
    for (const raw of Array.isArray(urls) ? urls : [urls]) {
      const info = classify(raw);
      if (!info) { emit("rejected", { id: 0, url: String(raw).slice(0, 300) }, { error: "not a supported SoundCloud URL" }); continue; }
      const key = canonicalUrl(raw);
      if (opts.skipKnown !== false && manifest.has(data, raw)) {
        const prev = data.items[key];
        // a file the user has since deleted or moved is not "already downloaded": forget it and fetch again
        if (prev && prev.file && exists(prev.file)) { emit("skipped", { id: 0, url: key }, { reason: "already downloaded", file: prev.file }); continue; }
        delete data.items[key];
      }
      // already waiting or running: a second job would just download the same file again
      if (jobs.some((j) => j.url === key && (j.state === "queued" || j.state === "downloading"))) { emit("skipped", { id: 0, url: key }, { reason: "already queued" }); continue; }
      const meta = opts.meta && typeof opts.meta === "object" ? opts.meta : null;
      const job = { id: nextId++, url: key, kind: info.kind, policy: opts.policy || "best", section: opts.section || null, state: "queued", pct: 0, file: null, error: null, attempts: 0, notBefore: 0, meta, title: meta && meta.title ? String(meta.title).slice(0, 300) : null, quality: null, note: null };
      jobs.push(job);
      added.push(job);
      // long sessions with watch folders grow the list forever; drop the oldest finished job
      if (jobs.length > 500) {
        const i = jobs.findIndex((j) => j.state === "done" || j.state === "failed");
        if (i !== -1) jobs.splice(i, 1);
      }
    }
    pump();
    return added;
  }

  function pump() {
    if (paused || stopped) return;
    const now = Date.now();
    const next = jobs.find((j) => j.state === "queued" && (!j.notBefore || now >= j.notBefore));
    if (!next && running === 0) {
      // A backoff timer can fire a millisecond before Date.now() reaches notBefore (timers run on a monotonic clock).
      // Without a re-check the retry would never run (seen as a CI failure, 2026-11-04).
      let wait = Infinity;
      for (const j of jobs) if (j.state === "queued" && j.notBefore) wait = Math.min(wait, j.notBefore - now);
      if (wait !== Infinity) schedule(pump, Math.max(1, wait));
      return;
    }
    if (!next || running > 0) return;
    next.notBefore = 0;
    run(next);
  }

  async function run(job) {
    running += 1;
    job.state = "downloading";
    job.attempts += 1;
    emit("started", job, {});
    try {
      if (job.kind === "user") {
        // yt-dlp would pull the whole catalogue for a profile URL; watches cover "new uploads from this artist"
        const e = new Error("Whole profiles are not downloaded; open a track or a set (or Watch the artist)");
        e.permanent = true;
        throw e;
      }
      const builtinOk = !job.section && (!bin || preferBuiltin);
      if (job.kind === "set" && builtinOk && expandSet) { await runSet(job); return; }
      const useFallback = builtinOk && job.kind === "track" && fallbackDownload;
      if (!bin && !useFallback) {
        // No download helper and nothing this job can fall back to (sets / sectioned
        // tracks can't use the single-track built-in downloader). Fail now rather than
        // burning retries on a permanently-missing binary.
        job.error = "yt-dlp not found — install it or set the download helper path in Settings";
        job.state = "failed";
        unsee(job.url);
        emit("failed", job, { error: job.error });
        return;
      }
      if (useFallback) {
        const m = job.meta || {};
        let lastPct = -1;
        const r = await fallbackDownload(job.url, downloadsDir, {
          template: pathPattern,
          subdirs: setFolders && m.setFolder ? [m.setFolder] : [],
          album: m.album, albumArtist: m.albumArtist, track: m.track, trackTotal: m.trackTotal,
          onProgress: (p) => {
            if (!p || stopped) return;
            if (p.stage === "resolved") { job.title = String(p.title || "").slice(0, 300) || job.title; job.quality = p.quality || null; emit("progress", job, { pct: 0, title: job.title, quality: job.quality }); }
            else if (p.stage === "segment" && p.total > 0) {
              const pct = Math.min(99, Math.floor((p.done / p.total) * 100));
              if (pct !== lastPct) { lastPct = pct; job.pct = pct; emit("progress", job, { pct }); }
            }
          },
        });
        job.file = r && r.target ? String(r.target) : null;
        if (r && r.title) job.title = String(r.title).slice(0, 300);
        if (r && r.quality) job.quality = String(r.quality).slice(0, 40);
        finishOk(job);
        return;
      }
      const outTemplate = argsMod.toYtdlTemplate(downloadsDir, pathPattern);
      const argv = argsMod.buildArgs({
        url: job.url, dir: downloadsDir, outTemplate,
        policy: job.policy, section: job.section,
        playlist: job.kind === "set" ? true : false,
        ffmpeg,
      });
      const lastFile = await runOne(job, argv);
      if (!ffmpeg && postTag && lastFile && job.kind === "track") {
        try { await postTag(lastFile, job.url, job.meta || {}); } catch (err) { log("tagging failed:", (err && err.message) || err); }
      }
      finishOk(job, lastFile);
    } catch (err) {
      job.error = argsMod.friendlyError(String((err && err.message) || err)).slice(0, 300);
      const permanent = !!(err && err.permanent) || argsMod.isPermanentError(job.error);
      if (job.cancelled) {
        // removed by the user (or the app is quitting): no retry, drop it from the list
        job.state = "removed";
        const i = jobs.indexOf(job);
        if (i !== -1) jobs.splice(i, 1);
        emit("removed", job, {});
      } else if (!permanent && job.attempts <= retries) {
        job.state = "queued";
        job.pct = 0;
        job.notBefore = Date.now() + backoffMs; // pump() skips the job until the timer fires
        emit("retrying", job, { attempt: job.attempts, error: job.error });
        schedule(pump, backoffMs);
      } else {
        job.state = "failed";
        // a watch-marked track whose download failed for good must not stay "seen",
        // or the next poll would never offer it again
        unsee(job.url);
        emit("failed", job, { error: job.error, code: (err && err.code) || null });
      }
    } finally {
      running -= 1;
      pump();
    }
  }

  // Resolves with the last file path yt-dlp reported; never does bookkeeping itself (that happens in
  // run(), inside its try/catch). The child stays on the job so remove()/stop() can kill it, and an
  // inactivity timer kills a helper that has gone silent.
  function runOne(job, argv) {
    return new Promise((resolve, reject) => {
      let child;
      try { child = spawn(bin, argv); } catch (err) { reject(new Error("could not start download helper: " + err.message)); return; }
      let rest = "";
      let lastFile = null;
      let stderrTail = "";
      let settled = false;
      let idleTimer = null;
      const clearIdle = () => { if (idleTimer) { unschedule(idleTimer); idleTimer = null; } };
      const killChild = () => { try { if (child && typeof child.kill === "function") child.kill("SIGTERM"); } catch (_) { /* already gone */ } };
      const done = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearIdle();
        job.child = null;
        job.abort = null;
        fn(arg);
      };
      const armIdle = () => {
        clearIdle();
        if (!(inactivityMs > 0)) return;
        idleTimer = schedule(() => {
          idleTimer = null;
          killChild();
          done(reject, new Error(`download stalled: no output for ${Math.round(inactivityMs / 1000)}s`));
        }, inactivityMs);
      };
      job.child = child;
      job.abort = (err) => { killChild(); done(reject, err); };
      armIdle();
      if (child.stdout) child.stdout.on("data", (buf) => {
        if (settled) return;
        armIdle();
        try {
          const r = progress.feedText(buf, rest);
          rest = r.rest;
          for (const ev of r.events) {
            if (ev.stage === "file") { lastFile = ev.file; job.file = ev.file; }
            if (ev.stage === "progress") { job.pct = ev.pct; emit("progress", job, { pct: ev.pct }); }
          }
        } catch (err) { log("progress parse failed:", (err && err.message) || err); }
      });
      if (child.stderr) child.stderr.on("data", (b) => { if (!settled) armIdle(); stderrTail = (stderrTail + String(b)).slice(-2000); });
      child.on("error", (err) => done(reject, new Error("helper failed: " + err.message)));
      child.on("close", (code) => {
        if (code === 0) done(resolve, lastFile);
        else done(reject, new Error((stderrTail.match(/ERROR:.*/i) || [`helper exited ${code}`])[0].slice(0, 300)));
      });
    });
  }

  // A set becomes one job per track (so each is deduped, retried, tagged and shown on its own). Go+ previews
  // are reported and skipped. The set itself is not put in the manifest, so re-queueing it later picks up
  // tracks added since (the ones already on disk are skipped by the manifest).
  async function runSet(job) {
    const set = await expandSet(job.url);
    const tracks = set && Array.isArray(set.tracks) ? set.tracks : [];
    if (!tracks.length) { const e = new Error("That set has no tracks BetterMusicMac can see"); e.permanent = true; throw e; }
    job.title = String(set.title || "").slice(0, 300) || job.title;
    const total = Number.isInteger(set.total) && set.total > 0 ? set.total : tracks.length;
    const setFolder = String(set.title || "").slice(0, 120) || null;
    let previews = 0;
    const urls = [];
    for (const t of tracks) {
      if (t.preview) {
        previews += 1;
        emit("skipped", { id: 0, url: canonicalUrl(t.url) || String(t.url).slice(0, 300) }, { reason: "Go+ preview only", title: String(t.title || "").slice(0, 200) });
        continue;
      }
      urls.push(t);
    }
    let queued = 0;
    for (const t of urls) {
      queued += enqueue([t.url], { meta: { title: t.title, album: set.title, albumArtist: set.artist, track: t.index, trackTotal: total, setFolder } }).length;
    }
    job.state = "done";
    job.pct = 100;
    job.note = `${queued} track${queued === 1 ? "" : "s"} queued` + (urls.length - queued ? `, ${urls.length - queued} already downloaded` : "") + (previews ? `, ${previews} Go+ preview${previews === 1 ? "" : "s"} skipped` : "");
    emit("done", job, { file: null, note: job.note, title: job.title });
  }

  function finishOk(job, fileHint) {
    const file = job.file || fileHint || null;
    let size = 0;
    try { if (file) size = fs.statSync(file).size; } catch (_) { /* not fatal */ }
    manifest.add(data, job.url, { file, size, addedAt: Date.now() });
    // the file is on disk either way; a full/read-only profile dir only costs us the "already have it" memory
    try { manifest.save(fs, manifestFile, data); } catch (err) { log("could not save download manifest:", (err && err.message) || err); }
    job.state = "done";
    job.pct = 100;
    job.file = file;
    emit("done", job, { file });
  }

  // One polling loop for all watches. It must survive a paused queue: while paused, tick() above
  // returns immediately but the loop keeps rescheduling, so resuming picks polling back up.
  // stop() tears the loop down for good via the `stopped` flag.
  function tickLoop() {
    if (stopped) { watchTimer = null; return; }
    tick().finally(() => {
      if (stopped || !watches.size) { watchTimer = null; return; }
      watchTimer = schedule(tickLoop, watchIntervalMs);
    });
  }
  function ensureWatchLoop(delayMs) {
    if (!stopped && watches.size && !watchTimer) watchTimer = schedule(tickLoop, delayMs);
  }

  function addWatch(url) {
    const info = classify(url);
    if (!info || info.kind === "track") return { ok: false, error: "watch a user page or a playlist" };
    const key = canonicalUrl(url);
    if (watches.has(key)) return { ok: true, existing: true };
    watches.set(key, { url: key, kind: info.kind, seen: new Set(), bootstrapped: false });
    persistWatches();
    ensureWatchLoop(watchIntervalMs);
    return { ok: true };
  }

  async function tick() {
    if (paused || !apiGet) return;
    let changed = false;
    for (const w of [...watches.values()]) {
      try {
        const tracks = await feedFor(w.url);
        if (stopped || watches.get(w.url) !== w) continue; // removed (or app quitting) while we fetched
        // A restored watch keeps its bootstrapped flag and seen set, so uploads made while the app was
        // closed are diffed (and downloaded) instead of being silently absorbed by a fresh bootstrap.
        if (!w.bootstrapped) { w.bootstrapped = true; watch.bootstrap(w.seen, tracks); changed = true; continue; }
        const fresh = watch.diff(w.seen, tracks);
        if (fresh.length) { changed = true; enqueue(fresh.map((t) => t.url)); }
      } catch (_) { /* one bad watch must not kill the loop */ }
    }
    if (changed && !stopped) persistWatches();
  }

  async function feedFor(url) {
    const info = classify(url);
    if (!info) return [];
    const resolved = await apiGet(`/resolve?url=${encodeURIComponent(url)}`);
    if (!resolved || !resolved.id) return [];
    if (info.kind === "set") {
      return toFeed(await apiGet(`/playlists/${resolved.id}/tracks?limit=50`));
    }
    return toFeed(await apiGet(`/users/${resolved.id}/tracks?limit=10&created_by=${resolved.id}`));
  }
  // api-v2 answers either a bare array or a { collection: [...] } page depending on the endpoint; accept both
  function toFeed(res) {
    const rows = Array.isArray(res) ? res : (res && Array.isArray(res.collection) ? res.collection : []);
    return rows
      .filter((t) => t && typeof t.permalink_url === "string")
      .map((t) => ({ url: canonicalUrl(t.permalink_url), title: t.title }))
      .filter((t) => t.url);
  }

  function removeWatch(url) {
    const key = canonicalUrl(url);
    const had = watches.delete(key);
    if (had) persistWatches();
    if (!watches.size && watchTimer) { unschedule(watchTimer); watchTimer = null; }
    return { ok: had };
  }

  // ---- surface -------------------------------------------------------------
  function list() {
    return jobs.slice(-200).map((j) => ({ id: j.id, url: j.url, kind: j.kind, state: j.state, pct: Math.round(j.pct), file: j.file, error: j.error, attempts: j.attempts, title: j.title || null, quality: j.quality || null, note: j.note || null }));
  }
  function retry(id) {
    const j = jobs.find((x) => x.id === id);
    if (!j || (j.state !== "failed" && j.state !== "done")) return { ok: false };
    j.state = "queued"; j.pct = 0; j.error = null; j.attempts = 0;
    schedule(pump, 0); // re-queue; the run starts on the next tick so callers see `queued` immediately
    return { ok: true };
  }
  function remove(id) {
    const active = jobs.find((x) => x.id === id && x.state === "downloading");
    if (active) {
      // only a yt-dlp child can be interrupted; the built-in fallback finishes on its own
      if (!active.abort) return { ok: false, error: "this download cannot be cancelled" };
      active.cancelled = true;
      active.abort(new Error("cancelled"));
      return { ok: true };
    }
    const i = jobs.findIndex((x) => x.id === id && (x.state === "queued" || x.state === "failed" || x.state === "done"));
    if (i === -1) return { ok: false };
    jobs.splice(i, 1);
    return { ok: true };
  }
  if (watches.size) ensureWatchLoop(watchIntervalMs); // restored watches resume polling

  function setPaused(v) {
    paused = v === true;
    if (!paused) { ensureWatchLoop(1000); pump(); }
    return { paused };
  }
  // App quit: stop polling and kill the active helper so no yt-dlp child outlives us. Watches stay
  // persisted on disk (they are only cleared in memory here).
  function stop() {
    stopped = true;
    if (watchTimer) { unschedule(watchTimer); watchTimer = null; }
    watches.clear();
    for (const j of jobs) {
      if (j.state === "downloading" && j.abort) { j.cancelled = true; j.abort(new Error("stopped")); }
    }
  }
  function stats() { return { queued: jobs.filter((j) => j.state === "queued").length, active: running ? 1 : 0, done: jobs.filter((j) => j.state === "done").length, failed: jobs.filter((j) => j.state === "failed").length, watches: watches.size, paused }; }

  /** Change where new downloads go / how they are named (running jobs keep their settings). */
  function configure(o = {}) {
    if (typeof o.downloadsDir === "string" && o.downloadsDir.startsWith("/")) downloadsDir = o.downloadsDir;
    if (typeof o.pathPattern === "string" && o.pathPattern) pathPattern = o.pathPattern;
    if (typeof o.setFolders === "boolean") setFolders = o.setFolders;
    return { downloadsDir, pathPattern, setFolders };
  }
  /** The file already downloaded for this URL, if it is still on disk. */
  function known(url) {
    const key = canonicalUrl(url);
    const e = key && data.items[key];
    return e && e.file && exists(e.file) ? { file: e.file } : null;
  }

  return { enqueue, list, retry, remove, setPaused, stats, addWatch, removeWatch, tick, stop, configure, known, watches: () => [...watches.values()].map((w) => ({ url: w.url, kind: w.kind, bootstrapped: w.bootstrapped })) };
}

module.exports = { createEngine };
