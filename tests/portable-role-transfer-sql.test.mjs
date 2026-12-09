import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';

const migration='supabase/migrations/20261209060000_portable_role_transfer.sql';
async function fixture(){
 const f=await pairFlowFixture();await f.db.exec(fs.readFileSync(migration,'utf8'));
 const pos=async(name,pin,{request=randomUUID(),device=f.id(300),secret='a'.repeat(64),confirm=false,generation=null,legacy=false}={})=>(await f.sql('select admit_portable_pos_role($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r',[name,pin,device,secret,'POS',null,request,confirm,generation,legacy],'service_role'))[0].r;
 const customer=async(name,pin,{request=randomUUID(),secret='b'.repeat(64),confirm=false,connection=null,workstation=null,generation=null}={})=>(await f.sql('select admit_portable_customer_role($1,$2,$3,$4,$5,$6,$7,$8,$9) as r',[name,pin,request,secret,f.hash('role-network'),confirm,connection,workstation,generation],'service_role'))[0].r;
 const exitPOS=async(key,signature,generation,request=randomUUID())=>(await f.sql('select exit_portable_pos_role($1,$2,$3,$4) as r',[key,signature,generation,request],'service_role'))[0].r;
 const exitCustomer=async(station,secret,connection,generation,request=randomUUID())=>(await f.sql('select exit_portable_customer_role($1,$2,$3,$4,$5) as r',[station,secret,connection,generation,request],'service_role'))[0].r;
 const consumePOS=async(login,document=f.id(750),nonce=login.handoffNonce)=>(await f.sql("select consume_portable_role_handoff($1,$2,'staff',$3,$4,$5) as r",[nonce,document,login.data.key_id,login.data.signature,login.data.enrollment_generation],'service_role'))[0].r;
 const consumeCustomer=async(login,key,secret,document=f.id(751),nonce=login.handoffNonce)=>(await f.sql("select consume_portable_role_handoff($1,$2,'customer',$3,null,null,$4,$5,$6,$7) as r",[nonce,document,key,login.data.id,secret,login.data.connection_id,login.data.generation],'service_role'))[0].r;
 const create=async(name='role-pair')=>(await f.manage('create',null,name,'1234')).pairs.find(p=>p.accessId===name);
 return{...f,pos,customer,exitPOS,exitCustomer,consumePOS,consumeCustomer,create};
}

test('modern PIN login challenges occupied roles even with the same proof; idle/offline never automatically releases authority',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),pos=await f.openPOS('role-pair','1234');const customer=await f.customer('role-pair','1234');assert.equal(customer.kind,'ready');
  await f.db.exec("update portable_device_enrollments set last_seen_at=now()-interval '1 year'; update portable_workstations set lease_until=now()-interval '1 year',heartbeat_at=now()-interval '1 year'; update portable_customer_connections set last_seen_at=now()-interval '1 year',window_lease_until=now()-interval '1 year'");
  assert.equal((await f.command('current',pos.actor)).id,pos.station.id);
  assert.equal((await f.command('current',{role:'customer',workstationId:pos.station.id,credentialHash:f.hash('b'.repeat(64))})).id,pos.station.id);
  const p=await f.pos('role-pair','1234');assert.equal(p.kind,'transfer_required');assert.equal(p.expectedGeneration,pos.admission.enrollment_generation);
  const c=await f.customer('role-pair','1234');assert.equal(c.kind,'transfer_required');assert.equal(c.expectedConnection,customer.data.connection_id);assert.equal(c.expectedGeneration,pos.station.generation);
  assert.equal((await f.db.query('select generation from portable_device_enrollments where key_id=$1',[pair.id])).rows[0].generation,pos.admission.enrollment_generation);
  assert.equal((await f.enroll('role-pair','1234')).enrollment_generation,pos.admission.enrollment_generation,'old public RPC keeps exact-proof resume behavior');
  const legacy=await f.pos('role-pair','1234',{legacy:true});assert.equal(legacy.kind,'ready');assert.equal(legacy.data.enrollment_generation,pos.admission.enrollment_generation);
  assert.equal((await f.pos('role-pair','1234',{legacy:true,device:f.id(301),secret:'d'.repeat(64)})).kind,'transfer_required');
 }finally{await f.close();}
});

