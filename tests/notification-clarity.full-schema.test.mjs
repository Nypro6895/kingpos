import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const uuid=()=>crypto.randomUUID();
test('full integration of notifications on real installed schema',{timeout:300000},async ()=>{
 let fixture;
 try{
  const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  const f=fixture=await startIsolatedSupabase('notification-clarity-projection',images,{allowConcurrentFixtureCleanup:true});
  const owner=f.person('notification-owner'),customerUser=f.person('notification-customer'),employee=f.person('notification-professional');
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic notifications'})[0].account_id;
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Luna Nails',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const staff=uuid(),service=uuid(),customer=uuid();
  f.sql(`update locations set status='active' where id='${salon}';
   update salon_settings set operating_timezone_iana='UTC' where salon_id='${salon}';
   insert into booking_settings(salon_id,timezone_iana,booking_enabled,auto_assign_enabled,any_professional_enabled,default_cleanup_buffer_minutes,same_day_booking_enabled,minimum_lead_time_minutes,maximum_advance_window_days)
    values('${salon}','UTC',true,true,true,0,true,0,365) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true,same_day_booking_enabled=true;
   insert into staff(id,salon_id,display_name,is_active,account_user_id) values('${staff}','${salon}','Linh',true,'${employee.profileId}');
   insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active) values('${service}','${salon}','Gel manicure','Nails',40,30,true);
   insert into staff_service_assignments(salon_id,staff_id,service_id,is_active) values('${salon}','${staff}','${service}',true);
   insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${salon}',day,'00:00','23:59',true from generate_series(0,6)day;
   insert into staff_availability_rules(salon_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active) select '${salon}','working',day,'00:00','23:59',true from generate_series(0,6)day;
   insert into customers(id,location_id,name,phone,email,status,customer_user_id) values('${customer}','${salon}','Emma','3125550101','notification-client@example.invalid','active','${customerUser.profileId}');`);
  const create=hour=>f.rpc(owner,'create_owner_booking_atomic',{
   p_booking:{p_salon_id:salon,p_start_at:`2099-12-11T${hour}:00:00Z`,p_end_at:`2099-12-11T${hour}:30:00Z`,p_confirmation_mode:'instant_booking',p_confirmation_status:'confirmed',p_status:'confirmed',p_source:'owner_manual',p_idempotency_key:uuid(),
    p_lines:[{service_id:service,service_name_snapshot:'Gel manicure',service_category_snapshot:'Nails',unit_price:40,quantity:1,duration_minutes:30,cleanup_buffer_minutes:0,display_order:0,assigned_staff_id:staff,scheduled_start_at:`2099-12-11T${hour}:00:00Z`,scheduled_end_at:`2099-12-11T${hour}:30:00Z`,line_type:'service'}]},p_customer:{id:customer},p_source_reference_type:null,p_source_reference_id:null}).booking_id;
  const b=create(14);
  f.sql(`update bookings set staff_id=null where id='${b}'; select notify_public_booking_created('${b}');`);
  const req = `from public.app_notifications n where n.recipient_user_id='${owner.profileId}' and n.booking_id='${b}' and n.notification_type='public_booking_created'`;
  const compact=f.json('select notification_delivery_content(n) '+req);
  assert.match(compact.title,/Linh/);
  assert.doesNotMatch(compact.body,/Emma|\$/);
  const nid=f.sql("select id "+req);
  const pane=f.rpc(owner,'notification_preview',{p_id:nid});
  assert.match(pane.appointment_summary,/Linh/);
  assert.match(pane.body,/Emma/);
  const feed=f.rpc(owner,'notification_feed',{p_kind:'owner_manager',p_salon:salon});
  assert.equal(feed.items.find(x=>x.id===nid).appointment_summary,pane.appointment_summary);
  assert.equal(f.rpc(customerUser,'notification_preview',{p_id:nid}),null);
  f.rpc(owner,'set_notification_delivery_settings',{p_settings:{preview_mode:'detail'}});
  const detail=f.json('select notification_delivery_content(n) '+req);
  assert.match(detail.body,/Emma/);assert.match(detail.body,/Gel manicure/);
  f.rpc(owner,'set_notification_delivery_settings',{p_settings:{preview_mode:'private'}});
  const locked=f.json('select notification_delivery_content(n) '+req);
  assert.deepEqual(locked,{title:'Reylumi',body:'You have a new notification.'});
  const sql=(await import('node:fs')).readFileSync('supabase/migrations/20261225115500_notification_event_copy.sql','utf8');
  // Exercise lazy SQL branches against real columns (in particular payroll
  // history also has a source_id). Synthetic event keys never leave the DB.
  const types=[...sql.matchAll(/^  when ('[^']+'(?:,'[^']+')*) then/gm)].map(x=>x[1]).join(',');
  assert.ok(types.split(',').length>=42);
  f.sql(`do $do$ declare n public.app_notifications; rendered jsonb; item text; role_name text;
    begin
    select n1.* into n from public.app_notifications n1 where n1.id='${nid}';
    n.title:='RAW TITLE';n.body:='RAW BODY';n.booking_id:=null;
    foreach role_name in array array['owner_manager','staff','customer'] loop
     n.recipient_kind:=role_name;
     foreach item in array array[${types}] loop
      n.notification_type:=item;
      n.event_key:=(case item when 'salon_check_in' then 'check-in' when 'service_ready' then 'personal-ready'
        when 'service_relay_offer' then 'service-relay' when 'payroll_updated' then 'payroll-live'
        when 'payroll_adjusted' then 'payroll-adjustment' when 'reward_redeemed' then item when 'reward_points_earned' then item else case when role_name='owner_manager' then 'financial-input-owner' else 'financial-input' end end)||':${uuid()}'||
        (case when item='salon_check_in' or (role_name='owner_manager' and item='ticket_recorded') then ':${owner.profileId}' else '' end);
      rendered:=public.notification_event_copy(n,true,'detail',true);
      if rendered->>'title' is null or rendered::text like '%RAW%' then raise exception 'failed %',item;end if;
     end loop;
    end loop;
   end $do$;`);
  f.save('notification-clarity.json',{synthetic:true,compact,detail,locked,
    branches:types.split(',').length,roles:3,migrationCount:Object.keys(f.evidence.migrationHashes).length});
 } finally {fixture?.close();}
});
