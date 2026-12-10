import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {withIsolatedPostgres,postgresAvailable} from './helpers/isolated-postgres.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const salon=id(1),owner=id(2),employee=id(3),customerUser=id(4),professional=id(5),otherProfessional=id(6),service=id(7),customer=id(8),key=id(9),manager=id(10);
const source = file => readFileSync('supabase/migrations/'+file,'utf8');
function definition(file,name) {
  const text=source(file),start=text.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\('));
  assert.ok(start>=0,file+': '+name);const tail=text.slice(start),mark=/\bas\s+(\$[\w]*\$)/i.exec(tail);
  return tail.slice(0,tail.indexOf(mark[1],mark.index+mark[0].length)+mark[1].length)+';';
}
async function setup(providedDatabase=null){
 const db=providedDatabase??await PGlite.create();
 try{
 await db.exec(`
  create role anon;create role authenticated;create role service_role;
  create table users(id uuid primary key,auth_user_id uuid,status text);
  insert into users values('${owner}','${id(102)}','active'),('${employee}','${id(103)}','active'),('${customerUser}','${id(104)}','active'),('${manager}','${id(110)}','active');
  create table locations(id uuid primary key,status text,name text);insert into locations values('${salon}','active','Synthetic salon');
  create table qa_controls(available boolean,staff_enabled boolean,contacts_visible boolean,portable_valid boolean);insert into qa_controls values(true,true,false,true);
  create table reylumi_membership_managed_salons(salon_id uuid primary key);
  create table qa_membership(salon_id uuid,active boolean);insert into qa_membership values('${salon}',false);
  create table market_payment_settings(id boolean primary key);insert into market_payment_settings values(true);
  create table booking_settings(salon_id uuid,timezone_iana text,default_cleanup_buffer_minutes integer,confirmation_mode text,auto_assign_enabled boolean,
   payment_required_enabled boolean,deposit_required_enabled boolean);insert into booking_settings values('${salon}','America/Chicago',5,'request_confirmation',true,true,true);
  create table customers(id uuid primary key default gen_random_uuid(),location_id uuid,name text,phone text,email text,customer_user_id uuid,status text default 'active',source text,created_by_user_id uuid,updated_by_user_id uuid);
  insert into customers values('${customer}','${salon}','Mai Nguyen','4145550182','private@example.test','${customerUser}','active','manual',null,null);
  create table services(id uuid primary key,salon_id uuid,name text,category text,description text,duration_minutes integer,base_price numeric,is_active boolean,booking_parent_service_id uuid);
  insert into services values('${service}','${salon}','Internal manicure','Nails',null,45,40,true,null);
  create table staff(id uuid primary key,salon_id uuid,display_name text,is_active boolean,profile_display_order integer);insert into staff values('${professional}','${salon}','Linh',true,0),('${otherProfessional}','${salon}','Tracy',true,1);
  create table staff_service_assignments(id uuid,staff_id uuid,service_id uuid,salon_id uuid,is_active boolean,effective_start_date date,effective_end_date date,custom_duration_minutes integer,custom_price numeric);
  insert into staff_service_assignments values('${id(20)}','${professional}','${service}','${salon}',true,null,null,null,null),('${id(21)}','${otherProfessional}','${service}','${salon}',true,null,null,60,50);
  create table bookings(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,customer_user_id uuid,staff_id uuid,start_at timestamptz,end_at timestamptz,
   public_notes text,internal_notes text,status text,source text,confirmation_mode text,confirmation_status text,idempotency_key text,payment_status text default 'not_required',
   created_by_user_id uuid,updated_by_user_id uuid,salon_timezone_snapshot text default 'America/Chicago',customer_cancellation_token_hash text,auto_assigned boolean default false,created_at timestamptz default now(),
   cancellation_reason text,cancelled_at timestamptz,deposit_policy_snapshot jsonb,pos_ticket_id uuid,source_reference_type text,source_reference_id uuid);
  create table salon_profile_booking_requests(id uuid primary key,salon_id uuid,customer_user_id uuid,status text);
  create table booking_lines(id uuid primary key default gen_random_uuid(),salon_id uuid,booking_id uuid,line_type text,service_id uuid,service_name_snapshot text,
   service_category_snapshot text,service_description_snapshot text,unit_price numeric,quantity numeric,line_total numeric,duration_minutes integer,cleanup_buffer_minutes integer,
   display_order integer,assigned_staff_id uuid,scheduled_start_at timestamptz,scheduled_end_at timestamptz,line_status text default 'scheduled');
  create table booking_status_events(salon_id uuid,booking_id uuid,event_type text,new_status text,actor_source text);
  create table pos_portable_access_keys(id uuid,salon_id uuid,created_by uuid,is_active boolean);insert into pos_portable_access_keys values('${key}','${salon}','${owner}',true);
  create table qa_public_calls(id integer);create table qa_portable_calls(id integer);
  create table pos_portable_operations(key_id uuid,operation_id uuid,kind text,payload_hash text,occurred_at timestamptz,result jsonb,unique(key_id,operation_id));
  create function current_public_user_id() returns uuid language sql stable as $$select id from users where auth_user_id=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid and current_setting('request.jwt.claim.role',true)='authenticated'$$;
  create function lifecycle_user_is_salon_owner(uuid,uuid,boolean) returns boolean language sql as $$select $1='${salon}'::uuid and $2='${owner}'::uuid$$;
  create function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select $1='${salon}'::uuid and current_public_user_id() in ('${owner}'::uuid,'${manager}'::uuid)$$;
  create function current_user_staff_id_for_salon(uuid) returns uuid language sql as $$select case when $1='${salon}'::uuid and current_public_user_id()='${employee}'::uuid then '${professional}'::uuid end$$;
  create function salon_staff_booking_creation(uuid) returns jsonb language sql as $$select jsonb_build_object('enabled',staff_enabled) from qa_controls$$;
  create function salon_is_operational(uuid) returns boolean language sql as $$select exists(select 1 from locations where id=$1 and status='active')$$;
  create function get_salon_business_timezone(uuid) returns text language sql as $$select 'America/Chicago'::text$$;
  create function reylumi_membership_plugin_active(uuid,text) returns boolean language sql as $$select active from qa_membership where salon_id=$1$$;
  create function staff_customer_contacts_enabled(uuid) returns boolean language sql as $$select contacts_visible from qa_controls$$;
  create function booking_staff_available_for_change(uuid,uuid,uuid,timestamptz,timestamptz,uuid,boolean,uuid) returns boolean language sql as $$
   select (select available from qa_controls) and not exists(select 1 from booking_lines l join bookings b on b.id=l.booking_id where l.salon_id=$1 and l.assigned_staff_id=$2
    and l.line_status<>'cancelled' and b.status not in ('cancelled','no_show') and b.id is distinct from $8 and l.scheduled_start_at<$5 and l.scheduled_end_at>$4)$$;
  create function create_booking_customer_identity(uuid,text,text,text,uuid,uuid,text) returns jsonb language plpgsql as $$declare c customers;begin
   insert into customers(location_id,name,phone,email,customer_user_id,source,created_by_user_id) values($1,$2,$3,$4,$5,$7,$6) returning * into c;
   return jsonb_build_object('customer',to_jsonb(c));end$$;
  create function pos_portable_access_salon_id(uuid,text) returns uuid language sql as $$select salon_id from pos_portable_access_keys where id=$1 and is_active and $2='valid-session' and (select portable_valid from qa_controls)$$;
  create function pos_portable_access_has_capability(uuid,text,text) returns boolean language sql as $$select pos_portable_access_salon_id($1,$2) is not null and $3='portable.book.create'$$;
  create function get_pos_portable_booking_policy(uuid,text) returns jsonb language plpgsql as $$begin if pos_portable_access_salon_id($1,$2) is null then raise exception 'Not authorized';end if;return jsonb_build_object('slotIntervalMinutes',15);end$$;
  create function create_pos_portable_appointment_v3(uuid,text,jsonb) returns jsonb language plpgsql as $$begin insert into qa_portable_calls values(1);return jsonb_build_object('legacy',true);end$$;
  create function create_staff_appointment(p_salon uuid,p_input jsonb) returns jsonb language plpgsql as $$declare settings booking_settings;begin
   select * into settings from booking_settings where salon_id=p_salon;
   if coalesce(settings.payment_required_enabled,false) or coalesce(settings.deposit_required_enabled,false) then raise exception 'legacy payment guard';end if;
   return jsonb_build_object('ok',true);end$$;
  create function create_pos_portable_appointment_v2(uuid,text,text,text,text,uuid,uuid,timestamptz,uuid) returns jsonb language plpgsql as $$declare salon uuid:=$1;settings booking_settings;begin
   select * into settings from booking_settings where salon_id=salon;
   if coalesce(settings.payment_required_enabled,false) or coalesce(settings.deposit_required_enabled,false) then raise exception 'legacy payment guard';end if;
   return jsonb_build_object('legacy',true);end$$;
  create function create_public_booking(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text) returns jsonb language plpgsql as $$declare b uuid;begin
   insert into qa_public_calls values(1);insert into bookings(salon_id,status,confirmation_status,start_at,end_at) values($1,'confirmed','confirmed',$6,$7) returning id into b;
   return jsonb_build_object('ok',true,'booking_id',b,'manage_token',repeat('a',64),'status','confirmed','confirmation_status','confirmed');end$$;
  select set_config('request.jwt.claim.sub','${id(102)}',false);
  select set_config('request.jwt.claim.role','authenticated',false);
 `);
 await db.exec(definition('20261130231000_membership_automatic_activation.sql','reylumi_effective_plugin_access'));
 await db.exec(definition('20261105210000_staff_customer_contact_visibility.sql','staff_customer_phone_key'));
 await db.exec(definition('202607240001_account_salon_baseline.sql','create_canonical_booking').replace('public.create_canonical_booking(','public.create_canonical_booking_internal('));
 await db.exec(definition('202609240007_booking_service_staff.sql','walk_portable_service_plan'));
 await db.exec(definition('202609240007_booking_service_staff.sql','plan_portable_booking_services'));
 await db.exec(definition('202609230003_portable_operations.sql','replay_pos_portable_operation').replace(/public\.create_pos_portable_appointment\([\s\S]*?;/,'public.create_pos_portable_appointment_v3(p_key_id,p_session_signature,p_payload);'));
 await db.exec(source('20261009140031_booking_deposit_plugin.sql'));
 await db.exec(source('202609240003_booking_notifications.sql').split('do $patch$')[0]);
 await db.exec('alter table booking_deposit_subscriptions add column trial_ends_at timestamptz;');
 await db.exec(`insert into booking_deposit_subscriptions(salon_id,installed,enabled,trial_ends_at) values('${salon}',true,true,now()-interval '1 day');`);
 assert.ok((await db.query('select public_booking_deposit($1) value',[salon])).rows[0].value,'Baseline reproduces test-mode access bypass');
 await db.exec(source('20261210003000_booking_deposit_activation.sql'));
 await db.exec(source('20261210005000_manual_deposit_scope.sql'));
 return db;
 }catch(error){await db.close();throw new Error(error.message);}
}
const quoteInput = extra => ({customer:{customerId:customer,name:'Mai Nguyen',phone:'+1 (414) 555-0182'},serviceIds:[service],staffIds:[professional],startAt:'2099-12-11T15:00:00Z',idempotencyKey:'stable-owner-payment-key',...extra});
const quote = async(db,input={},creator=owner,entry='owner') => {
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)",[creator===employee?id(103):creator===manager?id(110):id(102)]);
 return (await db.query('select prepare_authenticated_booking_deposit($1,$2,$3::jsonb) value',[salon,entry,JSON.stringify(quoteInput(input))])).rows[0].value;
};
const scalar = async(db,sql,args=[]) => (await db.query(sql,args)).rows[0].value;

test('active/configured deposit scope and trusted manual payment lifecycle', {timeout:120000}, async t=>{
 const db=await setup();try{
  await t.test('global test mode cannot activate expired access and online is the compatible default',async()=>{
   assert.equal(await scalar(db,'select public_booking_deposit($1) value',[salon]),null);
   await assert.rejects(db.query("select booking_deposit_save($1,true,'fixed',20,'both','online')",[salon]),/Activate Booking Deposit/);
   await db.exec("update booking_deposit_subscriptions set trial_ends_at=now()+interval '2 days';");
   await db.query("select booking_deposit_save($1,true,'fixed',20,'both','online')",[salon]);
   assert.equal((await scalar(db,'select public_booking_deposit($1) value',[salon])).enabled,true);
   assert.deepEqual(await quote(db),{required:false});
   assert.equal((await scalar(db,'select get_pos_portable_booking_policy($1,$2) value',[key,'valid-session'])).manualDepositRequired,false);
   assert.equal(await scalar(db,"select (create_staff_appointment($1,'{}'))->>'ok' value",[salon]),'true','Legacy flags do not impose manual payment under online-only scope');
  });
  await t.test('all scope creates one pending unpaid hold with separate customer and operator; retry is stable',async()=>{
   await db.query("select booking_deposit_save($1,true,'fixed',20,'both','all')",[salon]);
   const first=await quote(db),retry=await quote(db);assert.equal(first.bookingId,retry.bookingId);assert.equal(first.orderToken,retry.orderToken);
   const b=(await db.query('select * from bookings where id=$1',[first.bookingId])).rows[0];assert.equal(b.status,'pending');assert.equal(b.payment_status,'pending');assert.equal(b.customer_user_id,customerUser);assert.equal(b.created_by_user_id,owner);
   const o=(await db.query('select * from booking_deposit_orders where booking_id=$1',[b.id])).rows[0];assert.equal(o.actor_id,customerUser);assert.equal(o.manual_creator_user_id,owner);assert.equal(o.amount_cents,2000);assert.equal(o.total_cents,4000);
   assert.equal(await scalar(db,'select count(*)::integer value from bookings'),1);
   assert.equal(await scalar(db,"select count(*)::integer value from booking_message_outbox where booking_id=$1 and state='skipped' and detail='Awaiting required deposit'",[b.id]),2,'No pre-payment customer confirmation is queued');
   await db.query("update booking_message_outbox set state='pending' where booking_id=$1",[b.id]);
   assert.equal((await db.query('select * from claim_booking_messages(20,true,true)')).rows.length,0,'Worker also suppresses legacy queued hold messages');
   await assert.rejects(quote(db,{idempotencyKey:'second-request-same-time'}),/unavailable/);
   await assert.rejects(quote(db,{customer:{customerId:customer,name:'Changed',phone:'4145550182'}}),/request changed/);
   await assert.rejects(db.query("update bookings set status='confirmed' where id=$1",[b.id]),/payment must be verified/i);
   await assert.rejects(db.query("update bookings set pos_ticket_id=$2 where id=$1",[b.id,id(90)]),/payment must be verified/i);
   await assert.rejects(db.query("update bookings set confirmation_status='confirmed' where id=$1",[b.id]),/payment must be verified/i);
   await db.query('select booking_deposit_finalize($1)',[o.id]);
   assert.equal(await scalar(db,'select payment_status value from bookings where id=$1',[b.id]),'not_required','Test confirmation records no real payment');
   assert.equal(await scalar(db,'select status value from bookings where id=$1',[b.id]),'pending','Configured request confirmation remains requested after test checkout');
   const delivered=(await db.query('select * from claim_booking_messages(20,true,true)')).rows;assert.equal(delivered.length,2);assert.ok(delivered.every(m=>m.message.includes('awaiting salon confirmation')),'Request confirmation is queued only after verified checkout');
   await db.query('update bookings set pos_ticket_id=$2 where id=$1',[b.id,id(90)]);
   assert.equal(await scalar(db,'select pos_ticket_id value from bookings where id=$1',[b.id]),id(90));
  });
  await t.test('staff colleague selection and hidden-contact normalization survive without linking operator identity',async()=>{
   const result=await quote(db,{staffIds:[otherProfessional],startAt:'2099-12-12T15:00:00Z',idempotencyKey:'staff-colleague-payment-key'},employee,'staff');
   const b=(await db.query('select * from bookings where id=$1',[result.bookingId])).rows[0];assert.equal(b.staff_id,otherProfessional);assert.equal(b.customer_user_id,customerUser);assert.equal(b.created_by_user_id,employee);
   assert.equal((await scalar(db,'select read_authenticated_manual_booking_deposit($1,$2) value',[salon,result.bookingId])).orderToken,result.orderToken,'Creator can recover the colleague-assigned payment hold through the authenticated wrapper');
   await assert.rejects(quote(db,{customer:{customerId:customer,name:'Wrong name',phone:'4145550182'},startAt:'2099-12-13T15:00:00Z',idempotencyKey:'staff-wrong-customer-key'},employee,'staff'),/Check the selected customer/);
   await db.exec('update qa_controls set staff_enabled=false;');await assert.rejects(quote(db,{idempotencyKey:'staff-disabled-payment-key'},employee,'staff'),/creation is not available/);await db.exec('update qa_controls set staff_enabled=true;');
  });
  await t.test('authenticated wrappers derive staff/manager identity and preserve session-based recovery without service impersonation',async()=>{
   const held=await quote(db,{startAt:'2099-12-27T15:00:00Z',idempotencyKey:'manager-session-payment-key'},manager,'owner');
   assert.equal(await scalar(db,'select created_by_user_id value from bookings where id=$1',[held.bookingId]),manager);
   const link=await scalar(db,'select read_authenticated_manual_booking_deposit($1,$2) value',[salon,held.bookingId]);assert.equal(link.orderToken,held.orderToken);
   await db.exec("select set_config('request.jwt.claim.role','service_role',false);set role service_role;");
   try{
    await assert.rejects(db.query('select prepare_authenticated_booking_deposit($1,$2,$3::jsonb)',[salon,'staff',JSON.stringify(quoteInput())]),/permission denied/);
    await assert.rejects(db.query('select read_authenticated_manual_booking_deposit($1,$2)',[salon,held.bookingId]),/permission denied/);
    await assert.rejects(db.query('select prepare_manual_booking_deposit($1,$2,$3,$4::jsonb)',[salon,employee,'staff',JSON.stringify(quoteInput())]),/creation is not available/,'Service role cannot impersonate staff by supplying their profile ID');
   }finally{await db.exec('reset role;');}
   await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)",[id(103)]);
   await assert.rejects(db.query('select read_authenticated_manual_booking_deposit($1,$2)',[salon,held.bookingId]),/Not authorized/);
  });
  await t.test('expired/cancelled unpaid holds release their existing reservation without affecting paid bookings',async()=>{
   const result=await quote(db,{startAt:'2099-12-14T15:00:00Z',idempotencyKey:'expired-owner-payment-key'});
   await db.query("update booking_deposit_orders set manual_expires_at=now()-interval '1 minute' where token=$1",[result.orderToken]);
   await assert.rejects(db.query('select booking_deposit_finalize(id) from booking_deposit_orders where token=$1',[result.orderToken]),/hold ended/,'An expired test hold cannot confirm before background cleanup');
   assert.equal(await scalar(db,'select release_expired_manual_booking_deposits($1) value',[salon]),1);
   assert.equal(await scalar(db,'select status value from bookings where id=$1',[result.bookingId]),'cancelled');
   const next=await quote(db,{startAt:'2099-12-14T15:00:00Z',idempotencyKey:'replacement-owner-payment-key'});
   assert.notEqual(next.bookingId,result.bookingId);assert.equal(await scalar(db,'select cancel_manual_booking_deposit($1,false) value',[next.orderToken]),true);
   await assert.rejects(quote(db,{startAt:'2099-12-14T15:00:00Z',idempotencyKey:'expired-owner-payment-key'}),/payment hold has ended/);
  });
  await t.test('instant confirmation is queued only after a verified checkout result',async()=>{
   const result=await quote(db,{startAt:'2099-12-16T15:00:00Z',confirmationMode:'instant_booking',idempotencyKey:'instant-owner-payment-key'});
   const order=(await db.query('select id from booking_deposit_orders where token=$1',[result.orderToken])).rows[0].id;
   assert.equal(await scalar(db,"select count(*)::integer value from booking_message_outbox where booking_id=$1 and state='pending'",[result.bookingId]),0);
   await db.query('select booking_deposit_finalize($1)',[order]);
   assert.equal(await scalar(db,'select status value from bookings where id=$1',[result.bookingId]),'confirmed');
   assert.equal(await scalar(db,"select count(*)::integer value from booking_message_outbox where booking_id=$1 and state='pending' and message like '%confirmed.'",[result.bookingId]),2);
  });
  await t.test('real payment requires a verified record and changed snapshots enter refund instead of confirmation',async()=>{
   await db.exec("update market_payment_settings set booking_deposit_test_enabled=false;update booking_deposit_subscriptions set stripe_account='acct_fixture';");
   const result=await quote(db,{startAt:'2099-12-15T15:00:00Z',idempotencyKey:'real-owner-payment-key'});
   const order=(await db.query('select id from booking_deposit_orders where token=$1',[result.orderToken])).rows[0].id;
   await assert.rejects(db.query('select booking_deposit_finalize($1)',[order]),/Verified payment/);
   await db.query("select booking_deposit_record_payment($1,'pi_fixture',0,null)",[order]);
   await assert.rejects(db.query("update bookings set status='confirmed' where id=$1",[result.bookingId]),/payment must be verified/i);
   await db.query('update booking_lines set unit_price=99 where booking_id=$1',[result.bookingId]);
   assert.equal((await scalar(db,'select booking_deposit_finalize($1) value',[order])).refund,true);
   assert.equal(await scalar(db,'select status value from bookings where id=$1',[result.bookingId]),'cancelled');
  });
  await t.test('legacy requests retain source/account identity, deduplicate holds and approve only after verified payment',async()=>{
   await db.query("insert into salon_profile_booking_requests values($1,$2,$3,'requested'),($4,$2,$3,'requested'),($5,$6,$3,'requested'),($7,$2,$3,'requested')",[id(70),salon,customerUser,id(73),id(71),id(900),id(74)]);
   const input={source:'legacy_request',sourceReferenceType:'salon_profile_booking_request',sourceReferenceId:id(70),startAt:'2099-12-23T15:00:00Z',idempotencyKey:'legacy-request-payment-key'};
   const first=await quote(db,input),retry=await quote(db,{...input,idempotencyKey:'legacy-request-reopened-key'});
   assert.equal(first.bookingId,retry.bookingId);assert.equal(first.orderToken,retry.orderToken);
   const row=(await db.query('select source,source_reference_type,source_reference_id from bookings where id=$1',[first.bookingId])).rows[0];
   assert.deepEqual(row,{source:'legacy_request',source_reference_type:'salon_profile_booking_request',source_reference_id:id(70)});
   assert.equal(await scalar(db,'select status value from salon_profile_booking_requests where id=$1',[id(70)]),'requested','An unpaid hold is not an approved request');
   await assert.rejects(quote(db,{...input,startAt:'2099-12-23T17:00:00Z',idempotencyKey:'legacy-request-different-key'}),/different payment hold/);
   await assert.rejects(quote(db,{...input,sourceReferenceId:id(71),idempotencyKey:'legacy-wrong-salon-request-key'}),/no longer available/);
   await assert.rejects(quote(db,{...input,sourceReferenceId:id(74),startAt:'2099-12-25T15:00:00Z',customer:{customerId:null,customerUserId:owner,name:'Wrong customer',phone:'4145550199'},idempotencyKey:'legacy-wrong-customer-key'}),/another customer/);
   const order=(await db.query('select id from booking_deposit_orders where token=$1',[first.orderToken])).rows[0].id;
   await assert.rejects(db.query('select booking_deposit_finalize($1)',[order]),/Verified payment/);
   assert.equal(await scalar(db,'select status value from salon_profile_booking_requests where id=$1',[id(70)]),'requested');
   await db.query("select booking_deposit_record_payment($1,'pi_legacyRequestFixture',0,null)",[order]);
   await db.query('select booking_deposit_finalize($1)',[order]);await db.query('select booking_deposit_finalize($1)',[order]);
   assert.equal(await scalar(db,'select status value from salon_profile_booking_requests where id=$1',[id(70)]),'approved');
   assert.equal((await quote(db,input)).bookingId,first.bookingId,'Same request-key retry remains stable after approval');
   await assert.rejects(quote(db,{...input,idempotencyKey:'legacy-approved-reopened-key'}),/no longer available/);
   assert.equal(await scalar(db,'select count(*)::integer value from bookings where source_reference_id=$1',[id(70)]),1);
   const expiring={...input,sourceReferenceId:id(73),startAt:'2099-12-24T15:00:00Z',idempotencyKey:'legacy-expiring-payment-key'};
   const held=await quote(db,expiring);await db.query("update booking_deposit_orders set manual_expires_at=now()-interval '1 minute' where token=$1",[held.orderToken]);
   await db.query('select release_expired_manual_booking_deposits($1)',[salon]);
   assert.equal(await scalar(db,'select status value from salon_profile_booking_requests where id=$1',[id(73)]),'requested','Expiry keeps the legacy request actionable');
   const replacement=await quote(db,{...expiring,idempotencyKey:'legacy-replacement-payment-key'});assert.notEqual(replacement.bookingId,held.bookingId);
  });
  await t.test('existing public paid orders keep their original finalizer and immutable public result path',async()=>{
   const order=(await db.query("insert into booking_deposit_orders(salon_id,request_key,request_hash,args,total_cents,amount_cents,mode,checkout,stripe_account,status,stripe_intent) values($1,'legacy-order','immutable',jsonb_build_object('p_start_at','2099-12-20T15:00:00Z','p_end_at','2099-12-20T16:00:00Z','p_lines','[]'::jsonb),4000,2000,'fixed','hosted','acct_fixture','paid','pi_legacy') returning id",[salon])).rows[0].id;
   const result=await scalar(db,'select booking_deposit_finalize($1) value',[order]);assert.equal(result.ok,true);assert.equal(await scalar(db,'select count(*)::integer value from qa_public_calls'),1);
   assert.equal((await scalar(db,'select booking_deposit_finalize($1) value',[order])).booking_id,result.booking_id);assert.equal(await scalar(db,'select count(*)::integer value from qa_public_calls'),1);
  });
  await t.test('Portable key/capability gates scope-all holds; private quote and order storage are denied to anonymous callers',async()=>{
   const payload={customerId:customer,customerName:'Mai Nguyen',customerPhone:'4145550182',serviceIds:[service],staffId:professional,startAt:'2099-12-21T15:00:00Z',idempotencyKey:'portable-payment-key'};
   const row=await scalar(db,'select create_pos_portable_appointment_v3($1,$2,$3::jsonb) value',[key,'valid-session',JSON.stringify(payload)]);assert.equal(row.paymentRequired,true);assert.ok(row.bookingId);
   assert.equal((await scalar(db,'select get_pos_portable_booking_policy($1,$2) value',[key,'valid-session'])).manualDepositRequired,true);
   await assert.rejects(db.query('select create_pos_portable_appointment_v3($1,$2,$3::jsonb)',[key,'invalid',JSON.stringify(payload)]),/Not authorized/);
   const legacy={...payload,startAt:'2099-12-22T15:00:00Z'};delete legacy.idempotencyKey;
   const occurredAt=new Date().toISOString(),operation=id(98);
   const replay=await scalar(db,'select replay_pos_portable_operation($1,$2,$3,$4,$5,$6::jsonb) value',[key,'valid-session',operation,'booking',occurredAt,JSON.stringify(legacy)]);
   const retried=await scalar(db,'select replay_pos_portable_operation($1,$2,$3,$4,$5,$6::jsonb) value',[key,'valid-session',operation,'booking',occurredAt,JSON.stringify(legacy)]);
   assert.equal(replay.paymentRequired,true);assert.equal(replay.orderToken,retried.orderToken,'Legacy offline request retains original payload fingerprint and returns one held quote');
   await db.exec('set role anon;');try{
    await assert.rejects(db.query('select prepare_manual_booking_deposit($1,$2,$3,$4::jsonb)',[salon,owner,'owner',JSON.stringify(quoteInput())]),/permission denied/);
    await assert.rejects(db.query('select * from booking_deposit_orders'),/permission denied/);
   }finally{await db.exec('reset role;');}
  });
 }finally{await db.close();}
});

