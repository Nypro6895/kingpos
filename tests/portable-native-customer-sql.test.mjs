import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';

async function fixture(){
 const f=await pairFlowFixture();
 await f.db.exec(fs.readFileSync('supabase/migrations/20261209060000_portable_role_transfer.sql','utf8'));
 await f.db.exec(fs.readFileSync('supabase/migrations/20261215110000_portable_native_customer.sql','utf8'));
 const pair=(await f.manage('create',null,'native-counter','1234')).pairs.find(p=>p.accessId==='native-counter');
 const pos=await f.openPOS('native-counter','1234');
 const input={key:pair.id,signature:pos.admission.signature,device:pos.device,deviceSecret:pos.secret,generation:pos.admission.enrollment_generation,station:pos.station.id,request:randomUUID(),secret:'c'.repeat(64),connection:null,customerGeneration:null};
 const native=async(patch={},role='service_role')=>{const p={...input,...patch};return(await f.sql('select admit_portable_native_customer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r',[p.key,p.signature,p.device,p.deviceSecret,p.generation,p.station,p.request,p.secret,p.connection,p.customerGeneration],role))[0].r;};
 return {...f,pair,pos,input,native};
}
test('native delegate checks actual POS capability/device/proof/generation; Customer has no staff or Owner privilege',{timeout:30000},async()=>{
 const f=await fixture();try{
  for(const patch of [{signature:'f'.repeat(64)},{device:f.id(301)},{deviceSecret:'e'.repeat(64)},{generation:f.id(302)},{key:f.id(10)},{station:f.id(123)}])assert.ok((await f.native(patch)).error);
  await assert.rejects(f.native({},'anon'),/permission denied/);
  await assert.rejects(f.native({},'authenticated'),/permission denied/);
  const ready=await f.native();assert.equal(ready.kind,'ready');assert.equal(ready.workstationId,f.pos.station.id);assert.equal(ready.salonId,f.id(1));
  assert.equal(JSON.stringify(ready).includes(f.pos.admission.signature),false);assert.equal(JSON.stringify(ready).includes(f.input.secret),false);
  const actor={role:'customer',workstationId:ready.workstationId,credentialHash:f.hash(f.input.secret)};
  assert.equal((await f.command('current',actor)).id,ready.workstationId);
  assert.ok([401,403,426].includes((await f.command('create',actor,{label:'Must not create POS'})).status));
  assert.equal((await f.command('current',f.pos.actor)).id,f.pos.station.id);
 }finally{await f.close();}
});
test('native lost-response retries are idempotent; a replay cannot replace a transferred Customer',{timeout:30000},async()=>{
 const f=await fixture();try{
  const ready=await f.native(),retry=await f.native();assert.equal(retry.replayed,true);assert.equal(retry.generation,ready.generation);
  assert.equal((await f.db.query('select count(*) n from portable_customer_connections')).rows[0].n,1);
  assert.equal((await f.native({secret:'d'.repeat(64)})).status,409);
  const customer=(await f.sql('select admit_portable_customer_role($1,$2,$3,$4,$5) as r',['native-counter','1234',randomUUID(),'b'.repeat(64),f.hash('local-network')],'service_role'))[0].r;
  assert.equal(customer.kind,'transfer_required');
  const transferred=(await f.sql('select admit_portable_customer_role($1,$2,$3,$4,$5,true,$6,$7,$8) as r',['native-counter','1234',randomUUID(),'b'.repeat(64),f.hash('local-network'),customer.expectedConnection,customer.expectedWorkstation,customer.expectedGeneration],'service_role'))[0].r;
  assert.equal(transferred.kind,'ready');assert.equal((await f.native()).status,401);
 }finally{await f.close();}
});
test('native replacement requires exact explicit Customer confirmation and preserves POS, money and queued draft bytes',{timeout:30000},async()=>{
 const f=await fixture();try{
  const external=await f.customer('native-counter','1234');assert.ok(external.connection_id);
  const challenge=await f.native();assert.equal(challenge.kind,'transfer_required');
  assert.equal((await f.native({connection:challenge.connectionId,customerGeneration:challenge.generation+1})).status,409);
  const before=(await f.db.query('select * from pos_live_drafts where id=$1',[f.pos.station.draft_id])).rows[0];
  const confirmed=await f.native({connection:challenge.connectionId,customerGeneration:challenge.generation});assert.equal(confirmed.kind,'ready');assert.equal(confirmed.generation,challenge.generation+1);
  assert.deepEqual((await f.db.query('select * from pos_live_drafts where id=$1',[f.pos.station.draft_id])).rows[0],before);
  assert.equal((await f.command('current',f.pos.actor)).id,f.pos.station.id);
  assert.equal((await f.command('current',{role:'customer',workstationId:f.pos.station.id,credentialHash:f.hash('b'.repeat(64))})).status,401);
  assert.equal((await f.native({connection:challenge.connectionId,customerGeneration:challenge.generation})).replayed,true);
 }finally{await f.close();}
});
test('POS logout and new same-ID PIN retain Customer connection; native bootstrap resumes only the fresh staff generation',{timeout:30000},async()=>{
 const f=await fixture();try{
  const ready=await f.native(),connection=(await f.db.query('select id from portable_customer_connections where workstation_id=$1',[ready.workstationId])).rows[0].id;
  const exit=(await f.sql('select exit_portable_pos_role($1,$2,$3,$4) as r',[f.input.key,f.input.signature,f.input.generation,randomUUID()],'service_role'))[0].r;assert.equal(exit.ok,true);
  assert.equal((await f.native()).status,401);
  assert.equal((await f.command('current',{role:'customer',workstationId:ready.workstationId,credentialHash:f.hash(f.input.secret)})).id,ready.workstationId);
  const next=(await f.sql('select admit_portable_pos_role($1,$2,$3,$4,$5,$6,$7) as r',['native-counter','1234',f.input.device,f.input.deviceSecret,'POS',null,randomUUID()],'service_role'))[0].r;assert.equal(next.kind,'ready');
  const writer=f.staff({keyId:f.input.key,deviceId:f.input.device,enrollmentGeneration:next.data.enrollment_generation,credentialHash:f.hash('new-native-writer')});await f.command('select',writer,{workstationId:ready.workstationId});
  const resumed=await f.native({signature:next.data.signature,generation:next.data.enrollment_generation});assert.equal(resumed.kind,'ready');assert.equal(resumed.generation,ready.generation);
  assert.equal((await f.db.query('select id from portable_customer_connections where workstation_id=$1',[ready.workstationId])).rows[0].id,connection);
 }finally{await f.close();}
});
