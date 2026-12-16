import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

test('online window on the full installed schema and actual anonymous/customer RPCs',{timeout:240000},async t=>{
 let fixture;
 try{
  const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  const f=fixture=await startIsolatedSupabase('online-window-full',images,{allowConcurrentFixtureCleanup:true});
  const owner=f.person('window-owner'),customer=f.person('window-customer'),outsider=f.person('window-outsider');
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic window'})[0].account_id;
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:randomUUID(),p_name:'Synthetic window',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const staff=randomUUID(),service=randomUUID();
  f.sql(`update locations set status='active' where id='${salon}';update salon_settings set operating_timezone_iana='UTC' where salon_id='${salon}';
   insert into booking_settings(salon_id,timezone_iana,booking_enabled,online_booking_visible,guest_booking_enabled,online_booking_window_enabled,minimum_lead_time_minutes,maximum_advance_window_days)
   values('${salon}','UTC',true,true,true,true,60,2) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true,online_booking_visible=true,guest_booking_enabled=true,online_booking_window_enabled=true,minimum_lead_time_minutes=60,maximum_advance_window_days=2;
   insert into staff(id,salon_id,display_name,is_active,online_booking_enabled) values('${staff}','${salon}','Synthetic professional',true,true);
   insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled) values('${service}','${salon}','Synthetic service','Nails',40,30,true,true);
   insert into staff_service_assignments(salon_id,staff_id,service_id,is_active,online_bookable) values('${salon}','${staff}','${service}',true,true);
   insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${salon}',day,'00:00','23:59',true from generate_series(0,6) day;
   insert into staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active) select '${salon}','${staff}','working',day,'00:00','23:59',true from generate_series(0,6) day;`);
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const args=(start,key=randomUUID())=>({p_salon_id:salon,p_customer_first_name:'Synthetic',p_customer_last_name:'Customer',p_customer_phone:'3125550101',p_customer_email:'synthetic@example.invalid',p_start_at:start,p_end_at:new Date(Date.parse(start)+1800000).toISOString(),p_lines:[{service_id:service,assigned_staff_id:staff,scheduled_start_at:start,scheduled_end_at:new Date(Date.parse(start)+1800000).toISOString(),unit_price:40,display_order:0,line_type:'service'}],p_public_notes:null,p_source:'public_profile',p_source_reference_type:null,p_source_reference_id:null,p_idempotency_key:key});
  let guest,linked;
  await t.test('anonymous RPC enforces both bounds then creates and retries exactly one valid booking',()=>{
   for(const[start,word]of[[new Date(Date.now()+60000).toISOString(),'later'],[new Date(Date.now()+3*86400000).toISOString(),'earlier']]){
    const result=f.http(3000,'/rpc/create_public_booking','POST',args(start));assert.ok(result.status>=400);assert.match(result.data.message,new RegExp(word));
   }
   const input=args(day+'T11:00:00Z');guest=f.http(3000,'/rpc/create_public_booking','POST',input);assert.equal(guest.status,200);guest=guest.data;assert.equal(guest.ok,true);assert.ok(guest.manage_token);
   assert.equal(f.http(3000,'/rpc/create_public_booking','POST',input).data.booking_id,guest.booking_id);
   linked=f.rpc(customer,'create_public_booking',args(day+'T12:00:00Z'));assert.equal(linked.ok,true);
  });
  await t.test('actual customer/token reschedules enforce policy without losing identity or availability checks',()=>{
   const near=new Date(Date.now()+60000).toISOString(),far=new Date(Date.now()+3*86400000).toISOString();
   assert.equal(f.rpc(customer,'reschedule_customer_booking',{p_booking_id:linked.booking_id,p_start_at:near}).code,'lead_time');
   assert.equal(f.rpc(customer,'reschedule_customer_booking',{p_booking_id:linked.booking_id,p_start_at:far}).code,'advance_window');
   assert.equal(f.rpc(outsider,'reschedule_customer_booking',{p_booking_id:linked.booking_id,p_start_at:day+'T13:00:00Z'}).code,'not_found');
   assert.equal(f.rpc(customer,'reschedule_customer_booking',{p_booking_id:linked.booking_id,p_start_at:day+'T13:00:00Z'}).ok,true);
   const move=start=>f.http(3000,'/rpc/reschedule_public_booking_by_manage_token','POST',{raw_token:guest.manage_token,p_start_at:start}).data;
   assert.equal(move(near).code,'lead_time');assert.equal(move(far).code,'advance_window');assert.equal(move(day+'T14:00:00Z').ok,true);
   f.sql(`update booking_settings set online_booking_window_enabled=false where salon_id='${salon}';`);
   assert.equal(move('2099-12-14T11:00:00Z').ok,true,'switching off restores legacy unlimited explicit dates');
  });
  await t.test('public paid quote is checked before provider payment and remains valid after owner tightens the window',()=>{
   f.sql(`update market_payment_settings set booking_deposit_test_enabled=true where id=true;
    insert into booking_deposit_subscriptions(salon_id,installed,enabled,paid_until,trial_ends_at,mode,value,checkout) values('${salon}',true,true,now()+interval '1 day',now()+interval '1 day','fixed',20,'hosted')
    on conflict(salon_id) do update set installed=true,enabled=true,paid_until=excluded.paid_until,trial_ends_at=excluded.trial_ends_at;
    update booking_settings set online_booking_window_enabled=true,minimum_lead_time_minutes=60,maximum_advance_window_days=2 where salon_id='${salon}';`);
   const insert=(input,key)=>f.sql(`insert into booking_deposit_orders(salon_id,actor_id,request_key,request_hash,args,total_cents,amount_cents,mode,checkout,stripe_account,is_test)
    values('${salon}',null,'${key}','synthetic','${JSON.stringify(input)}'::jsonb,4000,1000,'fixed','hosted','synthetic',false) returning id;`).split(/\r?\n/)[0];
   assert.throws(()=>insert(args(new Date(Date.now()+60000).toISOString()),randomUUID()),/later time/);
   const key=randomUUID(),prepared=insert(args(day+'T15:00:00Z',key),key);
   f.sql(`update booking_settings set minimum_lead_time_minutes=10080,maximum_advance_window_days=30 where salon_id='${salon}';update booking_deposit_orders set status='paid',stripe_intent='pi_synthetic' where id='${prepared}';`);
   const result=f.rpc({token:f.serviceToken},'booking_deposit_finalize',{p_order:prepared});assert.equal(result.ok,true);assert.ok(result.booking_id);
   assert.equal(f.rpc({token:f.serviceToken},'booking_deposit_finalize',{p_order:prepared}).booking_id,result.booking_id);
   assert.equal(f.sql(`select count(*) from bookings where salon_id='${salon}' and idempotency_key='${key}'`),'1');
  });
  f.save('online-window-full-evidence.json',{synthetic:true,salonId:salon,guest:guest.booking_id,linked:linked.booking_id,noProviderCalls:true,migrations:f.evidence.migrationHashes});
 }finally{fixture?.close();}
});
