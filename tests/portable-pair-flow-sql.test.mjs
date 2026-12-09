import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';

test('simplified pair IDs enforce two roles and preserve existing work',{timeout:60000},async t=>{
 const f=await pairFlowFixture();
 try{
  let pair,pos,customer,request=randomUUID(),secret='b'.repeat(64);
  await t.test('Owner creates with exactly four digits including leading zero; no broader capability grant',async()=>{
   for(const pin of ['123','12345','12ab','１２３４',' 0123'])assert.equal((await f.manage('create',null,'new-pair',pin)).status,400);
   const result=await f.manage('create',null,'Front-Pair','0123');pair=result.pairs.find(x=>x.accessId==='Front-Pair');
   assert.equal(pair.pairMode,true);assert.equal(pair.pos,null);assert.equal(pair.customer,null);
   const key=(await f.db.query('select * from pos_portable_access_keys where id=$1',[pair.id])).rows[0];
   assert.equal(key.capabilities.includes('portable.turn.adjust'),false);assert.equal(key.capabilities.length,7);
   assert.equal((await f.manage('create',null,' front-pair ','9999')).status,409);
   assert.equal((await f.sql("select sign_in_pos_portable_access('Front-Pair','0123',null) as r",[],'anon'))[0].r,null);
  });
  await t.test('Customer cannot precede POS registration; POS accepts one environment only',async()=>{
   assert.equal((await f.customer('Front-Pair','0123')).status,409);
   pos=await f.openPOS('Front-Pair','0123');assert.ok(pos.station.id);
   const other=await f.enroll('Front-Pair','0123',f.id(301),'c'.repeat(64));assert.match(other.error,/registered/);
   assert.equal((await f.command('code',pos.actor,{codeHash:f.hash('old-code')})).status,426);
  });
  await t.test('same ID/PIN creates one interactive Customer; lost-response retry is identical',async()=>{
   customer=await f.customer('Front-Pair','0123',request,secret);assert.equal(customer.id,pos.station.id);assert.equal(customer.can_interact,true);
   const retry=await f.customer('Front-Pair','0123',request,secret);assert.equal(retry.connection_id,customer.connection_id);
   assert.equal((await f.customer('Front-Pair','0123',randomUUID(),'d'.repeat(64))).status,409);
   assert.equal((await f.customer('Front-Pair','9999',request,secret)).status,401);
   assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].n,1);
  });
  await t.test('document leases still prevent copied tabs and legacy no-window mutations',async()=>{
   const actor={role:'customer',workstationId:pos.station.id,credentialHash:f.hash(secret)};
   assert.equal((await f.command('assertWindow',actor)).status,426);
   const a={...actor,windowId:f.id(701)},b={...actor,windowId:f.id(702)};
   assert.equal((await f.command('claimWindow',a)).can_interact,true);
   assert.equal((await f.command('claimWindow',b)).can_interact,false);
   assert.equal((await f.command('assertWindow',b)).status,409);
  });
  await t.test('changing PIN revokes both roles/receipts/codes but keeps original drafts and IDs',async()=>{
   const before=(await f.db.query('select id,draft_id,generation from portable_workstations where id=$1',[pos.station.id])).rows[0];
   const result=await f.manage('passcode',pair.id,null,'4567');assert.equal(result.pairs.find(x=>x.id===pair.id).pos,null);assert.equal(result.pairs.find(x=>x.id===pair.id).customer,null);
   assert.equal((await f.command('current',pos.actor)).status,401);
   assert.equal((await f.customer('Front-Pair','0123',request,secret)).status,401);
   assert.equal((await f.customer('Front-Pair','4567',request,secret)).status,401,'a revoked request cannot return after PIN rotation');
   const fence=(await f.db.query('select connection_id from portable_pair_credential_receipts where key_id=$1',[pair.id])).rows[0];assert.equal(fence.connection_id,null);
   assert.equal((await f.customer('Front-Pair','4567',randomUUID(),secret)).status,409,'a fresh Customer still requires POS registration');
   const after=(await f.db.query('select id,draft_id,generation from portable_workstations where id=$1',[pos.station.id])).rows[0];
   assert.equal(after.id,before.id);assert.equal(after.draft_id,before.draft_id);assert.ok(after.generation>before.generation);
   assert.ok((await f.db.query('select id from pos_live_drafts where id=$1',[before.draft_id])).rows[0]);
   const re=await f.enroll('Front-Pair','4567');assert.notEqual(re.enrollment_generation,pos.admission.enrollment_generation);
   assert.equal((await f.customer('Front-Pair','0123',request,secret)).status,401);
   customer=await f.customer('Front-Pair','4567',randomUUID(),'e'.repeat(64));assert.equal(customer.id,pos.station.id);
  });
  await t.test('deleted identities stay tombstoned while their login name may create a fresh identity',async()=>{
   // Synthetic acknowledgement: the original POS has finished syncing its cart.
   await f.db.query('update portable_workstations set dirty=false,pending=false where id=$1',[pos.station.id]);
   const out=await f.manage('delete',pair.id);assert.equal(out.pairs.some(x=>x.id===pair.id),false);
   const replacement=(await f.manage('create',null,'Front-Pair','0123')).pairs.find(x=>x.accessId==='Front-Pair');assert.ok(replacement);assert.notEqual(replacement.id,pair.id);
   assert.equal((await f.manage('passcode',pair.id,null,'0123')).status,404);
   await assert.rejects(()=>f.db.query('update pos_portable_access_keys set is_active=true where id=$1',[pair.id]),/deleted/);
   const key=(await f.db.query('select is_active,pair_deleted_at from pos_portable_access_keys where id=$1',[pair.id])).rows[0];assert.equal(key.is_active,false);assert.ok(key.pair_deleted_at);
   assert.equal((await f.customer('Front-Pair','4567',request,secret)).status,401,'known old request cannot recreate a deleted pair');
   assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].n,0);
   assert.equal((await f.sql('delete from pos_portable_access_keys where id=$1 returning id',[pair.id])).length,0,'Owner direct DELETE cannot remove a pair tombstone');
   assert.equal((await f.db.query('select count(*) as n from portable_workstations where key_id=$1',[pair.id])).rows[0].n,1);
  });
  await t.test('Owner permission, salon scope and private RPC/table boundaries are enforced',async()=>{
   await f.db.exec("select set_config('fixture.owner','false',false)");
   await assert.rejects(()=>f.manage('list'),/permission/);
   await f.db.exec("select set_config('fixture.owner','true',false)");
   await assert.rejects(()=>f.manage('list',null,null,null,f.id(2)),/permission/);
   await assert.rejects(()=>f.sql("select enroll_portable_pair_customer('Front-Pair','0123',gen_random_uuid(),repeat('a',64),null)",[],'anon'),/permission denied/);
   await assert.rejects(()=>f.sql("select * from portable_pair_login_limits",[],'authenticated'),/permission denied/);
   await assert.rejects(()=>f.sql("update pos_portable_access_keys set passcode_digest='bypass' where id=$1",[f.id(10)]),/Update the Owner app/);
  });
 }finally{await f.close();}
});