test('confirmed staff transfer fences G1 and draft bearers while keeping Customer identity/numeric generation and all financial payloads',{timeout:30000},async()=>{
 const f=await fixture();try{
  await f.db.exec('alter table pos_live_drafts add column fixture_payload jsonb');
  const pair=await f.create(),old=await f.openPOS('role-pair','1234'),customer=await f.customer('role-pair','1234');
  const payload={operationId:randomUUID(),lines:[{price:45}],total:45};await f.db.query('update pos_live_drafts set fixture_payload=$1 where id=$2',[payload,old.station.draft_id]);
  const oldToken=(await f.db.query('select token from pos_live_drafts where id=$1',[old.station.draft_id])).rows[0].token;
  const next={request:randomUUID(),device:f.id(301),secret:'d'.repeat(64)},challenge=await f.pos('role-pair','1234',next);assert.equal(challenge.kind,'transfer_required');
  assert.equal((await f.command('current',old.actor)).id,old.station.id,'challenge alone does not change authority');
  const login=await f.pos('role-pair','1234',{...next,confirm:true,generation:challenge.expectedGeneration});assert.equal(login.kind,'ready');assert.notEqual(login.data.enrollment_generation,old.admission.enrollment_generation);
  assert.deepEqual(login.retiredStation,{id:old.station.id,generation:old.station.generation,event_sequence:old.station.event_sequence,topic:old.station.topic});
  assert.equal((await f.command('current',old.actor)).status,401);
  const station=(await f.db.query('select * from portable_workstations where id=$1',[old.station.id])).rows[0];assert.equal(station.generation,old.station.generation);assert.notEqual(station.topic,old.station.topic);
  const cActor={role:'customer',workstationId:station.id,credentialHash:f.hash('b'.repeat(64))};assert.equal((await f.command('current',cActor)).id,station.id);
  const fresh=f.staff({keyId:pair.id,deviceId:next.device,enrollmentGeneration:login.data.enrollment_generation,credentialHash:f.hash('fresh-writer')});
  assert.equal((await f.command('select',fresh,{workstationId:station.id})).id,station.id);fresh.workstationId=station.id;assert.equal((await f.command('current',fresh)).id,station.id);
  const draft=(await f.db.query('select * from pos_live_drafts where id=$1',[station.draft_id])).rows[0];assert.deepEqual(draft.fixture_payload,payload);assert.notEqual(draft.token,oldToken);
  assert.equal((await f.db.query('select id from pos_live_drafts where token=$1',[oldToken])).rows.length,0);
  assert.equal((await f.db.query('select count(*) as n from portable_retired_draft_tokens where key_id=$1 and token_hash=$2',[pair.id,f.hash(oldToken)])).rows[0].n,1);
  const replay=await f.pos('role-pair','1234',{...next,confirm:true,generation:challenge.expectedGeneration});assert.equal(replay.replayed,true);assert.equal(replay.data.signature,login.data.signature);assert.equal(replay.handoffNonce,login.handoffNonce);
  assert.equal(replay.retiredStation,undefined);
  assert.equal((await f.command('current',fresh)).id,station.id,'lost-response retry does not revoke the new writer again');
  assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[station.id])).rows[0].n,1);
  assert.equal((await f.db.query('select connection_id from portable_role_action_receipts where request_id=$1',[next.request])).rows[0].connection_id,null);
  assert.equal(customer.data.connection_id,(await f.db.query('select id from portable_customer_connections where workstation_id=$1',[station.id])).rows[0].id);
 }finally{await f.close();}
});

