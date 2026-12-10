// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
"use strict";
// Keep a remembered window position on-screen when monitors change.

/**
 * @param {{x:number,y:number,width:number,height:number}|null} saved
 * @param {Array<{x:number,y:number,width:number,height:number}>} workAreas
 * @param {{width:number,height:number}} size fallback size
 */
function fitBounds(saved, workAreas, size) {
  const primary = workAreas[0] || { x: 0, y: 0, width: 1280, height: 800 };
  const def = { x: primary.x + primary.width - size.width - 24, y: primary.y + primary.height - size.height - 24, width: size.width, height: size.height };
  if (!saved || ![saved.x, saved.y].every(Number.isFinite)) return def;
  const b = { x: saved.x, y: saved.y, width: size.width, height: size.height };
  const visible = workAreas.some((a) => b.x + 40 < a.x + a.width && b.x + b.width - 40 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height);
  return visible ? b : def;
}

/**
 * Restore the main window: saved size (clamped to [min, work area]) and position (only if it is
 * still reachable on some display). A missing x/y means "let the OS place it".
 * @returns {{x?:number,y?:number,width:number,height:number,maximized:boolean}}
 */
function fitWindowState(saved, workAreas, def, min) {
  const ok = saved && typeof saved === "object" ? saved : {};
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  const primary = workAreas[0] || { x: 0, y: 0, width: 1280, height: 800 };
  const maxW = Math.max(...workAreas.map((a) => a.width), primary.width);
  const maxH = Math.max(...workAreas.map((a) => a.height), primary.height);
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const out = {
    width: num(ok.width) ? clamp(Math.round(ok.width), min.width, maxW) : def.width,
    height: num(ok.height) ? clamp(Math.round(ok.height), min.height, maxH) : def.height,
    maximized: ok.maximized === true,
  };
  if (num(ok.x) && num(ok.y)) {
    const reachable = workAreas.some((a) => ok.x + 100 < a.x + a.width && ok.x + out.width - 100 > a.x && ok.y >= a.y - 10 && ok.y + 40 < a.y + a.height);
    if (reachable) { out.x = Math.round(ok.x); out.y = Math.round(ok.y); }
  }
  return out;
}

module.exports = { fitBounds, fitWindowState };
