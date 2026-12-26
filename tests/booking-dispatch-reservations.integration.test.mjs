import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { fixture, id, count } from './helpers/staff-booking-response-db.mjs';

test('20 reservations, two starts and one lost write leave exactly one uncertain delivery',async t=>{
  const db=await fixture();
  t.after(()=>db.close());
  const code=await build({entryPoints:['lib/deliver-claimed-messages.ts'],format:'esm',bundle:true,write:false});
  const {deliverClaimedMessages}=await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].text).toString('base64'));
  await db.exec(readFileSync('supabase/migrations/20261225030000_booking_dispatch_reservations.sql','utf8'));
  await db.exec(`insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at,end_at,salon_timezone_snapshot)
    select gen_random_uuid(),salon_id,customer_id,status,confirmation_status,start_at,end_at,salon_timezone_snapshot
    from bookings cross join generate_series(1,10);`);
  assert.equal(await count(db,'booking_message_outbox'),20);
  const reserve=async token=>(await db.query('select * from reserve_booking_deliveries($1,20,true,true,false)',[token])).rows;
  const start=async (job,token)=>(await db.query('select begin_booking_delivery($1,$2) ok',[job.id,token])).rows[0].ok;
  const token=id(801),next=id(802);
  const first=await reserve(token);
  assert.equal(first.length,20);assert.ok(first.every(m=>m.attempts===0));
  assert.equal((await reserve(next)).length,0,'concurrent worker cannot reserve live rows');
  const started=[];
  await assert.rejects(deliverClaimedMessages(first,m=>m.id,async m=>{
    assert.ok(await start(m,token));started.push(m.id);
    if(m.id===first[0].id)throw Error('synthetic lost write');
    await db.query("update booking_message_outbox set state='accepted' where id=$1",[m.id]);
  }),/lost write/);
  assert.equal(started.length,2);
  assert.equal(await start(first[0],token),false,'cannot consume a token twice');
  await db.exec("update booking_message_outbox set updated_at=now()-interval '6 minutes'");
  assert.equal(await start(first[2],token),false,'expired worker must not send before another claim');
  await db.exec('select * from claim_booking_messages(20,true,true)');
  assert.equal(await count(db,'booking_message_outbox',"state='unknown'"),1,'old worker preserves new reservations');
  assert.equal(await count(db,'booking_message_outbox',"state='accepted'"),1);
  const retry=await reserve(next);
  assert.equal(retry.length,18);assert.ok(retry.every(m=>!started.includes(m.id)&&m.attempts===0));
  assert.equal(await start(retry[0],token),false,'reclaimed token is fenced');
  assert.equal(await start(retry[0],next),true);
  await db.exec("update booking_message_outbox set updated_at=now()-interval '6 minutes';update customers set email='new@example.invalid',phone='+15555550124'");
  assert.equal((await reserve(id(803))).length,0,'changed contacts must pass the original checks again');
  assert.equal(await count(db,'booking_message_outbox',"state='unknown'"),2);
  assert.equal(await count(db,'booking_message_outbox',"state='skipped'"),17);
  await db.exec('set role authenticated');
  await assert.rejects(reserve(id(804)),/permission denied/);
  await assert.rejects(start(first[3],token),/permission denied/);
});
