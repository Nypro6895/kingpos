import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const source=file=>fs.readFileSync(file,'utf8');
const latestGift=source('supabase/migrations/20261113120000_gift_ticket_unified.sql');
const canonicalVisit=source('supabase/migrations/202608150007_canonical_waiting_queue_identity.sql').match(/create or replace function public\.complete_customer_visit_for_ticket_core\([\s\S]*?\n\$\$;/i)?.[0];
assert.ok(canonicalVisit,'Exercise the installed canonical visit completion helper');
const actualFunction=name=>{
  const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const match=latestGift.match(new RegExp('create function public\\.'+escaped+'\\([\\s\\S]*?end \\$\\$;','i'));
  assert.ok(match,'Load the original '+name);return match[0];
};

// The actual latest Gift adapter and Gift-only receipt writer are loaded below.
// The earlier issuance/approval subsystem is an isolated database fixture with
// explicit counters, so these tests cannot issue a real gift card or payment.
async function fixture() {
  const db=new PGlite();
  await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create table customers(id uuid primary key,location_id uuid,phone text);
   create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,pos_ticket_id uuid,updated_at timestamptz default now(),status text default 'confirmed',confirmation_status text default 'confirmed');
   create table customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,appointment_id uuid,status text default 'waiting',checked_in_at timestamptz default now(),ticket_id uuid,completed_at timestamptz,queue_number integer);
   create function normalize_customer_claim_phone(text) returns text language sql immutable as $$select nullif(regexp_replace($1,'[^0-9]','','g'),'')$$;
   create table pos_tickets(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,source_booking_id uuid,opened_at timestamptz,closed_at timestamptz,status text,notes text,ticket_sequence integer,ticket_number text,created_at timestamptz,updated_at timestamptz);
   create table pos_payments(ticket_id uuid,salon_id uuid,payment_method text);
   create table pos_live_drafts(id uuid,salon_id uuid,token text,status text,receipt_version integer,customer_version integer);
   create table gift_card_sessions(id uuid primary key,salon_id uuid,customer_id uuid,draft_token text,receipt jsonb,status text default 'open',revision integer default 1,total integer default 0,purchase integer default 1000,result jsonb default '{}');
   create table gift_card_counter_sales(id uuid primary key default gen_random_uuid(),session_id uuid unique,salon_id uuid,service_ticket_id uuid,created_at timestamptz default now(),status text default 'completed',payment_method text default 'other');
   create table fixture_issuances(session_id uuid);
   create table pos_portable_shared_drafts(id uuid primary key,salon_id uuid,revision integer,state text,payload jsonb,visit_id uuid,booking_id uuid,receipt_id uuid,submit_hash text,submit_result jsonb,updated_at timestamptz);
   create table pos_portable_draft_attachments(salon_id uuid,entity_kind text,entity_id uuid,draft_id uuid,attached_at timestamptz default now(),primary key(salon_id,entity_kind,entity_id));
   create table service_relay_tickets(visit_id uuid,salon_id uuid,pos_ticket_id uuid,status text,revision integer default 1);
   create table service_relay_offers(id uuid,visit_id uuid,status text);
   create table service_relay_lines(offer_id uuid);
   create function pos_portable_access_salon_id(p_key uuid,p_signature text) returns uuid language sql as $$select case when p_signature='valid' then case when p_key in ('${id(2)}'::uuid,'${id(22)}'::uuid) then '${id(1)}'::uuid when p_key='${id(92)}'::uuid then '${id(91)}'::uuid end end$$;
   create function pos_portable_access_has_capability(p_key uuid,p_signature text,p_capability text) returns boolean language sql as $$select pos_portable_access_salon_id(p_key,p_signature) is not null and (p_capability='portable.pos.use' or p_capability='portable.book.view' and p_key='${id(2)}'::uuid)$$;
   create function gift_card_pos_allowed(p_salon uuid,p_key uuid,p_signature text) returns boolean language sql as $$select (p_key is null and p_signature='owner') or pos_portable_access_salon_id(p_key,p_signature)=p_salon$$;
   create function get_salon_business_date(uuid) returns date language sql as $$select current_date$$;
   create function gift_card_session_view(s gift_card_sessions,p_delivery boolean default false) returns jsonb language sql as $$select jsonb_build_object('id',s.id,'status',s.status,'revision',s.revision)$$;
   create function gift_card_pos_before_unified_ticket(p_salon uuid,p_op text,p_args jsonb default '{}',p_key uuid default null,p_signature text default null) returns jsonb
   language plpgsql as $$
   declare s gift_card_sessions;sale uuid;ticket uuid;reply jsonb;begin
    if p_op not in ('submit','collect') then return jsonb_build_object('unchanged',true);end if;
    select * into s from gift_card_sessions where id=(p_args->>'sessionId')::uuid and salon_id=p_salon for update;
    if s.id is null then raise exception 'Session unavailable';end if;
    if s.status='completed' then return s.result||jsonb_build_object('session',gift_card_session_view(s,true));end if;
    if s.status<>'open' or s.revision is distinct from (p_args->>'revision')::integer then raise exception 'Session changed or expired';end if;
    if s.total>0 then
     insert into pos_tickets(salon_id,customer_id,status,ticket_sequence,ticket_number,opened_at,closed_at,created_at,updated_at)
      values(p_salon,s.customer_id,'closed',1,'T00001',now(),now(),now(),now()) returning id into ticket;
     -- Model the already-tested ordinary shared receipt writer completing the
     -- same row inside mixed checkout; the outer Gift guard must accept it.
     update pos_portable_shared_drafts set state='completed',receipt_id=ticket,revision=revision+1,
      submit_hash='inner-receipt-hash',submit_result=jsonb_build_object('ticketId',ticket)
      where id=nullif(s.receipt->>'sharedDraftId','')::uuid;
    end if;
    if s.purchase>0 then
     insert into fixture_issuances values(s.id);
     insert into gift_card_counter_sales(session_id,salon_id,service_ticket_id) values(s.id,p_salon,ticket) returning id into sale;
    end if;
    if coalesce((s.receipt->>'fixtureFail')::boolean,false) then raise exception 'Fixture issuance failure';end if;
    reply:=jsonb_strip_nulls(jsonb_build_object('giftSaleId',sale,'ticketId',ticket));
    update gift_card_sessions set status='completed',revision=revision+1,result=reply where id=s.id returning * into s;
    return reply||jsonb_build_object('session',gift_card_session_view(s,true));
   end$$;
  `);
  await db.exec(canonicalVisit);
  const sharedSource=source('supabase/migrations/20261210011000_portable_shared_drafts_waiting.sql');
  for(const name of ['pos_portable_complete_linked_drafts','pos_portable_adopt_shared_draft_arrival','pos_portable_bind_shared_draft_receipt']) {
   const definition=sharedSource.match(new RegExp('create function public\\.'+name+'\\([\\s\\S]*?end \\$\\$;','i'))?.[0];
   assert.ok(definition,'Exercise the actual shared arrival helper '+name);await db.exec(definition);
  }
  await db.exec(actualFunction('gift_card_ensure_sale_ticket'));
  await db.exec(actualFunction('gift_card_pos'));
  await db.exec(source('supabase/migrations/20261210021000_shared_draft_gift_completion.sql'));
  async function add({draft=id(3),session=id(4),customer=id(5),revision=7,state='saved',total=0,purchase=1000,linked=true,receipt={},salon=id(1)}={}) {
    await db.query('insert into customers(id,location_id,phone) values($1,$2,$3) on conflict do nothing',[customer,salon,'4145550000']);
    if(receipt.sourceBookingId) await db.query('insert into bookings(id,salon_id,customer_id) values($1,$2,$3) on conflict do nothing',[receipt.sourceBookingId,salon,customer]);
    if(receipt.customerVisitId) await db.query('insert into customer_visits(id,salon_id,customer_id,appointment_id) values($1,$2,$3,$4) on conflict do nothing',[receipt.customerVisitId,salon,customer,receipt.sourceBookingId??null]);
    if(linked) await db.query(`insert into pos_portable_shared_drafts(id,salon_id,revision,state,payload) values($1,$2,$3,$4,$5) on conflict(id) do nothing`,[draft,salon,revision,state,{draft:{customerId:customer,...(receipt.sourceBookingId?{sourceBookingId:receipt.sourceBookingId}:{})}}]);
    const payload={customerId:customer,...(linked?{sharedDraftId:draft,sharedDraftRevision:revision}:{}),...receipt};
    await db.query(`insert into gift_card_sessions(id,salon_id,customer_id,draft_token,receipt,total,purchase) values($1,$2,$3,$4,$5,$6,$7)`,[session,salon,customer,'fixture:'+session,payload,total,purchase]);
    return {draft,session,customer};
  }
  async function checkout(session=id(4),{key=id(2),signature='valid',salon=id(1),op='submit',revision=1,paymentMethod='cash'}={}) {
    const result=await db.query(`select gift_card_pos($1,$2,$3,$4,$5) result`,[salon,op,{sessionId:session,revision,paymentMethod},key,signature]);
    return result.rows[0].result;
  }
  async function row(draft=id(3)){return(await db.query('select * from pos_portable_shared_drafts where id=$1',[draft])).rows[0];}
  async function counts(){return(await db.query('select (select count(*)::int from fixture_issuances) issued,(select count(*)::int from gift_card_counter_sales) sales,(select count(*)::int from pos_tickets) tickets')).rows[0];}
  return{db,add,checkout,row,counts};
}

test('Gift-only Submit closes its shared draft atomically and same-session replay does not issue twice',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add();
 const result=await f.checkout(),draft=await f.row();
 assert.equal(draft.state,'completed');assert.equal(draft.revision,8);assert.equal(draft.receipt_id,result.ticketId);
 assert.equal(draft.submit_result.ticketId,result.ticketId);assert.equal(draft.submit_result.ok,true);
 assert.equal(draft.submit_result.session,undefined,'Shared replay metadata must not retain Gift delivery credentials');
 assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
 const replay=await f.checkout(undefined,{key:id(22)});
 assert.equal(replay.ticketId,result.ticketId);assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});assert.equal((await f.row()).revision,8);
});

test('legacy collect also closes a linked Gift-only draft without duplicating its receipt',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add();
 const result=await f.checkout(undefined,{op:'collect'});
 assert.equal((await f.row()).receipt_id,result.ticketId);assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
});

test('another register Gift session cannot issue against a draft already paid by the first',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add();await f.add({session:id(14)});
 const first=await f.checkout();
 await assert.rejects(f.checkout(id(14),{key:id(22)}),/already submitted/);
 assert.equal((await f.row()).receipt_id,first.ticketId);assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
 assert.equal((await f.db.query('select status from gift_card_sessions where id=$1',[id(14)])).rows[0].status,'open');
});

test('stale, cancelled, wrong-customer and mismatched booking links reject before any issuance',async t=>{
 for(const scenario of ['stale','cancelled','customer','booking','visit']){
  const f=await fixture();t.after(()=>f.db.close());await f.add();
  if(scenario==='stale')await f.db.query('update pos_portable_shared_drafts set revision=8');
  if(scenario==='cancelled')await f.db.query("update pos_portable_shared_drafts set state='cancelled'");
  if(scenario==='customer')await f.db.query('update pos_portable_shared_drafts set payload=$1',[{draft:{customerId:id(99)}}]);
  if(scenario==='booking')await f.db.query('update pos_portable_shared_drafts set booking_id=$1',[id(99)]);
  if(scenario==='visit')await f.db.query('update pos_portable_shared_drafts set visit_id=$1',[id(99)]);
  await assert.rejects(f.checkout(),/changed|closed|do not match/);
  assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});
 }
});

test('shared Gift submission requires the original Portable salon authority even when Gift owner access is available',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add();
 for(const options of [{key:id(92)},{key:id(2),signature:'wrong'},{key:null,signature:'owner'}])await assert.rejects(f.checkout(undefined,options),/access required/);
 assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});assert.equal((await f.row()).state,'saved');
});

test('a real arrival linked to a booking can settle Gift through its exact visit without a duplicate booking source',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{customerVisitId:id(7)}});
 await f.db.query('insert into bookings(id,salon_id,customer_id) values($1,$2,$3)',[id(8),id(1),id(5)]);
 await f.db.query('update customer_visits set appointment_id=$1 where id=$2',[id(8),id(7)]);
 await f.db.query('update pos_portable_shared_drafts set visit_id=$1,booking_id=$2',[id(7),id(8)]);
 const result=await f.checkout(undefined,{key:id(22)});assert.equal((await f.row()).receipt_id,result.ticketId);
 assert.deepEqual((await f.db.query('select status,ticket_id from customer_visits where id=$1',[id(7)])).rows[0],{status:'completed',ticket_id:result.ticketId});
 assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
});

test('due-booking-only Gift drafts retain Booking capability while real visit links stay POS-use only',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{sourceBookingId:id(8)}});
 await f.db.query('update pos_portable_shared_drafts set booking_id=$1',[id(8)]);
 await assert.rejects(f.checkout(undefined,{key:id(22)}),/Booking access required/);
 assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});
 const result=await f.checkout();assert.equal((await f.row()).receipt_id,result.ticketId);
 assert.equal((await f.db.query('select count(*)::int count from customer_visits')).rows[0].count,0,'Settling a due booking never fabricates arrival');
 assert.equal((await f.db.query('select pos_ticket_id from bookings where id=$1',[id(8)])).rows[0].pos_ticket_id,result.ticketId);
});

test('pure Gift adopts a real arrival after its due booking was claimed and closes that exact visit without changing approved receipt',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{sourceBookingId:id(8)}});
 await f.db.query("update pos_portable_shared_drafts set state='active',booking_id=$1,payload=$2",[id(8),{draft:{customerId:id(5),sourceBookingId:id(8)},customer:{id:id(5),name:'Jamie'}}]);
 await f.db.query("insert into pos_portable_draft_attachments(salon_id,entity_kind,entity_id,draft_id) values($1,'booking',$2,$3)",[id(1),id(8),id(3)]);
 const original=(await f.db.query('select receipt from gift_card_sessions where id=$1',[id(4)])).rows[0].receipt;
 await f.db.query('insert into customer_visits(id,salon_id,customer_id,appointment_id,queue_number) values($1,$2,$3,$4,12)',[id(7),id(1),id(5),id(8)]);
 const result=await f.checkout(),draft=await f.row();
 assert.equal(draft.visit_id,id(7));assert.equal(draft.payload.draft.customerVisitId,id(7));assert.equal(draft.payload.customer.visitId,id(7));assert.equal(draft.revision,8);
 assert.deepEqual((await f.db.query('select status,ticket_id from customer_visits where id=$1',[id(7)])).rows[0],{status:'completed',ticket_id:result.ticketId});
 assert.equal((await f.db.query('select source_booking_id from pos_tickets where id=$1',[result.ticketId])).rows[0].source_booking_id,id(8));
 assert.equal((await f.db.query('select pos_ticket_id from bookings where id=$1',[id(8)])).rows[0].pos_ticket_id,result.ticketId);
 assert.equal((await f.db.query("select draft_id from pos_portable_draft_attachments where entity_kind='visit' and entity_id=$1",[id(7)])).rows[0].draft_id,id(3));
 assert.deepEqual((await f.db.query('select receipt from gift_card_sessions where id=$1',[id(4)])).rows[0].receipt,original,'Original financial consent remains exact');
 assert.equal((await f.checkout()).ticketId,result.ticketId);assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});assert.equal((await f.row()).revision,8);
});

test('late-arrival adoption rolls back with failed Gift issuance and never leaves a partially claimed arrival',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{sourceBookingId:id(8),fixtureFail:true}});
 await f.db.query('update pos_portable_shared_drafts set booking_id=$1,payload=$2',[id(8),{draft:{customerId:id(5),sourceBookingId:id(8)}}]);
 await f.db.query('insert into customer_visits(id,salon_id,customer_id,appointment_id) values($1,$2,$3,$4)',[id(7),id(1),id(5),id(8)]);
 await assert.rejects(f.checkout(),/Fixture issuance failure/);
 const draft=await f.row();assert.equal(draft.visit_id,null);assert.equal(draft.revision,7);assert.equal(draft.state,'saved');
 assert.deepEqual((await f.db.query('select status,ticket_id from customer_visits where id=$1',[id(7)])).rows[0],{status:'waiting',ticket_id:null});
 assert.equal((await f.db.query("select count(*)::int count from pos_portable_draft_attachments where entity_kind='visit'")).rows[0].count,0);
 assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});
});

test('a late arrival already claimed by another draft cannot be consumed by pure Gift',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{sourceBookingId:id(8)}});
 await f.db.query('update pos_portable_shared_drafts set booking_id=$1,payload=$2',[id(8),{draft:{customerId:id(5),sourceBookingId:id(8)}}]);
 await f.db.query('insert into customer_visits(id,salon_id,customer_id,appointment_id) values($1,$2,$3,$4)',[id(7),id(1),id(5),id(8)]);
 await f.db.query("insert into pos_portable_draft_attachments(salon_id,entity_kind,entity_id,draft_id) values($1,'visit',$2,$3)",[id(1),id(7),id(99)]);
 await assert.rejects(f.checkout(),/already|another|arrival/i);
 assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});assert.equal((await f.row()).visit_id,null);
});

test('pure and mixed Gift reject a changed booking before adoption or issuance, preserving work until the receipt is reviewed',async t=>{
 for(const total of [0,4000]) {
  const f=await fixture();t.after(()=>f.db.close());await f.add({total,receipt:{sourceBookingId:id(8),sourceBookingUpdatedAt:'2026-12-10T12:00:00Z'}});
  await f.db.query('update pos_portable_shared_drafts set booking_id=$1',[id(8)]);
  await f.db.query("update bookings set updated_at='2026-12-10T13:00:00Z' where id=$1",[id(8)]);
  await f.db.query('insert into customer_visits(id,salon_id,customer_id,appointment_id) values($1,$2,$3,$4)',[id(7),id(1),id(5),id(8)]);
  const before=await f.row(),approved=(await f.db.query('select receipt from gift_card_sessions where id=$1',[id(4)])).rows[0].receipt;
  await assert.rejects(f.checkout(undefined,{op:total?'submit':'collect'}),/This appointment changed/);
  assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});assert.deepEqual(await f.row(),before);
  assert.deepEqual((await f.db.query('select receipt,status,revision from gift_card_sessions where id=$1',[id(4)])).rows[0],{receipt:approved,status:'open',revision:1});
  assert.deepEqual((await f.db.query('select status,ticket_id from customer_visits where id=$1',[id(7)])).rows[0],{status:'waiting',ticket_id:null});
  assert.equal((await f.db.query("select count(*)::int count from pos_portable_draft_attachments where entity_kind='visit'")).rows[0].count,0);
  // Model the original Gift sync/approval receiving an explicitly reviewed
  // receipt. The existing session revision guard still checks that new version.
  await f.db.query("update gift_card_sessions set receipt=jsonb_set(receipt,'{sourceBookingUpdatedAt}','\"2026-12-10T13:00:00Z\"'),revision=2 where id=$1",[id(4)]);
  const result=await f.checkout(undefined,{op:total?'submit':'collect',revision:2});
  assert.equal((await f.row()).receipt_id,result.ticketId);assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
 }
});

test('completed linked Gift replay remains valid after the booking version changes again',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{sourceBookingId:id(8),sourceBookingUpdatedAt:'2026-12-10T12:00:00Z'}});
 await f.db.query('update pos_portable_shared_drafts set booking_id=$1',[id(8)]);
 await f.db.query("update bookings set updated_at='2026-12-10T12:00:00Z' where id=$1",[id(8)]);
 const first=await f.checkout(undefined,{op:'collect'});
 await f.db.query("update bookings set updated_at='2026-12-10T13:00:00Z' where id=$1",[id(8)]);
 const replay=await f.checkout(undefined,{op:'collect'});assert.equal(replay.ticketId,first.ticketId);
 assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});assert.equal((await f.row()).revision,8);
});

test('an explicit booking-source Gift draft retains Booking authority even after a real arrival is linked',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({receipt:{sourceBookingId:id(8),customerVisitId:id(7)}});
 await f.db.query('update pos_portable_shared_drafts set visit_id=$1,booking_id=$2,payload=$3',[id(7),id(8),{draft:{customerId:id(5),sourceBookingId:id(8)}}]);
 await assert.rejects(f.checkout(undefined,{key:id(22)}),/Booking access required/);
 assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});
 const result=await f.checkout();assert.equal((await f.row()).receipt_id,result.ticketId);
});

test('mixed service and Gift checkout keeps the inner shared completion and a single receipt revision',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({total:4000});
 const result=await f.checkout(),draft=await f.row();
 assert.equal(draft.state,'completed');assert.equal(draft.revision,8);assert.equal(draft.receipt_id,result.ticketId);
 assert.equal(draft.submit_hash,'inner-receipt-hash');assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
});

test('a failure after fixture issuance rolls back Gift, financial receipt and shared completion together',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({total:4000,receipt:{fixtureFail:true}});
 await assert.rejects(f.checkout(),/Fixture issuance failure/);
 assert.deepEqual(await f.counts(),{issued:0,sales:0,tickets:0});assert.equal((await f.row()).state,'saved');assert.equal((await f.row()).revision,7);
});

test('unlinked existing Gift sessions and non-submit operations preserve the original adapter',async t=>{
 const f=await fixture();t.after(()=>f.db.close());await f.add({linked:false});
 const passive=await f.checkout(undefined,{op:'read'});assert.equal(passive.unchanged,true);
 const result=await f.checkout();assert.ok(result.ticketId);assert.deepEqual(await f.counts(),{issued:1,sales:1,tickets:1});
 assert.equal(await f.row(),undefined);
 const access=await f.db.query(`select has_function_privilege('anon','gift_card_pos_before_shared_draft(uuid,text,jsonb,uuid,text)','execute') bypass,has_function_privilege('anon','gift_card_pos(uuid,text,jsonb,uuid,text)','execute') entry`);
 assert.deepEqual(access.rows[0],{bypass:false,entry:true});
});
