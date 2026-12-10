// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Last.fm integration, main process only. The API key/shared secret and session key are stored
// here (userData/lastfm.json, secret encrypted with the OS keychain via safeStorage when
// available) and are never sent to any web page. Renderer access is via narrow, sender-checked IPC.
const fs = require("node:fs");
const path = require("node:path");
const { ipcMain, shell, safeStorage } = require("electron");
const fetch = require("cross-fetch");
const { buildApiSig, validateTrackPayload } = require("../../core/lastfm");
const { isShellUrl } = require("../../core/urls");

const API = "https://ws.audioscrobbler.com/2.0/";

// Credentials file: always 0600, including when it already exists with looser permissions
// (writeFileSync's `mode` only applies on creation). Written via temp file + rename.
function writeSecure(file, text) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

function init({ getShellContents, userDataDir, shellUrl, pollMs = 2000 }) {
  const file = path.join(userDataDir, "lastfm.json");
  let cfg = { apiKey: "", secret: "", sessionKey: "", username: "" };
  let authRun = 0;

  const seal = (v) => (v && safeStorage.isEncryptionAvailable() ? "enc:" + safeStorage.encryptString(v).toString("base64") : "raw:" + v);
  const unseal = (v) => {
    if (typeof v !== "string") return "";
    if (v.startsWith("enc:")) { try { return safeStorage.decryptString(Buffer.from(v.slice(4), "base64")); } catch (_) { return ""; } }
    return v.startsWith("raw:") ? v.slice(4) : "";
  };
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    cfg = { apiKey: String(j.apiKey || ""), secret: unseal(j.secret), sessionKey: unseal(j.sessionKey), username: String(j.username || "") };
  } catch (_) { /* first run */ }
  try { fs.chmodSync(file, 0o600); } catch (_) { /* no file yet */ }
  const persist = () => writeSecure(file, JSON.stringify({ apiKey: cfg.apiKey, secret: seal(cfg.secret), sessionKey: seal(cfg.sessionKey), username: cfg.username }));

  // Only the packaged shell page (exact URL ignoring its own #fragment: the settings sidebar links navigate to #lastfm etc.; top frame of our main window) may talk to this module.
  const trusted = (e) => {
    const sc = getShellContents();
    return !!sc && e.sender === sc && e.senderFrame === sc.mainFrame && !!shellUrl && isShellUrl(e.senderFrame.url, shellUrl);
  };

  async function call(params, post, creds = cfg) {
    const body = { ...params, api_key: creds.apiKey, format: "json" };
    body.api_sig = buildApiSig(body, creds.secret);
    const qs = new URLSearchParams(body).toString();
    const res = post
      ? await fetch(API, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: qs })
      : await fetch(API + "?" + qs);
    return res.json();
  }

  async function authStart() {
    // Immutable generation + credential snapshot for this run: any later save/auth bumps authRun,
    // after which every await below bails out before touching cfg, disk or the browser.
    const run = ++authRun;
    const creds = { apiKey: cfg.apiKey, secret: cfg.secret };
    const current = () => run === authRun;
    cfg.sessionKey = ""; cfg.username = ""; persist();
    const t = await call({ method: "auth.gettoken" }, false, creds);
    if (!current()) return { ok: false, error: "superseded" };
    if (!t || !t.token) return { ok: false, error: (t && t.message) || "no token" };
    shell.openExternal(`https://www.last.fm/api/auth/?api_key=${encodeURIComponent(creds.apiKey)}&token=${encodeURIComponent(t.token)}`);
    (async () => {
      for (let i = 0; i < 60 && current(); i++) {
        await new Promise((r) => setTimeout(r, pollMs));
        if (!current()) return;
        try {
          const s = await call({ method: "auth.getSession", token: t.token }, true, creds);
          if (!current()) return;
          if (s && s.session) { cfg.sessionKey = s.session.key; cfg.username = s.session.name || ""; persist(); return; }
        } catch (_) { /* retry */ }
      }
    })();
    return { ok: true };
  }

  ipcMain.handle("lastfm:get-config", (e) => {
    if (!trusted(e)) return null;
    return { apiKey: cfg.apiKey, hasSecret: !!cfg.secret, insecureStorage: !safeStorage.isEncryptionAvailable(), username: cfg.username, authed: !!cfg.sessionKey };
  });
  ipcMain.handle("lastfm:save", async (e, p) => {
    if (!trusted(e) || !p || typeof p.apiKey !== "string" || typeof p.secret !== "string") return { ok: false, error: "rejected" };
    const apiKey = p.apiKey.trim().slice(0, 64), secret = p.secret.trim().slice(0, 64);
    if (!/^[0-9a-f]{32}$/i.test(apiKey) || !/^[0-9a-f]{32}$/i.test(secret)) return { ok: false, error: "API key and secret should each be 32 hex characters" };
    authRun++; // invalidate any in-flight auth run before swapping credentials
    cfg = { apiKey, secret, sessionKey: "", username: "" };
    persist();
    try { return await authStart(); } catch (err) { return { ok: false, error: err.message }; }
  });
  const send = (method, e, p) => {
    if (!trusted(e) || !cfg.sessionKey) return;
    const t = validateTrackPayload(p);
    if (!t) return;
    const params = { method, artist: t.artist, track: t.track, sk: cfg.sessionKey };
    if (method === "track.scrobble") { if (!t.timestamp) return; params.timestamp = t.timestamp; }
    else if (t.duration) params.duration = t.duration;
    call(params, true).then((r) => { if (r && r.error) console.warn("Last.fm", method, r.error, r.message); }).catch((err) => console.warn("Last.fm", method, err.message));
  };
  ipcMain.on("lastfm:now-playing", (e, p) => send("track.updateNowPlaying", e, p));
  ipcMain.on("lastfm:scrobble", (e, p) => send("track.scrobble", e, p));
}

module.exports = { init };
