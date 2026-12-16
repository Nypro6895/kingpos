import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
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
test('Portable operator messages use whole translations before broad fallback templates',()=>{
 const copy={
  'Phone or name':'Số điện thoại hoặc tên',
  'Use as walk-in':'Chuyển thành khách không hẹn',
  'Needs confirmation':'Cần xác nhận',
  'Mark viewed':'Đánh dấu đã xem',
  'All POS devices':'Tất cả máy POS',
  'Upload not confirmed. This saved change will retry.':'Chưa xác nhận được đồng bộ. Thay đổi đã lưu sẽ được thử lại.',
  'Ask the owner to restore access. This change is saved.':'Nhờ chủ tiệm khôi phục quyền truy cập. Thay đổi đã được lưu.',
 };
 for(const [english,vietnamese]of Object.entries(copy)){
  assert.equal(translate(english,true),vietnamese);
  assert.equal(translate(english,false),english);
 }
});
test('Portable translated counts, estimated money and confirmation keep dynamic values exact',()=>{
 assert.equal(translate('POS notifications, 3 needing attention',true),'Thông báo POS, 3 mục cần xử lý');
 assert.equal(translate('Showing 20 of 23 saved changes.',true),'Đang hiển thị 20 trong 23 thay đổi đã lưu.');
 assert.equal(translate('Est. $65.00',true),'Tạm tính $65.00');
 assert.equal(translate('Appointment for Drako Nguyen confirmed.',true),'Đã xác nhận lịch hẹn của Drako Nguyen.');
});
test('every literal Portable sync failure message has an exact translation instead of a partial fallback',()=>{
 const source=ts.createSourceFile('portable-counter-attention.ts',readFileSync('lib/portable-counter-attention.ts','utf8'),ts.ScriptTarget.Latest,true);
 const failure=source.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='portableSyncFailure');
 assert.ok(failure,'the audited classifier exists');
 const messages=new Set();
 function strings(node){if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))messages.add(node.text);else ts.forEachChild(node,strings);}
 function visit(node){if(ts.isPropertyAssignment(node)&&node.name.getText(source)==='message')strings(node.initializer);else ts.forEachChild(node,visit);}
 visit(failure);
 assert.ok(messages.size>=8,'audit all fixed auth, recovery, storage, conflict, permission, configuration and retry messages');
 for(const english of messages){
  assert.ok(Object.hasOwn(module.exports.VIETNAMESE_UI,english),`missing full message: ${english}`);
  assert.notEqual(translate(english,true),english);
  assert.equal(translate(english,false),english);
 }
});
