import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';
async function failRound(f,name,last=429){for(let n=0;n<5;n++){const r=n%2?await f.customer(name,'0000'):await f.enroll(name,'0000');assert.equal(r.status,n===4?last:401);}}
const expire=f=>f.db.exec("update portable_pair_security set locked_until=now()-interval '1 second'");

test('first five failures lock only new sign-ins for15minutes and notify active Owners without PIN exposure',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const pair=(await f.manage('create',null,'lock-once','1234')).pairs.find(p=>p.accessId==='lock-once');await failRound(f,'lock-once');
  const s=(await f.db.query('select *,extract(epoch from locked_until-now()) as seconds from portable_pair_security where key_id=$1',[pair.id])).rows[0];
  assert.equal(s.lock_rounds,1);assert.equal(s.failed_attempts,0);assert.ok(Number(s.seconds)>895&&Number(s.seconds)<=900);assert.equal(s.permanently_locked_at,null);
  for(let n=0;n<7;n++)assert.equal((await f.enroll('lock-once',n%2?'1234':'0000')).status,429);
  const notices=(await f.db.query('select * from app_notifications order by recipient_user_id')).rows;
  assert.deepEqual(notices.map(n=>n.recipient_user_id),[f.id(998),f.id(999)]);assert.equal(notices.length,2);
  for(const n of notices){assert.equal(n.notification_type,'security_portable_pair_temporary_lock');assert.equal(n.salon_id,f.id(1));assert.match(n.body,/lock-once/);assert.ok(!n.body.includes('1234')&&!n.body.includes('0000'));}
  assert.equal((await f.sql('select * from app_notifications')).length,1);
  await assert.rejects(()=>f.sql('select * from portable_pair_security'),/permission denied/);
  await assert.rejects(()=>f.sql('select notify_portable_pair_lock($1,1)',[pair.id],'anon'),/permission denied/);
  await expire(f);assert.ok((await f.enroll('lock-once','1234')).key_id);assert.equal((await f.manage('list')).pairs.find(p=>p.id===pair.id).lockedUntil,null);
 }finally{await f.close();}
});

test('second five-failure round permanently revokes both roles; correct login keeps the prior lock strike',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const pair=(await f.manage('create',null,'lock-twice','1234')).pairs.find(p=>p.accessId==='lock-twice'),pos=await f.openPOS('lock-twice','1234');
  const request=randomUUID(),secret='c'.repeat(64),customer=await f.customer('lock-twice','1234',request,secret);assert.equal(customer.id,pos.station.id);
  await failRound(f,'lock-twice');assert.equal((await f.command('current',pos.actor)).id,pos.station.id);
  assert.equal((await f.customer('lock-twice','1234',request,secret)).connection_id,customer.connection_id);
  await expire(f);assert.ok((await f.enroll('lock-twice','1234')).key_id);
  for(let n=0;n<3;n++)assert.equal((await f.enroll('lock-twice','0000')).status,401);
  assert.ok((await f.enroll('lock-twice','1234')).key_id);
  const partial=(await f.db.query('select failed_attempts,lock_rounds from portable_pair_security where key_id=$1',[pair.id])).rows[0];assert.equal(partial.failed_attempts,0);assert.equal(partial.lock_rounds,1);
  await failRound(f,'lock-twice',423);
  for(let n=0;n<3;n++)assert.equal((await f.enroll('lock-twice','1234')).status,423);
  assert.ok((await f.db.query('select revoked_at from portable_device_enrollments where key_id=$1',[pair.id])).rows[0].revoked_at);
  assert.equal((await f.db.query('select count(*) as n from portable_customer_connections where workstation_id=$1',[pos.station.id])).rows[0].n,0);
  assert.equal((await f.command('current',pos.actor)).status,401);assert.equal((await f.customer('lock-twice','1234',request,secret)).status,401);assert.equal((await f.customer('lock-twice','1234')).status,423);
  assert.equal((await f.manage('passcode',pair.id,null,'1111')).status,423);
  await assert.rejects(()=>f.db.query('update pos_portable_access_keys set is_active=true where id=$1',[pair.id]),/permanently locked/);
  assert.equal((await f.db.query('select count(*) as n from app_notifications')).rows[0].n,4);
  assert.ok((await f.db.query('select id from pos_live_drafts where id=$1',[pos.station.draft_id])).rows[0]);
  assert.equal((await f.manage('delete',pair.id)).pairs.some(p=>p.id===pair.id),false);
  const replacement=(await f.manage('create',null,'lock-twice','1234')).pairs.find(p=>p.accessId==='lock-twice');assert.ok(replacement);assert.notEqual(replacement.id,pair.id);
  assert.equal((await f.db.query('select count(*) as n from portable_pair_security where key_id=$1',[replacement.id])).rows[0].n,0);
 }finally{await f.close();}
});

