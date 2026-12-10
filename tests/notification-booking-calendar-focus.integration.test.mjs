import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const setup=`
create role anon;create role authenticated;create role service_role;
create table users(id uuid primary key,status text,auth_user_id uuid);
create table roles(id uuid primary key,code text);
create table permissions(id uuid primary key,code text);
create table role_permissions(role_id uuid,permission_id uuid);
create table locations(id uuid primary key,account_id uuid);
create table salon_memberships(salon_id uuid,user_id uuid,status text,role_id uuid);
create table account_memberships(account_id uuid,user_id uuid,status text,role_id uuid);
create table staff(id uuid primary key,salon_id uuid,account_user_id uuid,user_id uuid,is_active boolean);
create table customers(id uuid primary key,name text);
create table bookings(id uuid primary key,salon_id uuid,staff_id uuid,customer_id uuid,updated_at timestamptz,status text,confirmation_status text,start_at timestamptz,salon_timezone_snapshot text);
create table booking_lines(id uuid primary key,salon_id uuid,booking_id uuid,assigned_staff_id uuid,service_name_snapshot text,display_order int,scheduled_start_at timestamptz);
create table financial_input_events(id uuid primary key,salon_id uuid,kind text,source_id uuid,business_date date,actor_id uuid);
create table payroll_live_change_history(id uuid,salon_id uuid,actor_id uuid);
create table financial_input_event_staff(event_id uuid,staff_id uuid,before_values jsonb default '{}',after_values jsonb default '{}',event_action text default 'updated');
create table app_notifications(id uuid primary key,recipient_user_id uuid,salon_id uuid,recipient_kind text,notification_type text,booking_id uuid,title text,body text,href text,read_at timestamptz,created_at timestamptz default now(),event_key text);
create function current_public_user_id() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create function financial_input_staff_recipient(salon uuid,member uuid) returns uuid language sql as $$select coalesce(s.account_user_id,u.id) from staff s left join users u on u.auth_user_id=s.user_id where s.id=member and s.salon_id=salon and s.is_active$$;
create function lifecycle_user_is_salon_owner(salon uuid,person uuid,pending boolean) returns boolean language sql as $$select exists(select 1 from salon_memberships m join roles r on r.id=m.role_id where m.salon_id=salon and m.user_id=person and m.status='active' and r.code='OWNER')$$;
create function financial_input_notice_summary(kind text,b jsonb,a jsonb,own boolean,action text) returns text language sql as $$select 'Own saved amounts changed'$$;
create function financial_notice_suppressed(n app_notifications) returns boolean language sql as $$select false$$;
create function forum_notification_blocked(n app_notifications) returns boolean language sql as $$select false$$;
create function notification_channel_enabled(u uuid,t text,c text,s uuid) returns boolean language sql as $$select true$$;
`;

