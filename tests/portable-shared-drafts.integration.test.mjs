import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),otherSalon=id(2),key=id(3),otherKey=id(4),foreignKey=id(5),customer=id(6),customer2=id(7),customer3=id(8),posOnlyKey=id(9);
const sql=await readFile(new URL('../supabase/migrations/20261210011000_portable_shared_drafts_waiting.sql',import.meta.url),'utf8');
const visitBaseline=await readFile(new URL('../supabase/migrations/202608150004_customer_visits_waiting_list.sql',import.meta.url),'utf8');
const visitServices=await readFile(new URL('../supabase/migrations/202608150008_customer_visit_requested_services.sql',import.meta.url),'utf8');
const visitIdentity=await readFile(new URL('../supabase/migrations/202608150007_canonical_waiting_queue_identity.sql',import.meta.url),'utf8');
const bookingReceipt=await readFile(new URL('../supabase/migrations/202609240006_portable_booking_ticket.sql',import.meta.url),'utf8');
function actualFunction(source,name){const start=source.indexOf(`create or replace function public.${name}(`);assert.ok(start>=0);const end=source.indexOf('\n$$;',start);assert.ok(end>start);return source.slice(start,end+4);}
const fixture=`
 create role anon;create role authenticated;
 create table locations(id uuid primary key);insert into locations values('${salon}'),('${otherSalon}');
 create table pos_portable_access_keys(id uuid primary key,salon_id uuid);insert into pos_portable_access_keys values('${key}','${salon}'),('${otherKey}','${salon}'),('${foreignKey}','${otherSalon}'),('${posOnlyKey}','${salon}');
 create function pos_portable_access_salon_id(k uuid,s text) returns uuid language sql stable as $$select salon_id from pos_portable_access_keys where id=k and s='valid'$$;
 create function pos_portable_access_has_capability(uuid,text,text) returns boolean language sql stable as $$select $2='valid' and ($3='portable.pos.use' or ($3='portable.book.view' and $1<>'${posOnlyKey}'::uuid))$$;
 create function get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'::text$$;
 create function get_salon_business_date(uuid) returns date language sql stable as $$select coalesce(nullif(current_setting('fixture.day',true),'')::date,(now() at time zone 'America/Chicago')::date)$$;
 create table customers(id uuid primary key,location_id uuid,name text,phone text,status text default 'active');
 insert into customers values('${customer}','${salon}','Mai','5551234567','active'),('${customer2}','${salon}','Lan',null,'active'),('${customer3}','${salon}','Kim',null,'active');
 create function create_pos_portable_customer(k uuid,s text,n text,p text default null,e text default null) returns jsonb language plpgsql as $$declare c uuid:=gen_random_uuid();begin
  if pos_portable_access_salon_id(k,s) is null then raise exception 'Not authorized';end if;
  if nullif(trim(n),'') is null then raise exception 'Customer name is required';end if;
  insert into customers values(c,pos_portable_access_salon_id(k,s),n,p,'active');return jsonb_build_object('id',c,'name',n,'phone',p,'email',e);end$$;
 create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,staff_id uuid,status text,confirmation_status text,pos_ticket_id uuid,start_at timestamptz,updated_at timestamptz default now());
 create table customer_visits(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,appointment_id uuid,ticket_id uuid,status text,source text default 'customer_screen',checked_in_at timestamptz default now(),completed_at timestamptz,cancelled_at timestamptz,cancelled_reason text,origin_metadata jsonb default '{}');
 create table pos_tickets(id uuid primary key,salon_id uuid,customer_id uuid,source_booking_id uuid,status text,ticket_number text);
 create table pos_ticket_items(pos_ticket_id uuid,salon_id uuid,source_booking_id uuid,source_kind text,source_booking_line_id uuid,service_id uuid);
 create table booking_status_events(actor_source text,booking_id uuid,event_type text,metadata jsonb,new_status text,old_status text,salon_id uuid);
 create table staff(id uuid primary key,salon_id uuid,display_name text);
 create table services(id uuid primary key,salon_id uuid,base_price numeric,category text,duration_minutes integer,is_active boolean default true);
 create table booking_lines(id uuid primary key,booking_id uuid,salon_id uuid,service_id uuid,service_name_snapshot text,display_order integer,line_status text,line_type text default 'service');
 create table customer_visit_services(visit_id uuid,service_id uuid,sort_order integer,unique(visit_id,service_id));
 create table service_relay_tickets(visit_id uuid primary key,salon_id uuid,status text,revision integer default 1,pos_ticket_id uuid);
 create table service_relay_offers(id uuid primary key,visit_id uuid,status text);
 create table service_relay_lines(id uuid primary key,offer_id uuid);
 create function customer_visit_requested_services_json(uuid) returns jsonb language sql stable as $$select '[]'::jsonb$$;
 create function normalize_customer_claim_phone(text) returns text language sql immutable as $$select nullif(regexp_replace(coalesce($1,''),'[^0-9]','','g'),'')$$;
 create function customer_visit_normalize_booking_status(text) returns text language sql immutable as $$select case when $1='scheduled' then 'confirmed' else $1 end$$;
 create function sync_customer_visit_booking_checked_in(uuid) returns void language plpgsql as $$begin return;end$$;
 create function submit_pos_portable_receipt(p_key_id uuid,p_session_signature text,p_receipt jsonb,p_work_date date default current_date) returns jsonb language plpgsql security definer set search_path=public as $$
 declare t uuid:=gen_random_uuid();s uuid:=pos_portable_access_salon_id(p_key_id,p_session_signature);
 begin
  if s is null then raise exception 'Not authorized';end if;
  insert into pos_tickets values(t,s,nullif(p_receipt->>'customerId','')::uuid,nullif(p_receipt->>'sourceBookingId','')::uuid,'closed','R-'||t);
  if p_receipt->>'fail'='true' then raise exception 'Fixture receipt failure';end if;
  update customer_visits set status='completed',ticket_id=t where id=nullif(p_receipt->>'customerVisitId','')::uuid and salon_id=s;
  update bookings set status='completed',pos_ticket_id=t where id=nullif(p_receipt->>'sourceBookingId','')::uuid and salon_id=s;
  return jsonb_build_object('ok',true,'ticketId',t,'ticketNumber','R-'||t,'salonId',s);
 end$$;
`;

