import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
const built=buildSync({entryPoints:['lib/vietnamese-dictionary.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
const module={exports:{}};new Function('module','exports',built)(module,module.exports);
const translate=module.exports.translateVietnamese;

test('Vietnamese POS exposes the explicit Save action and recovery distinction',()=>{
 assert.equal(translate('Save and open',true),'Lưu và mở');
 assert.equal(translate('Save current ticket before opening another?',true),'Lưu phiếu hiện tại trước khi mở phiếu khác?');
 assert.notEqual(translate('Saved for later',true),translate('In progress',true));
 assert.match(translate('Open on this device',true),/thiết bị này/);
});
test('combined saved and recovery counts use the specific template and retain their numbers',()=>{
 const text=translate('Saved tickets (2) · 17 in progress',true);
 assert.match(text,/\(2\)/);assert.match(text,/17/);assert.doesNotMatch(text,/in progress|Saved tickets/);
 const recovery=translate('17 in progress · Available for recovery',true);
 assert.match(recovery,/17/);assert.match(recovery,/khôi phục/);
});
test('English mode and unrecognized customer/financial values remain exact',()=>{
 assert.equal(translate('Save and open',false),'Save and open');
 for(const value of ['Drako Nguyen','Avery Brooks','$45.00','4145550132'])assert.equal(translate(value,true),value);
});
