const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const T = require('../core/themes');
const P = require('../core/cover-palette');
const { createThemeCss, createThemeSync } = require('../core/theme-css');
const seeds = h => ({ count: 100, share: 1, seeds: [{ h, C: .15, w: 1 }] });

test('Cover registry, persisted ids and system scheme preserve the adaptive family', () => {
  assert.equal(T.getTheme('cover').id, 'cover');
  assert.equal(T.normaliseTheme('cover-light'), 'cover-light');
  assert.equal(T.startTheme({savedTheme:'cover-light', savedAuto:false, prefersDark:true}).theme, 'cover');
  assert.equal(T.startTheme({savedTheme:'cover', savedAuto:false, prefersDark:false}).theme, 'cover-light');
  assert.equal(T.usesArtwork('cover'), true);
  assert.equal(T.usesAccent('cover'), false);
});

test('every palette token maps to CSS, shell and mini; waveform uses its own dark colour', () => {
  for (const scheme of ['dark','light']) {
    const id = scheme === 'dark' ? 'cover' : 'cover-light';
    const palette = P.derive(seeds(140), scheme);
    const r = T.resolve(id, 'rose', {palette});
    for (const k of P.TOKENS.filter(k => !['--cx-accent-ink','--cx-error','--cx-warn','--cx-ok'].includes(k))) assert.equal(r.vars[k], palette.vars[k], k);
    assert.equal(r.glass, false);
    assert.equal(r.look, 'clean');
    assert.match(r.vars['--cx-waveform-filter'], /url\(/);
    for (const [k,v] of Object.entries(T.miniTheme(id, null, {palette}).vars)) {
      if (!k.startsWith('--cx-field-')) assert.equal(v, r.vars[k], k);
    }
    assert.ok(T.themeVarsCss(id, null, {palette}).includes('--cx-bg:'+palette.colours.bg));
    assert.equal(T.waveformCss(id, null, {palette}), require('../core/waveform-tint').filterCss({played:palette.colours.waveform}));
    const { parseHex, contrast, over } = T.color;
    for (const surface of ['bg','raise','panel']) for (const k of ['--cx-accent-ink','--cx-error','--cx-warn','--cx-ok']) {
      assert.ok(contrast(parseHex(r.vars[k]), over(scheme==='dark'?[255,255,255]:[0,0,0], .1, parseHex(palette.colours[surface]))) >= 4.5, k);
    }
  }
});

test('Cover module is registered before themes and reader', () => {
  const html = fs.readFileSync(require('node:path').join(__dirname,'../app/index.html'),'utf8');
  assert.ok(html.indexOf('../core/cover-palette.js') > 0);
  assert.ok(html.indexOf('../core/cover-palette.js') < html.indexOf('../core/themes.js'));
  assert.ok(html.indexOf('../core/cover-theme.js') < html.indexOf('lib/js/artwork-accent.js'));
});

function env() {
  const { createCoverTheme } = require('../core/cover-theme');
  let time = 0, n = 0, scheme = 'dark', active = true;
  const jobs = new Map(), live = new Map(); let shell, mini;
  const opts = art => art && typeof art === 'object' ? {palette:art} : undefined;
  const id = () => active ? scheme==='dark'?'cover':'cover-light' : 'graphite';
  const view = {insertCSS:async css => {const k=++n;live.set(k,css);return k;},removeInsertedCSS:async k=>live.delete(k)};
  const sync = createThemeSync({themeCss:createThemeCss(view),artCss:createThemeCss(view),readSheets:async()=>[],tokensCss:art=>[T.themeVarsCss(id(),null,opts(art))],paintShell:art=>{shell=T.resolve(id(),null,opts(art));mini=T.miniTheme(id(),null,opts(art));}});
  const c = createCoverTheme({emit:p=>sync.setArt(p),now:()=>time,schedule:(f,ms)=>{const k=++n;jobs.set(k,{f,at:time+ms});return k;},cancel:k=>jobs.delete(k)});
  async function advance(ms) {const end=time+ms;for (;;) {const next=[...jobs].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;time=next[1].at;jobs.delete(next[0]);await next[1].f();}time=end;}
  function agree() {const css=[...live.values()].join('\n');for(const k of ['--cx-bg','--cx-text','--cx-muted','--cx-accent','--cx-panel']) {const matches=[...css.matchAll(new RegExp(k+':([^;]+);','g'))];assert.equal(matches.at(-1)[1],shell.vars[k],k);assert.equal(mini.vars[k],shell.vars[k],k);}}
  return {c,jobs,advance,agree,sync,get shell(){return shell;},async configure(o={}) {if(o.active!==undefined)active=o.active;if(o.scheme)scheme=o.scheme;await c.configure({active,scheme,reducedMotion:o.reducedMotion===true});await sync.applyTheme();},get time(){return time;}};
}
const pixels = (r,g,b,a=255) => new Uint8ClampedArray([r,g,b,a]);
test('inactive Cover controller never erases a glass artwork accent on a theme reapply', async () => {
  const {createCoverTheme}=require('../core/cover-theme');const emitted=[];
  const c=createCoverTheme({emit:async p=>emitted.push(p),now:()=>0,schedule:()=>1,cancel:()=>{}});
  await c.configure({active:false,scheme:'dark'});await c.configure({active:false,scheme:'light'});
  assert.equal(emitted.length,0,'no Cover state existed: the glass accent must be left alone');
  await c.configure({active:true,scheme:'dark',reducedMotion:true});await c.configure({active:false,scheme:'dark'});
  assert.equal(emitted.at(-1),null,'leaving Cover clears its rule');const n=emitted.length;
  await c.configure({active:false,scheme:'dark'});assert.equal(emitted.length,n);
});

test('track change during fade restarts from displayed palette, then stops all timers', async () => {
  const e=env();await e.configure();await e.c.accept('a',pixels(0,200,30),1,1);await e.advance(300);e.agree();
  const before=e.shell.vars['--cx-bg'];await e.c.accept('b',pixels(0,40,220),1,1);assert.equal(e.shell.vars['--cx-bg'],before);await e.advance(600);e.agree();assert.equal(e.jobs.size,0);
  assert.equal(e.shell.vars['--cx-bg'],P.derive(P.analyse(pixels(0,40,220),1,1),'dark').colours.bg);
});

test('theme swap during fade and Cover -> Graphite -> Cover clear every override', async () => {
  const e=env();await e.configure();await e.c.accept('a',pixels(200,10,10),1,1);await e.advance(100);await e.configure({active:false});await e.advance(1000);e.agree();
  assert.deepEqual(e.shell.vars,T.resolve('graphite').vars);assert.equal(e.jobs.size,0);
  await e.configure({active:true});await e.advance(600);e.agree();assert.notEqual(e.shell.vars['--cx-bg'],T.resolve('graphite').vars['--cx-bg']);
});

test('failed cover, no cover, transparent, grey and recovery; stale read is blocked', async () => {
  const e=env();await e.configure({reducedMotion:true});await e.c.accept('a',pixels(0,200,40),1,1);e.agree();
  await e.c.pending('b');await e.advance(1500);e.agree();assert.equal(e.shell.vars['--cx-bg'],P.fallbackPalette('dark').colours.bg);
  await e.c.accept('b',null,1,1);e.agree();await e.c.accept('b',pixels(30,70,240),1,1);e.agree();assert.notEqual(e.shell.vars['--cx-bg'],P.fallbackPalette('dark').colours.bg);
  await e.c.pending('c');assert.equal(await e.c.accept('b',pixels(10,200,0),1,1),false);
  await e.c.accept('c',pixels(1,1,1,0),1,1);assert.equal(e.shell.vars['--cx-bg'],P.fallbackPalette('dark').colours.bg);
  await e.c.accept('grey',pixels(128,128,128),1,1);assert.notEqual(e.shell.vars['--cx-bg'],P.fallbackPalette('dark').colours.bg);
  await e.c.pending('');e.agree();assert.equal(e.shell.vars['--cx-bg'],P.fallbackPalette('dark').colours.bg);
});

test('reduced motion changes atomically without fade jobs, scheme changes use cached analysis', async () => {
  const e=env();await e.configure({reducedMotion:true});await e.c.accept('a',pixels(0,200,10),1,1);e.agree();assert.equal(e.jobs.size,0);
  await e.configure({scheme:'light',reducedMotion:true});e.agree();assert.equal(e.shell.scheme,'light');assert.equal(e.jobs.size,0);
});

test('analysis cache is LRU bounded at 50, failed reads do not poison recovery', async () => {
  const e=env();await e.configure({reducedMotion:true});
  for(let i=0;i<51;i++)await e.c.accept('url'+i,pixels(i,180,30),1,1);
  assert.equal(e.c.cacheSize,50);assert.equal(e.c.cached('url0'),false);assert.equal(e.c.cached('url1'),true);
  await e.c.accept('url1',null,1,1);await e.c.accept('url52',pixels(10,40,100),1,1);assert.equal(e.c.cached('url2'),false);
  await e.c.accept('fail',null,1,1);assert.equal(e.c.cached('fail'),false);assert.equal(e.jobs.size,0);
});
