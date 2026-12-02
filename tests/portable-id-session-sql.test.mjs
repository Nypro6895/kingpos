import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';

test('Owner signout revokes legacy static signatures without changing PIN and permits a fresh crossplatform session',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const legacy=(await f.sql("select sign_in_pos_portable_access('legacy-counter','legacy-pass',null) as r",[],'anon'))[0].r;
  assert.ok(legacy.signature);assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[f.id(10),legacy.signature],'anon'))[0].r,f.id(1));
  const actor=f.staff(),station=await f.command('create',actor,{label:'Legacy slot',draftToken:'fixture-private-draft'});assert.ok(station.id);actor.workstationId=station.id;
  await f.manage('signout',f.id(10));
  assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[f.id(10),legacy.signature],'anon'))[0].r,null);
  assert.equal((await f.command('current',actor)).status,401);
  await assert.rejects(()=>f.sql("select sign_in_pos_portable_access('legacy-counter','legacy-pass',null)",[],'anon'),/Update Reylumi Portable/);
  const next=await f.enroll('legacy-counter','legacy-pass',f.id(610),'d'.repeat(64),'Electron/44.0');assert.ok(next.signature);assert.notEqual(next.signature,legacy.signature);
  assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[f.id(10),next.signature],'anon'))[0].r,f.id(1));
  const fresh=f.staff({deviceId:f.id(610),enrollmentGeneration:next.enrollment_generation,credentialHash:f.hash('new-legacy-writer')});
  assert.equal((await f.command('select',fresh,{workstationId:station.id})).id,station.id);
  assert.equal((await f.command('current',actor)).status,401);
 }finally{await f.close();}
});

test('signout rotates only ID-owned station and mapped draft bearers, preserving row IDs/payload and scoped recovery aliases',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  await f.db.exec('alter table pos_live_drafts add column fixture_payload jsonb');
  const pos=await f.openPOS('legacy-counter','legacy-pass',f.id(100));
  await f.db.query('update pos_workspace_drafts set device_id=$1 where key_id=$2 and draft_id=$3',[f.id(102),f.id(10),pos.station.draft_id]);
  const unbound=(await f.db.query('insert into pos_live_drafts(salon_id,token,fixture_payload) values($1,$2,$3) returning *',[f.id(1),'mapped-unbound-token',{operationId:'original-operation',total:95,tip:7}])).rows[0];
  await f.db.query('insert into pos_workspace_drafts values($1,$2,$3)',[f.id(10),f.id(103),unbound.id]);
  await f.db.query('update pos_live_drafts set fixture_payload=$1 where id=$2',[{operationId:'original-station-operation',lines:[{amount:30}],total:30},pos.station.draft_id]);
  const ids=[pos.station.draft_id,unbound.id,f.id(31),f.id(40)],before=(await f.db.query('select to_jsonb(d) as r from pos_live_drafts d where id=any($1::uuid[]) order by id',[ids])).rows.map(x=>x.r);
  await f.manage('signout',f.id(10));
  const after=(await f.db.query('select to_jsonb(d) as r from pos_live_drafts d where id=any($1::uuid[]) order by id',[ids])).rows.map(x=>x.r);
  for(const old of before){const current=after.find(x=>x.id===old.id);const scoped=[pos.station.draft_id,unbound.id].includes(old.id);
   if(scoped){assert.notEqual(current.token,old.token);assert.equal((await f.db.query('select id from pos_live_drafts where token=$1',[old.token])).rows.length,0,'old public bearer no longer resolves');}
   else assert.equal(current.token,old.token,'unmapped Owner/other-ID drafts are untouched');
   const {token:oldToken,...oldData}=old,{token:newToken,...newData}=current;assert.deepEqual(newData,oldData,'auth-token rotation cannot change financial/draft data');
  }
  const oldStation=before.find(x=>x.id===pos.station.draft_id),hash=f.hash(oldStation.token);
  const origins=(await f.db.query('select device_id from portable_retired_draft_tokens where token_hash=$1 and key_id=$2 order by device_id',[hash,f.id(10)])).rows.map(x=>x.device_id);
  assert.deepEqual(origins,[f.id(100),f.id(102)]);
  assert.equal((await f.db.query('select count(*) as n from portable_retired_draft_tokens where token_hash=$1 and key_id=$2',[hash,f.id(20)])).rows[0].n,0);
  const next=await f.enroll('legacy-counter','legacy-pass',f.id(100));const admitted=(await f.sql('select get_portable_device_admission($1,$2) as r',[f.id(10),next.signature],'anon'))[0].r;
  assert.ok(admitted.legacyDraftTokens.includes(oldStation.token));assert.ok(!admitted.legacyDraftTokens.includes(unbound.token),'another mapped origin is not automatically authorized');
  const origin103=await f.enroll('legacy-counter','legacy-pass',f.id(103),'e'.repeat(64));assert.match(origin103.error,/registered/,'known PIN does not take a current POS slot');
 }finally{await f.close();}
});

test('management UUID receipts are bound to Owner, salon, action and input without retaining plaintext PIN',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const request=randomUUID(),created=await f.manage('create',null,'owner-receipt','0123',f.id(1),request),pair=created.pairs.find(p=>p.accessId==='owner-receipt');assert.ok(pair.id);
  const receipt=(await f.db.query('select * from portable_id_management_receipts where request_id=$1',[request])).rows[0];
  assert.equal(receipt.owner_id,f.id(999));
  const identities=(await f.db.query('select auth.uid() as auth_id,public.current_public_user_id() as profile_id')).rows[0];
  assert.equal(identities.auth_id,f.id(6999));assert.equal(identities.profile_id,f.id(999));
  assert.notEqual(identities.auth_id,identities.profile_id);
  assert.equal((await f.db.query('select created_by from pos_portable_access_keys where id=$1',[pair.id])).rows[0].created_by,identities.profile_id);
  assert.match(receipt.input_hmac,/^[a-f0-9]{64}$/);assert.match(receipt.request_salt,/^[a-f0-9]{64}$/);assert.equal(JSON.stringify(receipt).includes('"0123"'),false);
  assert.equal((await f.manage('create',null,'owner-receipt','9999',f.id(1),request)).status,409);
  await assert.rejects(()=>f.manage('create',null,'owner-receipt','0123',f.id(2),request),/permission/);
  await f.db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$select '${f.id(6998)}'::uuid$$`);
  assert.equal((await f.manage('create',null,'owner-receipt','0123',f.id(1),request)).status,409);
 }finally{await f.close();}
});
