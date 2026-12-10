// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// CommonJS shim for the sandboxed shell. The shell has no Node, but the pure helpers in ../core/ are plain
// CommonJS (`module.exports = ...`, shared with the main process and the tests). Each is loaded with an
// ordinary <script src>; this file lets `tunelyRequire("../core/time")` return what that script exported.
// Only ../core/*.js modules can be required - there is no fs, path, electron or anything else behind it.
(function () {
  "use strict";
  const registry = Object.create(null);
  const nameOf = (src) => String(src || "").split("/").pop().replace(/\.js(\?.*)?$/, "");
  const cur = () => nameOf(document.currentScript && document.currentScript.src);
  Object.defineProperty(window, "module", {
    configurable: false,
    value: Object.freeze({
      get exports() { const n = cur(); return registry[n] || (registry[n] = {}); },
      set exports(v) { registry[cur()] = v; },
    }),
  });
  window.tunelyRequire = function (id) {
    const m = /^\.\.?\/(?:core\/)?([\w-]+)$/.exec(String(id));
    const mod = m && registry[m[1]];
    if (!mod) throw new Error("module not available in the shell: " + id);
    return mod;
  };
})();
