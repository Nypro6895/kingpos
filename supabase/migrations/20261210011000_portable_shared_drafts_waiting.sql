begin;

-- Universal, unfinished POS work. A customer, priced service or relay identity
-- is deliberately not required. Only session-authorized RPCs access these rows.
create table public.pos_portable_shared_drafts (
 id uuid primary key,
 salon_id uuid not null references public.locations(id),
 revision integer not null default 1 check(revision>0),
 state text not null check(state in ('active','saved','completed','cancelled')),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 label text not null default 'Ticket',
 visit_id uuid references public.customer_visits(id),
 booking_id uuid references public.bookings(id),
 receipt_id uuid references public.pos_tickets(id),
 submit_hash text,
 submit_result jsonb,
 converted_visit_id uuid references public.customer_visits(id),
 converted_held_revision integer,
 created_key_id uuid not null references public.pos_portable_access_keys(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index pos_portable_shared_drafts_saved on public.pos_portable_shared_drafts(salon_id,state,updated_at desc);

-- An attachment is historical: saving, changing the customer, cancelling or
-- paying never puts the same arrival back in Waiting or into a second draft.
create table public.pos_portable_draft_attachments (
 salon_id uuid not null references public.locations(id),
 entity_kind text not null check(entity_kind in ('visit','booking')),
 entity_id uuid not null,
 draft_id uuid not null references public.pos_portable_shared_drafts(id),
 attached_at timestamptz not null default now(),
 primary key(salon_id,entity_kind,entity_id)
);
create index pos_portable_draft_attachments_draft on public.pos_portable_draft_attachments(draft_id);
alter table public.pos_portable_shared_drafts enable row level security;
alter table public.pos_portable_draft_attachments enable row level security;
revoke all on public.pos_portable_shared_drafts,public.pos_portable_draft_attachments from public,anon,authenticated;

create function public.pos_portable_shared_draft_json(p_row public.pos_portable_shared_drafts) returns jsonb
language sql stable set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object('id',p_row.id,'salonId',p_row.salon_id,'revision',p_row.revision,'state',p_row.state,
  'payload',p_row.payload,'label',p_row.label,'visitId',p_row.visit_id,'bookingId',p_row.booking_id,
  'createdAt',p_row.created_at,'updatedAt',p_row.updated_at,'receiptId',p_row.receipt_id)
  || coalesce((select jsonb_build_object('booking',jsonb_build_object('id',b.id,'updatedAt',b.updated_at,'startAt',b.start_at,
   'status',b.status,'confirmationStatus',b.confirmation_status,'customerId',b.customer_id,'receiptId',b.pos_ticket_id))
   from public.bookings b where b.id=p_row.booking_id and b.salon_id=p_row.salon_id
    and nullif(p_row.payload#>>'{draft,sourceBookingId}','')=b.id::text),'{}'::jsonb)
$$;
revoke all on function public.pos_portable_shared_draft_json(public.pos_portable_shared_drafts) from public,anon,authenticated;

-- Detaching unfinished work releases the old person's active arrival so a
-- later explicit check-in can create a new visit. Keep all original evidence.
-- A booking itself is never cancelled, completed or marked no-show here.
create function public.pos_portable_cancel_detached_visit(p_salon uuid,p_visit uuid,p_booking uuid,p_reason text,p_expected_customer uuid default null) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare old_visit customer_visits;
begin
 for old_visit in select v.* from customer_visits v where v.salon_id=p_salon
  and (v.id=p_visit or (p_visit is null and p_booking is not null and v.appointment_id=p_booking))
  and (p_expected_customer is null or v.customer_id=p_expected_customer)
  and v.status in ('waiting','in_service','checkout') and v.ticket_id is null
  and not exists(select 1 from service_relay_tickets t where t.visit_id=v.id and (t.pos_ticket_id is not null or t.status='completed'))
  and not exists(select 1 from pos_tickets t where t.salon_id=p_salon and t.customer_id=v.customer_id and t.source_booking_id=v.appointment_id and t.status='closed')
  for update of v
 loop
  update customer_visits set status='cancelled',cancelled_at=now(),cancelled_reason=p_reason where id=old_visit.id;
  update service_relay_offers set status='expired' where visit_id=old_visit.id and status in ('offered','working');
  update service_relay_tickets set status='cancelled',revision=revision+1 where visit_id=old_visit.id and status not in ('completed','cancelled');
 end loop;
end $$;
revoke all on function public.pos_portable_cancel_detached_visit(uuid,uuid,uuid,text,uuid) from public,anon,authenticated;

-- RPC callers can bypass the web action. Validate the recovery data before it
-- becomes a salon-wide saved row; incomplete zero-value lines remain valid.
create function public.pos_portable_shared_recovery_valid(p_payload jsonb) returns boolean
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare line jsonb; part jsonb; field text; value jsonb; link jsonb;
 uuid_pattern text:='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>262144
  or jsonb_typeof(p_payload->'draft') is distinct from 'object'
  or jsonb_typeof(p_payload->'lines') is distinct from 'array' then return false; end if;
 if jsonb_array_length(p_payload->'lines')>200 then return false; end if;
 foreach field in array array['customerName','customerLookup','amountInput','tipInput','discountInput','giftCardInput','customServiceName','note'] loop
  value:=p_payload->'draft'->field;
  if value is not null and (jsonb_typeof(value)<>'string' or length(value#>>'{}')>10000) then return false; end if;
 end loop;
 foreach field in array array['customerId','customerVisitId','sourceBookingId','selectedStaffId','selectedServiceId'] loop
  value:=p_payload->'draft'->field;
  if value is not null and value<>'null'::jsonb then
   if jsonb_typeof(value)<>'string' then return false; end if;
   if (value#>>'{}')<>'' and (value#>>'{}')!~uuid_pattern then return false; end if;
  end if;
 end loop;
 value:=p_payload#>'{draft,customerQueueNumber}';
 if value is not null and value<>'null'::jsonb then
  if jsonb_typeof(value)<>'number' then return false; end if;
  if (value#>>'{}')::numeric<0 or (value#>>'{}')::numeric>1000000000 then return false; end if;
 end if;
 foreach field in array array['heldTicket','convertedHeldTicket'] loop
  link:=p_payload->'draft'->field;
  if link is not null and link<>'null'::jsonb then
   if jsonb_typeof(link)<>'object' or jsonb_typeof(link->'visitId') is distinct from 'string'
    or (link->>'visitId')!~uuid_pattern or jsonb_typeof(link->'revision') is distinct from 'number' then return false; end if;
   if (link->>'revision')::numeric<0 or (link->>'revision')::numeric>2147483647 or trunc((link->>'revision')::numeric)<>(link->>'revision')::numeric then return false; end if;
  end if;
 end loop;
 value:=p_payload->'customer';
 if value is not null and value<>'null'::jsonb then
  if jsonb_typeof(value)<>'object' or jsonb_typeof(value->'name') is distinct from 'string' or length(value->>'name')>300 then return false; end if;
  if value->'phone' is not null and value->'phone'<>'null'::jsonb and (jsonb_typeof(value->'phone')<>'string' or length(value->>'phone')>100) then return false; end if;
  foreach field in array array['id','visitId'] loop
   part:=value->field;
   if part is not null and part<>'null'::jsonb and (jsonb_typeof(part)<>'string' or ((part#>>'{}')<>'' and (part#>>'{}')!~uuid_pattern)) then return false; end if;
  end loop;
 end if;
 for line in select x from jsonb_array_elements(p_payload->'lines') x loop
  if jsonb_typeof(line)<>'object' or jsonb_typeof(line->'id') is distinct from 'string' or length(line->>'id') not between 1 and 200
   or jsonb_typeof(line->'service_label') is distinct from 'string' or length(line->>'service_label')>500
   or jsonb_typeof(line->'amount_input') is distinct from 'string' or length(line->>'amount_input')>1000
   or jsonb_typeof(line->'amount') is distinct from 'number' or jsonb_typeof(line->'amount_parts') is distinct from 'array' then return false; end if;
  if (line->>'amount')::numeric<0 or (line->>'amount')::numeric>1000000000 or jsonb_array_length(line->'amount_parts')>200 then return false; end if;
  if line->'staff_name' is not null and line->'staff_name'<>'null'::jsonb and (jsonb_typeof(line->'staff_name')<>'string' or length(line->>'staff_name')>300) then return false; end if;
  foreach field in array array['staff_id','service_id'] loop
   value:=line->field;
   if value is not null and value<>'null'::jsonb and (jsonb_typeof(value)<>'string' or ((value#>>'{}')<>'' and (value#>>'{}')!~uuid_pattern)) then return false; end if;
  end loop;
  for part in select x from jsonb_array_elements(line->'amount_parts') x loop
   if jsonb_typeof(part)<>'number' then return false; end if;
   if (part#>>'{}')::numeric<0 or (part#>>'{}')::numeric>1000000000 then return false; end if;
  end loop;
 end loop;
 return true;
end $$;
revoke all on function public.pos_portable_shared_recovery_valid(jsonb) from public,anon,authenticated;

create function public.get_pos_portable_shared_drafts(p_key_id uuid,p_session_signature text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon uuid;
begin
 salon:=pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized'; end if;
 return coalesce((select jsonb_agg(pos_portable_shared_draft_json(d) order by d.updated_at desc,d.id)
  from pos_portable_shared_drafts d where d.salon_id=salon and d.state in ('active','saved')
   and (d.booking_id is null or (d.visit_id is not null and nullif(d.payload#>>'{draft,sourceBookingId}','') is null) or coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false))),'[]'::jsonb);
end $$;

create function public.save_pos_portable_shared_draft(
 p_key_id uuid,p_session_signature text,p_id uuid,p_expected_revision integer,p_payload jsonb,p_label text,
 p_state text default 'saved',p_visit_id uuid default null,p_booking_id uuid default null
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon uuid; d pos_portable_shared_drafts; v customer_visits; b bookings; c customers;
 old_visit customer_visits; old_relay service_relay_tickets; convert_visit uuid; convert_revision integer;
 visit uuid:=p_visit_id; booking uuid:=p_booking_id; clean jsonb; label text; existing uuid; customer uuid; candidate_count integer;
begin
 salon:=pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized'; end if;
 if p_id is null or p_expected_revision is null or p_expected_revision<0 or p_state not in ('active','saved')
  or p_state is null or not pos_portable_shared_recovery_valid(p_payload) then raise exception 'Invalid saved ticket'; end if;
 clean:=p_payload#-'{draft,sharedDraft}'; label:=left(coalesce(nullif(btrim(p_label),''),'Ticket'),160);
 visit:=coalesce(visit,nullif(clean#>>'{draft,customerVisitId}','')::uuid,nullif(clean#>>'{draft,heldTicket,visitId}','')::uuid);
 booking:=coalesce(booking,nullif(clean#>>'{draft,sourceBookingId}','')::uuid);
 convert_visit:=nullif(clean#>>'{draft,convertedHeldTicket,visitId}','')::uuid;
 convert_revision:=nullif(clean#>>'{draft,convertedHeldTicket,revision}','')::integer;
 -- Serialize competing registers before checking identities and revisions.
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
 perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||salon::text,0));
 select * into d from pos_portable_shared_drafts where id=p_id for update;
 if d.id is not null and d.salon_id<>salon then raise exception 'Ticket not found in this salon'; end if;
 if d.id is not null and d.booking_id is not null and (d.visit_id is null or nullif(d.payload#>>'{draft,sourceBookingId}','') is not null)
  and not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false) then raise exception 'Booking access required for this appointment ticket'; end if;
 if d.id is not null and d.state in ('completed','cancelled') then raise exception 'This ticket is already closed. Refresh Saved tickets.'; end if;
 -- Ordinary customer search and paired lookup must claim the same actual
 -- waiting arrival even if their last local queue snapshot is stale. Never
 -- guess among appointments or merge different visits for a shared phone.
 if visit is null and booking is null and convert_visit is null and nullif(clean#>>'{draft,customerId}','') is not null then
  select count(*),min(x.id::text)::uuid into candidate_count,visit from customer_visits x
   where x.salon_id=salon and x.customer_id=(clean#>>'{draft,customerId}')::uuid and x.status='waiting' and x.ticket_id is null;
  if candidate_count>1 then raise exception 'Choose the correct customer arrival from Waiting before opening its ticket'; end if;
  if visit is not null and exists(select 1 from service_relay_offers o join service_relay_lines l on l.offer_id=o.id where o.visit_id=visit) then
   raise exception 'This customer already has a held ticket. Open Saved tickets.';
  end if;
 end if;
 -- A real check-in may arrive after a virtual due-booking draft was opened.
 -- Adopt its exact booking/customer identity; do not create another ticket.
 if visit is null and booking is not null then
  select count(*),min(x.id::text)::uuid into candidate_count,visit from customer_visits x join bookings appointment on appointment.id=booking and appointment.salon_id=salon
   where x.salon_id=salon and x.appointment_id=booking and x.customer_id=appointment.customer_id
    and x.status in ('waiting','in_service','checkout') and x.ticket_id is null;
  if candidate_count>1 then raise exception 'More than one arrival matches this appointment. Choose the correct check-in before saving.'; end if;
 end if;
 if convert_visit is not null then
  if convert_revision is null or visit=convert_visit then raise exception 'Clear the old held ticket link before changing its customer'; end if;
  select * into old_visit from customer_visits where id=convert_visit and salon_id=salon for update;
  select * into old_relay from service_relay_tickets where visit_id=convert_visit and salon_id=salon for update;
  if old_visit.id is null or old_relay.visit_id is null then raise exception 'Original held ticket is unavailable in this salon'; end if;
  if old_visit.ticket_id is not null or old_relay.pos_ticket_id is not null or old_relay.status='completed' then raise exception 'Original held ticket already has a receipt. Refresh Saved tickets.'; end if;
  if d.converted_visit_id is distinct from convert_visit then
   if old_relay.status='cancelled' or old_relay.revision<>convert_revision then raise exception 'Original held ticket changed. Refresh Saved tickets before changing its customer.'; end if;
  elsif d.converted_held_revision is distinct from convert_revision then raise exception 'Original held ticket revision does not match'; end if;
  if exists(select 1 from pos_portable_draft_attachments a where a.salon_id=salon and a.draft_id<>p_id
   and ((a.entity_kind='visit' and a.entity_id=convert_visit) or (a.entity_kind='booking' and a.entity_id=old_visit.appointment_id))) then raise exception 'Original held ticket is already open in another draft'; end if;
 end if;
 if visit is not null then
  select * into v from customer_visits where id=visit and salon_id=salon;
  if v.id is null then raise exception 'This check-in is unavailable in this salon'; end if;
  booking:=coalesce(booking,v.appointment_id); customer:=v.customer_id;
  if booking is distinct from v.appointment_id then raise exception 'Check-in and appointment do not match'; end if;
  if v.ticket_id is not null or v.status not in ('waiting','in_service','checkout') then raise exception 'This check-in is already closed'; end if;
 end if;
 if booking is not null then
  if (visit is null or nullif(clean#>>'{draft,sourceBookingId}','') is not null) and not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false) then raise exception 'Booking access required for this appointment ticket'; end if;
  select * into b from bookings where id=booking and salon_id=salon;
  if b.id is null then raise exception 'Appointment not found in this salon'; end if;
  if b.pos_ticket_id is not null or b.status not in ('scheduled','confirmed','checked_in','in_service')
   or b.confirmation_status in ('requested','cancelled','declined') then raise exception 'This appointment is no longer available'; end if;
  if nullif(clean#>>'{draft,sourceBookingUpdatedAt}','') is not null
   and (clean#>>'{draft,sourceBookingUpdatedAt}')::timestamptz is distinct from b.updated_at then raise exception 'This appointment changed. Refresh Waiting before opening its ticket.'; end if;
  if customer is not null and customer<>b.customer_id then raise exception 'Customer and appointment do not match'; end if;
  customer:=b.customer_id;
 end if;
 if customer is not null and nullif(clean#>>'{draft,customerId}','') is not null
  and (clean#>>'{draft,customerId}')::uuid<>customer then raise exception 'Customer and check-in do not match'; end if;
 customer:=coalesce(customer,nullif(clean#>>'{draft,customerId}','')::uuid);
 if customer is not null then
  select * into c from customers where id=customer and location_id=salon and status='active';
  if c.id is null then raise exception 'Customer not found in this salon'; end if;
  if nullif(clean#>>'{customer,id}','') is not null and (clean#>>'{customer,id}')::uuid<>c.id then raise exception 'Customer identity does not match'; end if;
  clean:=jsonb_set(clean,'{draft}',(clean->'draft')||jsonb_build_object('customerId',c.id,'customerName',c.name,'customerLookup',coalesce(c.phone,''),'customerVisitId',visit));
  clean:=jsonb_set(clean,'{customer}',coalesce(nullif(clean->'customer','null'::jsonb),'{}'::jsonb)||jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'visitId',visit));
 elsif nullif(clean#>>'{customer,id}','') is not null then
  clean:=jsonb_set(clean,'{customer}','null'::jsonb);
 end if;
 -- Exact network retries are safe; a changed payload always needs its revision.
 if d.id is not null and d.payload=clean and d.label=label and d.state=p_state
  and d.visit_id is not distinct from visit and d.booking_id is not distinct from booking
  and d.revision in (p_expected_revision,p_expected_revision+1) then return pos_portable_shared_draft_json(d); end if;
 if (d.id is null and p_expected_revision<>0) or (d.id is not null and d.revision<>p_expected_revision) then raise exception 'Ticket changed on another register. Refresh Saved tickets before editing.'; end if;
 if visit is not null then
  select draft_id into existing from pos_portable_draft_attachments where salon_id=salon and entity_kind='visit' and entity_id=visit;
  if existing is not null and existing<>p_id then raise exception 'This customer is already in another ticket. Open Saved tickets.'; end if;
 end if;
 if booking is not null then
  select draft_id into existing from pos_portable_draft_attachments where salon_id=salon and entity_kind='booking' and entity_id=booking;
  if existing is not null and existing<>p_id then raise exception 'This appointment is already in another ticket. Open Saved tickets.'; end if;
  if exists(select 1 from customer_visits x join pos_portable_draft_attachments a on a.salon_id=x.salon_id and a.entity_kind='visit' and a.entity_id=x.id where x.salon_id=salon and x.appointment_id=booking and a.draft_id<>p_id) then raise exception 'This appointment is already in another ticket. Open Saved tickets.'; end if;
 end if;
 if d.id is not null and d.visit_id is not null and d.visit_id is distinct from visit then
  perform pos_portable_cancel_detached_visit(salon,d.visit_id,null,'Detached from POS draft',nullif(d.payload#>>'{draft,customerId}','')::uuid);
 elsif d.id is not null and d.visit_id is null and d.booking_id is not null and d.booking_id is distinct from booking then
  perform pos_portable_cancel_detached_visit(salon,null,d.booking_id,'Detached from POS draft',nullif(d.payload#>>'{draft,customerId}','')::uuid);
 end if;
 insert into pos_portable_shared_drafts(id,salon_id,state,payload,label,visit_id,booking_id,created_key_id)
  values(p_id,salon,p_state,clean,label,visit,booking,p_key_id)
 on conflict(id) do update set state=excluded.state,payload=excluded.payload,label=excluded.label,visit_id=excluded.visit_id,
  booking_id=excluded.booking_id,revision=pos_portable_shared_drafts.revision+1,updated_at=now() returning * into d;
 if convert_visit is not null then
  insert into pos_portable_draft_attachments values(salon,'visit',convert_visit,p_id,now()) on conflict do nothing;
  if old_visit.appointment_id is not null then insert into pos_portable_draft_attachments values(salon,'booking',old_visit.appointment_id,p_id,now()) on conflict do nothing; end if;
  if d.converted_visit_id is distinct from convert_visit then
   perform pos_portable_cancel_detached_visit(salon,convert_visit,null,'Detached from POS draft',old_visit.customer_id);
   update pos_portable_shared_drafts set converted_visit_id=convert_visit,converted_held_revision=convert_revision where id=p_id returning * into d;
  end if;
 end if;
 if visit is not null then insert into pos_portable_draft_attachments values(salon,'visit',visit,p_id,now()) on conflict do nothing; end if;
 if booking is not null then insert into pos_portable_draft_attachments values(salon,'booking',booking,p_id,now()) on conflict do nothing; end if;
 return pos_portable_shared_draft_json(d);
end $$;

create function public.cancel_pos_portable_shared_draft(p_key_id uuid,p_session_signature text,p_id uuid,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon uuid; d pos_portable_shared_drafts;
begin
 salon:=pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized'; end if;
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
 perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||salon::text,0));
 select * into d from pos_portable_shared_drafts where id=p_id and salon_id=salon for update;
 if d.id is null then raise exception 'Ticket not found in this salon'; end if;
 if d.booking_id is not null and (d.visit_id is null or nullif(d.payload#>>'{draft,sourceBookingId}','') is not null)
  and not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false) then raise exception 'Booking access required for this appointment ticket'; end if;
 if d.state='cancelled' then return pos_portable_shared_draft_json(d); end if;
 if d.state='completed' then raise exception 'This ticket has a receipt. Open Your tickets.'; end if;
 if p_expected_revision is null or d.revision<>p_expected_revision then raise exception 'Ticket changed on another register. Refresh Saved tickets before deleting.'; end if;
 perform pos_portable_cancel_detached_visit(salon,d.visit_id,d.booking_id,'Cancelled POS draft',nullif(d.payload#>>'{draft,customerId}','')::uuid);
 update pos_portable_shared_drafts set state='cancelled',revision=revision+1,updated_at=now() where id=d.id returning * into d;
 return pos_portable_shared_draft_json(d);
end $$;

-- Versioned JSON reader adds due bookings without making fake customer visits
-- or changing appointment confirmation/check-in. Reading requires no dispatcher.
create function public.get_pos_portable_waiting_queue_v2(p_key_id uuid,p_session_signature text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon uuid; day date; zone text; day_start timestamptz; day_end timestamptz; result jsonb;
begin
 salon:=pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized'; end if;
 day:=get_salon_business_date(salon); zone:=coalesce(get_salon_business_timezone(salon),'America/Chicago');
 day_start:=day::timestamp at time zone zone; day_end:=(day+1)::timestamp at time zone zone;
 with eligible_visits as (
  select v.*,c.name,c.phone,b.start_at,b.staff_id from customer_visits v join customers c on c.id=v.customer_id and c.location_id=salon
  left join bookings b on b.id=v.appointment_id and b.salon_id=salon
  where v.salon_id=salon and v.status='waiting' and v.ticket_id is null and c.status='active'
   and (b.id is null or (b.pos_ticket_id is null and b.status not in ('cancelled','no_show','completed')))
   and not exists(select 1 from pos_portable_draft_attachments a where a.salon_id=salon and ((a.entity_kind='visit' and a.entity_id=v.id) or (a.entity_kind='booking' and a.entity_id=v.appointment_id)))
   and not exists(select 1 from service_relay_offers o join service_relay_lines l on l.offer_id=o.id where o.visit_id=v.id)
 ), eligible_bookings as (
  select b.*,c.name,c.phone from bookings b join customers c on c.id=b.customer_id and c.location_id=salon
  where b.salon_id=salon and c.status='active' and b.status in ('scheduled','confirmed')
   and coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false)
   and b.confirmation_status='confirmed' and b.pos_ticket_id is null and b.start_at>=day_start and b.start_at<day_end and b.start_at<=statement_timestamp()
   and not exists(select 1 from customer_visits v where v.salon_id=salon and v.appointment_id=b.id)
   and not exists(select 1 from pos_tickets t where t.salon_id=salon and t.source_booking_id=b.id)
   and not exists(select 1 from pos_portable_draft_attachments a where a.salon_id=salon and a.entity_kind='booking' and a.entity_id=b.id)
 ), queue as (
  select v.checked_in_at queue_at,v.id queue_id,jsonb_build_object('id',v.id,'visitId',v.id,'queueKind','visit','salonId',salon,
   'customerId',v.customer_id,'customerName',v.name,'customerPhone',v.phone,'appointmentId',v.appointment_id,'appointmentStartAt',v.start_at,
   'appointmentUpdatedAt',(select updated_at from bookings where id=v.appointment_id and salon_id=salon),
   'checkedInAt',v.checked_in_at,'source',v.source,'status','waiting','ticketId',null,
   'requestedServices',customer_visit_requested_services_json(v.id),
   'serviceLabel',(select string_agg(x->>'name',' / ') from jsonb_array_elements(customer_visit_requested_services_json(v.id)) x),
   'assignedStaffId',v.staff_id,'assignedStaffName',(select display_name from staff where id=v.staff_id and salon_id=salon)) item from eligible_visits v
  union all
  select b.start_at,b.id,jsonb_build_object('id',b.id,'visitId',null,'queueKind','booking','salonId',salon,
   'customerId',b.customer_id,'customerName',b.name,'customerPhone',b.phone,'appointmentId',b.id,'appointmentStartAt',b.start_at,'appointmentUpdatedAt',b.updated_at,
   'checkedInAt',b.start_at,'source','appointment','status','waiting','ticketId',null,
   'requestedServices',coalesce((select jsonb_agg(jsonb_build_object('id',l.service_id,'name',l.service_name_snapshot,'basePrice',s.base_price,'category',s.category,'durationMinutes',s.duration_minutes,'sortOrder',l.display_order) order by l.display_order) from booking_lines l join services s on s.id=l.service_id and s.salon_id=salon where l.booking_id=b.id and l.salon_id=salon and l.line_status<>'cancelled'),'[]'::jsonb),
   'serviceLabel',(select string_agg(l.service_name_snapshot,' / ' order by l.display_order) from booking_lines l where l.booking_id=b.id and l.salon_id=salon and l.line_status<>'cancelled'),
   'assignedStaffId',b.staff_id,'assignedStaffName',(select display_name from staff where id=b.staff_id and salon_id=salon)) from eligible_bookings b
 ), numbered as (select *,row_number() over(order by queue_at,queue_id) n from queue)
 select coalesce(jsonb_agg(item||jsonb_build_object('queueNumber',n) order by queue_at,queue_id),'[]'::jsonb) into result from numbered;
 return result;
end $$;

-- Preserve the installed arrival matching policy, adding only the exclusion of
-- appointments already consumed by a POS draft. A later explicit check-in can
-- then be a new walk-in without relinking the old customer's booking history.
do $arrival_match$
declare definition text; marker text; booking_alias text;
begin
 definition:=replace(pg_get_functiondef('public.find_customer_visit_arrival_appointment(uuid,uuid)'::regprocedure),chr(13),'');
 if position('portable-draft-consumed-appointment-v1' in definition)>0 then return; end if;
 if position('    and bookings.customer_id = p_customer_id' in definition)>0 then
  marker:='    and bookings.customer_id = p_customer_id';booking_alias:='bookings';
 elsif position('from bookings b where b.salon_id=p_salon_id and b.customer_id=p_customer_id and b.pos_ticket_id is null' in definition)>0
  and position('customer_visit_normalize_booking_status(b.status) in (''confirmed'',''checked_in'')' in definition)>0 then
  -- The coordinated due-appointment migration uses this current alias. Keep
  -- its business-day, confirmation and settled-ticket predicates unchanged.
  marker:='and b.customer_id=p_customer_id';booking_alias:='b';
 else raise exception 'Review installed appointment arrival matcher before shared drafts migration';end if;
 if (length(definition)-length(replace(definition,marker,'')))/length(marker)<>1 then raise exception 'Review ambiguous appointment arrival matcher';end if;
 definition:=replace(definition,marker,marker||format(E'\n    -- portable-draft-consumed-appointment-v1\n    and not exists(select 1 from public.pos_portable_draft_attachments consumed join public.pos_portable_shared_drafts owner_draft on owner_draft.id=consumed.draft_id where consumed.salon_id=p_salon_id and consumed.entity_kind=''booking'' and consumed.entity_id=%1$I.id and not (owner_draft.state in (''active'',''saved'') and owner_draft.booking_id=%1$I.id and owner_draft.payload#>>''{draft,customerId}''=%1$I.customer_id::text))',booking_alias));
 execute definition;
end;
$arrival_match$;

-- The same transaction that writes a closed receipt also closes every generic
-- draft attached to its arrival/booking, including the existing held workflow.
create function public.pos_portable_complete_linked_drafts(p_salon uuid,p_ticket uuid,p_visit uuid default null,p_booking uuid default null) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare t pos_tickets;
begin
 select * into t from pos_tickets where id=p_ticket and salon_id=p_salon and status='closed';
 if t.id is null then return; end if;
 update pos_portable_shared_drafts d set state='completed',receipt_id=t.id,revision=revision+1,updated_at=now(),
  submit_result=coalesce(submit_result,jsonb_build_object('ok',true,'ticketId',t.id,'ticketNumber',t.ticket_number,'salonId',p_salon))
 where d.salon_id=p_salon and d.state in ('active','saved')
  and (nullif(d.payload#>>'{draft,customerId}','') is null or (d.payload#>>'{draft,customerId}')::uuid=t.customer_id)
  and exists(select 1 from pos_portable_draft_attachments a where a.draft_id=d.id
   and ((a.entity_kind='visit' and a.entity_id=p_visit) or (a.entity_kind='booking' and a.entity_id=coalesce(p_booking,t.source_booking_id))));
end $$;
create function public.pos_portable_shared_draft_receipt_trigger() returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if tg_table_name='customer_visits' then
  if new.ticket_id is not null then perform pos_portable_complete_linked_drafts(new.salon_id,new.ticket_id,new.id,new.appointment_id); end if;
 elsif tg_table_name='bookings' then
  if new.pos_ticket_id is not null then perform pos_portable_complete_linked_drafts(new.salon_id,new.pos_ticket_id,null,new.id); end if;
 elsif new.status='closed' then
  perform pos_portable_complete_linked_drafts(new.salon_id,new.id,null,new.source_booking_id);
 end if;
 return new;
end $$;
create trigger pos_portable_shared_draft_visit_receipt after insert or update of ticket_id on public.customer_visits for each row execute function public.pos_portable_shared_draft_receipt_trigger();
create trigger pos_portable_shared_draft_booking_receipt after insert or update of pos_ticket_id on public.bookings for each row execute function public.pos_portable_shared_draft_receipt_trigger();
create trigger pos_portable_shared_draft_receipt after insert or update of status on public.pos_tickets for each row execute function public.pos_portable_shared_draft_receipt_trigger();

-- Private financial-transaction helper. The caller has checked authority and
-- revision while holding service-relay -> shared-salon -> draft locks. Adoption
-- changes identity only; the same transaction must finish or roll back checkout.
create function public.pos_portable_adopt_shared_draft_arrival(p_salon uuid,p_draft_id uuid) returns public.pos_portable_shared_drafts
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare d pos_portable_shared_drafts; v customer_visits; b bookings; candidate_count integer; candidate uuid; claimed uuid; canonical_customer uuid;
begin
 select * into d from pos_portable_shared_drafts where id=p_draft_id and salon_id=p_salon for update;
 if d.id is null then raise exception 'Shared ticket not found in this salon'; end if;
 if d.visit_id is not null or d.booking_id is null or d.state not in ('active','saved') then return d; end if;
 canonical_customer:=nullif(d.payload#>>'{draft,customerId}','')::uuid;
 select * into b from bookings where id=d.booking_id and salon_id=p_salon;
 if b.id is null or b.customer_id is distinct from canonical_customer then raise exception 'Appointment customer changed. Review Saved tickets before submitting.'; end if;
 select draft_id into claimed from pos_portable_draft_attachments where salon_id=p_salon and entity_kind='booking' and entity_id=b.id;
 if claimed is not null and claimed<>d.id then raise exception 'This appointment is already in another ticket. Open Saved tickets.'; end if;
 if b.pos_ticket_id is not null or b.status in ('completed','cancelled','no_show') then raise exception 'This appointment is already closed. Review Saved tickets.'; end if;
 if exists(select 1 from customer_visits x where x.salon_id=p_salon and x.appointment_id=b.id and x.customer_id=canonical_customer and (x.ticket_id is not null or x.status='completed')) then raise exception 'This appointment already has a completed arrival. Review Your tickets.'; end if;
 select count(*),min(x.id::text)::uuid into candidate_count,candidate from customer_visits x where x.salon_id=p_salon and x.appointment_id=b.id and x.customer_id=canonical_customer and x.status in ('waiting','in_service','checkout') and x.ticket_id is null;
 if candidate_count>1 then raise exception 'More than one arrival matches this appointment. Choose the correct check-in before submitting.'; end if;
 if candidate is null then return d; end if;
 select * into v from customer_visits where id=candidate and salon_id=p_salon for update;
 if v.ticket_id is not null or v.status not in ('waiting','in_service','checkout') or v.appointment_id is distinct from b.id
  or v.customer_id is distinct from canonical_customer then raise exception 'This arrival changed. Refresh Saved tickets.'; end if;
 select draft_id into claimed from pos_portable_draft_attachments where salon_id=p_salon and entity_kind='visit' and entity_id=v.id;
 if claimed is not null and claimed<>d.id then raise exception 'This arrival is already in another ticket. Open Saved tickets.'; end if;
 insert into pos_portable_draft_attachments values(p_salon,'visit',v.id,d.id,now()) on conflict do nothing;
 d.payload:=jsonb_set(d.payload,'{draft}',(d.payload->'draft')||jsonb_build_object('customerVisitId',v.id));
 if jsonb_typeof(d.payload->'customer')='object' then d.payload:=jsonb_set(d.payload,'{customer}',(d.payload->'customer')||jsonb_build_object('visitId',v.id)); end if;
 update pos_portable_shared_drafts set visit_id=v.id,payload=d.payload,updated_at=now() where id=d.id returning * into d;
 return d;
end $$;

create function public.pos_portable_bind_shared_draft_receipt(p_salon uuid,p_draft_id uuid,p_ticket uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare d pos_portable_shared_drafts; v customer_visits; t pos_tickets; b bookings; outcome jsonb;
begin
 select * into d from pos_portable_shared_drafts where id=p_draft_id and salon_id=p_salon for update;
 select * into t from pos_tickets where id=p_ticket and salon_id=p_salon and status='closed' for update;
 if d.id is null or t.id is null or d.state='cancelled' or (d.receipt_id is not null and d.receipt_id<>t.id)
  or (nullif(d.payload#>>'{draft,customerId}','') is not null and (d.payload#>>'{draft,customerId}')::uuid is distinct from t.customer_id) then raise exception 'Receipt and shared customer do not match'; end if;
 if d.visit_id is not null then
  select * into v from customer_visits where id=d.visit_id and salon_id=p_salon for update;
  if v.id is null or v.customer_id is distinct from t.customer_id or (v.ticket_id is not null and v.ticket_id<>t.id)
   or v.status='cancelled' then raise exception 'Shared arrival is unavailable for this receipt'; end if;
  if not (v.status='completed' and v.ticket_id=t.id) then
   if v.status not in ('waiting','in_service','checkout') then raise exception 'Shared arrival is no longer open'; end if;
   outcome:=complete_customer_visit_for_ticket_core(p_salon,t.customer_id,t.id,v.id);
   if coalesce((outcome->>'ok')::boolean,false) is false or nullif(outcome->>'visitId','')::uuid is distinct from v.id then raise exception 'Receipt did not complete its exact shared arrival'; end if;
  end if;
 end if;
 if d.booking_id is not null and nullif(d.payload#>>'{draft,sourceBookingId}','')=d.booking_id::text then
  select * into b from bookings where id=d.booking_id and salon_id=p_salon for update;
  if b.id is null or b.customer_id is distinct from t.customer_id or (b.pos_ticket_id is not null and b.pos_ticket_id<>t.id)
   or b.status in ('cancelled','no_show') or (t.source_booking_id is not null and t.source_booking_id<>b.id) then raise exception 'Receipt and shared appointment do not match'; end if;
  update pos_tickets set source_booking_id=b.id where id=t.id and source_booking_id is null;
  update bookings set pos_ticket_id=t.id where id=b.id and pos_ticket_id is null;
 end if;
 perform pos_portable_complete_linked_drafts(p_salon,t.id,d.visit_id,d.booking_id);
end $$;
revoke all on function public.pos_portable_adopt_shared_draft_arrival(uuid,uuid),public.pos_portable_bind_shared_draft_receipt(uuid,uuid,uuid) from public,anon,authenticated;

-- Preserve every installed receipt/reward/booking rule behind this thin guard.
-- It also protects receipt replay because replay uses this same public entry.
alter function public.submit_pos_portable_receipt(uuid,text,jsonb,date) rename to submit_pos_portable_receipt_before_shared_drafts_20261210;
revoke all on function public.submit_pos_portable_receipt_before_shared_drafts_20261210(uuid,text,jsonb,date) from public,anon,authenticated;
create function public.submit_pos_portable_receipt(p_key_id uuid,p_session_signature text,p_receipt jsonb,p_work_date date default current_date) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon uuid; d pos_portable_shared_drafts; shared uuid; expected integer; result jsonb; fingerprint text; ticket uuid;
 receipt jsonb:=p_receipt; new_customer jsonb; canonical_customer customers;
begin
 shared:=nullif(p_receipt->>'sharedDraftId','')::uuid;
 if shared is null then
  salon:=pos_portable_access_salon_id(p_key_id,p_session_signature);
  if salon is not null and exists(select 1 from pos_portable_draft_attachments a where a.salon_id=salon
   and ((a.entity_kind='visit' and a.entity_id=nullif(p_receipt->>'customerVisitId','')::uuid)
    or (a.entity_kind='booking' and a.entity_id=nullif(p_receipt->>'sourceBookingId','')::uuid))) then
   raise exception 'This customer is already in a shared ticket. Open Saved tickets before submitting.';
  end if;
  return submit_pos_portable_receipt_before_shared_drafts_20261210(p_key_id,p_session_signature,p_receipt,p_work_date);
 end if;
 salon:=pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized'; end if;
 expected:=nullif(p_receipt->>'sharedDraftRevision','')::integer;
 fingerprint:=md5((p_receipt-'sharedDraftRevision'-'liveDraftToken')::text);
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
 perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||salon::text,0));
 select * into d from pos_portable_shared_drafts where id=shared and salon_id=salon for update;
 if d.id is null then raise exception 'Shared ticket not found. Reconnect and refresh Saved tickets.'; end if;
 if d.booking_id is not null and (d.visit_id is null or nullif(d.payload#>>'{draft,sourceBookingId}','') is not null)
  and not coalesce(pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false) then raise exception 'Booking access required for this appointment ticket'; end if;
 if d.state='completed' then
  if d.submit_hash is not null and d.submit_hash<>fingerprint then raise exception 'This ticket has already been submitted. Open Your tickets.'; end if;
  return d.submit_result;
 end if;
 if d.state='cancelled' then raise exception 'This ticket was deleted on another register.'; end if;
 if expected is null or expected<>d.revision then raise exception 'Ticket changed on another register. Refresh Saved tickets before submitting.'; end if;
 if nullif(d.payload#>>'{draft,customerId}','') is distinct from nullif(p_receipt->>'customerId','') then raise exception 'Shared ticket customer changed. Save the ticket before submitting.'; end if;
 if d.visit_id is not null and d.visit_id is distinct from nullif(p_receipt->>'customerVisitId','')::uuid then raise exception 'Shared check-in does not match this receipt'; end if;
 if d.booking_id is not null and d.booking_id is distinct from nullif(p_receipt->>'sourceBookingId','')::uuid
  and d.visit_id is null then raise exception 'Shared appointment does not match this receipt'; end if;
 if d.visit_id is null then
  d:=pos_portable_adopt_shared_draft_arrival(salon,d.id);
  if nullif(p_receipt->>'customerVisitId','') is not null and d.visit_id is distinct from (p_receipt->>'customerVisitId')::uuid then raise exception 'Shared check-in does not match this receipt'; end if;
  if d.visit_id is not null then receipt:=receipt||jsonb_build_object('customerVisitId',d.visit_id); end if;
 end if;
 if jsonb_typeof(p_receipt->'newCustomer')='object' then
  if nullif(p_receipt->>'customerId','') is not null or d.payload#>'{draft,newCustomer}' is distinct from p_receipt->'newCustomer' then
   raise exception 'New customer details changed. Save the ticket before submitting.';
  end if;
  new_customer:=create_pos_portable_customer(p_key_id,p_session_signature,p_receipt->'newCustomer'->>'name',p_receipt->'newCustomer'->>'phone',p_receipt->'newCustomer'->>'email');
  if nullif(new_customer->>'id','') is null then raise exception 'Unable to create customer'; end if;
  receipt:=receipt||jsonb_build_object('customerId',new_customer->>'id');
 end if;
 result:=submit_pos_portable_receipt_before_shared_drafts_20261210(p_key_id,p_session_signature,receipt,p_work_date);
 ticket:=nullif(result->>'ticketId','')::uuid;
 if ticket is null or not exists(select 1 from pos_tickets where id=ticket and salon_id=salon and status='closed') then raise exception 'Receipt was not completed'; end if;
 perform pos_portable_bind_shared_draft_receipt(salon,d.id,ticket);
 select c.* into canonical_customer from customers c join pos_tickets t on t.customer_id=c.id and t.salon_id=c.location_id where t.id=ticket and t.salon_id=salon;
 if canonical_customer.id is not null then
  d.payload:=jsonb_set(d.payload,'{draft}',((d.payload->'draft')-'newCustomer')||jsonb_build_object('customerId',canonical_customer.id,'customerName',canonical_customer.name,'customerLookup',coalesce(canonical_customer.phone,'')));
  d.payload:=jsonb_set(d.payload,'{customer}',jsonb_build_object('id',canonical_customer.id,'name',canonical_customer.name,'phone',canonical_customer.phone,'visitId',d.visit_id));
 end if;
 update pos_portable_shared_drafts set state='completed',receipt_id=ticket,submit_hash=fingerprint,submit_result=result,
  payload=d.payload,revision=case when state='completed' then revision else revision+1 end,updated_at=now() where id=shared;
 return result;
end $$;

revoke all on function public.get_pos_portable_shared_drafts(uuid,text),public.save_pos_portable_shared_draft(uuid,text,uuid,integer,jsonb,text,text,uuid,uuid),public.cancel_pos_portable_shared_draft(uuid,text,uuid,integer),public.get_pos_portable_waiting_queue_v2(uuid,text),public.submit_pos_portable_receipt(uuid,text,jsonb,date) from public;
grant execute on function public.get_pos_portable_shared_drafts(uuid,text),public.save_pos_portable_shared_draft(uuid,text,uuid,integer,jsonb,text,text,uuid,uuid),public.cancel_pos_portable_shared_draft(uuid,text,uuid,integer),public.get_pos_portable_waiting_queue_v2(uuid,text),public.submit_pos_portable_receipt(uuid,text,jsonb,date) to anon,authenticated;
revoke all on function public.pos_portable_complete_linked_drafts(uuid,uuid,uuid,uuid),public.pos_portable_shared_draft_receipt_trigger() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