test('Universal portable drafts: incomplete work, identity claims, revisions, due bookings and atomic receipt completion',async()=>{
 const db=new PGlite();
 try{
  await db.exec(fixture);
  await db.exec(actualFunction(visitBaseline,'find_customer_visit_arrival_appointment'));
  await db.exec(actualFunction(visitBaseline,'sync_customer_visit_booking_checked_in'));
  await db.exec(actualFunction(visitServices,'create_or_reuse_customer_visit'));
  await db.exec(actualFunction(visitIdentity,'complete_customer_visit_for_ticket_core'));
  await db.exec(bookingReceipt);
  await db.exec(sql);
  const rpc=async(name,args)=> (await db.query(`select ${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) value`,args)).rows[0].value;
  const save=(draft,revision,payload,state='saved',visit=null,booking=null,k=key)=>rpc('save_pos_portable_shared_draft',[k,'valid',draft,revision,JSON.stringify(payload),'Draft',state,visit,booking]);
  const payload=(patch={},c=null)=>({draft:{customerId:c,...patch},lines:[],customer:c?{id:c,name:'Untrusted display name'}:null});
  const waiting=()=>rpc('get_pos_portable_waiting_queue_v2',[key,'valid']);
  const list=()=>rpc('get_pos_portable_shared_drafts',[otherKey,'valid']);

  await assert.rejects(()=>rpc('get_pos_portable_shared_drafts',[key,'wrong']),/Not authorized/);
  const a=await save(id(10),0,payload({amountInput:'45'}),'active');
  assert.equal(a.revision,1);assert.equal(a.state,'active');assert.equal(a.payload.draft.amountInput,'45');
  assert.equal((await list()).length,1,'active checkpoints recoverable from another machine');
  const same=await save(id(10),0,payload({amountInput:'45'}),'active');assert.equal(same.revision,1,'create network retry does not duplicate or increment');
  const changed=await save(id(10),1,payload({amountInput:'55'}));assert.equal(changed.revision,2);
  await assert.rejects(()=>save(id(10),1,payload({amountInput:'60'})),/Ticket changed/);
  await assert.rejects(()=>save(id(10),2,payload(), 'saved',null,null,foreignKey),/Ticket not found/);

  const incompleteLine={id:id(14),staff_id:'',staff_name:null,service_id:null,service_label:'Custom amount',amount:0,amount_input:'',amount_parts:[],sort_order:0};
  const incompletePayload={...payload({amountInput:'',customerName:'',customerLookup:'',note:''}),lines:[incompleteLine]};
  const incompleteDraft=await save(id(15),0,incompletePayload);
  assert.equal(incompleteDraft.payload.lines[0].amount,0,'incomplete no-customer/no-staff zero-value work remains valid');
  const badRecoveries=[
   {draft:{}}, {...payload(),lines:{}}, {...payload(),lines:[null]},
   {...incompletePayload,lines:[{...incompleteLine,id:{bad:true}}]},
   {...incompletePayload,lines:[{...incompleteLine,service_label:{bad:true}}]},
   {...incompletePayload,lines:[{...incompleteLine,staff_name:['Bad']}]},
   {...incompletePayload,lines:[{...incompleteLine,staff_id:'not-a-uuid'}]},
   {...incompletePayload,lines:[{...incompleteLine,service_id:{id:id(5)}}]},
   {...incompletePayload,lines:[{...incompleteLine,amount:'NaN'}]},
   {...incompletePayload,lines:[{...incompleteLine,amount:-1}]},
   {...incompletePayload,lines:[{...incompleteLine,amount:1e12}]},
   {...incompletePayload,lines:[{...incompleteLine,amount_input:123}]},
   {...incompletePayload,lines:[{...incompleteLine,amount_parts:[{bad:true}]}]},
   {...incompletePayload,lines:[{...incompleteLine,amount_parts:[-1]}]},
   {...incompletePayload,lines:[{...incompleteLine,amount_parts:[1e12]}]},
   {...incompletePayload,lines:Array.from({length:201},()=>incompleteLine)},
   {...incompletePayload,draft:{customerName:{bad:true}}},
   {...incompletePayload,customer:{id:null,name:'Pending',phone:{bad:true}}},
  ];
  const beforeBad=(await db.query('select count(*) n from pos_portable_shared_drafts')).rows[0].n;
  for(let index=0;index<badRecoveries.length;index++) await assert.rejects(()=>save(id(1000+index),0,badRecoveries[index]),/Invalid saved ticket/,'SQL RPC must reject malformed recovery '+index);
  const hugeNumeric=JSON.stringify(incompletePayload).replace('"amount":0','"amount":1e1000');
  await assert.rejects(()=>rpc('save_pos_portable_shared_draft',[key,'valid',id(1099),0,hugeNumeric,'Invalid huge value','saved',null,null]),/Invalid saved ticket/,'PostgreSQL-valid numeric cannot overflow UI JavaScript');
  assert.equal((await db.query('select count(*) n from pos_portable_shared_drafts')).rows[0].n,beforeBad,'malformed direct RPCs never enter salon-wide list');

  const visit=id(20),due=id(21),future=id(22),pending=id(23),past=id(24),cancelled=id(25),noshow=id(26),arrivedBooking=id(27),arrivedVisit=id(28),relayVisit=id(29),relayOffer=id(30);
  await db.exec(`
   insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at)
   select x.id::uuid,'${salon}','${customer}',x.status,x.confirmation,
    case x.kind when 'future' then now()+interval '1 hour' when 'past' then ((get_salon_business_date('${salon}')::timestamp at time zone 'America/Chicago')-interval '1 hour')
     else (get_salon_business_date('${salon}')::timestamp at time zone 'America/Chicago')+((now()-(get_salon_business_date('${salon}')::timestamp at time zone 'America/Chicago'))/2) end
    from(values('${due}','confirmed','confirmed','due'),('${future}','confirmed','confirmed','future'),('${pending}','pending','requested','due'),('${past}','confirmed','confirmed','past'),('${cancelled}','cancelled','cancelled','due'),('${noshow}','no_show','cancelled','due'),('${arrivedBooking}','confirmed','confirmed','due'))x(id,status,confirmation,kind);
   update bookings set customer_id='${customer2}' where id='${arrivedBooking}';
   insert into customer_visits(id,salon_id,customer_id,status) values('${visit}','${salon}','${customer}','waiting'),('${relayVisit}','${salon}','${customer2}','waiting');
   insert into customer_visits(id,salon_id,customer_id,status,appointment_id) values('${arrivedVisit}','${salon}','${customer2}','waiting','${arrivedBooking}');
   insert into service_relay_tickets values('${relayVisit}','${salon}','waiting',1,null);
   insert into service_relay_offers values('${relayOffer}','${relayVisit}','offered');
  `);
  let rows=await waiting();
  const posOnlyQueue=await rpc('get_pos_portable_waiting_queue_v2',[posOnlyKey,'valid']);
  assert.ok(posOnlyQueue.every(row=>row.queueKind==='visit'),'POS-only capability cannot expose unarrived booking metadata');
  assert.ok(posOnlyQueue.some(row=>row.id===visit),'actual check-ins retain POS-only access');
  assert.equal(rows.filter(x=>x.appointmentId===arrivedBooking).length,1,'arrival and due appointment deduplicated');
  assert.ok(rows.some(x=>x.id===due&&x.queueKind==='booking'&&x.visitId===null&&x.appointmentUpdatedAt));
  assert.ok(rows.some(x=>x.id===relayVisit),'identity-only legacy relay remains Waiting');
  assert.ok(rows.every(x=>![future,pending,past,cancelled,noshow].includes(x.id)));
  assert.equal((await db.query('select count(*) n from customer_visits where appointment_id=$1',[due])).rows[0].n,0,'due projection never fabricates check-in');
  await db.exec(`insert into service_relay_lines values('${id(31)}','${relayOffer}')`);
  assert.ok(!(await waiting()).some(x=>x.id===relayVisit),'priced legacy held work leaves Waiting');

  const attached=await save(id(40),0,payload({customerVisitId:visit},customer),'active',visit);
  assert.equal(attached.payload.customer.name,'Mai','server uses canonical customer identity');
  assert.ok(!(await waiting()).some(x=>x.id===visit),'active attachment disappears salon-wide before Save/Submit');
  await assert.rejects(()=>rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify({customerId:customer,customerVisitId:visit}),null]),/shared ticket/,'old client cannot bypass a globally claimed arrival');
  await assert.rejects(()=>save(id(41),0,payload({customerVisitId:visit},customer),'active',visit),/another ticket/);
  await assert.rejects(()=>save(id(42),0,payload({customerVisitId:visit},customer2),'active',visit),/do not match/);
  const originalBookingVersion=(await db.query('select updated_at from bookings where id=$1',[due])).rows[0].updated_at;
  const dueDraft=await save(id(43),0,payload({sourceBookingId:due,sourceBookingUpdatedAt:originalBookingVersion},customer),'saved',null,due);
  assert.equal(dueDraft.visitId,null);assert.equal(dueDraft.bookingId,due);
  assert.equal(dueDraft.booking.id,due);assert.equal(dueDraft.booking.customerId,customer);assert.equal(dueDraft.booking.receiptId,null);
  await db.query("update bookings set updated_at=updated_at+interval '1 minute',start_at=start_at+interval '5 minutes' where id=$1",[due]);
  const currentBooking=(await list()).find(row=>row.id===dueDraft.id);
  assert.ok(Date.parse(currentBooking.booking.updatedAt)>Date.parse(dueDraft.booking.updatedAt),'saved draft fresh read carries latest booking version');
  assert.ok(Date.parse(currentBooking.booking.startAt)>Date.parse(dueDraft.booking.startAt));
  assert.equal(new Date(currentBooking.payload.draft.sourceBookingUpdatedAt).getTime(),new Date(originalBookingVersion).getTime(),'fresh booking envelope never silently rewrites the saved recovery/services');
  assert.equal(currentBooking.revision,dueDraft.revision,'read-only metadata enrichment does not mutate draft revision');
  assert.ok(!(await rpc('get_pos_portable_shared_drafts',[posOnlyKey,'valid'])).some(row=>row.id===dueDraft.id),'POS-only saved list hides due-only booking drafts');
  await assert.rejects(()=>save(id(43),dueDraft.revision,payload({sourceBookingId:due},customer),'saved',null,due,posOnlyKey),/Booking access/);
  await assert.rejects(()=>rpc('cancel_pos_portable_shared_draft',[posOnlyKey,'valid',dueDraft.id,dueDraft.revision]),/Booking access/);
  await assert.rejects(()=>rpc('submit_pos_portable_receipt',[posOnlyKey,'valid',JSON.stringify({sharedDraftId:dueDraft.id,sharedDraftRevision:dueDraft.revision,customerId:customer,sourceBookingId:due}),null]),/Booking access/);
  assert.ok(!(await waiting()).some(x=>x.id===due));
  await rpc('cancel_pos_portable_shared_draft',[key,'valid',id(43),dueDraft.revision]);
  assert.ok(!(await waiting()).some(x=>x.id===due),'deleted ticket attachment never reappears');
  await assert.rejects(()=>save(id(44),0,payload({sourceBookingId:due},customer),'active',null,due),/another ticket/);
  await assert.rejects(()=>save(id(45),0,payload({sourceBookingId:future,sourceBookingUpdatedAt:'2000-01-01T00:00:00Z'},customer),'active',null,future),/appointment changed/);

  await assert.rejects(()=>save(id(46),0,payload({},customer2)),/correct customer arrival/,'ambiguous actual arrival cannot be guessed');
  const switched=await save(id(40),attached.revision,payload({},customer3));
  assert.equal(switched.payload.customer.name,'Kim');assert.ok(!(await waiting()).some(x=>x.id===visit),'customer replacement retains historical claim');
  const receipt={sharedDraftId:id(40),sharedDraftRevision:switched.revision,customerId:customer3,requestId:id(40)};
  await assert.rejects(()=>rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify({...receipt,fail:true}),null]),/Fixture receipt failure/);
  assert.equal((await db.query('select state from pos_portable_shared_drafts where id=$1',[id(40)])).rows[0].state,'saved','failed receipt leaves draft open');
  const sale=await rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify(receipt),null]);
  const retry=await rpc('submit_pos_portable_receipt',[otherKey,'valid',JSON.stringify(receipt),null]);
  assert.equal(retry.ticketId,sale.ticketId,'cross-machine retry returns one receipt');
  assert.equal((await db.query('select count(*) n from pos_tickets')).rows[0].n,1);
  await assert.rejects(()=>save(id(40),switched.revision,payload({},customer3)),/already closed/);
  await assert.rejects(()=>rpc('submit_pos_portable_receipt',[otherKey,'valid',JSON.stringify({...receipt,customerId:customer}),null]),/already been submitted/);

  // Legacy held completion bypasses ordinary receipt RPC, but its linked receipt
  // still closes the generic draft in the same authoritative transaction.
  const held=await save(id(50),0,payload({customerVisitId:arrivedVisit,heldTicket:{visitId:arrivedVisit,revision:1}},customer2),'saved',arrivedVisit);
  const heldReceipt=id(51);
  await db.exec(`insert into pos_tickets values('${heldReceipt}','${salon}','${customer2}',null,'closed','held');update customer_visits set ticket_id='${heldReceipt}',status='completed' where id='${arrivedVisit}'`);
  const completed=(await db.query('select state,receipt_id from pos_portable_shared_drafts where id=$1',[held.id])).rows[0];
  assert.equal(completed.state,'completed');assert.equal(completed.receipt_id,heldReceipt);

  // Confirmed customer replacement converts unpaid legacy work atomically,
  // preserving its line history and permanently claiming its former identity.
  const convert=await save(id(60),0,payload({convertedHeldTicket:{visitId:relayVisit,revision:1}},customer));
  assert.equal(convert.visitId,null);
  assert.equal((await db.query('select status from service_relay_tickets where visit_id=$1',[relayVisit])).rows[0].status,'cancelled');
  assert.equal((await db.query('select count(*) n from service_relay_lines')).rows[0].n,1,'legacy line evidence preserved');
  assert.equal(convert.payload.draft.customerId,customer,'explicit legacy conversion allows confirmed replacement with another customer');
  assert.equal((await save(id(60),0,payload({convertedHeldTicket:{visitId:relayVisit,revision:1}},customer))).revision,1,'conversion expectedRevision=0 retry safe after legacy customer mismatch');
  await assert.rejects(()=>save(id(61),0,payload({convertedHeldTicket:{visitId:relayVisit,revision:1}},customer)),/changed|another draft/);

  await db.exec(`insert into customer_visits(id,salon_id,customer_id,status) values('${id(80)}','${salon}','${customer3}','waiting')`);
  const inferred=await save(id(81),0,payload({},customer3),'active');
  assert.equal(inferred.visitId,id(80),'normal customer search atomically claims its sole actual waiting arrival');
  assert.ok(!(await waiting()).some(x=>x.id===id(80)));
  await assert.rejects(()=>save(id(82),0,payload({},customer3),'active'),/another ticket/);

  const pendingCustomer={name:'New customer',phone:'5557654321',email:'new@example.test'};
  const pendingPayload={draft:{customerId:null,customerName:pendingCustomer.name,customerLookup:pendingCustomer.phone,newCustomer:pendingCustomer},lines:[],customer:{id:null,name:pendingCustomer.name,phone:pendingCustomer.phone}};
  const pendingDraft=await save(id(83),0,pendingPayload);
  assert.equal(pendingDraft.payload.customer.name,pendingCustomer.name,'pending customer display survives checkpoint without an account ID');
  const pendingReceipt={sharedDraftId:pendingDraft.id,sharedDraftRevision:pendingDraft.revision,newCustomer:pendingCustomer,requestId:pendingDraft.id};
  const customersBefore=(await db.query('select count(*) n from customers')).rows[0].n;
  await assert.rejects(()=>rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify({...pendingReceipt,fail:true}),null]),/Fixture receipt failure/);
  assert.equal((await db.query('select count(*) n from customers')).rows[0].n,customersBefore,'failed sale rolls back quick-add customer too');
  const pendingSale=await rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify(pendingReceipt),null]);
  const pendingRetry=await rpc('submit_pos_portable_receipt',[otherKey,'valid',JSON.stringify(pendingReceipt),null]);
  assert.equal(pendingRetry.ticketId,pendingSale.ticketId);
  assert.equal((await db.query('select count(*) n from customers')).rows[0].n,customersBefore+1,'cross-device retry creates new customer once');
  const pendingStored=(await db.query('select payload from pos_portable_shared_drafts where id=$1',[pendingDraft.id])).rows[0].payload;
  assert.ok(pendingStored.draft.customerId);assert.equal(pendingStored.draft.newCustomer,undefined,'completed recovery contains canonical identity');

  await db.exec(`insert into customers values('${id(90)}','${salon}','POS only customer',null,'active');
   insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at) values('${id(91)}','${salon}','${id(90)}','checked_in','confirmed',now());
   insert into customer_visits(id,salon_id,customer_id,appointment_id,status) values('${id(92)}','${salon}','${id(90)}','${id(91)}','waiting');`);
  const posOnlyDraft=await save(id(93),0,payload({customerVisitId:id(92),sourceBookingId:null},id(90)),'active',id(92),null,posOnlyKey);
  assert.equal(posOnlyDraft.bookingId,id(91),'actual visit keeps canonical appointment linkage for deduplication');
  assert.equal(posOnlyDraft.payload.draft.sourceBookingId,null,'canonicalizer does not force actual arrivals through booking capability path');
  assert.equal(posOnlyDraft.booking,undefined,'actual visit response has no fresh booking metadata when sourceBookingId is null');
  assert.equal((await rpc('get_pos_portable_shared_drafts',[posOnlyKey,'valid'])).find(row=>row.id===posOnlyDraft.id).booking,undefined,'POS-only Saved list does not leak fresh appointment metadata');
  const posOnlySale=await rpc('submit_pos_portable_receipt',[posOnlyKey,'valid',JSON.stringify({sharedDraftId:posOnlyDraft.id,sharedDraftRevision:posOnlyDraft.revision,customerId:id(90),customerVisitId:id(92)}),null]);
  assert.ok(posOnlySale.ticketId,'actual visit receipt retains original POS-only authority');

  // Exercise the real installed arrival matcher and real visit creator, not
  // fixture substitutes: deleting/reassigning a ticket must not strand future
  // explicit check-ins behind a permanently consumed active visit/appointment.
  await db.exec(`insert into customers values('${id(100)}','${salon}','Return customer',null,'active'),('${id(110)}','${salon}','Detached customer',null,'active'),('${id(111)}','${salon}','Replacement customer',null,'active'),('${id(130)}','${salon}','Older unresolved',null,'active');
   insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at) values('${id(101)}','${salon}','${id(100)}','confirmed','confirmed',now());
   insert into customer_visits(id,salon_id,customer_id,appointment_id,status) values('${id(102)}','${salon}','${id(100)}','${id(101)}','waiting');
   insert into customer_visits(id,salon_id,customer_id,status) values('${id(112)}','${salon}','${id(110)}','waiting');
   insert into customer_visits(id,salon_id,customer_id,status,checked_in_at) values('${id(131)}','${salon}','${id(130)}','waiting',now()-interval '2 days');`);
  assert.ok((await waiting()).some(x=>x.id===id(131)),'unresolved actual arrivals retain baseline visibility across days');
  const oldCheckpoint=await save(id(132),0,payload({},id(130)),'active');
  assert.equal(oldCheckpoint.visitId,id(131),'ordinary lookup also infers an unresolved arrival across days');
  const recheckDraft=await save(id(103),0,payload({customerVisitId:id(102)},id(100)),'saved',id(102));
  await rpc('cancel_pos_portable_shared_draft',[key,'valid',recheckDraft.id,recheckDraft.revision]);
  const oldArrival=(await db.query('select status,cancelled_reason from customer_visits where id=$1',[id(102)])).rows[0];
  assert.deepEqual(oldArrival,{status:'cancelled',cancelled_reason:'Cancelled POS draft'});
  assert.equal((await db.query('select status from bookings where id=$1',[id(101)])).rows[0].status,'confirmed','draft deletion never cancels or marks no-show on original booking');
  const matcher=(await db.query('select * from find_customer_visit_arrival_appointment($1,$2)',[salon,id(100)])).rows[0];
  assert.equal(matcher.match_count,0,'later arrival matcher does not relink a consumed booking');
  const recheck=(await db.query("select to_jsonb(create_or_reuse_customer_visit($1,$2,'customer_screen',null,'{}')) value",[salon,id(100)])).rows[0].value;
  assert.notEqual(recheck.id,id(102));assert.equal(recheck.appointment_id,null);assert.equal(recheck.status,'waiting');
  assert.ok((await waiting()).some(x=>x.id===recheck.id),'explicit recheck-in becomes a fresh actionable arrival');
  const reassigned=await save(id(113),0,payload({customerVisitId:id(112)},id(110)),'saved',id(112));
  await save(reassigned.id,reassigned.revision,payload({},id(111)));
  const detached=(await db.query('select status,cancelled_reason from customer_visits where id=$1',[id(112)])).rows[0];
  assert.deepEqual(detached,{status:'cancelled',cancelled_reason:'Detached from POS draft'});
  const afterDetach=(await db.query("select to_jsonb(create_or_reuse_customer_visit($1,$2,'customer_screen',null,'{}')) value",[salon,id(110)])).rows[0].value;
  assert.notEqual(afterDetach.id,id(112));assert.ok((await waiting()).some(x=>x.id===afterDetach.id));
  await db.query('select pos_portable_cancel_detached_visit($1,$2,null,$3)',[salon,id(92),'Must not touch receipt']);
  assert.equal((await db.query('select status from customer_visits where id=$1',[id(92)])).rows[0].status,'completed','receipt-linked completed arrivals stay unchanged');

  await db.exec(`insert into customers values('${id(140)}','${salon}','Original booking customer',null,'active'),('${id(141)}','${salon}','Reassigned booking customer',null,'active');
   insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at) values('${id(142)}','${salon}','${id(140)}','confirmed','confirmed',now());`);
  const movedBookingDraft=await save(id(143),0,payload({sourceBookingId:id(142)},id(140)),'saved',null,id(142));
  await db.exec(`update bookings set customer_id='${id(141)}',updated_at=now() where id='${id(142)}';
   insert into customer_visits(id,salon_id,customer_id,appointment_id,status) values('${id(144)}','${salon}','${id(141)}','${id(142)}','waiting');`);
  const movedFresh=(await list()).find(row=>row.id===movedBookingDraft.id);
  assert.equal(movedFresh.booking.customerId,id(141),'fresh envelope reports reassignment while saved recovery keeps old identity');
  assert.equal(movedFresh.payload.draft.customerId,id(140));
  await rpc('cancel_pos_portable_shared_draft',[key,'valid',movedBookingDraft.id,movedBookingDraft.revision]);
  assert.equal((await db.query('select status from customer_visits where id=$1',[id(144)])).rows[0].status,'waiting','removing old booking draft never cancels a different person’s reassigned arrival');
  assert.equal((await db.query('select customer_id,status from bookings where id=$1',[id(142)])).rows[0].customer_id,id(141));

  for(const [index,adoptAt] of ['save','submit'].entries()) {
   const arrivingCustomer=id(200+index*10),arrivingBooking=id(201+index*10),arrivingDraft=id(202+index*10);
   await db.exec(`insert into customers values('${arrivingCustomer}','${salon}','Late arrival ${adoptAt}',null,'active');
    insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at,updated_at)
    values('${arrivingBooking}','${salon}','${arrivingCustomer}','confirmed','confirmed',now()-interval '1 minute',now()-interval '1 minute');`);
   const bookingVersion=(await db.query('select updated_at from bookings where id=$1',[arrivingBooking])).rows[0].updated_at;
   const virtualPayload=payload({sourceBookingId:arrivingBooking,sourceBookingUpdatedAt:bookingVersion},arrivingCustomer);
   const virtual=await save(arrivingDraft,0,virtualPayload,'active',null,arrivingBooking);
   assert.equal(virtual.visitId,null,'opening due appointment creates no fake arrival');
   const arrivalMatch=(await db.query('select * from find_customer_visit_arrival_appointment($1,$2)',[salon,arrivingCustomer])).rows[0];
   assert.equal(arrivalMatch.appointment_id,arrivingBooking,'active same-customer booking draft still matches later real check-in');
   const actual=(await db.query("select to_jsonb(create_or_reuse_customer_visit($1,$2,'appointment',$3,'{}')) value",[salon,arrivingCustomer,arrivingBooking])).rows[0].value;
   assert.equal(actual.appointment_id,arrivingBooking);
   const arrivedBooking=(await db.query('select status,updated_at from bookings where id=$1',[arrivingBooking])).rows[0];
   assert.equal(arrivedBooking.status,'checked_in','REAL installed arrival sync changes booking lifecycle');
   assert.ok(new Date(arrivedBooking.updated_at).getTime()>new Date(bookingVersion).getTime(),'REAL arrival sync advances booking revision');
   assert.ok(!(await waiting()).some(row=>row.customerId===arrivingCustomer),'actual arrival stays hidden under existing booking attachment, no second Waiting ticket');
   await assert.rejects(()=>save(id(203+index*10),0,payload({},arrivingCustomer),'active'),/another ticket/,'ordinary customer lookup cannot claim the late arrival into a second draft');
   const staleReceipt={sharedDraftId:virtual.id,sharedDraftRevision:virtual.revision,customerId:arrivingCustomer,customerVisitId:null,sourceBookingId:arrivingBooking,sourceBookingUpdatedAt:bookingVersion,requestId:virtual.id};
   const receiptCount=(await db.query('select count(*) n from pos_tickets')).rows[0].n;
   await assert.rejects(()=>rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify(staleReceipt),null]),/appointment changed/,'normal arrival does not bypass strict installed booking revision review');
   assert.equal((await db.query('select visit_id from pos_portable_shared_drafts where id=$1',[virtual.id])).rows[0].visit_id,null,'failed stale checkout rolls back arrival adoption too');
   assert.equal((await db.query('select count(*) n from pos_tickets')).rows[0].n,receiptCount);
   const reviewed=(await list()).find(row=>row.id===virtual.id);
   let ready=virtual;
   if(adoptAt==='save') {
    ready=await save(virtual.id,virtual.revision,{...virtualPayload,draft:{...virtualPayload.draft,sourceBookingUpdatedAt:reviewed.booking.updatedAt}},'saved',null,arrivingBooking);
    assert.equal(ready.visitId,actual.id,'Save after explicit fresh-booking review adopts the real arrival');
    assert.equal(ready.payload.draft.customerVisitId,actual.id);
   }
   const reviewedReceipt={...staleReceipt,sharedDraftRevision:ready.revision,customerVisitId:adoptAt==='save'?actual.id:null,sourceBookingUpdatedAt:reviewed.booking.updatedAt};
   const arrivalSale=await rpc('submit_pos_portable_receipt',[key,'valid',JSON.stringify(reviewedReceipt),null]);
   const arrivalRetry=await rpc('submit_pos_portable_receipt',[otherKey,'valid',JSON.stringify(reviewedReceipt),null]);
   assert.equal(arrivalRetry.ticketId,arrivalSale.ticketId);
   assert.equal((await db.query('select count(*) n from pos_tickets')).rows[0].n,receiptCount+1,'late arrival has one financial receipt across registers');
   const finalizedArrival=(await db.query('select status,ticket_id from customer_visits where id=$1',[actual.id])).rows[0];
   assert.deepEqual(finalizedArrival,{status:'completed',ticket_id:arrivalSale.ticketId});
   assert.equal((await db.query('select visit_id from pos_portable_shared_drafts where id=$1',[virtual.id])).rows[0].visit_id,actual.id,'completed shared record keeps canonical adopted arrival');
  }

  await db.exec(`select set_config('fixture.day','2026-11-01',false);
   insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at) values
    ('${id(70)}','${salon}','${customer}','confirmed','confirmed','2026-11-02T05:30:00Z'),
    ('${id(71)}','${salon}','${customer}','confirmed','confirmed','2026-11-02T06:00:00Z');`);
  const dst=await waiting();
  assert.ok(dst.some(x=>x.id===id(70)),'Chicago fall-back business day includes its 25th hour');
  assert.ok(!dst.some(x=>x.id===id(71)),'next local midnight is exclusive');

  await db.exec('set role authenticated');
  await assert.rejects(()=>db.query('select * from pos_portable_shared_drafts'),/permission denied/);
  await assert.rejects(()=>db.query('select * from pos_portable_draft_attachments'),/permission denied/);
  await assert.rejects(()=>db.query(`select submit_pos_portable_receipt_before_shared_drafts_20261210('${key}','valid','{}',null)`),/permission denied/);
  await db.exec('reset role');
 }finally{await db.close();}
});