test('Owner must choose a different PIN; only Owner PIN rotation resets a nonpermanent lock cycle',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const pair=(await f.manage('create',null,'owner-unlock','1234')).pairs.find(p=>p.accessId==='owner-unlock'),pos=await f.openPOS('owner-unlock','1234');
  await f.customer('owner-unlock','1234');await failRound(f,'owner-unlock');
  const before=(await f.db.query('select to_jsonb(s) as r from portable_pair_security s where key_id=$1',[pair.id])).rows[0].r;
  assert.equal((await f.manage('passcode',pair.id,null,'1234')).status,409);
  assert.deepEqual((await f.db.query('select to_jsonb(s) as r from portable_pair_security s where key_id=$1',[pair.id])).rows[0].r,before);
  const changed=await f.manage('passcode',pair.id,null,'5678'),item=changed.pairs.find(p=>p.id===pair.id);assert.equal(item.failedAttempts,0);assert.equal(item.lockRounds,0);assert.equal(item.lockedUntil,null);
  assert.equal((await f.enroll('owner-unlock','1234')).status,401);const admission=await f.enroll('owner-unlock','5678',f.id(610),'d'.repeat(64),'Electron/44.0');assert.ok(admission.key_id);
  const actor=f.staff({keyId:pair.id,deviceId:f.id(610),enrollmentGeneration:admission.enrollment_generation,credentialHash:f.hash('new-owner-approved')});
  assert.equal((await f.command('select',actor,{workstationId:pos.station.id})).id,pos.station.id,'old dirty lease cannot block an Owner-approved fresh session');
  assert.equal((await f.command('current',pos.actor)).status,401);
  await failRound(f,'owner-unlock');assert.equal((await f.db.query('select count(*) as n from app_notifications')).rows[0].n,4,'new Owner PIN cycle notifies once again');
 }finally{await f.close();}
});

test('shared-network failures do not permanently strike unrelated IDs or interrupt valid sessions',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const pos=await f.openPOS('legacy-counter','legacy-pass',f.id(100));
  for(let n=0;n<20;n++)assert.equal((await f.customer('unknown-id-'+n,'0000')).status,401);
  assert.equal((await f.customer('unknown-next','0000')).status,429);
  assert.equal((await f.db.query('select count(*) as n from portable_pair_security')).rows[0].n,0);assert.equal((await f.db.query('select count(*) as n from app_notifications')).rows[0].n,0);
  assert.equal((await f.command('current',pos.actor)).id,pos.station.id);
 }finally{await f.close();}
});