test('Customer transfer bumps numeric generation and topic, keeps staff session, and stale confirmation/replay cannot replace G2',{timeout:30000},async()=>{
 const f=await fixture();try{
  await f.create();const pos=await f.openPOS('role-pair','1234'),oldReq=randomUUID(),old=await f.customer('role-pair','1234',{request:oldReq});
  const attempt={request:randomUUID(),secret:'e'.repeat(64)},challenge=await f.customer('role-pair','1234',attempt);assert.equal(challenge.kind,'transfer_required');
  const confirm={...attempt,confirm:true,connection:challenge.expectedConnection,workstation:challenge.expectedWorkstation,generation:challenge.expectedGeneration};
  assert.equal((await f.customer('role-pair','1234',{...confirm,generation:challenge.expectedGeneration+1})).status,409);
  const login=await f.customer('role-pair','1234',confirm);assert.equal(login.kind,'ready');assert.ok(login.data.generation>pos.station.generation);assert.notEqual(login.data.connection_id,old.data.connection_id);assert.notEqual(login.data.topic,pos.station.topic);
  assert.deepEqual(login.retiredStation,{id:pos.station.id,generation:pos.station.generation,event_sequence:pos.station.event_sequence,topic:pos.station.topic});
  assert.equal((await f.command('current',pos.actor)).id,pos.station.id);assert.equal((await f.command('current',{role:'customer',workstationId:pos.station.id,credentialHash:f.hash('b'.repeat(64))})).status,401);
  assert.equal((await f.customer('role-pair','1234',{request:oldReq})).status,401);
  const replay=await f.customer('role-pair','1234',confirm);assert.equal(replay.replayed,true);assert.equal(replay.data.connection_id,login.data.connection_id);assert.equal(replay.data.generation,login.data.generation);assert.equal(replay.handoffNonce,login.handoffNonce);assert.equal(replay.retiredStation,undefined);
  assert.equal((await f.customer('role-pair','1234',{...confirm,request:randomUUID()})).status,409,'a new request cannot confirm an already replaced target');
  const third={request:randomUUID(),secret:'f'.repeat(64)},c3=await f.customer('role-pair','1234',third),g3=await f.customer('role-pair','1234',{...third,confirm:true,connection:c3.expectedConnection,workstation:c3.expectedWorkstation,generation:c3.expectedGeneration});assert.equal(g3.kind,'ready');
  assert.equal((await f.customer('role-pair','1234',confirm)).status,401,'successful G1 receipt cannot re-transfer G3');
  assert.equal((await f.db.query('select generation from portable_device_enrollments where key_id=$1',[pos.admission.key_id])).rows[0].generation,pos.admission.enrollment_generation);
 }finally{await f.close();}
});

test('own-role Exit is proof/generation scoped and retry safe; delayed G1 Exit cannot remove a newer role',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),pos=await f.openPOS('role-pair','1234'),customer=await f.customer('role-pair','1234'),exit=randomUUID();
  const stopped=await f.exitPOS(pair.id,pos.admission.signature,pos.admission.enrollment_generation,exit);assert.equal(stopped.ok,true);assert.equal(stopped.retiredStation.topic,pos.station.topic);
  const cActor={role:'customer',workstationId:pos.station.id,credentialHash:f.hash('b'.repeat(64))};assert.equal((await f.command('current',cActor)).id,pos.station.id);
  const next=await f.pos('role-pair','1234');assert.equal(next.kind,'ready');assert.notEqual(next.data.enrollment_generation,pos.admission.enrollment_generation);
  const stoppedRetry=await f.exitPOS(pair.id,pos.admission.signature,pos.admission.enrollment_generation,exit);assert.equal(stoppedRetry.replayed,true);assert.equal(stoppedRetry.retiredStation,undefined);
  assert.equal((await f.exitPOS(pair.id,pos.admission.signature,pos.admission.enrollment_generation)).status,401);
  assert.equal((await f.db.query('select generation from portable_device_enrollments where key_id=$1',[pair.id])).rows[0].generation,next.data.enrollment_generation);
  const customerExit=randomUUID();assert.equal((await f.exitCustomer(pos.station.id,'b'.repeat(64),null,customer.data.generation,customerExit)).ok,true);
  const current=await f.customer('role-pair','1234',{secret:'c'.repeat(64)});assert.equal(current.kind,'ready');
  assert.equal((await f.exitCustomer(pos.station.id,'b'.repeat(64),null,customer.data.generation,customerExit)).replayed,true);
  assert.equal((await f.exitCustomer(pos.station.id,'b'.repeat(64),customer.data.connection_id,customer.data.generation)).status,401);
  assert.equal((await f.db.query('select id from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].id,current.data.connection_id);
  assert.equal((await f.db.query('select generation from portable_device_enrollments where key_id=$1',[pair.id])).rows[0].generation,next.data.enrollment_generation);
 }finally{await f.close();}
});

