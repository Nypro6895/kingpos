import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';
const migration='supabase/migrations/20261202110000_portable_transient_privacy.sql';
const ok=value=>{assert.equal(value?.error,undefined,value?.error);return value;};
async function setup(f){
 await f.manage('create',null,'privacy-pair','0123');
 const pos=await f.openPOS('privacy-pair','0123'),secret='c'.repeat(64);
 ok(pos.station);ok(await f.customer('privacy-pair','0123',randomUUID(),secret));
 const customer={role:'customer',workstationId:pos.station.id,credentialHash:f.hash(secret),windowId:randomUUID()};
 assert.equal((await f.command('claimWindow',customer)).can_interact,true);
 ok(await f.command('heartbeat',pos.actor,{dirty:true,pending:false,cartId:'privacy-cart',revision:'privacy-revision'}));
 await frame(f,pos.actor,'preview',{cartId:'privacy-cart',revision:'privacy-revision',payload:{customer:null,staffLines:[],subtotal:30,total:30},busy:false});
 return{pos,customer};
}
async function frame(f,actor,kind,payload){const state=ok(await f.command('reserveEvent',actor,{kind,payload}));const envelope={version:1,workstationId:state.id,generation:state.generation,sequence:state.event_sequence,kind,messageId:randomUUID(),issuedAt:Date.now(),expiresAt:Date.now()+30000,payload,signature:'isolated-fixture'};ok(await f.command('commitEvent',actor,{envelope}));return envelope;}
test('transient privacy layers preserve modern ID/session/window authority and fixed ACK outcomes',{timeout:60000},async t=>{
 const f=await pairFlowFixture();try{
  const privateNames=['portable_workstation_command_before_id_sessions','portable_workstation_command_before_pair_ids','manage_portable_id','enroll_pos_portable_device','enroll_portable_pair_customer'];
  const defs=async()=>Object.fromEntries((await f.db.query('select proname,prosrc from pg_proc where proname=any($1::text[])',[privateNames])).rows.map(r=>[r.proname,r.prosrc]));
  const before=await defs(),outer=(await f.db.query("select prosrc from pg_proc where oid='public.portable_workstation_command(text,jsonb,jsonb)'::regprocedure")).rows[0].prosrc;
  await f.db.exec(fs.readFileSync(migration,'utf8').replaceAll('\r\n','\n'));
  assert.equal((await f.db.query("select prosrc from pg_proc where oid='public.portable_workstation_command_before_transient_privacy(text,jsonb,jsonb)'::regprocedure")).rows[0].prosrc,outer);
  const after=await defs();for(const name of privateNames.filter(n=>n!=='portable_workstation_command_before_pair_ids'))assert.equal(after[name],before[name],name+' retains exact current implementation');
  const {pos,customer}=await setup(f);
  await t.test('false and true ACKs replay through all modern wrappers and cannot be reversed',async()=>{
   for(const accepted of [false,true]){
    const payload={id:randomUUID(),kind:'tip',amount:3,cartId:'privacy-cart',revision:'privacy-revision'};
    ok(await f.command('reserveEvent',customer,{kind:'intent',payload,ackReplayVersion:1}));
    assert.deepEqual((await f.db.query('select payload from portable_workstation_intents where id=$1',[payload.id])).rows[0].payload,{});
    await frame(f,pos.actor,'ack',{id:payload.id,cartId:payload.cartId,revision:payload.revision,accepted});
    const replay=ok(await f.command('reserveEvent',customer,{kind:'intent',payload,ackReplayVersion:1}));
    assert.deepEqual(replay.replayedAcknowledgement,{id:payload.id,cartId:payload.cartId,revision:payload.revision,accepted});
    assert.equal((await f.command('reserveEvent',pos.actor,{kind:'ack',payload:{id:payload.id,cartId:payload.cartId,revision:payload.revision,accepted:!accepted}})).status,409);
    assert.equal((await f.command('reserveEvent',customer,{kind:'intent',payload:{...payload,amount:4},ackReplayVersion:1})).status,409);
    assert.equal((await f.command('reserveEvent',customer,{kind:'intent',payload})).status,409,'legacy callers fail closed');
    assert.equal((await f.command('commitEvent',customer,{envelope:{kind:'ack',generation:pos.station.generation,sequence:0}})).status,403,'ACK replay grants no customer write');
    assert.equal((await f.command('reserveEvent',{...customer,windowId:randomUUID()},{kind:'intent',payload,ackReplayVersion:1})).status,409,'copied window cannot read outcome');
   }
  });
  await t.test('bounded maintenance keeps pending operation identity and all durable drafts intact',async()=>{
   const pending={id:randomUUID(),kind:'tip',amount:5,cartId:'privacy-cart',revision:'privacy-revision'};
   await f.db.query('insert into portable_workstation_intents(id,workstation_id,generation,cart_id,revision,payload) values($1,$2,$3,$4,$5,$6)',[pending.id,pos.station.id,pos.station.generation,pending.cartId,pending.revision,pending]);
   const drafts=(await f.db.query('select jsonb_agg(to_jsonb(d) order by id) value from pos_live_drafts d')).rows[0].value;
   const aliases=(await f.db.query('select jsonb_agg(to_jsonb(d) order by key_id,device_id) value from pos_workspace_drafts d')).rows[0].value;
   await f.db.exec("insert into portable_workstation_pair_limits select repeat('a',50)||lpad(i::text,14,'0'),20,now()-interval '16 minutes' from generate_series(1,260)i");
   const first=ok(await f.command('maintenance',{role:'maintenance'}));assert.equal(first.expiredPairLimitsRemoved,250);assert.equal(first.pendingPayloadsScrubbed,1);
   const saved=(await f.db.query('select * from portable_workstation_intents where id=$1',[pending.id])).rows[0];assert.equal(saved.acknowledged,false);assert.equal(saved.ack_accepted,null);assert.deepEqual(saved.payload,{});assert.match(saved.payload_sha256,/^[a-f0-9]{64}$/);
   assert.equal(saved.workstation_id,pos.station.id);assert.equal(saved.generation,pos.station.generation);assert.equal(saved.cart_id,pending.cartId);assert.equal(saved.revision,pending.revision);
   assert.equal(ok(await f.command('maintenance',{role:'maintenance'})).expiredPairLimitsRemoved,10);
   ok(await f.command('reserveEvent',customer,{kind:'intent',payload:pending,ackReplayVersion:1}));
   assert.deepEqual((await f.db.query('select jsonb_agg(to_jsonb(d) order by id) value from pos_live_drafts d')).rows[0].value,drafts);
   assert.deepEqual((await f.db.query('select jsonb_agg(to_jsonb(d) order by key_id,device_id) value from pos_workspace_drafts d')).rows[0].value,aliases);
  });
  await t.test('Owner revocation and service-only maintenance remain authoritative',async()=>{
   for(const role of ['anon','authenticated'])await assert.rejects(()=>f.command('maintenance',{role:'maintenance'},{},role),/permission denied/);
   for(const name of ['portable_workstation_maintain_transients()','portable_workstation_command_before_transient_privacy(text,jsonb,jsonb)'])assert.equal((await f.db.query('select has_function_privilege($1,$2,\'execute\') allowed',['service_role',name])).rows[0].allowed,false);
   await f.manage('signout',pos.admission.key_id);
   assert.equal((await f.command('current',pos.actor)).status,401);
   assert.equal((await f.command('reserveEvent',customer,{kind:'intent',payload:{id:randomUUID(),kind:'tip',amount:7,cartId:'privacy-cart',revision:'privacy-revision'},ackReplayVersion:1})).status,401);
  });
 }finally{await f.close();}
});
