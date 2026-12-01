import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {workstationFixture,fixtureId as id,credentialHash as hash} from './helpers/portable-workstation-fixture.mjs';

test('enrolled Portable device authority and revocable customer connections', {timeout:60000}, async t=>{
 const f=await workstationFixture();
 try{
  await f.db.exec(`
   alter table pos_portable_access_keys add column passcode_digest text default 'digest', add column capabilities text[] default array['portable.pos.use'];
   create function public.sign_in_pos_portable_access(p_access_id text,p_passcode text,p_user_agent text default null) returns jsonb language sql as $$select case when p_passcode='correct' then jsonb_build_object('key_id','${id(10)}','salon_id','${id(1)}','signature','legacy-static') else null end$$;
   create function public.pos_portable_access_signature(uuid,text) returns text language sql as $$select 'legacy-static'$$;
   create function public.pos_portable_access_salon_id(p_key_id uuid,p_session_signature text) returns uuid language sql as $$select '${id(1)}'::uuid$$;
   create function public.pos_portable_access_has_capability(p_key_id uuid,p_session_signature text,p_capability text) returns boolean language sql as $$select true$$;
   create function public.user_has_salon_permission(p_salon uuid,p_permissions text[]) returns boolean language sql as $$select coalesce(current_setting('fixture.owner',true),'false')='true'$$;
  `);
  await f.db.exec(fs.readFileSync('supabase/migrations/20261130190000_portable_device_connections.sql','utf8'));
  await f.db.exec("update portable_connection_policy set mode='enforced'");
  const enroll=async(device=id(100),secret='a'.repeat(64),pass='correct')=>(await f.db.query(`select enroll_pos_portable_device('counter', $1,$2::uuid,$3,'Front iPad','fixture') as r`,[pass,device,secret])).rows[0].r;
  const valid=async signature=>(await f.db.query('select pos_portable_access_salon_id($1::uuid,$2) as r',[id(10),signature])).rows[0].r;
  let login,station;
  await t.test('one ID accepts the original environment, rejects another and rejects incorrect passcode',async()=>{
   assert.equal(await enroll(id(100),'a'.repeat(64),'wrong'),null);
   login=await enroll();assert.equal(await valid(login.signature),id(1));
   assert.match((await enroll(id(101),'b'.repeat(64))).error,/Front iPad/);
   assert.equal((await enroll()).signature,login.signature);
   assert.equal(await valid('legacy-static'),null);
   assert.equal((await f.db.query('select pos_portable_access_has_capability($1,$2,$3) as r',[id(10),login.signature,'portable.pos.use'])).rows[0].r,true);
  });
  await t.test('one ID owns only one preserved counter; a different device cannot select it',async()=>{
   station=await f.command('create',f.staff(),{label:'Front counter',draftToken:'fixture-private-draft'});assert.ok(station.id);
   assert.equal((await f.command('create',f.staff(),{label:'Second',draftToken:'fixture-unmanaged-draft'})).status,409);
   assert.equal((await f.command('select',f.staff({deviceId:id(101)}),{workstationId:station.id})).status,401);
  });
  const actor=()=>f.staff({workstationId:station.id});
  async function pair(secret,label){const codeHash=hash('code-'+secret);const code=await f.command('code',actor(),{codeHash});assert.ok(code.id);return f.command('pair',f.pair(),{requestId:crypto.randomUUID(),codeHash,customerHash:hash(secret),label});}
  await t.test('multiple displays enroll with a single use code and only one controller',async()=>{
   const first=await pair('display-a','Customer iPad A');assert.equal(first.can_interact,true);
   const second=await pair('display-b','Customer iPad B');assert.ok(second.id);
   const a=await f.command('current',f.customer(station.id,'display-a'));
   const b=await f.command('current',f.customer(station.id,'display-b'));
   assert.equal(a.can_interact,true);assert.equal(b.can_interact,false);
   assert.equal((await f.command('allowCustomer',f.customer(station.id,'display-b'),{})).status,403);
   assert.equal((await f.command('pair',f.pair(),{requestId:crypto.randomUUID(),codeHash:hash('code-display-b'),customerHash:hash('reuse'),label:'Other'})).status,400);
   assert.equal((await f.command('current',actor())).connections.length,2);
  });
  await t.test('explicit controller transfer demotes the old screen and rotates the private stream',async()=>{
   const before=await f.command('current',actor());const b=before.connections.find(x=>x.label.endsWith('B'));
   const after=await f.command('controlCustomer',actor(),{connectionId:b.id});assert.notEqual(after.topic,before.topic);
   assert.equal((await f.command('current',f.customer(station.id,'display-a'))).can_interact,false);
   assert.equal((await f.command('current',f.customer(station.id,'display-b'))).can_interact,true);
   assert.equal((await f.command('reserveEvent',f.customer(station.id,'display-a'),{kind:'intent'})).status,403);
  });
  await t.test('remove one display permanently invalidates its saved credential without removing other displays',async()=>{
   const before=await f.command('current',actor());const b=before.connections.find(x=>x.label.endsWith('B'));
   const after=await f.command('removeCustomer',actor(),{connectionId:b.id});assert.notEqual(after.topic,before.topic);
   assert.equal((await f.command('current',f.customer(station.id,'display-b'))).status,401);
   assert.equal((await f.command('current',f.customer(station.id,'display-a'))).can_interact,false);
   assert.equal(after.connections.length,1);
  });
  await t.test('owner authority is required; release fences the old session and preserves its draft',async()=>{
   await assert.rejects(()=>f.db.query("select manage_portable_device('release',$1)",[id(10)]),/permission required/);
   await f.db.exec("select set_config('fixture.owner','true',false)");
   await f.db.query("select manage_portable_device('release',$1)",[id(10)]);
   assert.equal(await valid(login.signature),null);
   assert.equal((await f.command('current',actor())).status,401);
   const next=await enroll(id(101),'b'.repeat(64));assert.ok(next.signature);assert.notEqual(next.signature,login.signature);
   const moved=await f.command('select',f.staff({deviceId:id(101),credentialHash:hash('new-writer')}),{workstationId:station.id});
   assert.equal(moved.draft_id,station.draft_id);
   assert.equal(await valid(login.signature),null);
   assert.equal((await f.command('current',f.customer(station.id,'display-a'))).id,station.id);
  });
  await t.test('anonymous callers cannot bypass the workstation server or Owner management',async()=>{
   await assert.rejects(()=>f.command('current',actor(),{},'anon'),/permission denied/);
   assert.equal((await f.db.query("select has_function_privilege('anon','public.manage_portable_device(text,uuid,text,uuid)','EXECUTE') as r")).rows[0].r,false);
  });
  await t.test('Owner resolves legacy multiple counters explicitly; a Portable login cannot pick another counter',async()=>{
   const legacyId=id(700);
   await f.db.query(`insert into portable_workstations(id,salon_id,key_id,draft_id,label,writer_hash,writer_device) values($1,$2,$3,$4,'Legacy counter',$5,$6)`,[legacyId,id(1),id(10),id(31),hash('legacy'),id(777)]);
   const movedActor=f.staff({deviceId:id(101),credentialHash:hash('new-writer')});
   assert.equal((await f.command('select',movedActor,{workstationId:legacyId})).status,409);
   await assert.rejects(()=>f.db.query("select manage_portable_device('release',$1,null,$2)",[id(20),legacyId]),/belonging to this POS ID/);
   const before=(await f.db.query('select count(*) as n from pos_live_drafts')).rows[0].n;
   await f.db.query("select manage_portable_device('release',$1,null,$2)",[id(10),station.id]);
   const registration=await enroll(id(101),'b'.repeat(64));assert.equal(registration.workstation_id,station.id);
   assert.equal((await f.command('select',movedActor,{workstationId:legacyId})).status,409);
   assert.equal((await f.command('select',movedActor,{workstationId:station.id})).draft_id,station.draft_id);
   assert.equal((await f.db.query('select count(*) as n from pos_live_drafts')).rows[0].n,before);
  });
  await t.test('Owner removes a Customer grant server-side and rotates its private channel',async()=>{
   const before=(await f.db.query('select topic from portable_workstations where id=$1',[station.id])).rows[0].topic;
   const customerId=(await f.db.query('select id from portable_customer_connections where workstation_id=$1',[station.id])).rows[0].id;
   await f.db.query("select manage_portable_device('removeCustomer',$1,null,$2)",[id(10),customerId]);
   assert.equal((await f.command('current',f.customer(station.id,'display-a'))).status,401);
   assert.notEqual((await f.db.query('select topic from portable_workstations where id=$1',[station.id])).rows[0].topic,before);
  });
 }finally{await f.close();}
});
