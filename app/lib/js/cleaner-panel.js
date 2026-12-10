// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// BetterMusicMac Cleaner: settings panel + injection into the SoundCloud view. Owned by the Cleaner feature; the rules are
// in core/cleaner.js, the page side in plugins/cleaner.js + themes/cleaner.css. Settings persist like every other
// preference (localStorage "settings.cleaner.<key>" through LSDB.js).
(function () {
  "use strict";
  const core = tunelyRequire("../core/cleaner");
  const KEYS = Object.keys(core.DEFAULTS);
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;

  function load() {
    const raw = {};
    for (const k of KEYS) raw[k] = dbResolve("settings.cleaner." + k, core.DEFAULTS[k]);
    return core.sanitize(raw);
  }
  let cfg = load();
  function save() { for (const k of KEYS) dbSetItem("settings.cleaner." + k, cfg[k]); }

  const specScript = () => "window.__tunelyCleanerSpec = " + JSON.stringify(core.spec(cfg)) +
    "; if (window.__tunelyCleaner) window.__tunelyCleaner.configure(window.__tunelyCleanerSpec); true;";
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };

  // Every new document: library + read-only api-v2 hook first (as early as possible, so the first page's track data
  // is seen), then settings, stylesheet and the plugin. addscript() injects once per document.
  webview.addEventListener("dom-ready", async () => {
    if (!onSoundCloud()) return;
    await guestExec("cleaner lib", core.pageLibScript());
    await guestExec("cleaner spec", specScript());
    try { await guestCss(await readfile("themes/cleaner.css")); } catch (e) { console.warn("[cleaner] css: " + (e && e.message)); }
    await addscript("plugins/page-watch.js"); // the shared page-change watcher the plugin subscribes to (once per document)
    addscript("plugins/cleaner.js");
  });

  function apply() {
    save();
    guestExec("cleaner spec", specScript());
  }
  function setKey(key, value) {
    cfg = core.sanitize(Object.assign({}, cfg, { [key]: value }));
    apply();
    try { render(); } catch (_) { /* panel not built yet */ }
  }
  function muteUser(slug) {
    if (!slug || core.parseMuteList(cfg.mute).some((r) => r.kind === "user" && r.value === slug)) return;
    setKey("mute", (cfg.mute.trim() ? cfg.mute.replace(/\s*$/, "\n") : "") + "@" + slug);
  }

  // Cmd+K palette entries (read by app/lib/js/palette.js each time the palette opens, so labels show current state).
  window.tunelyCleanerCommands = () => {
    const onOff = (b) => (b ? "on" : "off");
    const cmds = [
      { id: "cleaner-settings", label: "Settings: Cleaner", keywords: "cleaner mute upsell preview filter", run: () => { opensettings(); const s = document.getElementById("cleaner"); if (s) s.scrollIntoView({ block: "start" }); } },
      { id: "cleaner-upsells", label: `Cleaner: hide upsells (now ${onOff(cfg.upsells)})`, keywords: "cleaner upsell go+ ads banner toggle", run: () => setKey("upsells", !cfg.upsells) },
      { id: "cleaner-promoted", label: `Cleaner: hide promoted tracks (now ${onOff(cfg.promoted)})`, keywords: "cleaner promoted sponsored ads toggle", run: () => setKey("promoted", !cfg.promoted) },
      { id: "cleaner-skip", label: `Cleaner: auto-skip Go+ previews (now ${onOff(cfg.skipPreviews)})`, keywords: "cleaner preview snippet skip go+ toggle", run: () => setKey("skipPreviews", !cfg.skipPreviews) },
      { id: "cleaner-reposts", label: `Cleaner: hide reposts in Stream (now ${onOff(cfg.hideReposts)})`, keywords: "cleaner repost stream feed toggle", run: () => setKey("hideReposts", !cfg.hideReposts) },
    ];
    for (const m of core.PREVIEW_MODES) {
      if (m !== cfg.previews) cmds.push({ id: "cleaner-previews-" + m, label: `Cleaner: ${m} Go+ previews in lists`, keywords: "cleaner preview snippet go+ " + m, run: () => setKey("previews", m) });
    }
    const slug = core.slugOf(typeof cursonginfo === "object" && cursonginfo ? cursonginfo.songurl : "");
    if (slug) cmds.push({ id: "cleaner-mute-playing", label: "Cleaner: mute @" + slug + " (now playing)", keywords: "cleaner mute artist block", run: () => muteUser(slug) });
    return cmds;
  };

  // ---- settings panel ----
  const panel = document.getElementById("cleanerpanel");
  if (!panel) return;
  const toggles = panel.querySelectorAll("input[type=checkbox][data-cleaner]");
  const previews = panel.querySelector("select[data-cleaner=previews]");
  const minSec = panel.querySelector("input[data-cleaner=minSeconds]");
  const maxMin = panel.querySelector("input[data-cleaner=maxMinutes]");
  const mute = panel.querySelector("textarea[data-cleaner=mute]");
  const muteNote = document.getElementById("cleanermutenote");
  const counter = document.getElementById("cleanercount");

  function render() {
    toggles.forEach((t) => { t.checked = !!cfg[t.dataset.cleaner]; });
    if (previews) previews.value = cfg.previews;
    if (minSec) minSec.value = cfg.minSeconds || "";
    if (maxMin) maxMin.value = cfg.maxMinutes || "";
    if (mute && document.activeElement !== mute) mute.value = cfg.mute;
    renderMuteNote();
  }
  function renderMuteNote() {
    if (!muteNote) return;
    const n = core.parseMuteList(cfg.mute).length;
    muteNote.textContent = n ? `${n} rule${n === 1 ? "" : "s"} active.` : "Nothing muted.";
  }
  toggles.forEach((t) => t.addEventListener("change", () => { cfg = core.sanitize(Object.assign({}, cfg, { [t.dataset.cleaner]: t.checked })); apply(); }));
  if (previews) previews.addEventListener("change", () => { cfg = core.sanitize(Object.assign({}, cfg, { previews: previews.value })); apply(); render(); });
  for (const [el, key] of [[minSec, "minSeconds"], [maxMin, "maxMinutes"]]) {
    if (el) el.addEventListener("change", () => { cfg = core.sanitize(Object.assign({}, cfg, { [key]: el.value === "" ? 0 : el.value })); apply(); render(); });
  }
  if (mute) {
    let t = null;
    mute.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(() => { cfg = core.sanitize(Object.assign({}, cfg, { mute: mute.value })); apply(); renderMuteNote(); }, 500);
    });
  }
  render();

  // "Hidden this session" counter, read from the page while Settings is open (numbers only; the page is untrusted).
  const num = (v) => Math.max(0, Math.min(1e7, Math.floor(Number(v) || 0)));
  setInterval(async () => {
    if (!counter || interfaceel.classList.contains("fadeui")) return;
    const s = await guestExec("cleaner stats", "window.__tunelyCleaner ? window.__tunelyCleaner.stats() : null");
    if (!s || typeof s !== "object") { counter.textContent = "Hidden this session: 0"; return; }
    let line = `Hidden this session: ${num(s.hidden)}`;
    if (num(s.dimmed)) line += ` · previews dimmed: ${num(s.dimmed)}`;
    if (num(s.skipped)) line += ` · skipped: ${num(s.skipped)}`;
    counter.textContent = line;
  }, 1500);

  // ---- right-click a SoundCloud artist or track link: "Mute this artist" ----
  const muteItem = document.getElementById("ctxmuteartist");
  let ctxUser = "";
  webview.addEventListener("context-menu", (e) => {
    ctxUser = core.slugOf((e.params && e.params.linkURL) || "");
    if (muteItem) {
      muteItem.hidden = !ctxUser;
      const label = muteItem.querySelector(".action");
      if (label) label.textContent = ctxUser ? "Mute @" + ctxUser : "Mute this artist";
    }
  });
  if (muteItem) muteItem.addEventListener("click", () => {
    rclickmenu.classList.add("fademctx");
    muteUser(ctxUser);
  });
})();
