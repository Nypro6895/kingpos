import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const uuid=()=>crypto.randomUUID();
test('booking workflows on all installed migrations with real Auth and PostgREST',{timeout:240000},async t=>{
 let fixture;
 try{
  const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  fixture=await startIsolatedSupabase('booking-workflows-full',images,{allowConcurrentFixtureCleanup:true});
  const f=fixture,owner=f.person('booking-owner'),outsider=f.person('booking-outsider');
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic booking workflow'})[0].account_id;
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Synthetic booking workflow',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const alice=uuid(),bob=uuid(),main=uuid(),second=uuid(),extra=uuid(),customer=uuid();
  f.sql(`update locations set status='active' where id='${salon}';
   insert into booking_settings(salon_id,timezone_iana,booking_enabled,auto_assign_enabled,any_professional_enabled,default_cleanup_buffer_minutes,same_day_booking_enabled,minimum_lead_time_minutes,maximum_advance_window_days)
    values('${salon}','UTC',true,true,true,5,false,9999,1) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true,auto_assign_enabled=true,any_professional_enabled=true,default_cleanup_buffer_minutes=5,same_day_booking_enabled=false,minimum_lead_time_minutes=9999,maximum_advance_window_days=1;
   update salon_settings set operating_timezone_iana='UTC' where salon_id='${salon}';
   insert into staff(id,salon_id,display_name,is_active) values('${alice}','${salon}','Synthetic Alice',true),('${bob}','${salon}','Synthetic Bob',true);
   insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,booking_add_on_group) values('${main}','${salon}','Manicure','Nails',40,30,true,null),('${second}','${salon}','Pedicure','Nails',35,30,true,null),('${extra}','${salon}','Shared nail art','Add-ons',10,10,true,'many');
   insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active) values('${salon}','${main}','${extra}',true),('${salon}','${second}','${extra}',true);
   insert into staff_service_assignments(salon_id,staff_id,service_id,is_active) values('${salon}','${alice}','${main}',true),('${salon}','${alice}','${extra}',true),('${salon}','${bob}','${second}',true),('${salon}','${bob}','${extra}',true);
   insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${salon}',day,'09:00','18:00',true from generate_series(0,6) day;
   insert into staff_availability_rules(salon_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active) select '${salon}','working',day,'08:00','20:00',true from generate_series(0,6) day;
   insert into customers(id,location_id,name,phone,status) values('${customer}','${salon}','Synthetic customer','3125550101','active');`);
  const day='2099-12-11',startAt=day+'T09:00:00Z';
  const lines=[{serviceId:main,staffId:alice},{serviceId:extra,staffId:alice,parentServiceId:main},{serviceId:second,staffId:bob},{serviceId:extra,staffId:bob,parentServiceId:second}];
  const args={p_salon:salon,p_date:day,p_lines:lines,p_ignore_booking:null,p_requested_start:startAt};
  let plan,booking;
  await t.test('fresh owner grouped plan honors salon/staff intersection and ignores obsolete lead/advance limits',()=>{
   plan=f.rpc(owner,'read_booking_availability',args).requested;assert.ok(plan);assert.equal(plan.lines.length,4);assert.deepEqual(plan.lines.map(line=>line.staffId),[alice,alice,bob,bob]);
   const outside=f.rpc(owner,'read_booking_availability',{...args,p_requested_start:day+'T08:00:00Z'});assert.equal(outside.requested,null);
  });
  await t.test('real canonical owner persistence attaches shared extras to the chosen parent and stable retries create one',()=>{
   const request={p_salon_id:salon,p_start_at:plan.startAt,p_end_at:plan.endAt,p_confirmation_mode:'instant_booking',p_confirmation_status:'confirmed',p_status:'confirmed',p_source:'owner_manual',p_idempotency_key:uuid(),p_lines:plan.lines.map((line,index)=>({service_id:line.serviceId,service_name_snapshot:line.serviceName,service_category_snapshot:line.category,service_description_snapshot:line.description,unit_price:line.price,quantity:1,duration_minutes:line.durationMinutes,cleanup_buffer_minutes:line.bufferMinutes,display_order:index,assigned_staff_id:line.staffId,scheduled_start_at:line.startAt,scheduled_end_at:line.endAt,line_type:lines[index].parentServiceId?'add_on':'service',parent_display_order:index===1?0:index===3?2:null}))};
   const payload={p_booking:request,p_customer:{id:customer},p_source_reference_type:null,p_source_reference_id:null};
   const created=f.rpc(owner,'create_owner_booking_atomic',payload);booking=created.booking_id;assert.ok(booking);
   assert.equal(f.rpc(owner,'create_owner_booking_atomic',payload).booking_id,booking);
   const saved=f.json(`select json_agg(q order by display_order) from (select l.display_order,l.line_type,l.assigned_staff_id,p.display_order parent_order from booking_lines l left join booking_lines p on p.id=l.parent_booking_line_id where l.booking_id='${booking}')q`);
   assert.deepEqual(saved.map(row=>row.parent_order),[null,0,null,2]);assert.equal(saved[3].assigned_staff_id,bob);
   assert.equal(f.sql(`select count(*) from bookings where salon_id='${salon}' and idempotency_key='${request.p_idempotency_key}'`),'1');
   assert.throws(()=>f.rpc(owner,'create_owner_booking_atomic',{...payload,p_booking:{...request,p_public_notes:'Changed after lost response'}}),/already|changed|review/i);
  });
  await t.test('saved reservations remove overlapping start and selected-booking ignore is authorized',()=>{
   assert.equal(f.rpc(owner,'read_booking_availability',args).requested,null);
   assert.ok(f.rpc(owner,'read_booking_availability',{...args,p_ignore_booking:booking}).requested);
   assert.throws(()=>f.rpc(outsider,'read_booking_availability',args),/access|permission|denied/i);
   const anon=f.http(3000,'/rpc/read_booking_availability','POST',args);assert.ok([401,403].includes(anon.status));
   const hidden=f.http(3000,'/rpc/plan_owner_booking_services','POST',{p_salon:salon,p_start:startAt,p_lines:lines,p_ignore:null},outsider.token);assert.ok([401,403,404].includes(hidden.status));
  });
  await t.test('normal linked services remain independently bookable and persist as correctly attributed extras',()=>{
   f.sql(`insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active) values('${salon}','${main}','${second}',true);insert into staff_service_assignments(salon_id,staff_id,service_id,is_active) values('${salon}','${alice}','${second}',true);`);
   const chosen=[{serviceId:main,staffId:alice},{serviceId:second,staffId:alice,parentServiceId:main}];
   const grouped=f.rpc(owner,'read_booking_availability',{...args,p_requested_start:day+'T12:00:00Z',p_lines:chosen}).requested;assert.ok(grouped);
   assert.ok(f.rpc(owner,'read_booking_availability',{...args,p_requested_start:day+'T12:00:00Z',p_lines:[{serviceId:second,staffId:bob}]}).requested);
   const p_lines=grouped.lines.map((line,index)=>({service_id:line.serviceId,service_name_snapshot:line.serviceName,unit_price:line.price,quantity:1,duration_minutes:line.durationMinutes,cleanup_buffer_minutes:line.bufferMinutes,display_order:index,assigned_staff_id:line.staffId,scheduled_start_at:line.startAt,scheduled_end_at:line.endAt,line_type:index?'add_on':'service',parent_display_order:index?0:null}));
   const saved=f.rpc(owner,'create_owner_booking_atomic',{p_booking:{p_salon_id:salon,p_start_at:grouped.startAt,p_end_at:grouped.endAt,p_confirmation_mode:'instant_booking',p_confirmation_status:'confirmed',p_status:'confirmed',p_source:'owner_manual',p_idempotency_key:uuid(),p_lines},p_customer:{id:customer},p_source_reference_type:null,p_source_reference_id:null});
   assert.equal(f.sql(`select count(*) from booking_lines child join booking_lines parent on parent.id=child.parent_booking_line_id where child.booking_id='${saved.booking_id}' and child.service_id='${second}' and child.assigned_staff_id=parent.assigned_staff_id and parent.service_id='${main}'`),'1');
  });
  await t.test('account-linked legacy conversion is deduplicated across keys and an exact authorized retry survives approval',()=>{
   const customerUser=f.person('booking-request-customer'),reference=uuid();
   f.sql(`update customers set customer_user_id='${customerUser.profileId}' where id='${customer}';insert into salon_profile_booking_requests(id,salon_id,customer_user_id,service_id,staff_id,status) values('${reference}','${salon}','${customerUser.profileId}','${main}','${alice}','requested');`);
   const wanted=f.rpc(owner,'read_booking_availability',{...args,p_requested_start:day+'T14:00:00Z',p_lines:[{serviceId:main,staffId:alice}]}).requested;assert.ok(wanted);
   const line=wanted.lines[0];const request={p_booking:{p_salon_id:salon,p_start_at:wanted.startAt,p_end_at:wanted.endAt,p_confirmation_mode:'instant_booking',p_confirmation_status:'confirmed',p_status:'confirmed',p_source:'legacy_request',p_idempotency_key:uuid(),p_lines:[{service_id:main,service_name_snapshot:line.serviceName,unit_price:line.price,quantity:1,duration_minutes:line.durationMinutes,cleanup_buffer_minutes:line.bufferMinutes,display_order:0,assigned_staff_id:alice,scheduled_start_at:line.startAt,scheduled_end_at:line.endAt,line_type:'service'}]},p_customer:{id:customer,user_id:customerUser.profileId},p_source_reference_type:'salon_profile_booking_request',p_source_reference_id:reference};
   const created=f.rpc(owner,'create_owner_booking_atomic',request);assert.ok(created.booking_id);
   assert.throws(()=>f.rpc(owner,'create_owner_booking_atomic',{...request,p_booking:{...request.p_booking,p_idempotency_key:uuid()}}),/already|linked|request/i);
   f.rest(owner,'/salon_profile_booking_requests?id=eq.'+reference,'PATCH',{status:'approved'});
   assert.equal(f.rpc(owner,'create_owner_booking_atomic',request).booking_id,created.booking_id);
   assert.equal(f.sql(`select count(*) from bookings where salon_id='${salon}' and source_reference_id='${reference}' and status<>'cancelled'`),'1');
  });
  await t.test('real authenticated owner, staff and delegated manager can prepare and recover their own required deposits',()=>{
   const employee=f.person('booking-professional'),manager=f.person('booking-manager');
   f.sql(`update staff set account_user_id='${employee.profileId}',user_id='${employee.profileId}' where id='${alice}';
    update salon_settings set staff_booking_creation_enabled=true where salon_id='${salon}';
    insert into account_memberships(account_id,user_id,role_id,status) select '${account}','${manager.profileId}',id,'active' from roles where account_id='${account}' and code='MANAGER';
    update market_payment_settings set booking_deposit_test_enabled=true where id=true;
    insert into booking_deposit_subscriptions(salon_id,installed,enabled,paid_until,trial_ends_at,booking_scope,mode,value,checkout)
     values('${salon}',true,true,now()+interval '1 day',now()+interval '1 day','all','fixed',20,'hosted')
     on conflict(salon_id) do update set installed=true,enabled=true,paid_until=excluded.paid_until,trial_ends_at=excluded.trial_ends_at,booking_scope='all';`);
   assert.ok(f.rpc(owner,'public_booking_deposit',{p_salon:salon}),'only activated effective plugin requires deposits');
   assert.equal(f.rpc(manager,'user_has_salon_permission',{target_salon_id:salon,permission_codes:['booking.manage']}),true);
   const held=[];
   for(const[actor,entry,hour,serviceId,professional]of[[owner,'owner','09',main,alice],[employee,'staff','10',second,bob],[manager,'owner','11',main,alice]]){
    const input={customer:{customerId:customer,name:'Synthetic customer',phone:'3125550101'},serviceIds:[serviceId],staffIds:[professional],startAt:`2099-12-12T${hour}:00:00Z`,idempotencyKey:uuid(),confirmationMode:'instant_booking'};
    const result=f.rpc(actor,'prepare_authenticated_booking_deposit',{p_salon:salon,p_entry:entry,p_input:input});assert.equal(result.required,true);assert.ok(result.orderToken);
    const retry=f.rpc(actor,'prepare_authenticated_booking_deposit',{p_salon:salon,p_entry:entry,p_input:input});assert.equal(retry.bookingId,result.bookingId);
    const record=f.json(`select row_to_json(q) from (select b.created_by_user_id,b.customer_user_id,b.payment_status,b.status,o.manual_creator_user_id,o.actor_id from bookings b join booking_deposit_orders o on o.booking_id=b.id where b.id='${result.bookingId}')q`);
    assert.equal(record.created_by_user_id,actor.profileId);assert.equal(record.manual_creator_user_id,actor.profileId);assert.equal(record.actor_id,record.customer_user_id);assert.equal(record.actor_id,f.sql(`select customer_user_id from customers where id='${customer}'`));assert.notEqual(record.actor_id,actor.profileId);assert.equal(record.status,'pending');assert.equal(record.payment_status,'pending');
    assert.equal(f.rpc(actor,'read_authenticated_manual_booking_deposit',{p_salon:salon,p_booking:result.bookingId}).orderToken,result.orderToken);held.push(result);
   }
   assert.throws(()=>f.rpc(outsider,'read_authenticated_manual_booking_deposit',{p_salon:salon,p_booking:held[1].bookingId}),/denied|access|authorized/i);
   assert.throws(()=>f.rpc({token:f.serviceToken},'prepare_authenticated_booking_deposit',{p_salon:salon,p_entry:'staff',p_input:{}}),/permission|denied|Sign/i);
   const anonymous=f.http(3000,'/rpc/prepare_authenticated_booking_deposit','POST',{p_salon:salon,p_entry:'staff',p_input:{}});assert.ok([401,403].includes(anonymous.status));
  });
  f.save('booking-workflows-evidence.json',{synthetic:true,checks:'actual Auth/PostgREST and full installed schema',salonId:salon,bookingId:booking,migrations:f.evidence.migrationHashes.map(row=>({file:row.file,sha256:row.sha256})),noProvidersCalled:true});
 }finally{fixture?.close();}
});
