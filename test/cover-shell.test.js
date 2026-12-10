const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const path=require('node:path');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
test('shell wires full palette into sync and dedicated mini IPC on every paint, never through SoundCloud',()=>{
 const s=read('app/lib/js/startup.js');assert.match(s,/palette:\s*art/);assert.match(s,/createCoverTheme\(/);assert.match(s,/reportPalette\(/);
 assert.match(read('src/shell/preload.js'),/reportPalette:/);assert.match(read('main.js'),/shellIpc\.on\("tunely-palette"/);
 assert.match(read('main.js'),/miniTheme\(uiState.theme, t.accent, coverOpts\)/);
 assert.match(s,/isCover\(settings.theme\)/);assert.match(s,/coverTheme\(systemDark.matches\)/);
});
test('Cover reads existing pixels once, debounces skips, ignores old decoding and returns cached URLs without another image',async()=>{
 const images=[],timers=new Map(),calls=[];let n=0;
 const ctx={console,settings:{theme:'cover',artaccent:false,accent:'sea-glass'},tunelyThemes:require('../core/themes'),tunelyRequire:id=>require(path.join(root,'core',path.basename(id))),applyArtAccent(){},
 tunelyCover:{configure:async()=>{},pending:async u=>calls.push(['pending',u]),cached:u=>u.endsWith('cached.jpg'),accept:async(...a)=>calls.push(['accept',...a])},
 Image:function(){const i={set src(v){images.push(i);i.url=v;}};return i;},
 setTimeout:(f,ms)=>{const id=++n;timers.set(id,{f,ms});return id;},clearTimeout:id=>timers.delete(id),window:{addEventListener(){}},
 document:{createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(64*64*4)})})})}};
 vm.createContext(ctx);vm.runInContext(read('app/lib/js/artwork-accent.js')+';globalThis.art=tunelyArtwork;',ctx);
 const a='https://i1.sndcdn.com/a.jpg',b='https://i1.sndcdn.com/b.jpg';
 await ctx.art.onCover(a);await ctx.art.onCover(b);assert.equal(images.length,0);
 const debounce=[...timers].find(([,t])=>t.ms===250);assert.ok(debounce);timers.delete(debounce[0]);debounce[1].f();await Promise.resolve();assert.equal(images.length,1);assert.equal(images[0].url,b);
 images[0].onload();await Promise.resolve();await Promise.resolve();const accepted=calls.filter(c=>c[0]==='accept');assert.equal(accepted.length,1);assert.equal(accepted[0][1],b);assert.equal(accepted[0][2].length,64*64*4);
 await ctx.art.onCover('https://i1.sndcdn.com/cached.jpg');assert.equal(images.length,1);assert.equal([...timers.values()].filter(t=>t.ms===250).length,0);
});