test('browser PIN handoff binds once to a new document, survives same-document background, rejects copied/revoked proofs',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),request=randomUUID(),login=await f.pos('role-pair','1234',{request});assert.equal(login.kind,'ready');assert.match(login.handoffNonce,/^[a-f0-9]{64}$/);
  assert.equal((await f.consumePOS(login)).ok,true);assert.equal((await f.consumePOS(login)).replayed,true);assert.equal((await f.consumePOS(login,f.id(752))).status,409);
  await f.db.query("update portable_role_action_receipts set handoff_expires_at=now()-interval '1 day' where request_id=$1",[request]);
  assert.equal((await f.consumePOS(login)).ok,true,'same live document can resume after long background');
  const nextRequest=randomUUID(),challenge=await f.pos('role-pair','1234',{request:nextRequest});
  const next=await f.pos('role-pair','1234',{request:nextRequest,confirm:true,generation:challenge.expectedGeneration});assert.equal(next.kind,'ready');
  assert.equal((await f.consumePOS(login)).status,401,'new shared cookies cannot validate a handoff bound to the old enrollment');
  await f.db.query("update portable_role_action_receipts set handoff_expires_at=now()-interval '1 second' where request_id=$1",[nextRequest]);
  assert.equal((await f.consumePOS(next,f.id(753))).status,401,'unconsumed nonce expires without expiring the underlying authority');
  assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[pair.id,next.data.signature],'anon'))[0].r,f.id(1));
  const actor=f.staff({keyId:pair.id,deviceId:f.id(300),enrollmentGeneration:next.data.enrollment_generation,credentialHash:f.hash('handoff-writer')});
  const token=(await f.db.query('select token from pos_live_drafts where id=$1',[f.id(31)])).rows[0].token;const station=await f.command('create',actor,{label:'Counter',draftToken:token});assert.ok(station.id);
  const customer=await f.customer('role-pair','1234');assert.equal(customer.kind,'ready');assert.equal((await f.consumeCustomer(customer,pair.id,'b'.repeat(64))).ok,true);assert.equal((await f.consumeCustomer(customer,pair.id,'c'.repeat(64))).status,401);
  const row=(await f.db.query('select * from portable_role_action_receipts where request_id=$1',[request])).rows[0];assert.equal(Object.hasOwn(row,'passcode'),false);assert.equal(Object.hasOwn(row,'secret'),false);assert.equal(Object.hasOwn(row,'signature'),false);assert.notEqual(row.handoff_hash,login.handoffNonce);
 }finally{await f.close();}
});

test('fresh staff confirmations compare the exact old generation; completed replay cannot take over a newer session',{timeout:30000},async()=>{
 const f=await fixture();try{
  await f.create();const firstRequest=randomUUID(),first=await f.pos('role-pair','1234',{request:firstRequest});
  const a={request:randomUUID(),device:f.id(301),secret:'e'.repeat(64)},ca=await f.pos('role-pair','1234',a);
  const b={request:randomUUID(),device:f.id(302),secret:'f'.repeat(64)},cb=await f.pos('role-pair','1234',b);assert.equal(cb.expectedGeneration,ca.expectedGeneration);
  const next=await f.pos('role-pair','1234',{...b,confirm:true,generation:cb.expectedGeneration});assert.equal(next.kind,'ready');
  assert.equal((await f.pos('role-pair','1234',{...a,confirm:true,generation:ca.expectedGeneration})).status,409);
  assert.equal((await f.pos('role-pair','1234',{request:firstRequest})).status,401);
  assert.equal((await f.pos('role-pair','1234',{...a,confirm:null,generation:next.data.enrollment_generation})).kind,'transfer_required','null is not confirmation');
  assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[next.data.key_id,next.data.signature],'anon'))[0].r,f.id(1));
  assert.notEqual(first.data.enrollment_generation,next.data.enrollment_generation);
 }finally{await f.close();}
});

