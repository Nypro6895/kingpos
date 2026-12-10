import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const uuid=()=>crypto.randomUUID();
const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');

// Full installed schema and its actual Auth/PostgREST authority and receipt
// adapters. Docker has network=none, no host ports and no provider dispatcher.
test('shared Saved day boundaries preserve only authorized durable receipt completion on the complete schema',{
 skip:process.env.RUN_ISOLATED_SUPABASE!=='1',timeout:900000,
},async t=>{
 let fixture;
 const evidence={syntheticOnly:true,network:'none',providerRequests:false,productionWrites:false,passed:false};
 try{
  const f=fixture=await startIsolatedSupabase('portable-shared-day-reset',images,{allowConcurrentFixtureCleanup:true});
  assert.ok(f.evidence.migrationHashes.some(m=>m.file==='20261211200000_portable_shared_draft_day_boundary.sql'),'the real new migration must be installed');
  const owner=f.person('shared-reset-owner'),outsider=f.person('shared-reset-outsider');
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic shared day reset'})[0].account_id;
  const makeSalon=name=>f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:name,p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const salon=makeSalon('Synthetic shared receipt salon'),foreignSalon=makeSalon('Synthetic foreign salon'),staff=uuid(),service=uuid();
  f.sql(`update locations set status='active' where id in(${q(salon)},${q(foreignSalon)});
   update salon_settings set operating_timezone_iana='UTC' where salon_id in(${q(salon)},${q(foreignSalon)});
   insert into booking_settings(salon_id,timezone_iana,booking_enabled,same_day_booking_enabled,minimum_lead_time_minutes,maximum_advance_window_days)
    select id,'UTC',true,true,0,365 from locations where id in(${q(salon)},${q(foreignSalon)})
    on conflict(salon_id) do update set timezone_iana='UTC',same_day_booking_enabled=true,minimum_lead_time_minutes=0,maximum_advance_window_days=365;
   insert into staff(id,salon_id,display_name,is_active,pos_enabled) values(${q(staff)},${q(salon)},'Synthetic receipt professional',true,true);
   insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active) values(${q(service)},${q(salon)},'Synthetic manicure','Nails',40,30,true);`);
  const worker={token:f.serviceToken};
  const currentDate=f.sql(`select get_salon_business_date(${q(salon)})::text`);
  const oldDate=f.sql(`select (${q(currentDate)}::date-1)::text`);
  const occurredAt=oldDate+'T18:00:00.000Z';
  const count=(table,where='true')=>Number(f.sql(`select count(*) from public.${table} where ${where}`));
  const row=(table,id,column='id')=>f.json(`select to_jsonb(t) from public.${table} t where ${column}=${q(id)}`);
  const manage=(action,key,salonId=salon,pin=null)=>f.rpc(owner,'manage_portable_id',{p_action:action,p_salon:salonId,p_key:key??null,p_access_id:null,p_passcode:pin,p_request:uuid()});
  function enrolled(salonId,label){
   const access='synthetic-'+uuid().slice(0,16);
   const created=f.rpc(owner,'manage_portable_id',{p_action:'create',p_salon:salonId,p_key:null,p_access_id:access,p_passcode:'0123',p_request:uuid()});
   const key=created.pairs.find(p=>p.accessId===access)?.id;assert.ok(key);
   const device=uuid(),secret=crypto.randomBytes(32).toString('hex');
   const session=f.rpc(null,'enroll_pos_portable_device',{p_access_id:access,p_passcode:'0123',p_device:device,p_secret:secret,p_label:label,p_user_agent:'Synthetic full schema test'});
   assert.equal(session.key_id,key);assert.ok(session.signature);f.rememberToken(session.signature);f.rememberToken(secret);
   return {key,signature:session.signature,device,secret,access,generation:session.enrollment_generation};
  }
  const device=enrolled(salon,'Synthetic counter'),second=enrolled(salon,'Synthetic second counter'),foreign=enrolled(foreignSalon,'Synthetic foreign counter');
  const rpc=(name,args={},actor=device)=>f.rpc(null,name,{p_key_id:actor.key,p_session_signature:actor.signature,...args});
  const list=(actor=device)=>rpc('get_pos_portable_shared_drafts',{},actor);
  const save=(id,payload,revision=0,extra={},actor=device)=>rpc('save_pos_portable_shared_draft',{p_id:id,p_expected_revision:revision,p_payload:payload,p_label:'Synthetic saved receipt',p_state:'saved',p_visit_id:null,p_booking_id:null,...extra},actor);
  const replay=(receipt,operation=uuid(),actor=device,when=occurredAt)=>{
   try{return rpc('replay_pos_portable_operation',{p_operation_id:operation,p_kind:'receipt',p_occurred_at:when,p_payload:receipt},actor);}
   catch(error){
    if(process.env.PORTABLE_REPLAY_SQL_DIAGNOSTICS==='1'&&/previous day/.test(error.message)){
     try{f.sql(`select public.replay_pos_portable_operation(${q(actor.key)},${q(actor.signature)},${q(operation)},'receipt',${q(when)}::timestamptz,${q(JSON.stringify(receipt))}::jsonb)`);}
     catch(context){throw new Error(f.redact(error.message+'\nIsolated SQL context: '+context.message));}
    }
    throw error;
   }
  };
  const direct=(receipt,actor=device)=>rpc('submit_pos_portable_receipt',{p_receipt:receipt,p_work_date:oldDate},actor);
  const recovery=(customer,extra={})=>({draft:{customerId:customer,customerName:'Synthetic client',customerLookup:'',...extra},customer:customer?{id:customer,name:'Synthetic client'}:null,lines:[{id:uuid(),staff_id:staff,staff_name:'Synthetic receipt professional',service_id:service,service_label:'Synthetic manicure',amount:40,amount_input:'40',amount_parts:[40],sort_order:0}]});
  const receipt=(draft,extra={})=>({requestId:draft.id,sharedDraftId:draft.id,sharedDraftRevision:draft.revision,customerId:draft.payload.draft.customerId,discountType:'fixed_amount',discountValue:0,tipAmount:5,note:'Synthetic durable receipt',lines:[{staffId:staff,serviceId:service,serviceLabel:'Synthetic manicure',total:40,amountInput:'40',amountParts:[40]}],...extra});
  function customer(){const id=uuid();f.sql(`insert into customers(id,location_id,name,status) values(${q(id)},${q(salon)},'Synthetic client','active')`);return id;}
  function age(draft,linked={},historicalDate=oldDate){
   const capturedVersion=historicalDate+'T09:01:00.000Z';
   if(linked.booking){
    draft.payload.draft.sourceBookingUpdatedAt=capturedVersion;
    if(linked.receipt)linked.receipt.sourceBookingUpdatedAt=capturedVersion;
   }
   // Only historical fixture state is seeded with triggers disabled. Every
   // subsequent action runs the entire real production trigger/function chain.
   f.sql(`set session_replication_role=replica;
    update pos_portable_shared_drafts set created_at=${q(historicalDate+'T09:00:00Z')},updated_at=${q(historicalDate+'T09:01:00Z')},payload=${q(JSON.stringify(draft.payload))}::jsonb where id=${q(draft.id)};
    ${linked.visit?`update customer_visits set checked_in_at=${q(historicalDate+'T09:00:00Z')} where id=${q(linked.visit)};`:''}
    ${linked.booking?`update bookings set created_at=${q(historicalDate+'T09:00:00Z')},updated_at=${q(capturedVersion)},start_at=${q(historicalDate+'T09:00:00Z')},end_at=${q(historicalDate+'T09:30:00Z')} where id=${q(linked.booking)};`:''}
    ${linked.visit?`update service_relay_tickets set created_at=${q(historicalDate+'T09:00:00Z')} where visit_id=${q(linked.visit)};`:''}
    set session_replication_role=origin;`);
  }
  function linkedDraft(shared=true){
   const client=customer(),booking=uuid(),visit=uuid();
   f.sql(`insert into bookings(id,salon_id,customer_id,status,confirmation_status,confirmation_mode,source,start_at,end_at)
    values(${q(booking)},${q(salon)},${q(client)},'confirmed','confirmed','instant_booking','owner_manual',now()+interval '1 hour',now()+interval '90 minutes');
    insert into customer_visits(id,salon_id,customer_id,appointment_id,status) values(${q(visit)},${q(salon)},${q(client)},${q(booking)},'checkout');
    insert into service_relay_tickets(visit_id,salon_id,status,revision) values(${q(visit)},${q(salon)},'checkout',1);`);
   const bookingVersion=row('bookings',booking).updated_at;
   const draft=shared?save(uuid(),recovery(client,{customerVisitId:visit,sourceBookingId:booking,sourceBookingUpdatedAt:bookingVersion}),0,{p_visit_id:visit,p_booking_id:booking}):{id:uuid(),revision:1,payload:{draft:{customerId:client}}};
   const captured=receipt(draft,{customerVisitId:visit,sourceBookingId:booking,sourceBookingUpdatedAt:bookingVersion});
   if(!shared){delete captured.sharedDraftId;delete captured.sharedDraftRevision;}
   return {draft,client,booking,visit,receipt:captured};
  }
  const financial=()=>Object.fromEntries(['pos_tickets','pos_ticket_items','pos_ticket_item_turn_parts','pos_payments','pos_ticket_staff_earnings','gift_card_ledger','reward_ledger'].map(table=>[table,count(table)]));
  const assertReceipt=(result,expectedCustomer,expectedDate=oldDate)=>{
   assert.ok(result.ticketId);const ticket=row('pos_tickets',result.ticketId);
   assert.equal(ticket.status,'closed');assert.equal(ticket.customer_id,expectedCustomer);assert.equal(Number(ticket.discount_value),0);assert.equal(Number(ticket.tip_value),5);
   const totals=f.json(`select jsonb_build_object('items',(select count(*) from pos_ticket_items where pos_ticket_id=${q(result.ticketId)}),'subtotal',(select sum(line_total) from pos_ticket_items where pos_ticket_id=${q(result.ticketId)}),'payments',(select count(*) from pos_payments where ticket_id=${q(result.ticketId)}),'paid',(select sum(amount) from pos_payments where ticket_id=${q(result.ticketId)}),'earnings',(select count(*) from pos_ticket_staff_earnings where ticket_id=${q(result.ticketId)}),'service',(select sum(service_total) from pos_ticket_staff_earnings where ticket_id=${q(result.ticketId)}),'tips',(select sum(tip_amount) from pos_ticket_staff_earnings where ticket_id=${q(result.ticketId)}),'dates',(select jsonb_agg(distinct work_date) from pos_ticket_staff_earnings where ticket_id=${q(result.ticketId)}))`);
   assert.deepEqual(totals,{items:1,subtotal:40,payments:1,paid:45,earnings:1,service:40,tips:5,dates:[expectedDate]});
   return ticket;
  };

  const check=(name,fn)=>t.test(name,async()=>{try{await fn();(evidence.passedCases??=[]).push(name);}catch(error){(evidence.failedCases??=[]).push({name,error:f.redact(error.message)});throw error;}});
  await check('private context and internal adapters cannot be invoked or forged by public clients',()=>{
   for(const table of ['pos_portable_shared_replay_context','pos_portable_day_reset_context','pos_portable_day_reset_evidence']){
    assert.equal(f.sql(`select relrowsecurity from pg_class where oid=${q('public.'+table)}::regclass`),'t',table+' RLS');
    for(const role of ['anon','authenticated','service_role'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])
     assert.equal(f.sql(`select has_table_privilege(${q(role)},${q('public.'+table)},${q(privilege)})`),'f',role+' '+privilege+' '+table);
   }
   for(const role of ['anon','authenticated','service_role'])for(const signature of ['expire_portable_shared_drafts(integer)','replay_pos_portable_operation_before_shared_day(uuid,text,uuid,text,timestamptz,jsonb)','submit_pos_portable_receipt_before_shared_day(uuid,text,jsonb,date)'])
    assert.equal(f.sql(`select has_function_privilege(${q(role)},${q('public.'+signature)},'execute')`),'f',role+' private adapter '+signature);
   for(const signature of ['replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb)','submit_pos_portable_receipt(uuid,text,jsonb,date)'])
    assert.equal(f.sql(`select has_function_privilege('service_role',${q('public.'+signature)},'execute')`),'t','installed workstation proxy still executes '+signature);
   const result=f.http(3000,'/pos_portable_shared_replay_context','POST',{key_id:device.key,operation_id:uuid()},outsider.token);
   assert.ok([401,403,404].includes(result.status));assert.equal(count('pos_portable_shared_replay_context'),0);
  });
  await check('old Saved entries disappear and cannot be edited, restored or submitted before the cron runs',()=>{
   const d=save(uuid(),recovery(customer()));assert.ok(list(second).some(x=>x.id===d.id),'same-salon Saved sharing retained');age(d);
   assert.ok(!list().some(x=>x.id===d.id));assert.ok(!list(second).some(x=>x.id===d.id));
   const before=row('pos_portable_shared_drafts',d.id),money=financial();
   for(const state of ['saved','active'])assert.throws(()=>save(d.id,d.payload,d.revision,{p_state:state}),/day|expired|closed|deleted/i);
   assert.throws(()=>direct(receipt(d)),/day|expired|closed|deleted/i);
   assert.deepEqual(row('pos_portable_shared_drafts',d.id),before);assert.deepEqual(financial(),money);
  });
  await check('an ordinary active Phone Checkin relay retains its direct and replay checkout fence',()=>{
   for(const shared of [true,false]){
    const c=linkedDraft(shared),before=financial(),visit=row('customer_visits',c.visit),relay=row('service_relay_tickets',c.visit,'visit_id');
    assert.throws(()=>direct(c.receipt),/active.*ticket|Saved tickets/i);
    assert.throws(()=>replay(c.receipt,uuid(),device,new Date().toISOString()),/active.*ticket|Saved tickets/i);
    assert.deepEqual(financial(),before);assert.deepEqual(row('customer_visits',c.visit),visit);assert.deepEqual(row('service_relay_tickets',c.visit,'visit_id'),relay);
    if(shared)assert.equal(row('pos_portable_shared_drafts',c.draft.id).state,'saved');
   }
  });
  await check('the real reset marks stale Saved once and a durable receipt completes all reset-linked entities atomically',()=>{
   const c=linkedDraft();age(c.draft,c);
   f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
   for(const [table,id,column]of [['pos_portable_shared_drafts',c.draft.id,'id'],['customer_visits',c.visit,'id'],['bookings',c.booking,'id']]){
    const value=row(table,id,column);assert.equal(value.state??value.status,'cancelled',table);assert.ok(value.day_reset_at,table+' reset provenance');
   }
   assert.equal(row('service_relay_tickets',c.visit,'visit_id').status,'cancelled');assert.equal(row('service_relay_tickets',c.visit,'visit_id').revision,2,'relay reset provenance is its private captured revision plus exactly one');
   const reset=row('pos_portable_shared_drafts',c.draft.id);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});assert.deepEqual(row('pos_portable_shared_drafts',c.draft.id),reset,'repeat reset is idempotent');
   assert.throws(()=>direct(c.receipt),/day|expired|closed|deleted/i,'a backdated direct submit has no durable replay authority');
   const op=uuid(),result=replay(c.receipt,op);const ticket=assertReceipt(result,c.client);
   assert.equal(new Date(ticket.opened_at).toISOString(),occurredAt);assert.equal(new Date(ticket.closed_at).toISOString(),occurredAt);
   assert.equal(ticket.source_booking_id,c.booking);
   assert.equal(row('pos_portable_shared_drafts',c.draft.id).state,'completed');assert.equal(row('pos_portable_shared_drafts',c.draft.id).receipt_id,result.ticketId);
   assert.equal(row('customer_visits',c.visit).status,'completed');assert.equal(row('customer_visits',c.visit).ticket_id,result.ticketId);
   assert.equal(row('bookings',c.booking).pos_ticket_id,result.ticketId);assert.equal(row('bookings',c.booking).day_reset_at,null);
   assert.equal(row('service_relay_tickets',c.visit,'visit_id').status,'completed');assert.equal(row('service_relay_tickets',c.visit,'visit_id').pos_ticket_id,result.ticketId);
   const money=financial(),stored=f.json(`select to_jsonb(o) from pos_portable_operations o where key_id=${q(device.key)} and operation_id=${q(op)}`);
   assert.deepEqual(replay(c.receipt,op),result);assert.deepEqual(financial(),money,'exact replay never duplicates financial/ledger evidence');
   assert.equal(stored.payload_hash,f.sql(`select md5('receipt:'||${q(occurredAt)}::timestamptz::text||':'||${q(JSON.stringify(c.receipt))}::jsonb::text)`));
   assert.throws(()=>replay({...c.receipt,tipAmount:6},op),/identity mismatch/i);assert.deepEqual(financial(),money);
   assert.equal(count('pos_portable_shared_replay_context'),0,'transaction-only authority is removed after success');
  });
  await check('wrong revisions, salon, capability and enrollment cannot exploit reset-only revival',()=>{
   const c=linkedDraft();age(c.draft,c);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});const before=financial();
   assert.throws(()=>replay({...c.receipt,sharedDraftRevision:c.draft.revision+10}),/changed|revision/i);
   assert.throws(()=>replay({...c.receipt,sourceBookingUpdatedAt:'2000-01-01T00:00:00Z'}),/version|changed/i);
   assert.throws(()=>replay(c.receipt,uuid(),device,'-infinity'),/operation time/i);
   assert.throws(()=>replay(c.receipt,uuid(),device,'infinity'),/operation time/i);
   assert.throws(()=>replay(c.receipt,uuid(),device,new Date(Date.now()+10*60000).toISOString()),/operation time/i);
   assert.throws(()=>replay(c.receipt,uuid(),foreign),/not found|salon|authorized/i);
   assert.throws(()=>replay(c.receipt,uuid(),{...device,signature:foreign.signature}),/authorized|access/i);
   f.sql(`update pos_portable_access_keys set capabilities=array_remove(capabilities,'portable.pos.use') where id=${q(device.key)}`);
   assert.throws(()=>replay(c.receipt),/authorized|access/i);f.sql(`update pos_portable_access_keys set capabilities=array_append(capabilities,'portable.pos.use') where id=${q(device.key)}`);
   f.sql(`update pos_portable_access_keys set capabilities=array_remove(capabilities,'portable.book.view') where id=${q(device.key)}`);
   assert.throws(()=>replay(c.receipt),/booking access|authorized/i);f.sql(`update pos_portable_access_keys set capabilities=array_append(capabilities,'portable.book.view') where id=${q(device.key)}`);
   assert.deepEqual(financial(),before);assert.equal(row('pos_portable_shared_drafts',c.draft.id).state,'cancelled');assert.equal(count('pos_portable_shared_replay_context'),0);
   const other=f.rpc(null,'enroll_pos_portable_device',{p_access_id:device.access,p_passcode:'0123',p_device:uuid(),p_secret:crypto.randomBytes(32).toString('hex'),p_label:'Unauthorized second device',p_user_agent:'Synthetic'});
   assert.match(other.error,/registered/i);assert.equal(f.rpc(null,'get_portable_device_admission',{p_key:device.key,p_signature:device.signature}).generation,device.generation);
   const revoked=enrolled(salon,'Synthetic retired device'),d=save(uuid(),recovery(customer()),0,{},revoked);age(d);manage('signout',revoked.key);
   assert.throws(()=>replay(receipt(d),uuid(),revoked),/authorized|access/i,'old enrollment signature cannot replay after owner signout');
   const fresh=f.rpc(null,'enroll_pos_portable_device',{p_access_id:revoked.access,p_passcode:'0123',p_device:revoked.device,p_secret:revoked.secret,p_label:'Synthetic re-enrolled device',p_user_agent:'Synthetic'});f.rememberToken(fresh.signature);
   assert.notEqual(fresh.enrollment_generation,revoked.generation);assert.notEqual(fresh.signature,revoked.signature);
   assert.throws(()=>replay(receipt(d),uuid(),revoked),/authorized|access/i,'re-enrollment cannot revive the retired generation');
   assert.deepEqual(financial(),before);
  });
  await check('an ordinary manual cancellation is never revived by durable replay',()=>{
   const d=save(uuid(),recovery(customer()));rpc('cancel_pos_portable_shared_draft',{p_id:d.id,p_expected_revision:d.revision});age(d);const cancelled=row('pos_portable_shared_drafts',d.id);assert.equal(cancelled.day_reset_at,null);
   f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});const before=financial();assert.throws(()=>replay(receipt(d)),/deleted|closed|cancelled|expired|previous day/i);
   assert.deepEqual(row('pos_portable_shared_drafts',d.id),cancelled);assert.deepEqual(financial(),before);assert.equal(count('pos_portable_shared_replay_context'),0);
  });
  await check('a later booking source correction after reset cannot be overwritten by an older captured receipt',()=>{
   for(const shared of [true,false]){
    const c=linkedDraft(shared);age(c.draft,c);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
    const edited=f.http(3000,`/bookings?id=eq.${c.booking}`,'PATCH',{public_notes:'Synthetic owner correction after reset'},owner.token);
    assert.ok(edited.status>=200&&edited.status<300);assert.equal(row('bookings',c.booking).public_notes,null,'installed RLS still fences direct Owner table edits');
    // A trusted repair/synchronization can update source data after maintenance.
    // Keep every trigger enabled and prove that replay preserves that newer row.
    f.sql(`update bookings set public_notes='Synthetic trusted source correction after reset' where id=${q(c.booking)}`);
    const booking=row('bookings',c.booking),money=financial();assert.equal(booking.public_notes,'Synthetic trusted source correction after reset');
    assert.throws(()=>replay(c.receipt),/changed|review|version|reset/i,'shared='+shared+' must preserve the newer source correction');
    assert.deepEqual(row('bookings',c.booking),booking);assert.deepEqual(financial(),money);assert.equal(count('pos_portable_shared_replay_context'),0);
   }
  });
  await check('pending quick-add customer is created exactly once by the original atomic shared receipt wrapper',()=>{
   const newCustomer={name:'Synthetic single quick-add',phone:'3125550179',email:'single-quick-add@example.invalid'};
   const payload=recovery(null,{newCustomer,customerName:newCustomer.name,customerLookup:newCustomer.phone});payload.customer={id:null,...newCustomer};
   const d=save(uuid(),payload);age(d);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
   const existing=customer(),customers=count('customers'),money=financial(),r=receipt(d,{newCustomer});
   assert.throws(()=>replay({...r,customerId:existing}),/changed|customer/i,'newCustomer plus an existing customerId must roll back');
   assert.equal(count('customers'),customers,'failed quick-add receipt creates no customer');assert.deepEqual(financial(),money);
   assert.throws(()=>replay({...r,lines:r.lines.map(line=>({...line,total:0}))}),/positive|greater than|amount/i,'receipt failure after quick-add creation must roll the customer back');
   assert.equal(count('customers'),customers);assert.deepEqual(financial(),money);assert.equal(row('pos_portable_shared_drafts',d.id).state,'cancelled');assert.equal(count('pos_portable_shared_replay_context'),0);
   const op=uuid(),result=replay(r,op),canonical=row('pos_tickets',result.ticketId).customer_id;assertReceipt(result,canonical);
   assert.equal(count('customers'),customers+1,'exactly one atomic quick-add');
   assert.equal(count('customers',`email=${q(newCustomer.email)}`),1);const before=financial();assert.deepEqual(replay(r,op),result);assert.deepEqual(financial(),before);assert.equal(count('customers'),customers+1);
   const completed=row('pos_portable_shared_drafts',d.id);assert.equal(completed.payload.draft.customerId,canonical);assert.equal(completed.payload.draft.newCustomer,undefined);
  });
  await check('the ordinary unshared durable receipt path and its business-date/idempotency contract remain intact',()=>{
   const client=customer(),legacy=receipt({id:uuid(),revision:1,payload:{draft:{customerId:client}}});delete legacy.sharedDraftId;delete legacy.sharedDraftRevision;
   const olderDate=f.sql(`select (${q(currentDate)}::date-45)::text`),olderOccurred=olderDate+'T18:00:00.000Z';
   const op=uuid(),result=replay(legacy,op,device,olderOccurred);assertReceipt(result,client,olderDate);const before=financial();assert.deepEqual(replay(legacy,op,device,olderOccurred),result);assert.deepEqual(financial(),before);assert.equal(count('pos_portable_shared_replay_context'),0);
   const args={p_key_id:device.key,p_session_signature:device.signature,p_operation_id:op,p_kind:'receipt',p_occurred_at:olderOccurred,p_payload:legacy};
   assert.deepEqual(f.rpc(worker,'replay_pos_portable_operation',args),result,'real service-role workstation proxy can recover the same authorized operation');
   assert.throws(()=>f.rpc(worker,'replay_pos_portable_operation',{...args,p_session_signature:'wrong',p_operation_id:uuid()}),/authorized|access/i);assert.deepEqual(financial(),before);
  });
  await check('the actual service-role receipt proxy retains Portable signature and capability checks',()=>{
   const client=customer(),r=receipt({id:uuid(),revision:1,payload:{draft:{customerId:client}}});delete r.sharedDraftId;delete r.sharedDraftRevision;
   const args={p_key_id:device.key,p_session_signature:device.signature,p_receipt:r,p_work_date:currentDate},before=financial();
   assert.throws(()=>f.rpc(worker,'submit_pos_portable_receipt',{...args,p_session_signature:'wrong'}),/authorized|access/i);assert.deepEqual(financial(),before);
   assertReceipt(f.rpc(worker,'submit_pos_portable_receipt',args),client,currentDate);
  });
  await check('legacy unshared durable receipt with real booking, arrival and relay survives their day reset',()=>{
   const c=linkedDraft(false);age(c.draft,c);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
   assert.equal(row('bookings',c.booking).status,'cancelled');assert.ok(row('bookings',c.booking).day_reset_at);
   assert.equal(row('customer_visits',c.visit).status,'cancelled');assert.ok(row('customer_visits',c.visit).day_reset_at);
   assert.equal(row('service_relay_tickets',c.visit,'visit_id').status,'cancelled');
   const before=financial();assert.throws(()=>direct(c.receipt),/previous day|not ready|changed|cancelled/i);assert.deepEqual(financial(),before);
   assert.throws(()=>replay(c.receipt,uuid(),foreign),/not found|salon|authorized/i);assert.deepEqual(financial(),before);
   const op=uuid(),result=replay(c.receipt,op);assertReceipt(result,c.client);assert.equal(row('pos_tickets',result.ticketId).source_booking_id,c.booking);
   assert.equal(row('customer_visits',c.visit).status,'completed');assert.equal(row('customer_visits',c.visit).ticket_id,result.ticketId);
   assert.equal(row('bookings',c.booking).pos_ticket_id,result.ticketId);assert.equal(row('bookings',c.booking).day_reset_at,null);
   assert.equal(row('service_relay_tickets',c.visit,'visit_id').status,'completed');assert.equal(row('service_relay_tickets',c.visit,'visit_id').pos_ticket_id,result.ticketId);
   const after=financial();assert.deepEqual(replay(c.receipt,op),result);assert.deepEqual(financial(),after,'legacy linked replay must not duplicate receipt/payment/earnings/ledgers');
  });
  await check('a shared captured receipt older than 30 days retains the installed durable recovery contract',()=>{
   const olderDate=f.sql(`select (${q(currentDate)}::date-45)::text`),olderOccurred=olderDate+'T18:00:00.000Z';
   const c=linkedDraft();age(c.draft,c,olderDate);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
   const op=uuid(),result=replay(c.receipt,op,device,olderOccurred);const ticket=assertReceipt(result,c.client,olderDate);
   assert.equal(new Date(ticket.closed_at).toISOString(),olderOccurred);assert.equal(ticket.source_booking_id,c.booking);
   assert.equal(row('pos_portable_shared_drafts',c.draft.id).state,'completed');assert.equal(row('customer_visits',c.visit).ticket_id,result.ticketId);assert.equal(row('service_relay_tickets',c.visit,'visit_id').pos_ticket_id,result.ticketId);
   const before=financial();assert.deepEqual(replay(c.receipt,op,device,olderOccurred),result);assert.deepEqual(financial(),before);
  });
  await check('private reset evidence omits customer content and follows source erasure',()=>{
   const c=linkedDraft(false);age(c.draft,c);f.rpc(worker,'reset_unsubmitted_business_days',{p_limit:200});
   const all=f.json("select coalesce(jsonb_agg(before_data),'[]'::jsonb) from pos_portable_day_reset_evidence");
   assert.ok(all.length>0);for(const data of all)for(const field of ['name','phone','email','public_notes','internal_notes','origin_metadata','payload'])
    assert.equal(Object.hasOwn(data,field),false,'private replay evidence must not duplicate '+field);
   const source=`entity_id in (${q(c.booking)},${q(c.visit)})`;assert.ok(count('pos_portable_day_reset_evidence',source)>0);
   f.sql(`delete from customer_visits where id=${q(c.visit)};delete from bookings where id=${q(c.booking)};`);
   assert.equal(count('pos_portable_day_reset_evidence',source),0,'erasing synthetic sources removes their private recovery evidence');
  });
  await check('the actual Gift entry rejects stale Saved atomically and preserves one completed issuance retry',()=>{
   f.sql(`insert into gift_card_settings(salon_id,installed) values(${q(salon)},true) on conflict(salon_id) do update set installed=true`);
   const giftCounts=()=>Object.fromEntries(['gift_cards','gift_card_ledger','gift_card_counter_sales','pos_tickets','pos_payments'].map(table=>[table,count(table)]));
   const giftDraft=()=>{const payload=recovery(customer());payload.lines=[];return save(uuid(),payload);};
   const session=d=>{
    const id=uuid(),r={sharedDraftId:d.id,sharedDraftRevision:d.revision,customerId:d.payload.draft.customerId,lines:[],discountType:'fixed_amount',discountValue:0,tipAmount:0};
    f.sql(`insert into gift_card_sessions(id,salon_id,draft_token,customer_id,receipt,total,purchase,revision,status,expires_at) values(${q(id)},${q(salon)},${q('owner:'+uuid())},${q(d.payload.draft.customerId)},${q(JSON.stringify(r))}::jsonb,0,1000,1,'open',now()+interval '10 minutes')`);return id;
   };
   const collect=id=>f.rpc(null,'gift_card_pos',{p_salon:salon,p_op:'collect',p_args:{sessionId:id,revision:1,paymentMethod:'cash'},p_key:device.key,p_signature:device.signature});
   const stale=giftDraft(),staleSession=session(stale);age(stale);const before=giftCounts(),oldSession=row('gift_card_sessions',staleSession);
   assert.throws(()=>collect(staleSession),/previous day|day|expired/i);assert.deepEqual(giftCounts(),before);assert.deepEqual(row('gift_card_sessions',staleSession),oldSession);assert.equal(row('pos_portable_shared_drafts',stale.id).state,'saved');
   const fresh=giftDraft(),freshSession=session(fresh),result=collect(freshSession);assert.ok(result.ticketId);assert.equal(row('pos_portable_shared_drafts',fresh.id).state,'completed');assert.equal(row('pos_portable_shared_drafts',fresh.id).receipt_id,result.ticketId);
   const after=giftCounts();assert.equal(after.gift_cards,before.gift_cards+1);assert.equal(after.gift_card_ledger,before.gift_card_ledger+1);assert.equal(after.gift_card_counter_sales,before.gift_card_counter_sales+1);
   const sale=f.json(`select to_jsonb(s) from gift_card_counter_sales s where session_id=${q(freshSession)}`);
   assert.equal(sale.service_ticket_id,result.ticketId);assert.equal(sale.amount_cents,1000);assert.equal(sale.payment_method,'cash');assert.equal(sale.payment_evidence,'record_only');assert.equal(sale.status,'completed');
   assert.equal(Number(f.sql(`select sum(delta) from gift_card_ledger where card_id=${q(sale.card_id)}`)),1000,'one issuance credits exactly $10');
   assert.equal(count('pos_payments',`ticket_id=${q(result.ticketId)}`),0,'installed pure Gift money stays in the counter sale, outside service-only POS payments');
   age(fresh);assert.equal(collect(freshSession).ticketId,result.ticketId);assert.deepEqual(giftCounts(),after,'completed Gift retry never issues or pays twice after midnight');
  });
  assert.equal(count('pos_portable_day_reset_context'),0,'worker authority must end with its transaction');
  evidence.passed=!evidence.failedCases?.length;evidence.migrations=f.evidence.migrationHashes;evidence.financialRows=financial();evidence.realAuthPostgREST=true;evidence.privateContextEmpty=count('pos_portable_shared_replay_context')===0&&count('pos_portable_day_reset_context')===0;
 }catch(error){evidence.error=fixture?fixture.redact(error.message):error.message;throw error;}
 finally{if(fixture){fixture.save('portable-shared-day-reset-acceptance.json',evidence);fixture.close();}}
});
