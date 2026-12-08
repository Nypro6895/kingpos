import test from 'node:test';
import assert from 'node:assert/strict';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';

test('an applied but lost enrollment response resumes only the same browser proof; Owner revocation still wins',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const created=await f.manage('create',null,'admission-retry','0012'),key=created.pairs.find(p=>p.accessId==='admission-retry').id;
  const first=await f.enroll('admission-retry','0012',f.id(900),'a'.repeat(64));assert.ok(first.signature);
  // Simulate a timeout after the database committed: no automatic resend. A
  // later explicit retry reuses the already-prepared browser identity proof.
  const resumed=await f.enroll('admission-retry','0012',f.id(900),'a'.repeat(64));assert.equal(resumed.signature,first.signature);assert.equal(resumed.enrollment_generation,first.enrollment_generation);
  const other=await f.enroll('admission-retry','0012',f.id(901),'b'.repeat(64));assert.ok(other.error);assert.equal(other.signature,undefined,'a supported client cannot steal another active session');
  await f.manage('signout',key);
  assert.equal((await f.sql('select get_portable_device_admission($1,$2) as r',[key,first.signature],'anon'))[0].r,null);
  const fresh=await f.enroll('admission-retry','0012',f.id(900),'a'.repeat(64));assert.ok(fresh.signature);assert.notEqual(fresh.signature,first.signature);assert.notEqual(fresh.enrollment_generation,first.enrollment_generation);
  await f.manage('passcode',key,null,'0042');assert.equal((await f.enroll('admission-retry','0012',f.id(900),'a'.repeat(64))).status,401);
  const ownerRecovered=await f.enroll('admission-retry','0042',f.id(901),'b'.repeat(64));assert.ok(ownerRecovered.signature);assert.notEqual(ownerRecovered.enrollment_generation,fresh.enrollment_generation);
 }finally{await f.close();}
});

test('a brand-new ID on the same prepared device has its own authority and no hardware occupation from the older ID',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const one=await f.manage('create',null,'admission-old','0012'),oldKey=one.pairs.find(p=>p.accessId==='admission-old').id;
  const old=await f.enroll('admission-old','0012',f.id(900),'a'.repeat(64));await f.manage('create',null,'admission-new','0042');
  const fresh=await f.enroll('admission-new','0042',f.id(900),'a'.repeat(64));assert.ok(fresh.signature);assert.notEqual(fresh.key_id,old.key_id);assert.notEqual(fresh.enrollment_generation,old.enrollment_generation);
  await f.manage('signout',oldKey);assert.equal((await f.sql('select get_portable_device_admission($1,$2) as r',[oldKey,old.signature],'anon'))[0].r,null);
  assert.equal((await f.sql('select get_portable_device_admission($1,$2) as r',[fresh.key_id,fresh.signature],'anon'))[0].r.generation,fresh.enrollment_generation,'ending an old ID never revokes the fresh ID on that device');
 }finally{await f.close();}
});
