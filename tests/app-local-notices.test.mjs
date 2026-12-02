import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {APP_LOCAL_NOTICE_FILES,copyAppLocalNotices,assertAppLocalNoticeManifest,verifyAppLocalNotices} from '../scripts/app-local-notices.mjs';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fixture=async()=>{
  const root=path.resolve('artifacts/all-pending-release-20261201/notices-tests',randomUUID()),output=path.join(root,'bundle');
  await fs.mkdir(path.join(root,'public'),{recursive:true});
  return {root,output};
};
const manifestFor=expected=>({files:APP_LOCAL_NOTICE_FILES.map(name=>({path:name,mime:'text/html',...expected[name]}))});

test('the real copier includes both current authoritative notices byte-for-byte and the final verifier accepts them',async()=>{
  const {root,output}=await fixture();
  for(const name of APP_LOCAL_NOTICE_FILES)await fs.copyFile(path.join('public',name),path.join(root,'public',name));
  const expected=await copyAppLocalNotices(root,output),manifest=manifestFor(expected);
  assert.deepEqual(await verifyAppLocalNotices(root,output,manifest),expected);
  for(const name of APP_LOCAL_NOTICE_FILES)assert.equal(digest(await fs.readFile(path.join(output,name))),digest(await fs.readFile(path.join('public',name))));
});

test('a missing required source notice fails packaging before any bundle output is created',async()=>{
  const {root,output}=await fixture();
  await fs.writeFile(path.join(root,'public',APP_LOCAL_NOTICE_FILES[0]),'Synthetic notice');
  await assert.rejects(copyAppLocalNotices(root,output),/ENOENT/);
  await assert.rejects(fs.access(output),/ENOENT/);
});

test('a manifest cannot omit, duplicate, relabel or substitute a required source notice hash',async()=>{
  const expected=Object.fromEntries(APP_LOCAL_NOTICE_FILES.map(name=>[name,{bytes:5,sha256:'a'.repeat(64)}]));
  const good=manifestFor(expected).files;
  for(const invalid of [good.slice(1),[...good,good[0]],good.map((row,index)=>index?row:{...row,mime:'application/json'}),good.map((row,index)=>index?row:{...row,sha256:'b'.repeat(64)}),good.map((row,index)=>index?row:{...row,bytes:6})])assert.throws(()=>assertAppLocalNoticeManifest(invalid,expected),/Required app notice/);
});

test('final verification rejects delivered bytes changed after a valid manifest was created',async()=>{
  const {root,output}=await fixture();
  for(const name of APP_LOCAL_NOTICE_FILES)await fs.writeFile(path.join(root,'public',name),'Synthetic license text for '+name);
  const expected=await copyAppLocalNotices(root,output),manifest=manifestFor(expected);
  await fs.writeFile(path.join(output,APP_LOCAL_NOTICE_FILES[1]),'Tampered synthetic output');
  await assert.rejects(verifyAppLocalNotices(root,output,manifest),/Packaged app notice bytes/);
});
