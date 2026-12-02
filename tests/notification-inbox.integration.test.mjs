import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const setup=`create role anon;create role authenticated;create role service_role;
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
create table booking_lines(booking_id uuid,assigned_staff_id uuid,service_name_snapshot text,display_order int);
create table financial_input_events(id uuid primary key,salon_id uuid,kind text,source_id uuid,business_date date,actor_id uuid);
create table payroll_live_change_history(id uuid,salon_id uuid,actor_id uuid);
create table financial_input_event_staff(event_id uuid,staff_id uuid,before_values jsonb default '{}',after_values jsonb default '{}',event_action text default 'updated');
create table app_notifications(id uuid primary key,recipient_user_id uuid,salon_id uuid,recipient_kind text,notification_type text,booking_id uuid,title text,body text,href text,read_at timestamptz,created_at timestamptz default now(),event_key text);
create function current_public_user_id() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create function financial_input_staff_recipient(salon uuid,member uuid) returns uuid language sql as $$select coalesce(s.account_user_id,u.id) from staff s left join users u on u.auth_user_id=s.user_id where s.id=member and s.salon_id=salon and s.is_active$$;
create function lifecycle_user_is_salon_owner(salon uuid,person uuid,pending boolean) returns boolean language sql as $$select exists(select 1 from salon_memberships m join roles r on r.id=m.role_id where m.salon_id=salon and m.user_id=person and m.status='active' and r.code='OWNER')$$;
create function financial_input_notice_summary(kind text,b jsonb,a jsonb,own boolean,action text) returns text language sql as $$select 'Own saved amounts changed'$$;
create function financial_notice_suppressed(n app_notifications) returns boolean language sql as $$select n.notification_type='suppressed'$$;
create function forum_notification_blocked(n app_notifications) returns boolean language sql as $$select n.notification_type='blocked'$$;
create function notification_channel_enabled(u uuid,t text,c text,s uuid) returns boolean language sql as $$select t<>'muted'$$;`;
test('person-wide feed, current membership/privacy, exact read acknowledgements and exact object destinations',async()=>{
 const db=new PGlite();try{
 await db.exec(setup);await db.exec(readFileSync('supabase/migrations/20261202040000_notification_inbox.sql','utf8'));
 await db.exec(`select set_config('test.actor','${id(1)}',false);
 insert into users(id,status,auth_user_id) values('${id(1)}','active','${id(3)}'),('${id(2)}','active','${id(4)}');insert into roles values('${id(90)}','OWNER');
 insert into locations values('${id(10)}','${id(11)}'),('${id(20)}','${id(21)}');
 insert into salon_memberships values('${id(10)}','${id(1)}','active','${id(90)}');
 insert into staff values('${id(30)}','${id(20)}','${id(1)}',null,true),('${id(31)}','${id(10)}','${id(1)}',null,true);
 insert into bookings values('${id(40)}','${id(10)}',null,null,now(),'scheduled','pending','2027-02-14T20:00:00Z','America/Chicago');
 insert into app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,booking_id,title,href,event_key) values
 ('${id(101)}','${id(1)}',null,'customer','login_alert',null,'New sign-in','/settings',null),
 ('${id(102)}','${id(1)}','${id(10)}','owner_manager','public_booking_created','${id(40)}','David booked','/bookings',null),
 ('${id(103)}','${id(1)}','${id(20)}','staff','service_relay_offer',null,'Your turn','/staff/today',null),
 ('${id(104)}','${id(2)}',null,'customer','login_alert',null,'Other account','/settings',null),
 ('${id(105)}','${id(1)}',null,'customer','blocked',null,'Blocked content','/notifications',null),
 ('${id(106)}','${id(1)}',null,'customer','muted',null,'Disabled channel','/notifications',null),
 ('${id(108)}','${id(1)}',null,'customer','suppressed',null,'Old duplicate or draft','/notifications',null);`);
 const feed=await db.query(`select notification_feed('customer',null,null,false,null,null,50) as data`);
 assert.equal(feed.rows[0].data.unreadCount,3);assert.equal(feed.rows[0].data.items.length,3,'roles are aggregated by person');
 const marked=await db.query(`select mark_visible_notifications(array['${id(101)}','${id(104)}','${id(105)}']::uuid[]) as ids`);
 assert.deepEqual(marked.rows[0].ids,[id(101)],'foreign and privacy-denied rows cannot be acknowledged');
 assert.deepEqual((await db.query(`select mark_visible_notifications(array['${id(101)}']::uuid[]) as ids`)).rows[0].ids,[id(101)],'another-device read is idempotently acknowledged');
 const target=(await db.query(`select notification_open_target('${id(102)}') as data`)).rows[0].data;
 assert.equal(target.href,`/bookings?bookingId=${id(40)}&date=2027-02-14&view=day`);
 await db.exec(`insert into financial_input_events(id,salon_id,kind,source_id,business_date) values('${id(60)}','${id(10)}','ticket','${id(70)}','2026-12-01');
 insert into financial_input_event_staff(event_id,staff_id) values('${id(60)}','${id(31)}');
 insert into app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,title,href,event_key) values('${id(107)}','${id(1)}','${id(10)}','owner_manager','financial_input_updated','Ticket edited','/staff/today','financial-input-owner:${id(60)}:${id(1)}');`);
 const own=(await db.query(`select notification_open_target('${id(107)}') as data`)).rows[0].data;
 assert.equal(own.recipient_kind,'staff');assert.match(own.href,new RegExp(`/staff/my-work\\?inputEvent=${id(60)}&eventDate=2026-12-01`));
 await db.exec(`update staff set is_active=false where id='${id(31)}'`);
 await db.exec(`update staff set is_active=false where id='${id(31)}'`);
 assert.equal((await db.query(`select notification_open_target('${id(107)}') as data`)).rows[0].data.recipient_kind,'owner_manager','former staff retains the correct Owner destination');
 await db.exec(`delete from financial_input_event_staff`);
 assert.equal((await db.query(`select notification_open_target('${id(107)}') as data`)).rows[0].data.href,`/pos-tickets/${id(70)}?inputEvent=${id(60)}`);
 await db.exec(`update staff set account_user_id=null,user_id='${id(3)}' where id='${id(30)}'`);
 assert.equal((await db.query(`select notification_open_target('${id(103)}') as data`)).rows[0].data.id,id(103),'legacy auth identity resolves to the public person');
 await db.exec(`update salon_memberships set status='removed'`);
 assert.equal((await db.query(`select notification_open_target('${id(102)}') as data`)).rows[0].data,null,'stale owner shortcut denied after removal');
 assert.equal((await db.query(`select notification_feed('staff','${id(20)}',null,false,null,null,50) as data`)).rows[0].data.items.length,2,'workspace filter does not hide personal/security and other valid staff rows');
 }finally{await db.close();}
});
