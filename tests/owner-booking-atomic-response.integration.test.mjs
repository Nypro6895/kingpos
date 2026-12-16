import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ownerBookingFixture,id,bookingRow,saveOwnerBooking,ownerBookingMigration} from './helpers/owner-workspace-booking-db.mjs';
import {count} from './helpers/staff-booking-response-db.mjs';

test('owner save commits the canonical booking and durable notification work together',{timeout:120000},async t=>{
 await t.test('confirm returns the authoritative version, resolves owner/staff requests and queues existing channels once',async()=>{
  const db=await ownerBookingFixture();try{
   const before=await bookingRow(db),result=await saveOwnerBooking(db),saved=await bookingRow(db);
   assert.equal(result.ok,true);assert.equal(result.booking_id,id(40));assert.equal(result.status,'confirmed');assert.equal(result.confirmation_status,'confirmed');
   assert.equal(new Date(result.updated_at).toISOString(),new Date(saved.updated_at).toISOString());assert.notEqual(new Date(saved.updated_at).toISOString(),new Date(before.updated_at).toISOString());
   assert.equal(await count(db,'booking_status_events'),1);assert.equal(await count(db,'booking_message_outbox'),2);
   assert.equal(await count(db,'app_notifications',"notification_type='booking_change' and recipient_kind='customer'"),1);
   assert.equal(await count(db,'app_notifications',"notification_type='booking_change' and recipient_kind='staff'"),1);
   assert.equal(await count(db,'app_notifications',"notification_type='public_booking_created' and title='New booking confirmed'"),2);
   assert.equal((await saveOwnerBooking(db,undefined,before.updated_at)).code,'conflict');
   assert.equal(await count(db,'booking_status_events'),1);assert.equal(await count(db,'booking_message_outbox'),2);
  }finally{await db.close();}
 });
 await t.test('no-show review has no writes; explicit acknowledgement retains canonical checks',async()=>{
  const db=await ownerBookingFixture();try{
   await db.exec("select set_config('test.history','true',false)");const before=await bookingRow(db),review=await saveOwnerBooking(db);
   assert.equal(review.ok,false);assert.equal(review.code,'no_show_review_required');assert.equal(review.noShowHistory.length,1);
   assert.deepEqual(await bookingRow(db),before);assert.equal(await count(db,'booking_status_events'),0);assert.equal(await count(db,'booking_message_outbox'),0);
   assert.equal((await saveOwnerBooking(db,{command:'confirm',acknowledge_no_show:true})).ok,true);
  }finally{await db.close();}
 });
 await t.test('anonymous, ordinary staff, revoked management, other salon and inactive salon cannot change bookings',async()=>{
  const db=await ownerBookingFixture();try{
   const before=await bookingRow(db);
   for(const actor of ['',id(1),id(2)]){await db.query("select set_config('test.actor',$1,false)",[actor]);await assert.rejects(saveOwnerBooking(db),/Not authorized/);}
   await db.query("select set_config('test.actor',$1,false)",[id(9)]);
   await assert.rejects(saveOwnerBooking(db,undefined,undefined,id(40),id(12)),/Not authorized/);
   await db.exec("select set_config('test.manage','off',false)");await assert.rejects(saveOwnerBooking(db),/Not authorized/);
   await db.exec("select set_config('test.manage','on',false);select set_config('test.operational','off',false)");await assert.rejects(saveOwnerBooking(db),/not active/);
   assert.deepEqual(await bookingRow(db),before);assert.equal(await count(db,'booking_status_events'),0);
  }finally{await db.close();}
 });
 await t.test('invalid canonical transitions and stale versions keep bookings, audit and notice stores unchanged',async()=>{
  const db=await ownerBookingFixture();try{
   const before=await bookingRow(db);assert.equal((await saveOwnerBooking(db,undefined,'2020-01-01T00:00:00Z')).code,'conflict');
   await assert.rejects(saveOwnerBooking(db,{command:'start_service'}),/status cannot be changed/);
   assert.deepEqual(await bookingRow(db),before);assert.equal(await count(db,'booking_status_events'),0);assert.equal(await count(db,'booking_message_outbox'),0);
  }finally{await db.close();}
 });
 await t.test('notification storage failure rolls back the mutation, audit, request resolution and channel outbox',async()=>{
  const db=await ownerBookingFixture();try{
   const before=await bookingRow(db);
   await db.exec("alter table app_notifications add constraint reject_booking_change check(notification_type<>'booking_change')");
   await assert.rejects(saveOwnerBooking(db),/reject_booking_change/);assert.deepEqual(await bookingRow(db),before);
   assert.equal(await count(db,'booking_status_events'),0);assert.equal(await count(db,'booking_message_outbox'),0);
   assert.equal(await count(db,'app_notifications',"title='New booking request'"),2);
   await db.exec('alter table app_notifications drop constraint reject_booking_change');assert.equal((await saveOwnerBooking(db)).ok,true);
   assert.equal(await count(db,'booking_status_events'),1);assert.equal(await count(db,'booking_message_outbox'),2);
  }finally{await db.close();}
 });
 await t.test('request-resolution storage failure cannot acknowledge an incomplete confirmation',async()=>{
  const db=await ownerBookingFixture();try{
   const before=await bookingRow(db);
   await db.exec("alter table app_notifications add constraint reject_resolution check(title<>'New booking confirmed')");
   await assert.rejects(saveOwnerBooking(db),/reject_resolution/);assert.deepEqual(await bookingRow(db),before);
   assert.equal(await count(db,'booking_status_events'),0);assert.equal(await count(db,'booking_message_outbox'),0);assert.equal(await count(db,'app_notifications',"notification_type='booking_change'"),0);
  }finally{await db.close();}
 });
 await t.test('delegated booking.manage without owner role or assignment preserves confirmation and request resolution',async()=>{
  const db=await ownerBookingFixture();try{
   await db.exec('create or replace function user_can_manage_salon(salon uuid) returns boolean language sql as $$select false$$');
   assert.equal((await db.query('select current_user_staff_id_for_salon($1) value',[id(10)])).rows[0].value,null);
   assert.equal((await saveOwnerBooking(db)).ok,true);assert.equal((await bookingRow(db)).status,'confirmed');
   assert.equal(await count(db,'app_notifications',"notification_type='public_booking_created' and title='New booking confirmed'"),2);
  }finally{await db.close();}
 });
 await t.test('generic reassignment notifies previous and new staff atomically; private notes remain quiet',async()=>{
  const db=await ownerBookingFixture();try{
   const response=await saveOwnerBooking(db,{assignments:[{bookingLineId:id(50),staffId:id(31)}],public_notes:'Public change',internal_notes:'Synthetic private memo'});
   assert.equal(response.ok,true);assert.equal((await bookingRow(db)).internal_notes,'Synthetic private memo');
   assert.equal(await count(db,'app_notifications',"notification_type='booking_change' and recipient_kind='staff'"),2);
   const notices=JSON.stringify((await db.query('select * from app_notifications')).rows),events=JSON.stringify((await db.query('select * from booking_status_events')).rows);
   assert.ok(!notices.includes('Synthetic private memo'));assert.ok(!events.includes('Synthetic private memo'));assert.ok(!JSON.stringify(response).includes('Synthetic private memo'));
   const noticeCount=await count(db,'app_notifications');assert.equal((await saveOwnerBooking(db,{internal_notes:'Private only',override_reason:null})).ok,true);assert.equal(await count(db,'app_notifications'),noticeCount);
  }finally{await db.close();}
 });
 await t.test('entry point is authenticated-only, does not expose private helpers and can be replayed safely',async()=>{
  const db=await ownerBookingFixture();try{
   const signature='public.save_owner_workspace_booking(uuid,uuid,timestamptz,jsonb)';
   for(const role of ['anon','authenticated'])assert.equal((await db.query('select has_function_privilege($1,$2,\'EXECUTE\') value',[role,signature])).rows[0].value,role==='authenticated');
   for(const helper of ['save_pos_workspace_booking_before_detail_notes','save_pos_workspace_booking_before_start_only'])assert.equal((await db.query("select has_function_privilege('authenticated',$1,'EXECUTE') value",[`public.${helper}(uuid,timestamptz,jsonb)`])).rows[0].value,false);
   const before=await bookingRow(db);await db.exec(readFileSync(ownerBookingMigration,'utf8'));assert.deepEqual(await bookingRow(db),before);
  }finally{await db.close();}
 });
});
