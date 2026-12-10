import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const uuid=()=>crypto.randomUUID();
test('full installed chain resets unfinished work without customer/staff notifications, identity merges or financial loss',{timeout:300000},async t=>{
 let fixture;
 try{
  const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  const f=fixture=await startIsolatedSupabase('day-reset-notification-guards',images,{allowConcurrentFixtureCleanup:true});
  const owner=f.person('reset-owner'),customerUser=f.person('reset-customer'),employee=f.person('reset-professional');
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic reset'})[0].account_id;
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Synthetic reset salon',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const staff=uuid(),service=uuid(),customer=uuid();
  f.sql(`update locations set status='active' where id='${salon}';
   update salon_settings set operating_timezone_iana='UTC' where salon_id='${salon}';
   insert into booking_settings(salon_id,timezone_iana,booking_enabled,auto_assign_enabled,any_professional_enabled,default_cleanup_buffer_minutes,same_day_booking_enabled,minimum_lead_time_minutes,maximum_advance_window_days)
    values('${salon}','UTC',true,true,true,0,true,0,365) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true,same_day_booking_enabled=true;
   insert into staff(id,salon_id,display_name,is_active,account_user_id) values('${staff}','${salon}','Synthetic professional',true,'${employee.profileId}');
   insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active) values('${service}','${salon}','Synthetic manicure','Nails',40,30,true);
   insert into staff_service_assignments(salon_id,staff_id,service_id,is_active) values('${salon}','${staff}','${service}',true);
   insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${salon}',day,'00:00','23:59',true from generate_series(0,6)day;
   insert into staff_availability_rules(salon_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active) select '${salon}','working',day,'00:00','23:59',true from generate_series(0,6)day;
   insert into customers(id,location_id,name,phone,email,status,customer_user_id) values('${customer}','${salon}','Synthetic client','3125550101','reset-client@example.invalid','active','${customerUser.profileId}');`);
  const worker={token:f.serviceToken};
  const count=(table,where='true')=>Number(f.sql(`select count(*) from public.${table} where ${where}`));
  const row=(table,id)=>f.json(`select to_jsonb(t) from public.${table} t where id='${id}'`);
  const create=hour=>f.rpc(owner,'create_owner_booking_atomic',{
   p_booking:{p_salon_id:salon,p_start_at:`2099-12-11T${hour}:00:00Z`,p_end_at:`2099-12-11T${hour}:30:00Z`,p_confirmation_mode:'instant_booking',p_confirmation_status:'confirmed',p_status:'confirmed',p_source:'owner_manual',p_idempotency_key:uuid(),
    p_lines:[{service_id:service,service_name_snapshot:'Synthetic manicure',service_category_snapshot:'Nails',unit_price:40,quantity:1,duration_minutes:30,cleanup_buffer_minutes:0,display_order:0,assigned_staff_id:staff,scheduled_start_at:`2099-12-11T${hour}:00:00Z`,scheduled_end_at:`2099-12-11T${hour}:30:00Z`,line_type:'service'}]},p_customer:{id:customer},p_source_reference_type:null,p_source_reference_id:null}).booking_id;
  await t.test('installation leaves the reset cron inactive and retains prior deposit/edit/worker protections',()=>{
   assert.equal(f.sql("select active from cron.job where jobname='reylumi-unsubmitted-day-reset'"),'f');
   for(const[signature,markers]of[
    ['enqueue_booking_message()',['day-reset-message-enqueue','booking-edit-private-transaction','manual_entry']],
    ['claim_booking_messages(integer,boolean,boolean)',['day-reset-message-claim','Awaiting required deposit','public.booking_edit_message_is_current(m.event_key,b.id)','public.booking_edit_message_is_current(q.event_key,b.id)']],
    ['consolidate_phone_after_visit()',['day-reset-no-customer-consolidation']],
    ['notification_delivery_relevant(public.app_notifications)',['day-reset-push-relevance','booking-edit-current-delivery']],
   ]){const definition=f.sql(`select pg_get_functiondef('public.${signature}'::regprocedure)`);for(const marker of markers)assert.ok(definition.includes(marker),signature+' '+marker);}
   for(const role of['anon','authenticated','service_role'])for(const signature of['day_reset_ticket_has_financial_evidence(uuid)','day_reset_booking_has_financial_evidence(uuid)','day_reset_visit_has_financial_evidence(uuid)','notification_day_reset_suppressed(public.app_notifications)'])
    assert.equal(f.sql(`select has_function_privilege('${role}','public.${signature}','execute')`),'f');
  });
  // Register synthetic devices against actual fixture Auth sessions. The fixture
  // has no worker configuration/egress, so queue/claim tests never contact APNs.
  for(const person of[customerUser,employee]){
   const installation=uuid();
   const authSession=f.sql(`select id from auth.sessions where user_id='${person.authId}' order by created_at desc limit 1`);assert.ok(authSession);
   const session=f.rpc(person,'check_account_login_session',{});assert.equal(session.allowed,true);assert.equal(session.registered,true);
   const login=session.session_id;
   assert.equal(f.sql(`select auth_session_id from account_login_sessions where id='${login}'`),authSession);
   f.sql(`insert into notification_delivery_settings(user_id,quiet_enabled) values('${person.profileId}',false) on conflict(user_id) do update set quiet_enabled=false;`);
   assert.equal(f.rpc(worker,'notification_register_device',{p_user:person.profileId,p_login_session:login,p_auth_session:authSession,p_installation:installation,p_token:crypto.randomBytes(32).toString('hex'),p_environment:'production',p_authorization:'authorized',p_version:'fixture'}),true);
  }
  const unfinished=create('09'),deposit=create('10'),partial=create('11'),submitted=create('12'),legitimateCancel=create('13');
  assert.ok(unfinished&&deposit&&partial&&submitted&&legitimateCancel);
  const initialMessage=f.rpc(worker,'claim_booking_messages',{p_limit:1,p_email_ready:true,p_sms_ready:true}).find(m=>m.booking_id===unfinished);
  assert.ok(initialMessage,'real worker admission can prepare the newly created appointment message');
  const guestPath=f.rpc(worker,'booking_message_manage_path',{p_message_id:initialMessage.id});assert.match(guestPath,/^\/booking\/manage\/[a-f0-9]{64}$/);
  const guestToken=guestPath.split('/').at(-1);
  assert.ok(guestToken);assert.equal(row('bookings',unfinished).customer_user_id,customerUser.profileId);
  assert.equal(f.rest(owner,`/bookings?id=eq.${unfinished}&select=id`).length,1);
  assert.ok(f.rest(employee,`/booking_lines?booking_id=eq.${unfinished}&select=id,booking:bookings!inner(id,status)`).length>0);
  assert.equal(f.rpc(customerUser,'get_customer_booking_rows',{p_booking_id:unfinished})[0].id,unfinished);
  assert.equal(f.rpc(null,'get_public_booking_by_manage_token',{raw_token:guestToken}).booking.id,unfinished);
  const visit=uuid(),paidVisit=uuid(),unpaidTicket=uuid(),partialTicket=uuid(),closedTicket=uuid(),rewardTicket=uuid(),duplicateCustomer=uuid(),recovery=uuid();
  // Seed synthetic historical leftovers only; all actions below run with the
  // complete real trigger chain enabled. No fixture-existing or host data used.
  f.sql(`set session_replication_role=replica;
   update bookings set start_at=now()-interval '2 days',end_at=now()-interval '2 days'+interval '30 minutes' where id in('${unfinished}','${deposit}','${partial}','${submitted}');
   update bookings set payment_status='paid',deposit_paid_cents=500 where id='${deposit}';
   insert into pos_tickets(id,salon_id,source_booking_id,customer_id,status,ticket_number,opened_at,closed_at) values
    ('${unpaidTicket}','${salon}','${unfinished}','${customer}','open','SYN-UNSUBMITTED',now()-interval '2 days',null),
    ('${partialTicket}','${salon}','${partial}','${customer}','open','SYN-PARTIAL',now()-interval '2 days',null),
    ('${closedTicket}','${salon}','${submitted}','${customer}','closed','SYN-CLOSED',now()-interval '2 days',now()-interval '2 days'+interval '30 minutes'),
    ('${rewardTicket}','${salon}',null,'${customer}','open','SYN-REWARD',now()-interval '2 days',null);
   insert into pos_payments(salon_id,ticket_id,payment_method,amount) values('${salon}','${partialTicket}','cash',5),('${salon}','${closedTicket}','cash',40);
   insert into reward_ledger(salon_id,user_id,delta,reason,event_key,ticket_id) values('${salon}','${customerUser.profileId}',-100,'Synthetic settled reward','synthetic-reset-reward:${rewardTicket}','${rewardTicket}');
   insert into pos_ticket_items(salon_id,pos_ticket_id,service_id,assigned_staff_id,service_name_snapshot,quantity,unit_price,line_total)
    values('${salon}','${unpaidTicket}','${service}','${staff}','Synthetic unfinished manicure',1,40,40);
   update bookings set pos_ticket_id='${unpaidTicket}' where id='${unfinished}';
   update bookings set pos_ticket_id='${partialTicket}' where id='${partial}';update bookings set pos_ticket_id='${closedTicket}' where id='${submitted}';
   insert into customers(id,location_id,name,phone,status) values('${duplicateCustomer}','${salon}','Synthetic same-phone record','3125550101','active');
   insert into customer_visits(id,salon_id,customer_id,appointment_id,status,checked_in_at,ticket_id) values
    ('${visit}','${salon}','${duplicateCustomer}',null,'checkout',now()-interval '2 days',null),
    ('${paidVisit}','${salon}','${customer}','${partial}','checkout',now()-interval '2 days','${partialTicket}');
   insert into service_relay_tickets(visit_id,salon_id,status,created_at) values('${visit}','${salon}','checkout',now()-interval '2 days'),('${paidVisit}','${salon}','checkout',now()-interval '2 days');
   insert into booking_link_recovery_requests(id,contact_key) values('${recovery}','synthetic-reset-fixture');
   insert into booking_link_recovery_targets(request_id,booking_id,customer_id,salon_id,channel,recipient) values('${recovery}','${unfinished}','${customer}','${salon}','email','reset-client@example.invalid');
   set session_replication_role=origin;`);
  await t.test('direct authenticated table writes cannot forge the maintenance marker despite inherited column grants',()=>{
   assert.equal(f.sql("select prosecdef from pg_proc where oid='public.protect_day_reset_marker()'::regprocedure"),'f','trigger must retain caller authority');
   for(const[table,key]of[['bookings',legitimateCancel],['customer_visits',paidVisit],['pos_tickets',partialTicket]]){
    const before=row(table,key);
    const result=f.http(3000,`/${table}?id=eq.${key}`,'PATCH',{status:'cancelled',day_reset_at:new Date().toISOString()},owner.token);
    assert.equal(result.status,403,table+' direct marker write denied');assert.equal(result.data.code,'42501');assert.match(result.data.message,/Day reset markers/);
    assert.deepEqual(row(table,key),before,table+' marker spoof is atomic');
   }
  });
  // Create a currently visible ordinary update and exercise a real in-flight
  // push claim. Its final I/O preparation must fail after the reset commits.
  f.rpc(owner,'notify_booking_change',{target_booking_id:unfinished,p_change_type:'rescheduled',p_actor_user_id:owner.profileId,p_old_staff_ids:[staff],p_new_staff_ids:[staff]});
  const notice=f.sql(`select id from app_notifications where booking_id='${unfinished}' and notification_type='booking_change' and recipient_user_id='${customerUser.profileId}' order by created_at desc limit 1`);assert.ok(notice);
  assert.equal(f.sql(`select notification_recipient_can_access(n) from app_notifications n where id='${notice}'`),'t');
  const pushClaims=f.rpc(worker,'claim_notification_deliveries',{p_limit:50,p_environment:'production'});
  const claimed=pushClaims.find(item=>item.notification_id===notice);assert.ok(claimed,'real pending device delivery claimed');
  assert.ok(f.rpc(worker,'prepare_notification_delivery',{p_id:claimed.id,p_claim:claimed.claim_id}));
  const before={};for(const table of['app_notifications','booking_message_outbox','booking_status_events','staff_ticket_edit_history','financial_input_events','payroll_live_change_history','customers'])before[table]=count(table);
  const protectedRows={deposit:row('bookings',deposit),partial:row('bookings',partial),submitted:row('bookings',submitted),partialTicket:row('pos_tickets',partialTicket),closedTicket:row('pos_tickets',closedTicket),rewardTicket:row('pos_tickets',rewardTicket),rewardRows:f.json(`select jsonb_agg(to_jsonb(r) order by id) from reward_ledger r where ticket_id='${rewardTicket}'`),paymentRows:f.json(`select jsonb_agg(to_jsonb(p) order by id) from pos_payments p where ticket_id in('${partialTicket}','${closedTicket}')`)};
  await t.test('reset creates no cancellation email/SMS/app/push/history and does not consolidate same-phone customers',()=>{
   f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
   assert.equal(row('bookings',unfinished).status,'cancelled');assert.ok(row('bookings',unfinished).day_reset_at);
   assert.equal(row('customer_visits',visit).status,'cancelled');assert.ok(row('customer_visits',visit).day_reset_at);
   assert.equal(row('pos_tickets',unpaidTicket).status,'cancelled');assert.ok(row('pos_tickets',unpaidTicket).day_reset_at);
   for(const[table,total]of Object.entries(before))assert.equal(count(table),total,table+' unchanged count');
   assert.equal(row('customer_visits',visit).customer_id,duplicateCustomer,'reset never invokes phone consolidation');
   assert.equal(f.sql(`select notification_recipient_can_access(n) from app_notifications n where id='${notice}'`),'f');
   assert.equal(f.sql(`select notification_delivery_relevant(n) from app_notifications n where id='${notice}'`),'f');
   assert.equal(f.rpc(worker,'prepare_notification_delivery',{p_id:claimed.id,p_claim:claimed.claim_id}),null,'claimed push is revalidated immediately before I/O');
   f.rpc(owner,'notify_booking_change',{target_booking_id:unfinished,p_change_type:'status_cancelled',p_actor_user_id:owner.profileId});
   assert.equal(count('app_notifications'),before.app_notifications,'reset-linked cancellation cannot be inserted by another producer');
   f.sql(`insert into booking_message_outbox(salon_id,booking_id,channel,event_key,recipient,message)
    select salon_id,id,'email',status||':'||confirmation_status||':'||extract(epoch from start_at)::text||':customer:'||customer_id::text,'reset-client@example.invalid','Synthetic legacy cancellation backlog' from bookings where id='${unfinished}';`);
   const messages=f.rpc(worker,'claim_booking_messages',{p_limit:50,p_email_ready:true,p_sms_ready:true});assert.ok(!messages.some(m=>m.booking_id===unfinished));
   assert.equal(count('booking_message_outbox',`booking_id='${unfinished}' and state in('pending','unconfigured')`),0);
   assert.equal(f.rpc(worker,'claim_booking_link_recovery_messages',{p_limit:20,p_email_ready:true,p_sms_ready:true}).length,0);
   assert.equal(f.sql(`select state from booking_link_recovery_targets where request_id='${recovery}'`),'skipped');
   const afterPush=f.rpc(worker,'claim_notification_deliveries',{p_limit:50,p_environment:'production'});assert.ok(!afterPush.some(item=>item.notification_id===notice));
   assert.equal(f.rpc(worker,'booking_message_manage_path',{p_message_id:f.sql(`select id from booking_message_outbox where booking_id='${unfinished}' order by created_at desc limit 1`)}),null);
  });
  await t.test('paid/deposit/submitted/partial-payment records and repeated reset stay unchanged',()=>{
   assert.deepEqual(row('bookings',deposit),protectedRows.deposit);assert.deepEqual(row('bookings',partial),protectedRows.partial);assert.deepEqual(row('bookings',submitted),protectedRows.submitted);
   assert.deepEqual(row('pos_tickets',partialTicket),protectedRows.partialTicket);assert.deepEqual(row('pos_tickets',closedTicket),protectedRows.closedTicket);
   assert.deepEqual(row('pos_tickets',rewardTicket),protectedRows.rewardTicket);
   assert.deepEqual(f.json(`select jsonb_agg(to_jsonb(r) order by id) from reward_ledger r where ticket_id='${rewardTicket}'`),protectedRows.rewardRows);
   assert.equal(f.rest(owner,`/bookings?id=eq.${deposit}&select=id`)[0].id,deposit);
   assert.equal(f.rpc(customerUser,'get_customer_booking_rows',{p_booking_id:deposit})[0].id,deposit);
   assert.equal(f.rest(owner,`/pos_tickets?id=eq.${partialTicket}&select=id`)[0].id,partialTicket);
   assert.equal(f.rest(owner,`/pos_tickets?id=eq.${closedTicket}&select=id`)[0].id,closedTicket);
   assert.deepEqual(f.json(`select jsonb_agg(to_jsonb(p) order by id) from pos_payments p where ticket_id in('${partialTicket}','${closedTicket}')`),protectedRows.paymentRows);
   assert.equal(row('customer_visits',paidVisit).status,'checkout');
   assert.equal(f.sql(`select status from service_relay_tickets where visit_id='${paidVisit}'`),'checkout');
   const saved=row('bookings',unfinished);assert.equal(f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:1}),0,'retained financial rows cannot occupy a batch and starve other salons');assert.deepEqual(row('bookings',unfinished),saved);
  });
  await t.test('reset leftovers disappear from Staff/Owner Book, customer Bookings/Activity/evidence and guest manage links',()=>{
   assert.deepEqual(f.rest(owner,`/bookings?id=eq.${unfinished}&select=id`),[]);
   assert.deepEqual(f.rest(employee,`/booking_lines?booking_id=eq.${unfinished}&select=id,booking:bookings!inner(id,status)`),[]);
   assert.deepEqual(f.rest(owner,`/booking_status_events?booking_id=eq.${unfinished}&select=id`),[]);
   assert.deepEqual(f.rest(owner,`/customer_visits?id=eq.${visit}&select=id`),[]);
   assert.deepEqual(f.rest(owner,`/pos_tickets?id=eq.${unpaidTicket}&select=id`),[]);
   assert.deepEqual(f.rpc(customerUser,'get_customer_booking_rows',{p_booking_id:unfinished}),[]);
   assert.ok(!f.rpc(customerUser,'get_customer_booking_rows',{p_scope:'cancelled'}).some(b=>b.id===unfinished));
   const activity=f.rpc(customerUser,'get_customer_activity',{p_limit:40});assert.equal(activity.ok,true);
   assert.ok(!JSON.stringify(activity).includes(unfinished),'Activity carries no reset booking ID');
   assert.deepEqual(f.rpc(customerUser,'get_booking_history_evidence',{p_bookings:[unfinished]}),[]);
   assert.deepEqual(f.rpc(employee,'get_assigned_booking_contacts',{p_booking_ids:[unfinished]}),{});
   assert.equal(f.rpc(customerUser,'current_user_owns_booking',{p_booking_id:unfinished,p_salon_id:salon}),false);
   assert.equal(f.rpc(null,'get_public_booking_by_manage_token',{raw_token:guestToken}),null);
   assert.equal(f.rpc(customerUser,'claim_guest_booking_by_manage_token',{raw_token:guestToken}).code,'invalid_token');
   assert.equal(f.rpc(null,'cancel_public_booking_by_manage_token',{raw_token:guestToken}).code,'invalid_token');
   assert.equal(f.rpc(null,'reschedule_public_booking_by_manage_token',{raw_token:guestToken,p_start_at:'2099-12-15T09:00:00Z'}).code,'invalid_token');
  });
  await t.test('ordinary user cancellation still queues its message and user-visible update',()=>{
   const expected=row('bookings',legitimateCancel).updated_at;
   f.rpc(owner,'save_pos_workspace_booking',{p_booking:legitimateCancel,p_expected:expected,p_changes:{command:'cancel',reason:'Synthetic real cancellation'}});
   f.rpc(owner,'notify_booking_change',{target_booking_id:legitimateCancel,p_change_type:'status_cancelled',p_actor_user_id:owner.profileId});
   assert.equal(row('bookings',legitimateCancel).day_reset_at,null);
   assert.ok(count('booking_message_outbox',`booking_id='${legitimateCancel}' and state='pending'`)>0);
   assert.ok(count('app_notifications',`booking_id='${legitimateCancel}' and notification_type='booking_change'`)>0);
   assert.ok(f.rpc(worker,'claim_booking_messages',{p_limit:50,p_email_ready:true,p_sms_ready:true}).some(m=>m.booking_id===legitimateCancel));
   assert.equal(f.rest(owner,`/bookings?id=eq.${legitimateCancel}&select=id`)[0].id,legitimateCancel);
   assert.equal(f.rpc(customerUser,'get_customer_booking_rows',{p_booking_id:legitimateCancel})[0].id,legitimateCancel);
   assert.ok(f.rpc(customerUser,'get_customer_booking_rows',{p_scope:'cancelled'}).some(b=>b.id===legitimateCancel));
  });
  await t.test('nonoperational salon is skipped without weakening its write guard or aborting other reset work',()=>{
   const paused=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Synthetic paused salon',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
   const old=uuid(),pausedCustomer=uuid();f.sql(`set session_replication_role=replica;insert into customers(id,location_id,name,status) values('${pausedCustomer}','${paused}','Synthetic paused client','active');insert into bookings(id,salon_id,customer_id,start_at,end_at,status,confirmation_status,source,salon_timezone_snapshot) values('${old}','${paused}','${pausedCustomer}',now()-interval '3 days',now()-interval '3 days'+interval '30 minutes','confirmed','confirmed','owner_manual','UTC');update locations set status='disabled' where id='${paused}';set session_replication_role=origin;`);
   assert.equal(f.sql(`select salon_is_operational('${paused}')`),'f');const original=row('bookings',old);
   assert.throws(()=>f.sql(`update bookings set cancellation_reason='Unexpected write' where id='${old}'`),/operational|active|paused|closed/i);
   f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});assert.deepEqual(row('bookings',old),original);
  });
  f.save('day-reset-notification-guards-evidence.json',{synthetic:true,scope:'Actual full migration chain/Auth/PostgREST/triggers; no provider/host/customer actions',migrationHashes:f.evidence.migrationHashes,cronActive:false,checks:'inactive install; no reset email/SMS/app/push/history/identity merge; financial preservation; normal cancellation; nonoperational skip; private helpers'});
 }finally{fixture?.close();}
});