test('four-digit attempts are rate limited across both POS and Customer roles',{timeout:60000},async()=>{
 const f=await pairFlowFixture();try{
  await f.manage('create',null,'limited-pair','1234');
  for(let i=0;i<5;i++){
   const result=i%2?await f.customer('limited-pair','0000'):await f.enroll('limited-pair','0000');assert.equal(result.status,i===4?429:401);
  }
  assert.equal((await f.enroll('limited-pair','1234')).status,429);
  assert.equal((await f.customer('limited-pair','1234')).status,429);
  await f.db.exec("update portable_pair_login_limits set window_started_at=now()-interval '16 minutes'; update portable_pair_security set locked_until=now()-interval '1 second'");
  assert.ok((await f.enroll('limited-pair','1234')).key_id);
 }finally{await f.close();}
});

test('legacy rows/grants stay intact until explicit conversion; conversion preserves capabilities',{timeout:60000},async()=>{
 const f=await pairFlowFixture();try{
  const admission=await f.enroll('legacy-counter','legacy-pass',f.id(100));assert.ok(admission.key_id);
  const actor=f.staff({enrollmentGeneration:admission.enrollment_generation});const station=await f.command('create',actor,{label:'Legacy counter',draftToken:'fixture-private-draft'});actor.workstationId=station.id;
  for(const label of ['Old A','Old B']){const codeHash=f.hash(randomUUID());await f.command('code',actor,{codeHash});const r=await f.command('pair',f.pair(),{requestId:randomUUID(),codeHash,customerHash:f.hash(label),label});assert.equal(r.id,station.id);}
  const before=await f.manage('list');const legacy=before.pairs.find(x=>x.id===f.id(10));assert.equal(legacy.pairMode,false);assert.equal(legacy.legacyCustomerCount,2);
  const out=await f.manage('passcode',f.id(10),null,'9999');const converted=out.pairs.find(x=>x.id===f.id(10));assert.equal(converted.pairMode,true);assert.equal(converted.legacyCustomerCount,0);assert.equal(converted.pos,null);
  assert.deepEqual((await f.db.query('select capabilities from pos_portable_access_keys where id=$1',[f.id(10)])).rows[0].capabilities,['portable.pos.use']);
  assert.ok((await f.db.query('select id from pos_live_drafts where id=$1',[station.draft_id])).rows[0]);
 }finally{await f.close();}
});