test('failed downstream admission rolls back only-role revocation and token rotation atomically',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),pos=await f.openPOS('role-pair','1234'),customer=await f.customer('role-pair','1234');
  const initial=(await f.db.query('select to_jsonb(w) as r from portable_workstations w where id=$1',[pos.station.id])).rows[0].r;
  const oldToken=(await f.db.query('select token from pos_live_drafts where id=$1',[pos.station.draft_id])).rows[0].token;
  const target={request:randomUUID(),device:f.id(301),secret:'e'.repeat(64)},challenge=await f.pos('role-pair','1234',target);
  await f.db.exec('create or replace function public.enroll_pos_portable_device_before_pair_ids(p_access_id text,p_passcode text,p_device uuid,p_secret text,p_label text,p_user_agent text default null) returns jsonb language sql security definer set search_path=public as $$select null::jsonb$$');
  assert.equal((await f.pos('role-pair','1234',{...target,confirm:true,generation:challenge.expectedGeneration})).status,401);
  assert.equal((await f.command('current',pos.actor)).id,pos.station.id);assert.equal((await f.db.query('select token from pos_live_drafts where id=$1',[pos.station.draft_id])).rows[0].token,oldToken);
  assert.deepEqual((await f.db.query('select to_jsonb(w) as r from portable_workstations w where id=$1',[pos.station.id])).rows[0].r,initial);
  assert.equal((await f.db.query('select count(*) as n from portable_role_action_receipts where request_id=$1',[target.request])).rows[0].n,0);
  const next={request:randomUUID(),secret:'f'.repeat(64)},c=await f.customer('role-pair','1234',next);
  await f.db.exec("create or replace function public.enroll_portable_pair_customer(p_access_id text,p_passcode text,p_request uuid,p_secret text,p_network text default null) returns jsonb language sql security definer set search_path=public as $$select jsonb_build_object('error','Synthetic downstream denial','status',409)$$");
  assert.equal((await f.customer('role-pair','1234',{...next,confirm:true,connection:c.expectedConnection,workstation:c.expectedWorkstation,generation:c.expectedGeneration})).status,409);
  assert.equal((await f.db.query('select id from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].id,customer.data.connection_id);
  assert.deepEqual((await f.db.query('select to_jsonb(w) as r from portable_workstations w where id=$1',[pos.station.id])).rows[0].r,initial);
  assert.equal((await f.db.query('select generation from portable_device_enrollments where key_id=$1',[pair.id])).rows[0].generation,pos.admission.enrollment_generation);
 }finally{await f.close();}
});