test('actual booking notification resolver opens the authorized day/row without opening Details',{timeout:30000},async t=>{
 const db=new PGlite();
 try{
  await db.exec(setup);
  await db.exec(readFileSync('supabase/migrations/20261202040000_notification_inbox.sql','utf8'));
  await db.exec(readFileSync('supabase/migrations/20261210023000_notification_booking_calendar_focus.sql','utf8'));
  await db.exec(`select set_config('test.actor','${id(1)}',false);
   insert into users values('${id(1)}','active','${id(3)}'),('${id(2)}','active','${id(4)}');
   insert into roles values('${id(90)}','OWNER');
   insert into locations values('${id(10)}','${id(11)}'),('${id(20)}','${id(21)}');
   insert into salon_memberships values('${id(10)}','${id(1)}','active','${id(90)}');
   insert into staff values('${id(30)}','${id(20)}','${id(1)}',null,true),('${id(31)}','${id(20)}','${id(2)}',null,true);
   insert into bookings values
    ('${id(40)}','${id(10)}',null,null,now(),'scheduled','pending','2026-12-11T02:00:00Z','America/Chicago'),
    ('${id(50)}','${id(20)}','${id(31)}',null,now(),'scheduled','confirmed','2026-12-11T05:30:00Z','America/Chicago');
   insert into booking_lines values
    ('${id(301)}','${id(20)}','${id(50)}','${id(31)}','Other professional',0,'2026-12-11T05:30:00Z'),
    ('${id(302)}','${id(20)}','${id(50)}','${id(30)}','Nene assigned service',1,'2026-12-11T06:30:00Z');
   insert into app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,booking_id,title,href) values
    ('${id(101)}','${id(1)}','${id(10)}','owner_manager','public_booking_created','${id(40)}','Existing appointment','/bookings?bookingId=${id(40)}&date=2000-01-01'),
    ('${id(102)}','${id(1)}','${id(20)}','staff','public_booking_created','${id(50)}','Assigned appointment','/staff/appointments'),
    ('${id(103)}','${id(1)}','${id(10)}','customer','booking_change','${id(40)}','Personal appointment','/bookings'),
    ('${id(104)}','${id(2)}','${id(10)}','customer','booking_change','${id(40)}','Other person','/bookings'),
    ('${id(105)}','${id(1)}',null,'customer','login_alert',null,'Security','/settings/login-security#sessions'),
    ('${id(106)}','${id(1)}','${id(10)}','customer','payment_receipt','${id(40)}','Receipt','/activity/receipts/${id(70)}');
  `);
  const target=async notice=>(await db.query(`select notification_open_target('${id(notice)}') as value`)).rows[0].value;
  await t.test('Owner uses current salon date and a focus ID, without automatic details/editor selection',async()=>{
   const row=await target(101),url=new URL(row.href,'https://test.invalid');
   assert.equal(url.pathname,'/bookings');assert.equal(url.searchParams.get('date'),'2026-12-10');
   assert.equal(url.searchParams.get('focusBookingId'),id(40));assert.equal(url.searchParams.get('view'),'day');
   assert.equal(url.searchParams.get('tab'),'calendar');assert.equal(url.searchParams.has('bookingId'),false);
   assert.equal((await db.query(`select read_at from app_notifications where id='${id(101)}'`)).rows[0].read_at,null,'Resolving a target never acknowledges a notification itself');
  });
  await t.test('Rescheduled appointment follows its current date across UTC and salon-day boundaries',async()=>{
   await db.exec(`update bookings set start_at='2027-03-14T08:30:00Z' where id='${id(40)}'`);
   assert.equal(new URL((await target(101)).href,'https://test.invalid').searchParams.get('date'),'2027-03-14');
  });
  await t.test('Staff focus points to the actual assigned line and its own date, not the first professional',async()=>{
   const url=new URL((await target(102)).href,'https://test.invalid');
   assert.equal(url.pathname,'/staff/appointments');assert.equal(url.searchParams.get('focusBookingId'),id(50));
   assert.equal(url.searchParams.get('focusLineId'),id(302));assert.equal(url.searchParams.get('date'),'2026-12-11');
   assert.equal(url.searchParams.has('bookingId'),false);
  });
  await t.test('Customer, security and receipt destinations retain their existing pages',async()=>{
   assert.equal((await target(103)).href,`/my-bookings/${id(40)}`);
   assert.equal((await target(105)).href,'/settings/login-security#sessions');
   assert.equal((await target(106)).href,`/activity/receipts/${id(70)}`);
  });
  await t.test('Financial saved changes retain exact event/date/history navigation',async()=>{
   await db.exec(`insert into financial_input_events values('${id(60)}','${id(20)}','ticket','${id(70)}','2026-12-08',null);
    insert into financial_input_event_staff(event_id,staff_id) values('${id(60)}','${id(30)}');
    insert into app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,title,href,event_key) values('${id(107)}','${id(1)}','${id(20)}','staff','ticket_recorded','Saved ticket','/staff/my-work','financial-input:${id(60)}:${id(1)}');`);
   assert.equal((await target(107)).href,`/staff/my-work?inputEvent=${id(60)}&eventDate=2026-12-08#input-history`);
  });
  await t.test('Unknown, other-person and revoked-workspace notices remain denied',async()=>{
   assert.equal(await target(999),null);assert.equal(await target(104),null);
   await db.exec(`update salon_memberships set status='revoked' where salon_id='${id(10)}'`);
   assert.equal(await target(101),null);
   await db.exec(`update staff set is_active=false where id='${id(30)}'`);
   assert.equal(await target(102),null);
  });
  await t.test('Public/anonymous access stays blocked while authenticated resolution is retained',async()=>{
   const row=(await db.query(`select has_function_privilege('anon','public.notification_open_target(uuid)','EXECUTE') as anonymous,has_function_privilege('authenticated','public.notification_open_target(uuid)','EXECUTE') as signed_in`)).rows[0];
   assert.equal(row.anonymous,false);assert.equal(row.signed_in,true);
  });
 }finally{await db.close();}
});
