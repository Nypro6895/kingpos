import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';

const migration='supabase/migrations/20261209053000_portable_id_name_reuse.sql';
const key=async(f,id)=>(await f.db.query('select to_jsonb(k) as r from pos_portable_access_keys k where id=$1',[id])).rows[0].r;
const rpcAuthority=async f=>(await f.db.query("select proname,proacl,proconfig,prosecdef,proargtypes::text,prorettype from pg_proc where proname in ('manage_portable_id','check_portable_pair_credentials','enroll_portable_pair_customer','revoke_portable_pair_authority') order by proname")).rows;

test('migration frees existing deleted names without rewriting historical rows or live-name reservations',{timeout:30000},async()=>{
 const f=await pairFlowFixture({nameReuseMigration:false});try{
  const old=(await f.manage('create',null,'Counter-Again','0123')).pairs.find(p=>p.accessId==='Counter-Again');
  await f.manage('delete',old.id);const before=await key(f,old.id),authority=await rpcAuthority(f);
  assert.equal((await f.manage('create',null,' counter-again ','0123')).status,409,'released source reproduces the reported bug');
  await f.db.exec(fs.readFileSync(migration,'utf8'));
  assert.deepEqual(await rpcAuthority(f),authority,'replacement definitions preserve RPC signatures, ACLs and security context');
  assert.deepEqual(await key(f,old.id),before,'applying the migration leaves historical ID text and metadata exact');
  const next=(await f.manage('create',null,'Counter-Again','0123')).pairs.find(p=>p.accessId==='Counter-Again');
  assert.notEqual(next.id,old.id);const created=await key(f,next.id);
  assert.notEqual(created.passcode_salt,before.passcode_salt);assert.notEqual(created.passcode_digest,before.passcode_digest);
  assert.equal(created.pair_deleted_at,null);assert.equal(created.is_active,true);assert.equal(created.access_id,before.access_id);
  assert.deepEqual(await key(f,old.id),before);
  await f.manage('delete',next.id);
  const third=(await f.manage('create',null,'counter-again','0123')).pairs.find(p=>p.accessId==='counter-again');
  assert.ok(third);assert.notEqual(third.id,old.id);assert.notEqual(third.id,next.id);
  assert.equal((await f.db.query("select count(*) as n from pos_portable_access_keys where lower(btrim(access_id))='counter-again'")).rows[0].n,3);
  const indexes=(await f.db.query("select indexname,indexdef from pg_indexes where tablename='pos_portable_access_keys'")).rows;
  assert.equal(indexes.some(i=>i.indexname==='pos_portable_access_keys_access_id_uidx'),false);
  assert.match(indexes.find(i=>i.indexname==='pos_portable_access_keys_undeleted_access_id_uidx').indexdef,/UNIQUE.*lower\(btrim\(access_id\)\).*WHERE \(pair_deleted_at IS NULL\)/);
 }finally{await f.close();}
});

test('same name and PIN allocate an independent pair; old staff, Customer, draft and replay proofs cannot cross identities',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  await f.db.exec('alter table pos_live_drafts add column fixture_payload jsonb');
  const createRequest=randomUUID(),name='Reusable-Pair',pin='1234';
  const old=(await f.manage('create',null,name,pin,f.id(1),createRequest)).pairs.find(p=>p.accessId===name);
  const oldPOS=await f.openPOS(name,pin),oldRequest=randomUUID(),oldSecret='b'.repeat(64);
  const oldCustomer=await f.customer(name,pin,oldRequest,oldSecret);assert.equal(oldCustomer.id,oldPOS.station.id);
  const oldActor={role:'customer',workstationId:oldPOS.station.id,credentialHash:f.hash(oldSecret),windowId:f.id(700)};
  assert.equal((await f.command('claimWindow',oldActor)).can_interact,true);
  const originalPayload={operationId:randomUUID(),lines:[{service:'fixture',amount:30}],total:30};
  await f.db.query('update pos_live_drafts set fixture_payload=$1 where id=$2',[originalPayload,oldPOS.station.draft_id]);
  const originalDraft=(await f.db.query('select * from pos_live_drafts where id=$1',[oldPOS.station.draft_id])).rows[0];
  const originalKey=await key(f,old.id),deleteRequest=randomUUID();await f.manage('delete',old.id,null,null,f.id(1),deleteRequest);
  const retiredKey=await key(f,old.id);assert.equal(retiredKey.access_id,name);assert.equal(retiredKey.label,name);assert.ok(retiredKey.pair_deleted_at);
  const fence=(await f.db.query('select * from portable_pair_credential_receipts where request_id=$1',[oldRequest])).rows[0];
  assert.equal(fence.key_id,old.id);assert.equal(fence.connection_id,null);
  const replacement=(await f.manage('create',null,name,pin)).pairs.find(p=>p.accessId===name);
  assert.notEqual(replacement.id,old.id);assert.equal(replacement.pos,null);assert.equal(replacement.customer,null);
  const nextKey=await key(f,replacement.id);assert.notEqual(nextKey.passcode_salt,originalKey.passcode_salt);assert.notEqual(nextKey.passcode_digest,originalKey.passcode_digest);
  const pos=await f.openPOS(name,pin);assert.equal(pos.admission.key_id,replacement.id);assert.notEqual(pos.station.id,oldPOS.station.id);assert.notEqual(pos.station.draft_id,oldPOS.station.draft_id);
  assert.notEqual(pos.admission.enrollment_generation,oldPOS.admission.enrollment_generation);assert.notEqual(pos.admission.signature,oldPOS.admission.signature);
  assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[old.id,oldPOS.admission.signature],'anon'))[0].r,null);
  assert.equal((await f.command('current',oldPOS.actor)).status,401);assert.equal((await f.command('current',oldActor)).status,401);
  assert.equal((await f.customer(name,pin,oldRequest,oldSecret)).status,401,'a known old successful request cannot take the replacement Customer slot');
  assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].n,0);
  const request=randomUUID(),secret='c'.repeat(64),customer=await f.customer(name,pin,request,secret);assert.equal(customer.id,pos.station.id);
  assert.equal((await f.customer(name,pin,request,secret)).connection_id,customer.connection_id,'current identity retries stay idempotent');
  assert.equal((await f.customer(name,pin,oldRequest,oldSecret)).status,401);
  assert.equal((await f.manage('create',null,name,pin,f.id(1),createRequest)).status,409,'retired create receipt never resolves to the replacement');
  assert.equal((await f.manage('delete',old.id,null,null,f.id(1),deleteRequest)).replayed,true);
  assert.equal((await f.command('current',pos.actor)).id,pos.station.id);assert.equal((await f.customer(name,pin,request,secret)).connection_id,customer.connection_id);
  assert.deepEqual(await key(f,old.id),retiredKey,'replays never revive or rewrite the deleted identity');
  const retained=(await f.db.query('select * from pos_live_drafts where id=$1',[originalDraft.id])).rows[0];
  assert.notEqual(retained.token,originalDraft.token);assert.deepEqual(retained.fixture_payload,originalPayload);assert.equal(retained.id,originalDraft.id);
  assert.equal((await f.db.query('select id from pos_live_drafts where token=$1',[originalDraft.token])).rows.length,0);
  assert.equal((await f.db.query('select count(*) as n from portable_retired_draft_tokens where key_id=$1 and token_hash=$2',[replacement.id,f.hash(originalDraft.token)])).rows[0].n,0);
  const admission=(await f.sql('select get_portable_device_admission($1,$2) as r',[replacement.id,pos.admission.signature],'anon'))[0].r;
  assert.equal(admission.legacyDraftTokens.includes(originalDraft.token),false,'recovery remains keyed by UUID, never by the reused text name');
  await assert.rejects(()=>f.db.query('update pos_portable_access_keys set is_active=true where id=$1',[old.id]),/deleted/);
 }finally{await f.close();}
});