test('each role handoff remains isolated from the other role transfer or Exit; consumed admissions are retired',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),staffRequest=randomUUID(),staff=await f.pos('role-pair','1234',{request:staffRequest});
  const actor=f.staff({keyId:pair.id,deviceId:f.id(300),enrollmentGeneration:staff.data.enrollment_generation,credentialHash:f.hash('isolated-writer')});
  const station=await f.command('create',actor,{label:'Counter',draftToken:'fixture-unmanaged-draft'});actor.workstationId=station.id;
  const customerRequest=randomUUID(),customer=await f.customer('role-pair','1234',{request:customerRequest});assert.equal(customer.kind,'ready');
  assert.equal((await f.consumePOS(staff)).ok,true);assert.equal((await f.consumeCustomer(customer,pair.id,'b'.repeat(64))).ok,true);
  const c2Attempt={request:randomUUID(),secret:'e'.repeat(64)},c2=await f.customer('role-pair','1234',c2Attempt),c2Login=await f.customer('role-pair','1234',{...c2Attempt,confirm:true,connection:c2.expectedConnection,workstation:c2.expectedWorkstation,generation:c2.expectedGeneration});assert.equal(c2Login.kind,'ready');
  assert.equal((await f.consumePOS(staff)).ok,true,'Customer generation changes do not invalidate the current staff document');
  assert.equal((await f.consumeCustomer(customer,pair.id,'b'.repeat(64))).status,401);
  const p2Attempt={request:randomUUID(),device:f.id(301),secret:'f'.repeat(64)},p2=await f.pos('role-pair','1234',p2Attempt),p2Login=await f.pos('role-pair','1234',{...p2Attempt,confirm:true,generation:p2.expectedGeneration});assert.equal(p2Login.kind,'ready');
  assert.equal((await f.consumeCustomer(c2Login,pair.id,'e'.repeat(64))).ok,true,'staff transfer preserves the active Customer document identity');
  await f.exitPOS(pair.id,p2Login.data.signature,p2Login.data.enrollment_generation);
  const retry=await f.customer('role-pair','1234',{...c2Attempt,confirm:true,connection:c2.expectedConnection,workstation:c2.expectedWorkstation,generation:c2.expectedGeneration});assert.equal(retry.status,401,'a consumed form attempt must retire instead of returning a nonce bound to another document');
  assert.equal((await f.consumeCustomer(c2Login,pair.id,'e'.repeat(64))).ok,true);
 }finally{await f.close();}
});

test('D1 consumed admission cannot trap D2 PIN login on a persisted request UUID; fresh intent challenges without disturbing live sessions',{timeout:30000},async()=>{
 const f=await fixture();try{
  await f.db.exec('alter table pos_live_drafts add column fixture_payload jsonb');
  const pair=await f.create(),staffRequest=randomUUID(),staff=await f.pos('role-pair','1234',{request:staffRequest});
  const actor=f.staff({keyId:pair.id,deviceId:f.id(300),enrollmentGeneration:staff.data.enrollment_generation,credentialHash:f.hash('persisted-form-writer')});
  const station=await f.command('create',actor,{label:'Counter',draftToken:'fixture-unmanaged-draft'});actor.workstationId=station.id;
  const operation={operationId:randomUUID(),lines:[{price:72}],total:72};await f.db.query('update pos_live_drafts set fixture_payload=$1 where id=$2',[operation,station.draft_id]);
  const customerRequest=randomUUID(),customer=await f.customer('role-pair','1234',{request:customerRequest});
  assert.equal((await f.consumePOS(staff,f.id(760))).ok,true);assert.equal((await f.consumeCustomer(customer,pair.id,'b'.repeat(64),f.id(761))).ok,true);
  const original=(await f.db.query('select to_jsonb(w) as r from portable_workstations w where id=$1',[station.id])).rows[0].r;
  assert.equal((await f.pos('role-pair','1234',{request:staffRequest})).status,401,'POS form can discard a persisted consumed request');
  assert.equal((await f.customer('role-pair','1234',{request:customerRequest})).status,401,'Customer form can discard a persisted consumed request');
  assert.equal((await f.consumePOS(staff,f.id(762))).status,409);assert.equal((await f.consumeCustomer(customer,pair.id,'b'.repeat(64),f.id(763))).status,409);
  assert.equal((await f.consumePOS(staff,f.id(760))).ok,true);assert.equal((await f.consumeCustomer(customer,pair.id,'b'.repeat(64),f.id(761))).ok,true,'D1 consume retries remain valid');
  const staffIntent={request:randomUUID()},staffChallenge=await f.pos('role-pair','1234',staffIntent);assert.equal(staffChallenge.kind,'transfer_required');assert.equal(staffChallenge.expectedGeneration,staff.data.enrollment_generation);
  const customerIntent={request:randomUUID()},customerChallenge=await f.customer('role-pair','1234',customerIntent);assert.equal(customerChallenge.kind,'transfer_required');assert.equal(customerChallenge.expectedConnection,customer.data.connection_id);
  assert.deepEqual((await f.db.query('select to_jsonb(w) as r from portable_workstations w where id=$1',[station.id])).rows[0].r,original,'new form/challenge does not auto-transfer or touch the live station');
  assert.equal((await f.command('current',actor)).id,station.id);
  const transferred=await f.customer('role-pair','1234',{...customerIntent,confirm:true,connection:customerChallenge.expectedConnection,workstation:customerChallenge.expectedWorkstation,generation:customerChallenge.expectedGeneration});assert.equal(transferred.kind,'ready');
  assert.equal((await f.consumeCustomer(transferred,pair.id,'b'.repeat(64),f.id(763))).ok,true,'only explicit new-request confirmation opens D2');
  assert.equal((await f.consumePOS(staff,f.id(760))).ok,true,'Customer confirmation preserves the staff document');
  assert.deepEqual((await f.db.query('select fixture_payload from pos_live_drafts where id=$1',[station.draft_id])).rows[0].fixture_payload,operation,'durable operation UUID and financial payload survive');
 }finally{await f.close();}
});

