import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {deviceFixture} from './helpers/portable-device-hardening-fixture.mjs';
test('Portable lifecycle hardening uses real SQL transactions',{timeout:60000},async t=>{
 const f=await deviceFixture();
 try{
  await t.test('prepare preserves unregistered legacy IDs, never revives a registered ID static signature',async()=>{
   assert.equal((await f.db.query('select pos_portable_access_salon_id($1,$2) as r',[f.id(20),'legacy-static'])).rows[0].r,f.id(2));
   assert.equal((await f.db.query('select pos_portable_access_salon_id($1,$2) as r',[f.id(10),'legacy-static'])).rows[0].r,null);
   await assert.rejects(()=>f.db.exec("select activate_portable_device_connections(2,true,true,true)"),/Server authority/);
   await f.db.exec("select set_config('request.jwt.claim.role','service_role',false)");
   await assert.rejects(()=>f.db.exec("select activate_portable_device_connections(null,true,true,true)"),/required before cutover/);
   await assert.rejects(()=>f.db.exec("select activate_portable_device_connections(2,false,true,true)"),/required before cutover/);
   await assert.rejects(()=>f.db.exec("select activate_portable_device_connections(2,true,true,false)"),/required before cutover/);
   await f.db.exec("select activate_portable_device_connections(2,true,true,true)");
   assert.equal((await f.db.query('select pos_portable_access_salon_id($1,$2) as r',[f.id(20),'legacy-static'])).rows[0].r,null);
  });
  let a,b;
  await t.test('Pair retry restores the same enrollment after a lost response, including after code expiry',async()=>{
   a=await f.pair('Customer A');assert.equal(a.result.can_interact,true);
   await f.db.exec("update portable_workstations set code_expires_at=now()-interval '1 minute'");
   const retry=await f.command('pair',a.pairActor,a.request);assert.equal(retry.id,f.station.id);
   assert.equal((await f.command('current',f.actor())).connections.length,1);
   assert.equal((await f.command('pair',a.pairActor,{...a.request,customerHash:f.hash('wrong-secret')})).status,409);
  });
  await t.test('a second Customer receives view-only immediately, not only after a later Current read',async()=>{
   b=await f.pair('Customer B');assert.equal(b.result.can_interact,false);
   assert.equal((await f.command('current',b.actor)).can_interact,false);
   assert.equal((await f.command('pair',f.pairActor(),{...b.request,requestId:randomUUID()})).status,400);
  });
  await t.test('duplicate display names require an explicit replacement code and do not consume a normal code',async()=>{
   const codeHash=f.hash(randomUUID()),request={requestId:randomUUID(),codeHash,customerHash:f.hash(randomUUID()),label:' customer a '},actor=f.pairActor();
   await f.command('code',f.actor(),{codeHash});assert.equal((await f.command('pair',actor,request)).status,409);
   assert.ok((await f.command('pair',actor,{...request,label:'Customer unique'})).id);
  });
  await t.test('only one document sharing the Customer cookie can mutate; expiry and release are scoped',async()=>{
   const one={...a.actor,windowId:f.id(801)},two={...a.actor,windowId:f.id(802)};
   assert.equal((await f.command('claimWindow',one)).can_interact,true);
   assert.equal((await f.command('claimWindow',two)).can_interact,false);
   assert.equal((await f.command('assertWindow',two)).status,409);
   assert.equal((await f.command('assertWindow',one)).ok,true);
   await f.command('releaseWindow',two);assert.equal((await f.command('assertWindow',one)).ok,true);
   await f.db.exec("update portable_customer_connections set window_lease_until=now()-interval '1 second'");
   assert.equal((await f.command('claimWindow',two)).can_interact,true);
   assert.equal((await f.command('assertWindow',one)).status,409);
   await f.command('releaseWindow',two);assert.equal((await f.command('claimWindow',one)).can_interact,true);
   assert.equal((await f.command('claimWindow',{...b.actor,windowId:f.id(803)})).can_interact,false);
  });
  await t.test('replacement code does not evict a screen before redemption, and removes only the selected screen',async()=>{
   const before=await f.command('current',f.actor());const target=before.connections.find(c=>c.label==='Customer A');
   const codeHash=f.hash(randomUUID());await f.command('code',f.actor(),{codeHash,replaceConnectionId:target.id});
   assert.equal((await f.command('current',a.actor)).id,f.station.id);
   const req={requestId:randomUUID(),codeHash,customerHash:f.hash('replacement'),label:'Replacement A'};
   const replacement=await f.command('pair',f.pairActor(),req);assert.equal(replacement.can_interact,true);assert.notEqual(replacement.topic,before.topic);
   assert.equal((await f.command('current',a.actor)).status,401);
   assert.equal((await f.command('current',b.actor)).id,f.station.id);
   assert.equal((await f.command('pair',a.pairActor,a.request)).status,401,'removed receipt cannot resurrect a grant');
  });
  await t.test('self-unpair removes the server grant and retires its signed stream',async()=>{
   const c=await f.pair('Customer C');const before=await f.command('current',c.actor);
   assert.equal((await f.command('unpair',c.actor)).ok,true);
   assert.equal((await f.command('current',c.actor)).status,401);
   assert.equal((await f.command('pair',c.pairActor,c.request)).status,401);
   assert.notEqual((await f.command('current',f.actor())).topic,before.topic);
  });
  await t.test('valid setup does not exhaust a shared network failure budget; failed guesses remain rate limited',async()=>{
   const actor=f.pairActor('one-shared-wifi');
   for(let i=0;i<22;i++){
    const codeHash=f.hash(randomUUID());await f.command('code',f.actor(),{codeHash});
    const result=await f.command('pair',actor,{requestId:randomUUID(),codeHash,customerHash:f.hash(randomUUID()),label:'Display '+i});assert.ok(result.id);
   }
   for(let i=0;i<20;i++)assert.equal((await f.command('pair',actor,{requestId:randomUUID(),codeHash:f.hash('bad'),customerHash:f.hash(randomUUID()),label:'Wrong'})).status,400);
   const codeHash=f.hash(randomUUID());await f.command('code',f.actor(),{codeHash});
   assert.equal((await f.command('pair',actor,{requestId:randomUUID(),codeHash,customerHash:f.hash(randomUUID()),label:'Limited'})).status,429);
   assert.equal((await f.command('pair',b.pairActor,b.request)).id,f.station.id,'a retained enrollment can still recover its own receipt');
  });
  await t.test('a stale admitted request cannot cross Owner release and re-enrollment on the same environment',async()=>{
   const stale=f.actor({enrollmentGeneration:f.registration.enrollment_generation});
   await f.db.exec("select set_config('fixture.owner','true',false)");await f.db.query("select manage_portable_device('release',$1)",[f.id(10)]);
   const next=await f.enroll();assert.notEqual(next.enrollment_generation,f.registration.enrollment_generation);
   assert.equal((await f.command('select',stale,{workstationId:f.station.id})).status,401);
   assert.equal((await f.command('select',f.actor({enrollmentGeneration:next.enrollment_generation}),{workstationId:f.station.id})).draft_id,f.station.draft_id);
  });
  await t.test('legacy token aliases are private, device scoped and preserve original draft identity',async()=>{
   const next=await f.enroll();const admission=(await f.db.query('select get_portable_device_admission($1,$2) as r',[f.id(10),next.signature])).rows[0].r;
   assert.deepEqual(admission.legacyDraftTokens,['fixture-private-draft']);assert.equal(admission.deviceId,f.id(100));
   assert.equal((await f.db.query('select get_portable_device_admission($1,$2) as r',[f.id(10),'wrong'])).rows[0].r,null);
   assert.equal((await f.db.query("select has_table_privilege('anon','portable_retired_draft_tokens','SELECT') as r")).rows[0].r,false);
   assert.equal((await f.db.query('select draft_id from portable_retired_draft_tokens')).rows[0].draft_id,f.station.draft_id);
  });
 }finally{await f.close();}
});
