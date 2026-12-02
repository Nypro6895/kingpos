import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const user='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const install='20000000-0000-4000-8000-000000000001',install2='20000000-0000-4000-8000-000000000002';
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table users(id uuid primary key);insert into users values('${user}'),('${other}');
 create function current_public_user_id() returns uuid language sql as $$select nullif(current_setting('test.user',true),'')::uuid$$;
 create table locations(id uuid primary key,name text);create table customers(id uuid primary key,name text);create table staff(id uuid primary key,display_name text,account_user_id uuid,user_id uuid,is_active boolean);
 alter table users add column auth_user_id uuid;
  update users set auth_user_id=id;
  create schema auth;create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
  insert into auth.sessions(id,user_id)values('${user}','${user}'),('${other}','${other}');
  create table account_login_sessions(id uuid primary key,user_id uuid,revoked_at timestamptz,last_seen_at timestamptz default now());
  insert into account_login_sessions(id,user_id)values('${user}','${user}'),('${other}','${other}');
 create table bookings(id uuid primary key,customer_id uuid,staff_id uuid,start_at timestamptz,status text,confirmation_status text,salon_timezone_snapshot text);
 create table booking_lines(booking_id uuid,service_name_snapshot text,display_order int,line_total numeric);
 create table service_relay_offers(id uuid primary key,staff_id uuid,status text,expires_at timestamptz,visit_id uuid,requested_service_id uuid);
 create table customer_visits(id uuid primary key,customer_id uuid);create table services(id uuid primary key,name text,base_price numeric);
 create table app_notifications(id uuid primary key default gen_random_uuid(),recipient_user_id uuid,salon_id uuid,recipient_kind text default 'customer',notification_type text default 'public_booking_confirmed',title text default 'Appointment confirmed',body text default 'Your service at 2 PM',booking_id uuid,event_key text,created_at timestamptz default now(),read_at timestamptz,href text default '/notifications');
 create table financial_input_events(id uuid primary key,salon_id uuid,business_date date,kind text);
 create table notification_delivery_settings(user_id uuid primary key,in_app_enabled boolean default true,device_enabled boolean default true,quiet_enabled boolean default false,quiet_start time default '22:00',quiet_end time default '07:00',time_zone text default 'America/Chicago',morning_summary boolean default true,sensitive_preview boolean default false);
 insert into notification_delivery_settings(user_id)values('${user}'),('${other}');
 create function notification_channel_enabled(p_user uuid,p_type text,p_channel text,p_salon uuid default null)returns boolean language sql stable as $$select coalesce((select device_enabled from notification_delivery_settings where user_id=p_user),true)$$;
 create function notification_effective_preference_type(n app_notifications)returns text language sql stable as $$select n.notification_type$$;
 create function notification_recipient_can_access(n app_notifications)returns boolean language sql stable as $$select coalesce(current_setting('test.deny',true),'')<>'yes'$$;
 create function notification_recipient_record(n app_notifications)returns app_notifications language sql stable as $$select n$$;
 select set_config('test.user','${user}',false);`);
 await db.exec(await readFile('supabase/migrations/20261202050000_notification_delivery.sql','utf8'));
  await db.query(`select notification_register_device(current_public_user_id(),current_public_user_id(),current_public_user_id(),$1,$2,'production','authorized','fixture')`,[install,'a'.repeat(64)]);
 return db;
}
const scalar=async(db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const event=async(db,extra='')=>scalar(db,`insert into app_notifications(recipient_user_id${extra?','+extra.split('=')[0]:''})values('${user}'${extra?','+extra.slice(extra.indexOf('=')+1):''})returning id`);
test('delivery migration: claims, read/permission fences, device generation, quiet summaries and DST',async t=>{
 const db=await fixture();
 try{
  await t.test('event queues once; accepted means provider accepted, never read',async()=>{
   const id=await event(db);const rows=(await db.query(`select * from claim_notification_deliveries(20,'production')`)).rows;assert.equal(rows.length,1);assert.equal(rows[0].notification_id,id);
   assert.equal(await scalar(db,`select notification_delivery_claim_current($1,$2)`,[rows[0].id,rows[0].claim_id]),true);
   await db.query(`select finish_notification_delivery($1,$2,'accepted','provider-accepted',false)`,[rows[0].id,rows[0].claim_id]);
   assert.equal(await scalar(db,`select read_at from app_notifications where id=$1`,[id]),null);assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);
  });
  await t.test('read or revoked permission prevents provider work',async()=>{
   const id=await event(db);await db.query(`update app_notifications set read_at=now()where id=$1`,[id]);assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);
   const another=await event(db);await db.exec(`select set_config('test.deny','yes',false)`);assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);await db.exec(`select set_config('test.deny','no',false)`);
   assert.equal(await scalar(db,`select state from notification_delivery_outbox where notification_id=$1`,[another]),'skipped');
  });
  await t.test('changing account invalidates old recipient deliveries',async()=>{
   const id=await event(db);await db.exec(`select set_config('test.user','${other}',false)`);await db.query(`select notification_register_device(current_public_user_id(),current_public_user_id(),current_public_user_id(),$1,$2,'production','authorized','fixture')`,[install,'b'.repeat(64)]);
   assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);assert.equal(await scalar(db,`select state from notification_delivery_outbox where notification_id=$1`,[id]),'skipped');
   await db.exec(`select set_config('test.user','${user}',false)`);await db.query(`select notification_register_device(current_public_user_id(),current_public_user_id(),current_public_user_id(),$1,$2,'production','authorized','fixture')`,[install,'a'.repeat(64)]);
  });
  await t.test('lost claim becomes unknown; no automatic duplicate replay',async()=>{
   const id=await event(db);const row=(await db.query(`select * from claim_notification_deliveries()`)).rows[0];await db.query(`update notification_delivery_outbox set claimed_at=now()-interval '11 minutes' where id=$1`,[row.id]);
   assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);assert.equal(await scalar(db,`select state from notification_delivery_outbox where notification_id=$1`,[id]),'unknown');
  });
  await t.test('one summary per person/window across devices; read/expired/social excluded',async()=>{
   await db.query(`select notification_register_device(current_public_user_id(),current_public_user_id(),current_public_user_id(),$1,$2,'production','authorized','fixture')`,[install2,'c'.repeat(64)]);
   const a=await event(db),b=await event(db),social=await event(db,"notification_type='post_like'"),read=await event(db);await db.query(`update app_notifications set read_at=now()where id=$1`,[read]);
   await db.exec(`update notification_delivery_outbox set state='deferred',quiet_window_end=date_trunc('minute',now())-interval '1 minute' where state='pending'`);
   const claims=(await db.query(`select * from claim_notification_deliveries()`)).rows;assert.equal(claims.length,2);assert.equal(claims[0].summary_id,claims[1].summary_id);
   assert.equal(await scalar(db,`select count(*)::int from notification_summaries`),1);
   const summary=claims[0].summary_id;const ids=await scalar(db,`select notification_digest_items($1)`,[summary]);assert.deepEqual(new Set(ids),new Set([a,b]));assert.ok(!ids.includes(social));
   await db.query(`update app_notifications set title='Kept current title' where id=$1`,[b]);await db.query(`update app_notifications set read_at=now() where id=$1`,[a]);
   const prepared=await scalar(db,`select prepare_notification_delivery($1,$2)`,[claims[0].id,claims[0].claim_id]);assert.equal(prepared.body,'Kept current title');
   assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);
   await db.exec(`select set_config('test.user','${other}',false)`);assert.deepEqual(await scalar(db,`select notification_digest_items($1)`,[summary]),[]);await db.exec(`select set_config('test.user','${user}',false)`);
  });
  await t.test('remote login-session or auth-session revocation blocks prepared and pending sends',async()=>{
   assert.equal(await scalar(db,`select has_function_privilege('authenticated','notification_register_device(uuid,uuid,uuid,uuid,text,text,text,text)','execute')`),false);
   const id=await event(db);const row=(await db.query(`select * from claim_notification_deliveries()`)).rows.find(row=>row.notification_id===id);
   await db.exec(`update account_login_sessions set revoked_at=now()where id='${user}'`);
   assert.equal(await scalar(db,`select prepare_notification_delivery($1,$2)`,[row.id,row.claim_id]),null);
   assert.equal((await db.query(`select * from claim_notification_deliveries()`)).rows.length,0);
   await db.exec(`update account_login_sessions set revoked_at=null,last_seen_at='2020-01-01' where id='${user}'`);
   assert.equal(await scalar(db,`select notification_device_session_active(d)from notification_devices d where installation_id='${install}'`),true,'stale last-seen must not break valid background notifications');
   await db.exec(`update auth.sessions set not_after=now()-interval '1 minute'where id='${user}'`);
   assert.equal(await scalar(db,`select notification_device_session_active(d)from notification_devices d where installation_id='${install}'`),false);
   await db.exec(`update auth.sessions set not_after=null where id='${user}'`);
  });
  await t.test('final prepare rebuilds changed privacy and preserves specific security event title',async()=>{
   await db.exec(`update notification_delivery_settings set sensitive_preview=true where user_id='${user}'`);
   const id=await event(db,"notification_type='financial_input_updated'");await db.query(`update app_notifications set title='Financial amount $40',body='$30 to $40: incorrect entry' where id=$1`,[id]);
   const row=(await db.query(`select * from claim_notification_deliveries()`)).rows[0];assert.match(row.body,/\$30/);
   await db.exec(`update notification_delivery_settings set sensitive_preview=false where user_id='${user}'`);
   const prepared=await scalar(db,`select prepare_notification_delivery($1,$2)`,[row.id,row.claim_id]);assert.ok(!prepared.body.includes('$'));assert.ok(!prepared.title.includes('$'));
   const security=await event(db,"notification_type='security_password_changed'");await db.query(`update app_notifications set title='Password changed' where id=$1`,[security]);
   const content=await scalar(db,`select notification_delivery_content(n)from app_notifications n where id=$1`,[security]);assert.equal(content.title,'Password changed');
  });
  await t.test('quiet window uses person timezone and handles spring/fall DST once',async()=>{
   await db.exec(`update notification_delivery_settings set quiet_enabled=true where user_id='${user}'`);
   const spring=await scalar(db,`select extract(epoch from notification_quiet_until($1,'2026-03-08T06:30:00Z'))*1000`,[user]);assert.equal(new Date(Number(spring)).toISOString(),'2026-03-08T12:00:00.000Z');
   const fall=await scalar(db,`select extract(epoch from notification_quiet_until($1,'2026-11-01T06:30:00Z'))*1000`,[user]);assert.equal(new Date(Number(fall)).toISOString(),'2026-11-01T13:00:00.000Z');
   assert.equal(await scalar(db,`select notification_quiet_until($1,'2026-11-01T14:00:00Z')`,[user]),null);
  });
 }finally{await db.close();}
});