test('unbound lost admission responses replay safely until handoff expiry; retiring expired attempts never expires role authority',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),staffRequest=randomUUID(),staff=await f.pos('role-pair','1234',{request:staffRequest});
  const staffRetry=await f.pos('role-pair','1234',{request:staffRequest});assert.equal(staffRetry.replayed,true);assert.equal(staffRetry.handoffNonce,staff.handoffNonce);
  const actor=f.staff({keyId:pair.id,deviceId:f.id(300),enrollmentGeneration:staff.data.enrollment_generation,credentialHash:f.hash('unconsumed-writer')});
  const station=await f.command('create',actor,{label:'Counter',draftToken:'fixture-unmanaged-draft'});actor.workstationId=station.id;
  const customerRequest=randomUUID(),customer=await f.customer('role-pair','1234',{request:customerRequest});
  await f.exitPOS(pair.id,staff.data.signature,staff.data.enrollment_generation);
  const unboundRetry=await f.customer('role-pair','1234',{request:customerRequest});assert.equal(unboundRetry.replayed,true);assert.equal(unboundRetry.handoffNonce,customer.handoffNonce,'staff Exit does not invalidate unconsumed Customer response recovery');
  const staff2Request=randomUUID(),staff2=await f.pos('role-pair','1234',{request:staff2Request});assert.equal(staff2.kind,'ready');
  await f.db.query("update portable_role_action_receipts set handoff_expires_at=now()-interval '1 second' where request_id=any($1::uuid[])",[[staff2Request,customerRequest]]);
  assert.equal((await f.pos('role-pair','1234',{request:staff2Request})).status,401);
  assert.equal((await f.customer('role-pair','1234',{request:customerRequest})).status,401);
  assert.equal((await f.sql('select pos_portable_access_salon_id($1,$2) as r',[pair.id,staff2.data.signature],'anon'))[0].r,f.id(1),'handshake expiry cannot expire the POS session');
  assert.equal((await f.command('current',{role:'customer',workstationId:station.id,credentialHash:f.hash('b'.repeat(64))})).id,station.id,'handshake expiry cannot revoke the Customer');
  const next={request:randomUUID()},challenge=await f.customer('role-pair','1234',next);assert.equal(challenge.kind,'transfer_required');assert.equal(challenge.expectedConnection,customer.data.connection_id);
 }finally{await f.close();}
});

