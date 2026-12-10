// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
window.__bsc = window.__bsc || function (type, value) { try { if (window.__tunelyBus) window.__tunelyBus.send(type, value); } catch (_) { /* not on soundcloud.com, or bus unavailable */ } };
window.addEventListener("click", (event) => {
  mouseClick();
});

function mouseClick() {
  __bsc("MouseClicked");
}
