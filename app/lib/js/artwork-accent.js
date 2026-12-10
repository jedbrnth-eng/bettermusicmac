// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Accent from the playing track's cover art (glass presets). The shell loads a small rendition of the cover from
// SoundCloud's image CDN (the same host the page loads its covers from; it sends Access-Control-Allow-Origin: *, so a
// canvas may read it), shrinks it to 24x24 and hands the pixels to core/artwork-accent.js, which picks the colour and
// clamps it (no violet, no SoundCloud orange, Sea Glass otherwise). The pixels are processed on this computer and go
// nowhere; the network sees one image request to that CDN per cover (often answered from the cache).
// If the cover cannot be read (offline, a blocked or tainted image), the accent stays the picked one and the read is
// tried again a bounded number of times: a connection that drops for a moment must not cost the cover its colour, and
// an image that is blocked for good must not be requested for ever.
const tunelyArtwork = (() => {
  "use strict";
  const core = tunelyRequire("../core/artwork-accent");
  // sndcdn.com or a sub-domain of it, nothing that merely ends in those letters (the mini-player's rule, src/mini/mini.js)
  const HOST = /^https:\/\/([a-z0-9-]+\.)*sndcdn\.com\//;
  const SIZE = 64;
  const adaptive = () => typeof tunelyCover !== "undefined" && tunelyThemes.isCover(settings.theme);
  let debounceTimer = 0;
  /** Reads per cover: the first, then one retry after each wait. Coming back online allows one fresh round. */
  const RETRY_WAITS_MS = [4000, 20000];
  let cover = "", seq = 0, retryTimer = 0;
  // the cover being worked on: key ("" = none wanted), state "idle" | "loading" | "ok" | "failed", failed reads so far
  let cur = { key: "", state: "idle", fails: 0 };

  function readPixels(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onerror = () => resolve(null);
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = SIZE; c.height = SIZE;
          const g = c.getContext("2d", { willReadFrequently: true });
          g.drawImage(img, 0, 0, SIZE, SIZE);
          resolve(g.getImageData(0, 0, SIZE, SIZE).data);
        } catch (_) { resolve(null); } // tainted canvas: no CORS header on this image
      };
      img.src = src;
    });
  }

  function wanted() {
    const active = (adaptive() || settings.artaccent !== false) && tunelyThemes.usesArtwork(settings.theme) && HOST.test(cover);
    const scheme = tunelyThemes.resolve(settings.theme, settings.accent).scheme;
    return { key: active ? (adaptive() ? "cover|" : "accent|") + scheme + "|" + cover : "", scheme };
  }

  async function read(key, scheme) {
    const mine = ++seq;
    cur.state = "loading";
    // the small rendition is enough for a colour, and is the one the player bar has already loaded
    const data = await readPixels(cover.replace(/-t\d+x\d+(\.\w+)$/, "-t120x120$1"));
    if (mine !== seq || cur.key !== key) return; // a newer track (or a newer read) won the race
    if (!data) {
      cur.state = "failed";
      if (cur.online) { cur.online = false; cur.fails = 0; } // the connection came back during this read: a fresh round
      const wait = RETRY_WAITS_MS[cur.fails++];
      if (wait !== undefined) retryTimer = setTimeout(() => { retryTimer = 0; const w = wanted(); if (w.key === key && cur.key === key && cur.state === "failed") read(key, w.scheme); }, wait);
      if (adaptive()) return tunelyCover.accept(cover, null, SIZE, SIZE);
      return applyArtAccent(null);
    }
    cur.state = "ok";
    if (typeof tunelyCover !== "undefined") {
      await tunelyCover.accept(cover, data, SIZE, SIZE);
      if (adaptive()) return;
    }
    const out = core.accentFromArtwork(data, scheme);
    return applyArtAccent(out.source === "artwork" ? out.hex : null);
  }

  /** The cover, preset or setting may have changed: start a read if a different cover is wanted now. A cover that
   *  is loading, was read, or failed (its retries are scheduled above) is not started again from here. */
  function refresh() {
    const { key, scheme } = wanted();
    if (key === cur.key) return Promise.resolve();
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = 0; }
    cur = { key, state: "idle", fails: 0 };
    seq++; // invalidate the old decode immediately, including the skip-debounce window
    if (adaptive()) {
      tunelyCover.pending(key ? cover : "");
      if (!key || tunelyCover.cached(cover)) return Promise.resolve();
      debounceTimer = setTimeout(() => { debounceTimer = 0; if (cur.key === key) read(key, scheme); }, 250);
      return Promise.resolve();
    }
    if (!key) { return Promise.resolve(applyArtAccent(null)); }
    return read(key, scheme);
  }

  // back online: a cover that failed gets one fresh round of reads; one that is being read right now gets it if
  // that read fails (the read was started while the connection was still down)
  window.addEventListener("online", () => {
    if (cur.key && cur.state === "loading") { cur.online = true; return; }
    if (cur.key && cur.state === "failed") { if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; } cur.fails = 0; read(cur.key, wanted().scheme); }
  });

  return {
    /** The playing track's cover URL changed (app.js, from the page's now-playing reports). */
    onCover(url) { cover = typeof url === "string" ? url : ""; return refresh(); },
    refresh,
  };
})();