test('disabled legacy IDs require explicit PIN activation; raw stale Disable cannot replace Owner session controls',{timeout:60000},async()=>{
 const f=await pairFlowFixture();try{
  await f.db.query('update pos_portable_access_keys set is_active=false where id=$1',[f.id(10)]);
  let item=(await f.manage('list')).pairs.find(x=>x.id===f.id(10));assert.equal(item.isActive,false);assert.equal(item.pairMode,false);
  item=(await f.manage('passcode',f.id(10),null,'0000')).pairs.find(x=>x.id===f.id(10));assert.equal(item.isActive,true);assert.equal(item.pairMode,true);
  const admission=await f.enroll('legacy-counter','0000',f.id(100));const actor=f.staff({enrollmentGeneration:admission.enrollment_generation});
  const currentToken=(await f.db.query('select token from pos_live_drafts where id=$1',[f.id(30)])).rows[0].token;
  const station=await f.command('create',actor,{label:'Legacy counter',draftToken:currentToken});actor.workstationId=station.id;
  const result=await f.customer('legacy-counter','0000');assert.equal(result.id,station.id);
  await assert.rejects(()=>f.sql('update pos_portable_access_keys set is_active=false where id=$1',[f.id(10)]),/Update the Owner app/);
  await f.manage('signout',f.id(10));
  assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[station.id])).rows[0].n,0);
  assert.ok((await f.db.query('select revoked_at from portable_device_enrollments where key_id=$1',[f.id(10)])).rows[0].revoked_at);
  assert.ok((await f.db.query('select id from pos_live_drafts where id=$1',[station.draft_id])).rows[0]);
 }finally{await f.close();}
});

test('legacy pairing controls and direct second Customer insertion cannot bypass a pair ID',{timeout:60000},async()=>{
 const f=await pairFlowFixture();try{
  const pair=(await f.manage('create',null,'bypass-pair','9876')).pairs.find(x=>x.accessId==='bypass-pair');const pos=await f.openPOS('bypass-pair','9876');
  const codeHash=f.hash(randomUUID());await f.db.query("update portable_workstations set code_hash=$1,code_expires_at=now()+interval '5 minutes' where id=$2",[codeHash,pos.station.id]);
  assert.equal((await f.command('pair',f.pair(),{requestId:randomUUID(),codeHash,customerHash:f.hash('old-client-secret'),label:'Old screen'})).status,426);
  assert.equal((await f.sql("select manage_portable_device('release',$1,null,null) as r",[pair.id]))[0].r.status,426);
  const c=await f.customer('bypass-pair','9876');assert.equal(c.id,pos.station.id);
  await assert.rejects(()=>f.db.query('insert into portable_customer_connections(workstation_id,credential_hash,label) values($1,$2,$3)',[pos.station.id,f.hash('second'),'Second']),/already has a Customer/);
  assert.equal((await f.command('removeCustomer',pos.actor,{connectionId:c.connection_id})).status,426);
  assert.equal((await f.command('controlCustomer',pos.actor,{connectionId:c.connection_id})).status,426);
 }finally{await f.close();}
});

test('a known successful request retries safely even if new failed guesses exhaust its account budget',{timeout:60000},async()=>{
 const f=await pairFlowFixture();try{
  await f.manage('create',null,'retry-pair','1234');const pos=await f.openPOS('retry-pair','1234');const req=randomUUID(),secret='f'.repeat(64);
  const first=await f.customer('retry-pair','1234',req,secret);assert.equal(first.id,pos.station.id);
  for(let n=0;n<5;n++)assert.equal((await f.enroll('retry-pair','9999')).status,n===4?429:401);
  assert.equal((await f.customer('retry-pair','1234',req,secret)).connection_id,first.connection_id);
  assert.equal((await f.customer('retry-pair','1234',randomUUID(),'a'.repeat(64))).status,429);
 }finally{await f.close();}
});

test('Owner deletion proceeds with dirty or pending work while retaining synced history',{timeout:60000},async()=>{
 const f=await pairFlowFixture();try{
  let n=0;for(const flags of [[true,false],[false,true],[true,true]]){
   const name='delete-pending-'+(++n),pair=(await f.manage('create',null,name,'1234')).pairs.find(x=>x.accessId===name);
   const pos=await f.openPOS(name,'1234');await f.customer(name,'1234');
   await f.db.query('update portable_workstations set dirty=$1,pending=$2 where id=$3',[...flags,pos.station.id]);
   const result=await f.manage('delete',pair.id);assert.equal(result.pairs.some(x=>x.id===pair.id),false);
   const key=(await f.db.query('select is_active,pair_deleted_at from pos_portable_access_keys where id=$1',[pair.id])).rows[0];assert.equal(key.is_active,false);assert.ok(key.pair_deleted_at);
   assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].n,0);
   assert.ok((await f.db.query('select id from pos_live_drafts where id=$1',[pos.station.draft_id])).rows[0],'business draft row is retained, not erased');
   assert.equal((await f.customer(name,'1234')).status,401);
  }
 }finally{await f.close();}
});
