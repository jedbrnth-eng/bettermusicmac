// Guard the Electron proof harness: competing app windows steal native focus; row zero can be the active lyric.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('e2e proof launches one Electron harness at a time so keyboard focus has one owner',()=>{
 assert.ok(JSON.parse(read('package.json')).scripts['test:e2e'].includes('--test-concurrency=1'),'parallel Electron harnesses compete for native focus');
});
test('lyrics colour measurement chooses a non-active line, not row zero which may be active',()=>{
 const harness=read('test/e2e/lyrics-harness.cjs');assert.ok(harness.includes('ls.find(n => !n.classList.contains("lyricactive"))'),'inactive line colour must be measured on an inactive row');
});
