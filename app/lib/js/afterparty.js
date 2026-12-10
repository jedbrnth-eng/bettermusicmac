// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Afterparty mode (shell side). Late at night Rave mode and Audio FX calm down: the maths is core/afterparty.js, the
// page side is a plain-data flag (window.__tunelyAfterparty) read by plugins/rave.js and plugins/audiofx.js. OFF by
// default (setting `afterparty`, plus `afterpartystart` "HH:MM" local and `afterpartymin` minutes). While the setting is
// off and nothing is forced, nothing is written into the page. Never touches system volume.
(function () {
  "use strict";
  const core = tunelyRequire("../core/afterparty");
  const SC_HOST = /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i;
  const TICK_MS = 15000;
  const onSoundCloud = () => { try { return SC_HOST.test(webview.getURL()); } catch (_) { return false; } };
  let force = null, forceOpts = null, sent = false, timer = null;

  const cfg = () => core.sanitize({ on: settings.afterparty === true, start: settings.afterpartystart, minutes: settings.afterpartymin });
  const activeNow = () => core.isActive(new Date(), cfg(), force);

  /** Tell the page when the state changed (always=true: say it again, e.g. a test hook changed the ramp). */
  async function push(always) {
    const on = activeNow();
    paintStatus(on);
    if (!always && on === sent) return on;
    if (!onSoundCloud()) return on;
    sent = on;
    await guestExec("afterparty", core.pageScript(on, force != null ? forceOpts || undefined : undefined));
    return on;
  }

  function ensureTimer() {
    const need = cfg().on || force != null || sent;
    if (need && !timer) timer = setInterval(() => { push(false); }, TICK_MS);
    if (!need && timer) { clearInterval(timer); timer = null; }
  }

  // a fresh page has no flag: say it once if the window is on now
  webview.addEventListener("dom-ready", () => { sent = false; ensureTimer(); if (activeNow()) push(true); });

  // ---- settings panel: the toggle goes through ui.js; the start time and length are bound here ----
  function statusText(on) {
    const c = cfg();
    if (force === true) return "On now (forced)";
    if (force === false) return "Off now (forced)";
    if (!c.on) return "Off";
    if (c.minutes === 0) return "Length 0: never on";
    const w = core.windowAt(new Date(), c);
    const hhmm = (ms) => core.formatClock(new Date(ms).getHours() * 60 + new Date(ms).getMinutes());
    return on ? "On until " + hhmm(w.endMs) : "Next: " + hhmm(w.nextStartMs) + " for " + c.minutes + " min";
  }
  function paintStatus(on) {
    const el = document.querySelector && document.querySelector("#afterparty-status");
    if (el) el.textContent = statusText(on);
  }
  function bindInputs() {
    const st = document.querySelector && document.querySelector("input[name='afterpartystart']");
    const mn = document.querySelector && document.querySelector("input[name='afterpartymin']");
    const c = cfg();
    if (st) {
      st.value = c.start;
      st.addEventListener("change", () => { const v = core.sanitize({ start: st.value }).start; st.value = v; changeSettings("afterpartystart", v); ensureTimer(); push(false); });
    }
    if (mn) {
      mn.value = String(c.minutes);
      mn.addEventListener("change", () => { const v = core.sanitize({ minutes: mn.value }).minutes; mn.value = String(v); changeSettings("afterpartymin", v); ensureTimer(); push(false); });
    }
    paintStatus(activeNow());
  }
  bindInputs();

  /** Settings toggle (ui.js) and palette: re-evaluate now; switching off mid-window lets the page ramp back. */
  function afterpartyApply() { ensureTimer(); return push(false); }
  function afterpartySet(on) {
    changeSettings("afterparty", on === true);
    const t = document.querySelector && document.querySelector(".mainbar .settingitem .toggle input[name='afterparty']");
    if (t) t.checked = on === true;
    return afterpartyApply();
  }

  // Cmd+K palette entry (read by app/lib/js/palette.js each time it opens)
  window.tunelyAfterpartyCommands = () => [{
    id: "afterparty-toggle", label: `Afterparty mode (now ${settings.afterparty === true ? "on" : "off"}, ${cfg().start} for ${cfg().minutes} min)`,
    keywords: "afterparty late night calm wind down rave eq warm", run: () => afterpartySet(settings.afterparty !== true),
  }];
  window.afterpartyApply = afterpartyApply;
  // Proof/test hook: force(true|false) overrides the clock (null follows it again); opts.rampSec shortens the EQ ramp.
  window.tunelyAfterpartyTest = {
    force: (v, opts) => { force = v === true || v === false ? v : null; forceOpts = opts && typeof opts === "object" ? { rampSec: Number(opts.rampSec) } : null; ensureTimer(); return push(true); },
    state: () => ({ cfg: cfg(), force, sent, active: activeNow(), status: statusText(activeNow()), timer: !!timer }),
  };
})();
