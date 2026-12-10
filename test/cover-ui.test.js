const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('adaptive picker honestly advertises a multi-colour split preview',()=>{
 const T=require('../core/themes'),M=require('../core/theme-preview');
 for(const id of ['cover','cover-light']){const m=M.previewModel(T.getTheme(id),T.resolve(id));assert.equal(m.note,'Follows the cover');assert.equal(m.palettes.length,3);assert.equal(new Set(m.palettes.map(p=>p.bg)).size,3);}
 assert.match(read('app/lib/js/ui.js'),/m\.palettes/);
 const groups=M.groups(T.THEMES),adaptive=groups.find(g=>g.title==='Adaptive');assert.ok(adaptive,'missing Adaptive group');assert.deepEqual(adaptive.themes.map(t=>t.id),['cover']);
 assert.equal(groups.flatMap(g=>g.themes).filter(t=>T.isCover(t.id)).length,1,'one Cover choice; scheme follows macOS');
});
test('mini-player preserves Cover identity so its play button uses the palette accent rather than Graphite text',()=>{
 const T=require('../core/themes');assert.equal(T.miniTheme('cover').adaptive,true);assert.equal(T.miniTheme('graphite').adaptive,false);
 assert.match(read('src/mini/mini.js'),/dataset\.cover/);assert.match(read('src/mini/mini.css'),/data-cover="on"/);
});
test('Cover CSS keeps the real page layout, opaque foundation, dark hero and accent play button; shell has cover thumbnails',()=>{
 const css=read('themes/tunely-cover.css');assert.match(css,/var\(--cx-hero-scrim\)/);assert.match(css,/var\(--cx-accent\)/);assert.match(css,/var\(--cx-on-accent\)/);
 assert.match(read('app/lib/js/sidebar.js'),/coverthumb/);assert.match(read('app/lib/css/looks.css'),/data-cover="on"/);assert.match(read('app/lib/css/looks.css'),/56px/);
 assert.ok(read('app/lib/css/looks.css').includes('html[data-cover="on"] #lyricshowcase #lyriccol .lyricactive { color: var(--cx-accent-ink); }'),'the actual current-line class from lyrics.js must receive accent ink');
});