test('normalized uniqueness reserves inactive/permanently locked names globally until explicit deletion',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  await f.db.exec(`create or replace function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select coalesce(current_setting('fixture.owner',true),'false')='true' and $1 in ('${f.id(1)}'::uuid,'${f.id(2)}'::uuid)$$`);
  const create=await f.manage('create',null,'Global-Name','1234'),old=create.pairs.find(p=>p.accessId==='Global-Name');
  assert.equal((await f.manage('create',null,' global-name ','1234',f.id(2))).status,409);
  await f.db.exec("select set_config('reylumi.pair_management','1',false)");
  await f.db.query('update pos_portable_access_keys set is_active=false where id=$1',[old.id]);
  await f.db.exec("select set_config('reylumi.pair_management','0',false)");
  assert.equal((await f.manage('create',null,'GLOBAL-NAME','1234')).status,409,'inactive is not deleted');
  await f.db.query('insert into portable_pair_security(key_id,permanently_locked_at,lock_rounds) values($1,now(),2)',[old.id]);
  assert.equal((await f.manage('create',null,'global-name','1234',f.id(2))).status,409,'locked is not deleted');
  await f.manage('delete',old.id);
  const other=(await f.manage('create',null,'GLOBAL-NAME','1234',f.id(2))).pairs.find(p=>p.accessId==='GLOBAL-NAME');assert.ok(other);assert.notEqual(other.id,old.id);
  const admitted=await f.enroll(' global-name ','1234');assert.equal(admitted.key_id,other.id);assert.equal(admitted.salon_id,f.id(2));
  assert.equal((await f.manage('signout',other.id,null,null,f.id(1))).status,404);
  assert.equal((await f.manage('create',null,'global-name','1234')).status,409);
  await f.db.exec("select set_config('reylumi.pair_management','1',false)");
  await assert.rejects(()=>f.db.query("insert into pos_portable_access_keys(salon_id,access_id,label,passcode_salt,passcode_digest,created_by,is_active,pair_mode) values($1,' global-NAME ','Attempt','salt','hash',$2,true,true)",[f.id(1),f.id(999)]),/duplicate key/,'database uniqueness protects concurrent callers independently of RPC checks');
 }finally{await f.close();}
});

test('old management request UUIDs cannot sign out or rotate a replacement with the same name',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const name='receipt-reuse',old=(await f.manage('create',null,name,'1234')).pairs.find(p=>p.accessId===name);
  const signoutRequest=randomUUID(),pinRequest=randomUUID(),deleteRequest=randomUUID();
  await f.manage('signout',old.id,null,null,f.id(1),signoutRequest);await f.manage('passcode',old.id,null,'5678',f.id(1),pinRequest);
  await f.manage('delete',old.id,null,null,f.id(1),deleteRequest);
  const replacement=(await f.manage('create',null,name,'5678')).pairs.find(p=>p.accessId===name),pos=await f.openPOS(name,'5678');
  const request=randomUUID(),secret='d'.repeat(64),customer=await f.customer(name,'5678',request,secret),before=await key(f,replacement.id);
  for(const [action,pin,receipt] of [['signout',null,signoutRequest],['passcode','5678',pinRequest],['delete',null,deleteRequest]]){
   assert.equal((await f.manage(action,old.id,null,pin,f.id(1),receipt)).replayed,true);
   assert.deepEqual(await key(f,replacement.id),before);assert.equal((await f.command('current',pos.actor)).id,pos.station.id);
   assert.equal((await f.customer(name,'5678',request,secret)).connection_id,customer.connection_id);
  }
 }finally{await f.close();}
});
