import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {withIsolatedPostgres,postgresAvailable} from './helpers/isolated-postgres.mjs';

const source=file=>readFileSync('supabase/migrations/'+file,'utf8').replaceAll('\r','');
function sourceFunction(file,name){const text=source(file),match=new RegExp('create(?: or replace)? function public\\.'+name+'\\(','i').exec(text);assert.ok(match,name);const tail=text.slice(match.index),body=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(tail);assert.ok(body,name);return tail.slice(0,tail.indexOf(body[1],body.index+body[0].length)+body[1].length)+';';}
const salon='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000099';
const migration='20261215161000_online_booking_window.sql';

test('online booking window enforces only opted-in public writes and preserves paid prepared quotes',{skip:!postgresAvailable,timeout:120000},async t=>withIsolatedPostgres(async({sql,scalar})=>{
 await sql(readFileSync('tests/fixtures/common-booking-availability-bootstrap.sql','utf8'));
 await sql(`create role service_role;
  alter table bookings add column idempotency_key text,add column payment_status text,add column deposit_paid_cents integer,add column deposit_receipt_url text,add column deposit_policy_snapshot jsonb;
  alter table booking_lines add column display_order integer,add column unit_price numeric,add column quantity integer,add column line_total numeric;
  create table users(id uuid primary key,auth_user_id uuid);
  insert into users values('${actor}','${actor}');
  insert into locations values('${salon}','active');insert into salon_settings values('${salon}','America/Chicago');insert into booking_settings(salon_id,timezone_iana) values('${salon}','America/Chicago');`);
 const deposit=source('20261009140031_booking_deposit_plugin.sql');
 await sql(deposit.slice(deposit.indexOf('create table public.booking_deposit_orders'),deposit.indexOf('alter table public.booking_deposit_subscriptions')));
 await sql(`alter table booking_deposit_orders add column manual_entry text;
  create function public.public_booking_deposit(uuid) returns jsonb language sql as $$select '{"testMode":true}'::jsonb$$;
  -- Synthetic core boundary: actual installed finalizer/reschedules/migration
  -- run below; availability outcome is controlled without catalog/provider data.
  create function public.create_public_booking_without_deposit(p_salon_id uuid,p_customer_first_name text,p_customer_last_name text,p_customer_phone text,p_customer_email text,p_start_at timestamptz,p_end_at timestamptz,p_lines jsonb,p_public_notes text default null,p_source text default 'public_profile',p_source_reference_type text default null,p_source_reference_id uuid default null,p_idempotency_key text default null)
  returns jsonb language plpgsql security definer as $$declare b bookings%rowtype;begin
   select * into b from bookings where salon_id=p_salon_id and idempotency_key=p_idempotency_key;
   if b.id is not null then
    if b.customer_user_id is not null and b.customer_user_id is distinct from current_public_user_id() then return '{"ok":false,"code":"booking_not_available"}'::jsonb;end if;
    return jsonb_build_object('ok',true,'booking_id',b.id);
   end if;
   if p_public_notes='blocked' then raise exception 'That time is no longer available.';end if;
   insert into bookings(salon_id,start_at,end_at,idempotency_key,customer_user_id) values(p_salon_id,p_start_at,p_end_at,p_idempotency_key,current_public_user_id()) returning * into b;
   return jsonb_build_object('ok',true,'booking_id',b.id);
  end$$;`);
 await sql(sourceFunction('20261009140031_booking_deposit_plugin.sql','create_public_booking'));
 await sql(sourceFunction('20261009140031_booking_deposit_plugin.sql','booking_deposit_finalize'));
 await sql('alter function booking_deposit_finalize(uuid) rename to booking_deposit_finalize_before_manual_scope;');
 for(const name of ['reschedule_customer_booking','reschedule_public_booking_by_manage_token'])await sql(sourceFunction('202607240001_account_salon_baseline.sql',name));
 const common=source('20261210001000_common_booking_availability.sql');
 await sql(sourceFunction('20261210001000_common_booking_availability.sql','assert_booking_time_policy'));
 await sql(common.slice(common.indexOf('do $reschedule_time$'),common.indexOf('end $reschedule_time$;')+'end $reschedule_time$;'.length));
 await sql(sourceFunction('202609240001_booking_time_policy.sql','enforce_booking_time_policy'));
 await sql('create trigger enforce_booking_time_policy before insert or update of start_at on bookings for each row execute function enforce_booking_time_policy();');
 const coreBefore=(await scalar("select pg_get_functiondef('create_public_booking_without_deposit(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)'::regprocedure) as body"))[0].body;
 await sql(`insert into booking_deposit_orders(salon_id,actor_id,request_key,request_hash,args,total_cents,amount_cents,mode,checkout,stripe_account)
  values('${salon}','${actor}','legacy-quote','hash',jsonb_build_object('p_start_at','2099-12-20T09:00:00Z','p_end_at','2099-12-20T09:30:00Z','p_lines','[]'::jsonb,'p_idempotency_key','legacy-quote'),2000,1000,'fixed','hosted','synthetic');`);
 await sql(source(migration));
 const one=async query=>(await scalar(query))[0];
 const error=async(start,now="'2026-03-07T18:00:00Z'::timestamptz")=>(await one(`select online_booking_window_error('${salon}',${start},${now}) as value`)).value;
 const create=async(start,key,notes='')=>(await one(`select create_public_booking_without_deposit('${salon}','Synthetic',null,'3125550101',null,${start},${start}+interval '30 minutes','[]','${notes}','public_profile',null,null,'${key}') as value`)).value;
 const order=async(start,key,{manual=false,notes=''}={})=>sql(`insert into booking_deposit_orders(salon_id,actor_id,request_key,request_hash,args,total_cents,amount_cents,mode,checkout,stripe_account,manual_entry)
  values('${salon}','${actor}','${key}','hash',jsonb_build_object('p_start_at',${start},'p_end_at',${start}+interval '30 minutes','p_lines','[]'::jsonb,'p_idempotency_key','${key}','p_public_notes','${notes}'),2000,1000,'fixed','hosted','synthetic',${manual?"'owner'":'null'}) returning id`);
 await t.test('old salons keep saved invalid legacy numbers and unrestricted explicit future starts',async()=>{
  assert.equal((await one(`select online_booking_window_enabled as value from booking_settings where salon_id='${salon}'`)).value,false);
  assert.equal(await error("'2099-12-11T09:00:00Z'"),null);assert.equal((await create("'2099-12-11T09:00:00Z'::timestamptz",'old')).ok,true);
  await sql(`update booking_settings set minimum_lead_time_minutes=120,maximum_advance_window_days=1,online_booking_window_enabled=true where salon_id='${salon}';`);
 });
 await t.test('inclusive endpoints, strictly future and elapsed 24-hour DST days match the contract',async()=>{
  assert.equal(await error("'2026-03-07T19:59:59Z'"),'lead_time');assert.equal(await error("'2026-03-07T20:00:00Z'"),null);
  assert.equal(await error("'2026-03-08T18:00:00Z'"),null);assert.equal(await error("'2026-03-08T18:00:00.001Z'"),'advance_window');
  for(const start of ['null',"'infinity'::timestamptz","'2026-03-07T18:00:00Z'"])assert.equal(await error(start),'invalid_time');
  await sql("set timezone='America/Chicago';");assert.equal(await error("'2026-03-08T18:00:00Z'"),null,'DST does not shorten the elapsed day');
  for(const fields of ['minimum_lead_time_minutes=-1','minimum_lead_time_minutes=10081','maximum_advance_window_days=0','maximum_advance_window_days=731','minimum_lead_time_minutes=1440'])await assert.rejects(sql(`update booking_settings set ${fields} where salon_id='${salon}'`),/online_window_valid/);
  await sql(`update booking_settings set minimum_lead_time_minutes=0 where salon_id='${salon}';`);
  assert.equal(await error("'2026-03-07T18:00:00Z'"),'invalid_time');assert.equal(await error("'2026-03-07T18:00:00.001Z'"),null);
  await sql(`update booking_settings set minimum_lead_time_minutes=120 where salon_id='${salon}';`);
 });
 await t.test('public creation cannot bypass policy; completed retries and internal bookings retain old behavior',async()=>{
  await assert.rejects(create("statement_timestamp()+interval '1 hour'",'too-near'),/later time/);
  await assert.rejects(create("statement_timestamp()+interval '2 days'",'too-far'),/earlier date/);
  assert.equal((await create("statement_timestamp()+interval '3 hours'",'valid')).ok,true);
  await sql(`update booking_settings set minimum_lead_time_minutes=240 where salon_id='${salon}';`);
  assert.equal((await create("statement_timestamp()+interval '3 hours'",'valid')).ok,true,'original core returns the existing booking');
  await sql("update qa_context set actor='00000000-0000-4000-8000-000000000098';");assert.equal((await create("statement_timestamp()+interval '3 hours'",'valid')).code,'booking_not_available');await sql(`update qa_context set actor='${actor}';`);
  await sql(`insert into bookings(salon_id,start_at,end_at) values('${salon}',statement_timestamp()+interval '1 minute',statement_timestamp()+interval '31 minutes'),('${salon}','2099-12-12T09:00Z','2099-12-12T09:30Z');`);
  await assert.rejects(sql(`insert into bookings(salon_id,start_at,end_at) values('${salon}',statement_timestamp()-interval '1 minute',statement_timestamp()+interval '29 minutes')`),/future/);
  const after=(await one("select pg_get_functiondef('create_public_booking_before_online_window(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)'::regprocedure) as body")).body;
  assert.equal(after.replace('create_public_booking_before_online_window','create_public_booking_without_deposit'),coreBefore,'core contents preserved exactly');
 });
 await t.test('customer and bearer-token moves keep identity/status guards while enforcing opted-in windows',async()=>{
  const b=await sql(`insert into bookings(salon_id,start_at,end_at,customer_user_id,customer_cancellation_token_hash) values('${salon}',statement_timestamp()+interval '8 hours',statement_timestamp()+interval '9 hours','${actor}','synthetic-token') returning id`);
  for(const call of [`reschedule_customer_booking('${b}',`,`reschedule_public_booking_by_manage_token('synthetic-token',`]){
   assert.equal((await one(`select ${call}statement_timestamp()+interval '1 hour') as value`)).value.code,'lead_time');
   assert.equal((await one(`select ${call}statement_timestamp()+interval '2 days') as value`)).value.code,'advance_window');
   assert.equal((await one(`select ${call}statement_timestamp()+interval '5 hours') as value`)).value.ok,true);
  }
  await sql(`update booking_settings set online_booking_window_enabled=false where salon_id='${salon}';`);
  assert.equal((await one(`select reschedule_customer_booking('${b}','2099-12-13T09:00Z') as value`)).value.ok,true);
  await sql(`update bookings set status='cancelled' where id='${b}';`);assert.equal((await one(`select reschedule_public_booking_by_manage_token('synthetic-token',statement_timestamp()+interval '1 day') as value`)).value.code,'not_changeable');
  await sql(`update booking_settings set online_booking_window_enabled=true,minimum_lead_time_minutes=120 where salon_id='${salon}';`);
 });
 await t.test('public payment validates before checkout, then preserves prepared paid quotes and existing safety failures',async()=>{
  await assert.rejects(order("statement_timestamp()+interval '1 hour'",'invalid-order'),/later time/);
  await order("statement_timestamp()+interval '1 hour'",'manual-order',{manual:true});
  const prepared=await order("statement_timestamp()+interval '3 hours'",'paid-order');
  await sql(`update booking_settings set minimum_lead_time_minutes=240 where salon_id='${salon}';`);
  await assert.rejects(order("statement_timestamp()+interval '3 hours'",'paid-order'),/unique/,'same-key retry reaches existing immutable order, not current lead');
  await assert.rejects(sql(`select booking_deposit_finalize_before_manual_scope('${prepared}')`),/Verified payment/);
  await sql(`update booking_deposit_orders set status='paid',stripe_intent='pi_synthetic' where id='${prepared}';`);
  assert.equal((await one(`select booking_deposit_finalize_before_manual_scope('${prepared}') as value`)).value.ok,true);
  assert.equal((await one(`select booking_deposit_finalize_before_manual_scope('${prepared}') as value`)).value.ok,true,'finalization is idempotent');
  const legacy=(await one("select id from booking_deposit_orders where request_key='legacy-quote'")).id;
  await sql(`update booking_deposit_orders set status='paid',stripe_intent='pi_legacy' where id='${legacy}';`);
  assert.equal((await one(`select booking_deposit_finalize_before_manual_scope('${legacy}') as value`)).value.ok,true,'pre-migration prepared quotes remain grandfathered');
  const blocked=await order("statement_timestamp()+interval '5 hours'",'blocked-order',{notes:'blocked'});await sql(`update booking_deposit_orders set status='paid',stripe_intent='pi_blocked' where id='${blocked}';`);
  assert.equal((await one(`select booking_deposit_finalize_before_manual_scope('${blocked}') as value`)).value.refund,true,'core availability failure still follows existing refund handling');
 });
 await t.test('no untrusted role can call the ungated core or private policy functions',async()=>{
  for(const role of ['anon','authenticated','service_role'])for(const signature of ['create_public_booking_before_online_window(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)','assert_online_booking_window(uuid,timestamptz)','online_booking_window_error(uuid,timestamptz,timestamptz)'])assert.equal((await one(`select has_function_privilege('${role}','${signature}','execute') as value`)).value,false);
 });
},{label:'online-booking-window'}));
