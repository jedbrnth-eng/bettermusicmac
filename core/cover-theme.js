// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
(function () {
"use strict";
const P = typeof require === "function" ? require("./cover-palette") : tunelyRequire("./cover-palette");
// CSS cubic-bezier(.4,0,.2,1), solved for x. One shared clock drives all surfaces, not three CSS animations.
function ease(x) {
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 20; i++) {
    const u = 1-t, at = 3*u*u*t*.4 + 3*u*t*t*.2 + t*t*t;
    if (at < x) lo = t; else hi = t;
    t = (lo+hi)/2;
  }
  return 3*(1-t)*t*t + t*t*t;
}
function createCoverTheme({emit, now, schedule, cancel}) {
  const cache = new Map();
  let active = false, scheme = "dark", reducedMotion = false, url = "", waiting = false;
  let current = P.fallbackPalette(scheme), target = current, timer = null, deadline = null, generation = 0;
  function stop() { generation++; if (timer !== null) cancel(timer); timer = null; }
  function clearDeadline() { if (deadline !== null) cancel(deadline); deadline = null; }
  async function fade(next) {
    stop(); target = next;
    if (!active) return;
    if (reducedMotion || JSON.stringify(current.vars) === JSON.stringify(next.vars)) { current = next; await emit(next); return; }
    const from = current, start = now(), mine = generation;
    async function step() {
      timer = null;
      if (mine !== generation || !active) return;
      const t = Math.min(1, Math.max(0, (now()-start)/600));
      current = t === 1 ? next : P.mix(from, next, ease(t));
      // The waveform URL cannot interpolate. Keep the old dark accent until the midpoint.
      if (t < 1) current = {...current, vars:{...current.vars, '--cx-waveform': (t < .5 ? from : next).vars['--cx-waveform']}};
      await emit(current);
      if (mine === generation && active && t < 1) timer = schedule(step, Math.min(30, 600-(now()-start)));
    }
    timer = schedule(step, 30);
  }
  function remember(key, info) {cache.delete(key);cache.set(key,info);while(cache.size>50)cache.delete(cache.keys().next().value);}
  function cached(key) {const info=cache.get(key);if(info)remember(key,info);return info;}
  return {
    get cacheSize() {return cache.size;},
    cached(key) {return cache.has(key);},
    async configure(opts) {
      const nextScheme=opts.scheme==='light'?'light':'dark';
      const changed=active!==opts.active || scheme!==nextScheme;
      const wasActive = active;
      active=opts.active===true; scheme=nextScheme; reducedMotion=opts.reducedMotion===true;
      if (!active) {stop();clearDeadline();if (wasActive) await emit(null);return;}
      if (changed) {stop();current=P.fallbackPalette(scheme);await emit(current);await fade(P.derive(cached(url),scheme));}
      else if (reducedMotion && timer!==null) {stop();current=target;await emit(current);}
    },
    async pending(key) {
      url=typeof key==='string'?key:'';waiting=!!url;clearDeadline();stop();
      if (!active) return;
      const info=cached(url);
      if(info){waiting=false;return fade(P.derive(info,scheme));}
      if(!url){waiting=false;return fade(P.fallbackPalette(scheme));}
      deadline=schedule(async()=>{deadline=null;if(active)await fade(P.fallbackPalette(scheme));},1500);
    },
    async accept(key,data,width,height) {
      if (waiting && key!==url) return false;
      clearDeadline();waiting=false;url=typeof key==='string'?key:'';
      let info=cached(url);
      if(!info){info=P.analyse(data,width,height);if(info.count && url)remember(url,info);}
      if(active)await fade(P.derive(info,scheme));
      return true;
    },
  };
}
module.exports={createCoverTheme,ease};
})();