test('actual manual hold and phone identity resolver follow identity before schedule under concurrent sessions',{skip:!postgresAvailable,timeout:45000},async()=>withIsolatedPostgres(async({sql,scalar})=>{
 const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
 await setup({exec:sql,query:async(statement,args=[])=>({rows:await scalar(statement.replace(/\$(\d+)/g,(_,index)=>literal(args[Number(index)-1])))}),close:async()=>{}});
 await sql(`alter table users add column email text,add column phone text,add column display_name text;
  alter table customers add column created_at timestamptz default now();
  create table customer_account_claims(customer_id uuid,customer_user_id uuid);
  create table customer_visits(customer_id uuid,status text);
  create function normalize_customer_claim_phone(text) returns text language sql immutable as $$select nullif(regexp_replace($1,'[^0-9]','','g'),'')$$;
  update booking_deposit_subscriptions set booking_scope='all',trial_ends_at=now()+interval '2 days';`);
 await sql(definition('20261026230000_phone_customer_consolidation.sql','canonical_customer_for_phone'));
 await sql(definition('20261026230000_phone_customer_consolidation.sql','create_booking_customer_identity'));
 const identity=`hashtextextended('customer-identity:${salon}',0)`,schedule=`hashtextextended('booking-schedule:${salon}',0)`;
 // Existing owner/POS creation owns identity first, then enters canonical save.
 // The marker guarantees the competing actual quote starts while it is held.
 const established=sql(`begin;set local statement_timeout='8s';set local deadlock_timeout='100ms';
  select pg_advisory_xact_lock(${identity});select pg_advisory_xact_lock(910075);select pg_sleep(1.5);
  select pg_advisory_xact_lock(${schedule});commit;`);
 let reached=false;for(let attempt=0;attempt<100;attempt++){
  const state=await scalar("select exists(select 1 from pg_locks where locktype='advisory' and classid=0 and objid=910075 and granted) as ready");
  if(state[0].ready){reached=true;break;}await new Promise(resolve=>setTimeout(resolve,15));
 }
 assert.equal(reached,true,'Synthetic owner/POS session must hold the real salon identity lock');
 const input=quoteInput({customer:{name:'Synthetic concurrent customer',phone:'4145550197'},idempotencyKey:'concurrent-identity-hold-key'});
 const pending=sql(`set application_name='qa_manual_quote_lock_order';set statement_timeout='8s';set deadlock_timeout='100ms';select prepare_manual_booking_deposit('${salon}','${owner}','owner',${literal(JSON.stringify(input))}::jsonb);`);
 let observed=null;for(let attempt=0;attempt<40;attempt++){
  const [locks]=await scalar(`select
   exists(select 1 from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.application_name='qa_manual_quote_lock_order' and l.locktype='advisory' and not l.granted
    and l.classid=((${identity}>>32)&4294967295)::oid and l.objid=(${identity}&4294967295)::oid) as waiting_identity,
   exists(select 1 from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.application_name='qa_manual_quote_lock_order' and l.locktype='advisory' and l.granted
    and l.classid=((${schedule}>>32)&4294967295)::oid and l.objid=(${schedule}&4294967295)::oid) as holding_schedule`);
  if(locks.waiting_identity){observed=locks;break;}await new Promise(resolve=>setTimeout(resolve,15));
 }
 const outcomes=await Promise.allSettled([established,pending]);
 assert.deepEqual(observed,{waiting_identity:true,holding_schedule:false},'The actual blocked quote must wait for identity without holding the schedule lock');
 assert.deepEqual(outcomes.map(value=>value.status),['fulfilled','fulfilled'],outcomes.map(value=>value.reason?.message).join('\n'));
 const rows=await scalar("select count(*)::integer as bookings,(select count(*)::integer from customers where phone='4145550197') as customers from bookings");
 assert.deepEqual(rows,[{bookings:1,customers:1}],'The actual quote plus actual phone identity helper complete once after the prior writer releases');
},{label:'manual-booking-lock-order'}));