async function legacyCounters(f){
 const admission=await f.enroll('legacy-counter','legacy-pass',f.id(100)),actor=f.staff({enrollmentGeneration:admission.enrollment_generation});
 const a=await f.command('create',actor,{label:'Old counter A',draftToken:'fixture-private-draft'});actor.workstationId=a.id;
 const draft=(await f.db.query('insert into pos_live_drafts(salon_id,token) values($1,$2) returning id',[f.id(1),'second-legacy-draft'])).rows[0];
 const b=(await f.db.query('insert into portable_workstations(salon_id,key_id,draft_id,label,writer_hash,writer_device) values($1,$2,$3,$4,$5,$6) returning *',[f.id(1),f.id(10),draft.id,'Old counter B',f.hash('old-writer-b'),f.id(101)])).rows[0];
 for(const w of [a,b])await f.db.query('insert into portable_customer_connections(workstation_id,credential_hash,label) values($1,$2,$3)',[w.id,f.hash(w.id),'Old Customer']);
 return{a,b,actor};
}

test('ambiguous legacy counters start a clean binding instead of guessing oldest/recent; all old drafts remain',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const {a,b,actor}=await legacyCounters(f);const out=await f.manage('passcode',f.id(10),null,'2222');assert.equal(out.cleanBindingStarted,true);
  assert.equal((await f.db.query('select count(*) as n from portable_device_counter_choices where key_id=$1',[f.id(10)])).rows[0].n,0);
  assert.equal((await f.db.query('select count(*) as n from portable_workstations where key_id=$1 and authority_retired_at is not null',[f.id(10)])).rows[0].n,2);
  for(const id of [a.draft_id,b.draft_id])assert.ok((await f.db.query('select id from pos_live_drafts where id=$1',[id])).rows[0]);
  const admission=await f.enroll('legacy-counter','2222',f.id(300));const fresh=f.staff({deviceId:f.id(300),enrollmentGeneration:admission.enrollment_generation,credentialHash:f.hash('new-counter-writer')});
  assert.deepEqual(await f.command('list',fresh),[]);assert.equal((await f.command('select',fresh,{workstationId:a.id})).status,401);assert.equal((await f.command('current',actor)).status,401);
  const mappedToken=(await f.db.query('select token from pos_live_drafts where id=$1',[a.draft_id])).rows[0].token;
  const station=await f.command('create',fresh,{label:'Fresh counter',draftToken:mappedToken});assert.ok(station.id);assert.notEqual(station.draft_id,a.draft_id);assert.notEqual(station.draft_id,b.draft_id);
  fresh.workstationId=station.id;assert.equal((await f.command('current',fresh)).id,station.id);assert.equal((await f.customer('legacy-counter','2222')).id,station.id);
  assert.deepEqual((await f.db.query('select capabilities from pos_portable_access_keys where id=$1',[f.id(10)])).rows[0].capabilities,['portable.pos.use']);
 }finally{await f.close();}
});

test('a valid stored primary is preserved explicitly rather than replaced with the oldest counter',{timeout:30000},async()=>{
 const f=await pairFlowFixture();try{
  const {a,b}=await legacyCounters(f);await f.db.query('insert into portable_device_counter_choices values($1,$2)',[f.id(10),b.id]);
  const out=await f.manage('passcode',f.id(10),null,'2222');assert.equal(out.primaryCounterId,b.id);assert.equal(out.cleanBindingStarted,false);
  const choice=(await f.db.query('select workstation_id from portable_device_counter_choices where key_id=$1',[f.id(10)])).rows[0];assert.equal(choice.workstation_id,b.id);
  assert.ok((await f.db.query('select authority_retired_at from portable_workstations where id=$1',[a.id])).rows[0].authority_retired_at);
  assert.equal((await f.db.query('select authority_retired_at from portable_workstations where id=$1',[b.id])).rows[0].authority_retired_at,null);
  const admission=await f.enroll('legacy-counter','2222',f.id(300)),actor=f.staff({deviceId:f.id(300),enrollmentGeneration:admission.enrollment_generation,credentialHash:f.hash('explicit-primary')});
  assert.equal((await f.command('select',actor,{workstationId:b.id})).id,b.id);assert.equal((await f.command('select',actor,{workstationId:a.id})).status,401);
  assert.equal((await f.customer('legacy-counter','2222')).id,b.id);
 }finally{await f.close();}
});
