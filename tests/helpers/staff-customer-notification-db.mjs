import{readFileSync}from'node:fs';import{fixture,id}from'./staff-booking-response-db.mjs';
export async function notificationRoundTripFixture(){const db=await fixture();await db.exec(`alter role service_role bypassrls;
 create table users(id uuid primary key,status text,auth_user_id uuid);
 create table roles(id uuid primary key,code text);create table permissions(id uuid primary key,code text);create table role_permissions(role_id uuid,permission_id uuid);
 create table salon_memberships(salon_id uuid,user_id uuid,status text,role_id uuid);create table account_memberships(account_id uuid,user_id uuid,status text,role_id uuid);
 alter table bookings add column staff_id uuid;alter table booking_lines add column service_name_snapshot text;alter table booking_lines add column display_order int;
 update bookings set staff_id='${id(30)}',updated_at=now();update booking_lines set service_name_snapshot='Service',display_order=1;
 create table financial_input_events(id uuid primary key,salon_id uuid,kind text,source_id uuid,business_date date,actor_id uuid);
 create table payroll_live_change_history(id uuid,salon_id uuid,actor_id uuid);
 create table financial_input_event_staff(event_id uuid,staff_id uuid,before_values jsonb default '{}',after_values jsonb default '{}',event_action text default 'updated');
 create function lifecycle_user_is_salon_owner(salon uuid,person uuid,pending boolean) returns boolean language sql as $$select exists(select 1 from salon_memberships m join roles r on r.id=m.role_id where m.salon_id=salon and m.user_id=person and m.status='active' and r.code='OWNER')$$;
 create function financial_input_notice_summary(kind text,b jsonb,a jsonb,own boolean,action text) returns text language sql as $$select 'Saved amounts changed'$$;
 create function financial_notice_suppressed(n app_notifications) returns boolean language sql as $$select false$$;
 create function forum_notification_blocked(n app_notifications) returns boolean language sql as $$select false$$;
 create function notification_channel_enabled(u uuid,t text,c text,s uuid) returns boolean language sql as $$select current_setting('test.inapp_disabled',true) is distinct from 'true'$$;
 insert into users(id,status) values('${id(1)}','active'),('${id(2)}','active'),('${id(3)}','active'),('${id(4)}','active');
 insert into roles values('${id(90)}','OWNER');insert into account_memberships(account_id,user_id,role_id,status) values('${id(11)}','${id(4)}','${id(90)}','active');
 `);const producer=readFileSync('supabase/migrations/202608180002_staff_booking_confirm_controls.sql','utf8');await db.exec(producer.slice(producer.indexOf('create or replace function public.notify_public_booking_created')));await db.exec(readFileSync('supabase/migrations/20261202040000_notification_inbox.sql','utf8'));const delivery=readFileSync('supabase/migrations/20261202050000_notification_delivery.sql','utf8');await db.exec(delivery.slice(delivery.indexOf('create function public.notification_delivery_relevant'),delivery.indexOf('create function public.queue_notification_device_delivery')));await db.exec(readFileSync('supabase/migrations/20261210020000_staff_customer_notification_followup.sql','utf8'));return db;}
export async function actor(db,n){await db.exec(`select set_config('test.actor','${id(n)}',false)`);}
export async function feed(db){return(await db.query("select notification_feed('customer',null,null,false,null,null,50) value")).rows[0].value;}
export async function version(db){return(await db.query('select updated_at::text value from bookings')).rows[0].value;}
export async function respond(db,command,expected){return(await db.query('select respond_current_assigned_booking_request($1,$2,$3,false) value',[id(40),command,expected])).rows[0].value;}