test('wrong PIN lock policy and Owner revocation still fence role transfers; all new entry points are service-only',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),pos=await f.openPOS('role-pair','1234');await f.customer('role-pair','1234');
  for(let n=0;n<5;n++){const r=n%2?await f.customer('role-pair','0000'):await f.pos('role-pair','0000');assert.equal(r.status,n===4?429:401);assert.equal(r.kind,undefined);}
  assert.equal((await f.pos('role-pair','1234')).status,429);assert.equal((await f.command('current',pos.actor)).id,pos.station.id);
  await f.db.exec("update portable_pair_security set locked_until=now()-interval '1 second'");
  for(let n=0;n<5;n++)assert.equal((await f.pos('role-pair','0000')).status,n===4?423:401);
  assert.equal((await f.pos('role-pair','1234')).status,423);assert.equal((await f.command('current',pos.actor)).status,401);
  await assert.rejects(()=>f.sql("select admit_portable_pos_role('role-pair','1234',$1,repeat('a',64),'POS',null,gen_random_uuid())",[f.id(300)],'anon'),/permission denied/);
  await assert.rejects(()=>f.sql('select * from portable_role_action_receipts',[],'authenticated'),/permission denied/);
  await assert.rejects(()=>f.sql('select release_portable_staff_role($1)',[pair.id],'service_role'),/permission denied/);
  await assert.rejects(()=>f.sql('select release_portable_customer_role($1,$2)',[pos.station.id,randomUUID()],'service_role'),/permission denied/);
 }finally{await f.close();}
});

test('Owner PIN change/delete and request payload binding prevent receipt resurrection across identities',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pair=await f.create(),request=randomUUID(),login=await f.pos('role-pair','1234',{request});assert.equal(login.kind,'ready');
  assert.equal((await f.pos('role-pair','1234',{request,secret:'c'.repeat(64)})).status,409);
  assert.equal((await f.pos('role-pair','0000',{request})).status,401);
  await f.manage('passcode',pair.id,null,'5678');assert.equal((await f.pos('role-pair','1234',{request})).status,401);assert.equal((await f.pos('role-pair','5678',{request})).status,401);assert.equal((await f.consumePOS(login)).status,401);
  await f.manage('delete',pair.id);const next=(await f.manage('create',null,'role-pair','1234')).pairs.find(p=>p.accessId==='role-pair');assert.notEqual(next.id,pair.id);
  assert.equal((await f.pos('role-pair','1234',{request})).status,401);
  const fresh=await f.pos('role-pair','1234');assert.equal(fresh.kind,'ready');assert.equal(fresh.data.key_id,next.id);
 }finally{await f.close();}
});

test('ambiguous legacy counters cannot transfer until Owner chooses a binding; explicitly stored primary is preserved',{timeout:30000},async()=>{
 const f=await fixture();try{
  const pos=await f.openPOS('legacy-counter','legacy-pass',f.id(100));
  const draft=(await f.db.query('insert into pos_live_drafts(salon_id,token) values($1,$2) returning id',[f.id(1),'role-legacy-second'])).rows[0];
  const other=(await f.db.query('insert into portable_workstations(salon_id,key_id,draft_id,label,writer_hash,writer_device) values($1,$2,$3,$4,$5,$6) returning id',[f.id(1),f.id(10),draft.id,'Other',f.hash('legacy-b'),f.id(101)])).rows[0];
  const attempt={request:randomUUID(),device:f.id(302),secret:'e'.repeat(64)},c=await f.pos('legacy-counter','legacy-pass',attempt);assert.equal(c.kind,'transfer_required');
  assert.equal((await f.pos('legacy-counter','legacy-pass',{...attempt,confirm:true,generation:c.expectedGeneration})).status,409);
  assert.equal((await f.command('current',pos.actor)).id,pos.station.id);
  await f.db.query('insert into portable_device_counter_choices values($1,$2) on conflict(key_id) do update set workstation_id=excluded.workstation_id',[f.id(10),other.id]);
  const moved=await f.pos('legacy-counter','legacy-pass',{...attempt,confirm:true,generation:c.expectedGeneration});assert.equal(moved.kind,'ready');assert.equal(moved.data.workstation_id,other.id);
  assert.equal((await f.db.query('select count(*) as n from portable_workstations where key_id=$1',[f.id(10)])).rows[0].n,2);
 }finally{await f.close();}
});
