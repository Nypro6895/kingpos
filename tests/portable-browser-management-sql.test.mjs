import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';
const old=(f,action,key=null,pin=null)=>f.sql('select manage_portable_pair($1,$2,$3,null,$4) as r',[action,f.id(1),key,pin]).then(r=>r[0].r);

test('platform metadata is historical only; the same ID moves between Safari and Windows after Owner signout',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const pair=(await f.manage('create',null,'any-platform','0123')).pairs.find(p=>p.accessId==='any-platform');
  await f.db.query("insert into portable_pair_management_scopes(key_id,management_scope) values($1,'browser')",[pair.id]);
  const admission=await f.enroll('any-platform','0123',f.id(600),'a'.repeat(64),'Electron/44.0.0');assert.ok(admission.key_id);
  assert.ok((await f.enroll('any-platform','0123',f.id(601),'b'.repeat(64),'Safari iPad')).error,'active POS slot is not silently taken over');
  const before=(await f.db.query('select passcode_digest from pos_portable_access_keys where id=$1',[pair.id])).rows[0].passcode_digest;
  await f.manage('signout',pair.id);
  const next=await f.enroll('any-platform','0123',f.id(601),'b'.repeat(64),'Safari iPad');assert.ok(next.key_id);assert.notEqual(next.enrollment_generation,admission.enrollment_generation);
  assert.equal((await f.db.query('select passcode_digest from pos_portable_access_keys where id=$1',[pair.id])).rows[0].passcode_digest,before);
  await f.db.query("update portable_pair_management_scopes set management_scope='windows' where key_id=$1",[pair.id]);
  await f.manage('signout',pair.id);assert.ok((await f.enroll('any-platform','0123',f.id(602),'c'.repeat(64),'Safari iPad')).key_id);
  const item=(await f.manage('list')).pairs.find(p=>p.id===pair.id);assert.equal(Object.hasOwn(item,'managementScope'),false);
 }finally{await f.close();}
});

test('retry receipts prevent a lost Owner response from evicting newer POS and Customer sessions',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const createRequest=randomUUID();const created=await f.manage('create',null,'retry-owner','1234',f.id(1),createRequest),pair=created.pairs.find(p=>p.accessId==='retry-owner');
  assert.equal((await f.manage('create',null,'retry-owner','1234',f.id(1),createRequest)).replayed,true);
  const pos=await f.openPOS('retry-owner','1234'),request=randomUUID();
  await f.customer('retry-owner','1234',request,'c'.repeat(64));
  const mutation=randomUUID();assert.equal((await f.manage('signout',pair.id,null,null,f.id(1),mutation)).replayed,false);
  assert.equal((await f.command('current',pos.actor)).status,401);
  const next=await f.enroll('retry-owner','1234',f.id(601),'d'.repeat(64),'Electron/44.0');assert.ok(next.key_id);
  const actor=f.staff({keyId:pair.id,deviceId:f.id(601),enrollmentGeneration:next.enrollment_generation,credentialHash:f.hash('new-session-writer')});
  assert.equal((await f.command('select',actor,{workstationId:pos.station.id})).id,pos.station.id);actor.workstationId=pos.station.id;
  const customer=await f.customer('retry-owner','1234',randomUUID(),'e'.repeat(64));assert.equal(customer.id,pos.station.id);
  assert.equal((await f.manage('signout',pair.id,null,null,f.id(1),mutation)).replayed,true);
  assert.equal((await f.command('current',actor)).id,pos.station.id,'replay cannot revoke the newer valid POS');
  assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where id=$1',[customer.connection_id])).rows[0].n,1);
  assert.equal((await f.manage('delete',pair.id,null,null,f.id(1),mutation)).status,409,'the same UUID cannot be reused for another action');
  const pinRequest=randomUUID();assert.equal((await f.manage('passcode',pair.id,null,'5678',f.id(1),pinRequest)).replayed,false);
  const newPIN=await f.enroll('retry-owner','5678',f.id(602),'f'.repeat(64));assert.ok(newPIN.key_id);
  assert.equal((await f.manage('passcode',pair.id,null,'5678',f.id(1),pinRequest)).replayed,true,'replay occurs before same-PIN rejection');
  assert.equal((await f.db.query('select revoked_at from portable_device_enrollments where key_id=$1',[pair.id])).rows[0].revoked_at,null);
  assert.equal((await f.manage('passcode',pair.id,null,'6789',f.id(1),pinRequest)).status,409);
  const deletion=randomUUID();await f.manage('delete',pair.id,null,null,f.id(1),deletion);assert.equal((await f.manage('delete',pair.id,null,null,f.id(1),deletion)).replayed,true);
 }finally{await f.close();}
});

test('retired management entry points and raw Owner authority writes cannot bypass safe ID management',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const pair=(await f.manage('create',null,'owner-only','1234')).pairs.find(p=>p.accessId==='owner-only');
  for(const action of ['create','createWindows','protectWindows','convertBrowser','release','reset','signout','passcode','delete'])assert.equal((await old(f,action,pair.id,'5678')).status,426);
  assert.ok((await old(f,'list')).pairs);
  await assert.rejects(()=>f.sql('select manage_browser_portable_pairs($1,$2,$3)',['signoutAll',f.id(1),randomUUID()]),/permission denied/);
  for(const action of ['release','removeCustomer','rename'])assert.equal((await f.sql('select manage_portable_device($1,$2,null,null) as r',[action,f.id(10)]))[0].r.status,426,'legacy keys do not retain an unsafe mutator');
  await assert.rejects(()=>f.sql('update pos_portable_access_keys set is_active=false where id=$1',[pair.id]),/Update the Owner app/);
  await assert.rejects(()=>f.sql('update pos_portable_access_keys set is_active=false where id=$1',[f.id(10)]),/Update the Owner app/);
  await assert.rejects(()=>f.sql("insert into pos_portable_access_keys(salon_id,access_id,passcode_salt,passcode_digest,pair_mode) values($1,'raw-legacy','salt','hash',false)",[f.id(1)]),/Update the Owner app/);
  assert.equal((await f.sql('delete from pos_portable_access_keys where id=$1 returning id',[f.id(10)])).length,0);
  await f.sql('update pos_portable_access_keys set last_logout_at=now() where id=$1',[pair.id]);
  for(const role of ['anon','service_role'])await assert.rejects(()=>f.sql('select manage_portable_id($1,$2,$3,null,null,$4)',['signout',f.id(1),pair.id,randomUUID()],role),/permission denied/);
  assert.equal((await f.manage('signout',pair.id,null,null,f.id(1),null)).status,400);
  await assert.rejects(()=>f.sql('select * from portable_id_management_receipts'),/permission denied/);
  await f.db.exec("select set_config('fixture.owner','false',false)");await assert.rejects(()=>f.manage('signout',pair.id),/permission/);
 }finally{await f.close();}
});
