// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Loaded both by Node (main process, tests) and, through app/lib/js/shim.js, by the sandboxed shell page.
(function () {
"use strict";
// One-time cleanup of credentials that old releases wrote to the soundcloud.com origin's localStorage
// (lastfm_api_key, lastfm_shared_secret, lastfm_session_key, lastfm_username, lastfm_pending_token...).
// Never reads, returns or logs values - only key names are touched.

/** Remove every `lastfm_*` key from a Storage-like object. Returns the number of keys removed. */
function purgeLegacyLastfm(storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (typeof k === "string" && k.startsWith("lastfm_")) keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
  return keys.length;
}

/** Source for guest-page execution; evaluates to the removed-key count (a number, never a value). */
function legacyPurgeScript() {
  return `(${purgeLegacyLastfm.toString()})(window.localStorage)`;
}

module.exports = { purgeLegacyLastfm, legacyPurgeScript };
})();
