// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Sleep timer: counts down and fires once. Time and scheduling are injected (now, schedule) so the
// behaviour — set, extend, cancel, fire-once — is testable without waiting for minutes.

function createSleepTimer({ now = () => Date.now(), onExpire = () => {} }) {
  let deadline = 0;
  let timer = null;
  let schedule = (fn, ms) => setTimeout(fn, ms);
  let unschedule = (t) => clearTimeout(t);

  function clear() {
    if (timer != null) { unschedule(timer); timer = null; }
  }

  /** minutes > 0 sets/extends from NOW (not from the old deadline); 0 cancels. */
  function set(minutes, inject) {
    if (inject && inject.schedule) { schedule = inject.schedule; unschedule = inject.unschedule || ((t) => t && t.cancel && t.cancel()); }
    clear();
    const mins = Number(minutes);
    if (!(mins > 0) || mins > 24 * 60) { deadline = 0; return { running: false, remainingMs: 0 }; }
    deadline = now() + mins * 60000;
    timer = schedule(() => { timer = null; deadline = 0; onExpire(); }, mins * 60000);
    return status();
  }

  function cancel() { return set(0); }

  function status() {
    const left = deadline ? Math.max(0, deadline - now()) : 0;
    return { running: deadline > 0, remainingMs: left };
  }

  return { set, cancel, status };
}

module.exports = { createSleepTimer };
