begin;

alter table public.booking_deposit_orders
 add column manual_creator_user_id uuid references public.users(id),
 add column manual_entry text check(manual_entry in ('owner','staff','portable')),
 add column manual_expires_at timestamptz,
 add column manual_receipt_email text,
 add column manual_checkout_started_at timestamptz;

create function public.manual_booking_deposit_required(p_salon uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select public.public_booking_deposit(p_salon) is not null and exists(
  select 1 from public.booking_deposit_subscriptions where salon_id=p_salon and booking_scope='all');
$$;
revoke all on function public.manual_booking_deposit_required(uuid) from public,anon,authenticated;
grant execute on function public.manual_booking_deposit_required(uuid) to service_role;

create function public.release_expired_manual_booking_deposits(p_salon uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.booking_deposit_orders%rowtype; released integer:=0;
begin
 for o in select * from public.booking_deposit_orders where salon_id=p_salon and manual_entry is not null
 and status='pending' and result is null and manual_expires_at<=now() for update skip locked loop
  update public.booking_deposit_orders set status='expired' where id=o.id;
  update public.bookings set status='cancelled',confirmation_status='expired',cancellation_reason='Payment hold expired.',cancelled_at=now()
   where id=o.booking_id and salon_id=p_salon and status='pending' and payment_status='pending';
  if found then
   update public.booking_lines set line_status='cancelled' where booking_id=o.booking_id and salon_id=p_salon;
   released:=released+1;
  end if;
 end loop;
 return released;
end $$;
revoke all on function public.release_expired_manual_booking_deposits(uuid) from public,anon,authenticated;
grant execute on function public.release_expired_manual_booking_deposits(uuid) to service_role;

create function public.prepare_manual_booking_deposit(p_salon uuid,p_creator uuid,p_entry text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare config jsonb; setting public.booking_settings%rowtype; svc public.services%rowtype; selected public.customers%rowtype;
 plan jsonb; planned jsonb; plan_services uuid[]; own_staff uuid; creator_auth uuid; booking uuid;
 starts timestamptz; cursor_at timestamptz; ids jsonb; staff_ids jsonb; parent_ids jsonb; owner_lines jsonb; customer jsonb:=coalesce(p_input->'customer','{}');
 lines jsonb:='[]'; customer_id uuid; customer_user uuid; identity_result jsonb;
 price numeric; total_cents integer:=0; amount_cents integer; idx integer:=0;
 manual_request_key text; fingerprint text; mode text; source text; args jsonb; o public.booking_deposit_orders%rowtype;
 reference_type text; reference_id uuid; legacy_request public.salon_profile_booking_requests%rowtype;
 manage_token text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
 if p_entry is null or p_entry not in ('owner','staff','portable') or p_creator is null then raise exception 'Verified booking operator required' using errcode='42501'; end if;
 select auth_user_id into creator_auth from public.users where id=p_creator and status='active';
 if creator_auth is null then raise exception 'Active booking operator required' using errcode='42501'; end if;
 if p_entry='staff' then
  perform pg_advisory_xact_lock(hashtextextended('staff-create-permission:'||p_salon::text,0));
  own_staff:=public.current_user_staff_id_for_salon(p_salon);
  if own_staff is null or not coalesce((public.salon_staff_booking_creation(p_salon)->>'enabled')::boolean,false)
   then raise exception 'Staff appointment creation is not available' using errcode='42501'; end if;
 elsif not coalesce(public.lifecycle_user_is_salon_owner(p_salon,p_creator,false),false)
  and not (p_entry='owner' and public.user_has_salon_permission(p_salon,array['booking.manage']::text[]))
  then raise exception 'Booking operator is not authorized for this salon' using errcode='42501';
 end if;
 if not public.salon_is_operational(p_salon) then raise exception 'This salon is not active'; end if;
 config:=public.public_booking_deposit(p_salon);
 if not public.manual_booking_deposit_required(p_salon) then return jsonb_build_object('required',false); end if;
 if length(coalesce(p_input->>'idempotencyKey','')) not between 10 and 150 then raise exception 'A booking request key is required'; end if;
 ids:=p_input->'serviceIds';staff_ids:=coalesce(p_input->'staffIds','[]');
 if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids) not between 1 and 20
 or jsonb_typeof(staff_ids) is distinct from 'array' then raise exception 'Choose valid services'; end if;
 if p_entry='owner' then
  reference_type:=nullif(btrim(p_input->>'sourceReferenceType'),'');reference_id:=nullif(p_input->>'sourceReferenceId','')::uuid;
  if reference_type='salon_profile_booking_request' then
   if reference_id is null then raise exception 'This booking request is no longer available.';end if;
   perform pg_advisory_xact_lock(hashtextextended('booking-request:'||p_salon::text||':'||reference_id::text,0));
  end if;
 end if;
 manual_request_key:='manual:'||p_creator::text||':'||(p_input->>'idempotencyKey');
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('creator',p_creator,'entry',p_entry,'input',p_input)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('manual-booking-deposit:'||p_salon::text||':'||manual_request_key,0));
 select * into o from public.booking_deposit_orders where salon_id=p_salon and booking_deposit_orders.request_key=manual_request_key for update;
 if found then
  if o.request_hash<>fingerprint then raise exception 'This booking request changed. Reopen the form before creating another payment link.'; end if;
  if o.status in ('expired','refunded','refund_pending') or (o.result is null and o.manual_expires_at<=now()) then raise exception 'This payment hold has ended. Create a new appointment.'; end if;
  return jsonb_build_object('required',true,'paymentRequired',true,'bookingId',o.booking_id,'orderToken',o.token,'expiresAt',o.manual_expires_at);
 end if;
 -- Match owner/POS identity -> schedule ordering, including selected-customer
 -- row locks and the phone resolver's reentrant salon identity lock.
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon::text,0));
 perform public.release_expired_manual_booking_deposits(p_salon);
 perform pg_advisory_xact_lock(hashtextextended('booking-schedule:'||p_salon::text,0));
 if reference_type='salon_profile_booking_request' then
  select * into legacy_request from public.salon_profile_booking_requests where id=reference_id and salon_id=p_salon for update;
  if not found or legacy_request.status<>'requested' or legacy_request.customer_user_id is null then raise exception 'This booking request is no longer available.';end if;
  select payment.* into o from public.booking_deposit_orders payment join public.bookings b on b.id=payment.booking_id
   where payment.salon_id=p_salon and payment.manual_entry is not null and b.source_reference_type=reference_type and b.source_reference_id=reference_id
   and b.status not in ('cancelled','no_show') and payment.status in ('pending','paid','test_completed') for update of payment;
  if found then
   if o.args->'manual_request_input' is distinct from (p_input-'idempotencyKey') then raise exception 'This request already has a different payment hold. Open its linked appointment instead.';end if;
   return jsonb_build_object('required',true,'paymentRequired',true,'bookingId',o.booking_id,'orderToken',o.token,'expiresAt',o.manual_expires_at);
  end if;
  if exists(select 1 from public.bookings where salon_id=p_salon and source_reference_type=reference_type and source_reference_id=reference_id and status not in ('cancelled','no_show'))
   then raise exception 'This request already has an appointment. Open its linked appointment instead.';end if;
 end if;
 select * into setting from public.booking_settings where salon_id=p_salon;
 starts:=(p_input->>'startAt')::timestamptz;
 if starts is null or starts<=now() then raise exception 'Choose a future appointment time'; end if;
 plan_services:=array(select value::uuid from jsonb_array_elements_text(ids));
 parent_ids:=p_input->'parentServiceIds';
 if parent_ids is not null and jsonb_typeof(parent_ids)='array' and jsonb_array_length(parent_ids)<>jsonb_array_length(ids) then raise exception 'Check the selected add-on services';end if;
 if parent_ids is not null and jsonb_typeof(parent_ids)='array' and exists(select 1 from jsonb_array_elements_text(parent_ids) as parent(value) where nullif(parent.value,'') is not null) then
  if to_regprocedure('public.plan_owner_booking_services(uuid,timestamp with time zone,jsonb,uuid)') is null then raise exception 'Apply the latest booking update before using add-ons';end if;
  select jsonb_agg(jsonb_build_object('serviceId',v.value,'staffId',staff_ids->>((v.ordinality-1)::integer),'parentServiceId',parent_ids->>((v.ordinality-1)::integer)) order by v.ordinality)
   into owner_lines from jsonb_array_elements_text(ids) with ordinality as v(value,ordinality);
  execute 'select public.plan_owner_booking_services($1,$2,$3,null)' into plan using p_salon,starts,owner_lines;
 else plan:=public.plan_portable_booking_services(p_salon,plan_services,null,starts,null,staff_ids);end if;
 if plan is null or jsonb_typeof(plan->'lines') is distinct from 'array' then raise exception 'This time is unavailable. Choose another time or professional';end if;
 cursor_at:=(plan->>'endAt')::timestamptz;
 for planned in select value from jsonb_array_elements(plan->'lines') loop
  select * into svc from public.services where id=(planned->>'serviceId')::uuid and salon_id=p_salon and is_active;
  if not found then raise exception 'A selected service is no longer available';end if;
  price:=(planned->>'price')::numeric;
  lines:=lines||jsonb_build_array(jsonb_build_object('service_id',svc.id,'service_name_snapshot',planned->>'serviceName','service_category_snapshot',planned->>'category',
   'service_description_snapshot',planned->>'description','line_type',case when nullif(parent_ids->>idx,'') is not null or svc.booking_parent_service_id is not null then 'add_on' else 'service' end,
   'unit_price',price,'quantity',1,'duration_minutes',(planned->>'durationMinutes')::integer,'cleanup_buffer_minutes',(planned->>'bufferMinutes')::integer,'display_order',idx,
   'parent_display_order',case when parent_ids is not null and nullif(parent_ids->>idx,'') is not null then (select ordinality::integer-1 from jsonb_array_elements_text(ids) with ordinality as parent(value,ordinality) where parent.value=parent_ids->>idx limit 1) end,
   'assigned_staff_id',(planned->>'staffId')::uuid,'scheduled_start_at',(planned->>'startAt')::timestamptz,'scheduled_end_at',(planned->>'endAt')::timestamptz));
  total_cents:=total_cents+round(price*100)::integer;idx:=idx+1;
 end loop;
 amount_cents:=least(total_cents,case config->>'mode' when 'full' then total_cents when 'percent' then round(total_cents*(config->>'value')::numeric/100)::integer else round((config->>'value')::numeric*100)::integer end);
 if amount_cents<50 then raise exception 'This payment must be at least $0.50. Review the payment settings.'; end if;
 customer_id:=nullif(customer->>'customerId','')::uuid;customer_user:=nullif(customer->>'customerUserId','')::uuid;
 if customer_id is not null then
  select * into selected from public.customers where id=customer_id and location_id=p_salon and status='active' for update;
  if not found then raise exception 'Customer must belong to this salon'; end if;
  if p_entry='staff' and (lower(btrim(selected.name)) is distinct from lower(btrim(customer->>'name')) or
    (selected.phone is not null and case when public.staff_customer_contacts_enabled(p_salon)
      then regexp_replace(selected.phone,'[^0-9]','','g') is distinct from regexp_replace(coalesce(customer->>'phone',''),'[^0-9]','','g')
      else public.staff_customer_phone_key(selected.phone) is distinct from public.staff_customer_phone_key(customer->>'phone') end))
   then raise exception 'Check the selected customer name and phone' using errcode='42501'; end if;
  if customer_user is not null and selected.customer_user_id is not null and selected.customer_user_id<>customer_user then raise exception 'Customer belongs to another account'; end if;
  customer_user:=selected.customer_user_id;
 else
  if nullif(btrim(customer->>'name'),'') is null or length(regexp_replace(coalesce(customer->>'phone',''),'[^0-9]','','g'))<7 then raise exception 'Enter customer name and phone'; end if;
  if p_entry='staff' then customer_user:=null;end if;
  identity_result:=public.create_booking_customer_identity(p_salon,customer->>'name',customer->>'phone',customer->>'email',customer_user,p_creator,
    case when p_entry='portable' then 'pos' else 'owner_booking' end);
  customer_id:=(identity_result->'customer'->>'id')::uuid;
  select * into selected from public.customers where id=customer_id and location_id=p_salon;
  customer_user:=selected.customer_user_id;
 end if;
 if reference_type='salon_profile_booking_request' and customer_user is distinct from legacy_request.customer_user_id
  then raise exception 'This booking request belongs to another customer.';end if;
 mode:=case when p_entry='owner' and p_input->>'confirmationMode' in ('instant_booking','request_confirmation') then p_input->>'confirmationMode' else coalesce(setting.confirmation_mode,'request_confirmation') end;
 source:=case when p_entry='owner' and p_input->>'source' in ('public_profile','explore','owner_manual','staff_manual','phone','walk_in','legacy_request','pos') then p_input->>'source'
  when p_entry='staff' then 'staff_manual' when p_entry='portable' then 'pos' else 'owner_manual' end;
 booking:=public.create_canonical_booking_internal(case p_entry when 'staff' then 'staff' when 'portable' then 'pos' else 'manager' end,
  mode,'requested',customer_id,customer_user,cursor_at,manual_request_key,p_input->>'internalNotes',lines,null,p_input->>'publicNotes',p_salon,source,starts,'pending');
 update public.bookings set payment_status='pending',created_by_user_id=p_creator,updated_by_user_id=p_creator,
  staff_id=nullif(lines->0->>'assigned_staff_id','')::uuid,salon_timezone_snapshot=setting.timezone_iana,
  customer_cancellation_token_hash=manage_token,source_reference_type=reference_type,source_reference_id=reference_id where id=booking;
 args:=jsonb_build_object('p_salon_id',p_salon,'p_customer_id',customer_id,'p_customer_user_id',customer_user,
  'p_start_at',starts,'p_end_at',cursor_at,'p_lines',lines,'customer_name',selected.name,'p_confirmation_mode',mode,'manage_token',manage_token,
  'p_source',source,'p_source_reference_type',reference_type,'p_source_reference_id',reference_id,'manual_request_input',p_input-'idempotencyKey');
 insert into public.booking_deposit_orders(salon_id,actor_id,request_key,request_hash,args,total_cents,amount_cents,mode,checkout,stripe_account,is_test,
  booking_id,manual_creator_user_id,manual_entry,manual_expires_at)
 select p_salon,customer_user,manual_request_key,fingerprint,args,total_cents,amount_cents,config->>'mode',
  case when config->>'checkout'='embedded' then 'embedded' else 'hosted' end,
  case when (config->>'testMode')::boolean then 'test' else p.stripe_account end,(config->>'testMode')::boolean,
  booking,p_creator,p_entry,now()+interval '30 minutes'
 from public.booking_deposit_subscriptions p where p.salon_id=p_salon returning * into o;
 if to_regclass('public.booking_message_outbox') is not null then
  update public.booking_message_outbox set state='skipped',detail='Awaiting required deposit',updated_at=now()
   where booking_id=booking and state in ('pending','unconfigured');
 end if;
 return jsonb_build_object('required',true,'paymentRequired',true,'bookingId',booking,'orderToken',o.token,'expiresAt',o.manual_expires_at);
end $$;
revoke all on function public.prepare_manual_booking_deposit(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.prepare_manual_booking_deposit(uuid,uuid,text,jsonb) to service_role;

-- Preserve the real authenticated session for staff and delegated managers.
-- Caller-controlled creator IDs are never accepted through this public wrapper.
create function public.prepare_authenticated_booking_deposit(p_salon uuid,p_entry text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.current_public_user_id();
begin
 if actor is null or p_entry is null or p_entry not in ('owner','staff') then raise exception 'Authenticated booking operator required' using errcode='42501';end if;
 return public.prepare_manual_booking_deposit(p_salon,actor,p_entry,p_input);
end $$;
revoke all on function public.prepare_authenticated_booking_deposit(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.prepare_authenticated_booking_deposit(uuid,text,jsonb) to authenticated;

create function public.read_manual_booking_deposit_link(p_salon uuid,p_booking uuid,p_actor uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor_auth uuid; o public.booking_deposit_orders%rowtype;
begin
 select auth_user_id into actor_auth from public.users where id=p_actor and status='active';
 if actor_auth is null then raise exception 'Verified booking operator required' using errcode='42501';end if;
 select * into o from public.booking_deposit_orders where booking_id=p_booking and salon_id=p_salon and manual_entry is not null;
 if not found then return null;end if;
 if not public.user_has_salon_permission(p_salon,array['booking.manage']::text[])
 and not coalesce(public.lifecycle_user_is_salon_owner(p_salon,p_actor,false),false)
 and not (o.manual_creator_user_id=p_actor and public.current_user_staff_id_for_salon(p_salon) is not null)
 then raise exception 'Not authorized' using errcode='42501';end if;
 perform public.release_expired_manual_booking_deposits(p_salon);
 select * into o from public.booking_deposit_orders where id=o.id;
 return jsonb_build_object('orderToken',o.token,'expiresAt',o.manual_expires_at,'status',case when o.result is not null then 'complete' else o.status end);
end $$;
revoke all on function public.read_manual_booking_deposit_link(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_manual_booking_deposit_link(uuid,uuid,uuid) to service_role;

create function public.read_authenticated_manual_booking_deposit(p_salon uuid,p_booking uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.current_public_user_id();
begin
 if actor is null then raise exception 'Authenticated booking operator required' using errcode='42501';end if;
 return public.read_manual_booking_deposit_link(p_salon,p_booking,actor);
end $$;
revoke all on function public.read_authenticated_manual_booking_deposit(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.read_authenticated_manual_booking_deposit(uuid,uuid) to authenticated;

-- Preserve every existing public/paid order's finalization and refund path.
alter function public.booking_deposit_finalize(uuid) rename to booking_deposit_finalize_before_manual_scope;
revoke all on function public.booking_deposit_finalize_before_manual_scope(uuid) from public,anon,authenticated,service_role;
create function public.booking_deposit_finalize(p_order uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.booking_deposit_orders%rowtype; b public.bookings%rowtype; a jsonb; r jsonb; desired text;
 legacy_request public.salon_profile_booking_requests%rowtype; request_valid boolean:=true;
begin
 select * into o from public.booking_deposit_orders where id=p_order;
 if o.manual_entry is not null and o.args->>'p_source_reference_type'='salon_profile_booking_request' then
  perform pg_advisory_xact_lock(hashtextextended('booking-request:'||o.salon_id::text||':'||(o.args->>'p_source_reference_id'),0));
 end if;
 select * into o from public.booking_deposit_orders where id=p_order for update;
 if o.id is null then raise exception 'Payment was not found';end if;
 if o.manual_entry is null then return public.booking_deposit_finalize_before_manual_scope(p_order);end if;
 if o.result is not null then return o.result;end if;
 if o.status='refund_pending' then return jsonb_build_object('refund',true);end if;
 if (not o.is_test and (o.status<>'paid' or o.stripe_intent is null)) or (o.is_test and o.status<>'pending') then raise exception 'Verified payment required';end if;
 if o.is_test and public.public_booking_deposit(o.salon_id)->>'testMode' is distinct from 'true' then raise exception 'Test checkout is no longer enabled';end if;
 select * into b from public.bookings where id=o.booking_id and salon_id=o.salon_id for update;a:=o.args;
 if a->>'p_source_reference_type'='salon_profile_booking_request' then
  select * into legacy_request from public.salon_profile_booking_requests where id=(a->>'p_source_reference_id')::uuid and salon_id=o.salon_id for update;
  request_valid:=found and legacy_request.status='requested' and legacy_request.customer_user_id is not null and legacy_request.customer_user_id=b.customer_user_id;
 end if;
 if b.id is null or b.status<>'pending' or not request_valid or o.manual_expires_at<=now() or b.customer_id is distinct from (a->>'p_customer_id')::uuid
 or b.start_at is distinct from (a->>'p_start_at')::timestamptz or b.end_at is distinct from (a->>'p_end_at')::timestamptz
 or b.customer_user_id is distinct from nullif(a->>'p_customer_user_id','')::uuid
 or b.source is distinct from a->>'p_source' or b.source_reference_type is distinct from a->>'p_source_reference_type'
 or b.source_reference_id is distinct from nullif(a->>'p_source_reference_id','')::uuid
 or (select count(*) from public.booking_lines where booking_id=b.id and line_status<>'cancelled')<>jsonb_array_length(a->'p_lines')
 or exists(select 1 from jsonb_array_elements(a->'p_lines') q where not exists(
   select 1 from public.booking_lines l where l.booking_id=b.id and l.display_order=(q->>'display_order')::integer
   and l.service_id=(q->>'service_id')::uuid and l.assigned_staff_id=(q->>'assigned_staff_id')::uuid
   and l.unit_price=(q->>'unit_price')::numeric and l.quantity=1 and l.line_type=q->>'line_type'
   and l.duration_minutes=(q->>'duration_minutes')::integer and l.cleanup_buffer_minutes=(q->>'cleanup_buffer_minutes')::integer
   and l.scheduled_start_at=(q->>'scheduled_start_at')::timestamptz
   and l.scheduled_end_at=(q->>'scheduled_end_at')::timestamptz and l.line_status<>'cancelled'))
 or o.refunded_cents>0 then
  if o.is_test then raise exception 'The appointment changed or the payment hold ended';end if;
  update public.booking_deposit_orders set status='refund_pending' where id=o.id;
  update public.bookings set status='cancelled',confirmation_status='cancelled',cancellation_reason='Payment quote changed or the hold ended.',cancelled_at=coalesce(cancelled_at,now())
   where id=o.booking_id and status='pending';
  if found then update public.booking_lines set line_status='cancelled' where booking_id=o.booking_id;end if;
  return jsonb_build_object('refund',true);
 end if;
 desired:=case when a->>'p_confirmation_mode'='instant_booking' then 'confirmed' else 'pending' end;
 r:=jsonb_build_object('ok',true,'booking_id',b.id,'manage_token',a->>'manage_token','status',desired,
  'confirmation_status',case when desired='confirmed' then 'confirmed' else 'requested' end);
 update public.booking_deposit_orders set result=r,status=case when o.is_test then 'test_completed' else status end where id=o.id;
 update public.bookings set status=desired,confirmation_status=r->>'confirmation_status',payment_status=case when o.is_test then 'not_required' else 'paid' end,
  deposit_paid_cents=case when o.is_test then 0 else o.amount_cents end,deposit_receipt_url=o.receipt_url,
  deposit_policy_snapshot=jsonb_build_object('mode',o.mode,'total_cents',o.total_cents,'amount_cents',o.amount_cents,'currency','usd','test',o.is_test)
  where id=b.id;
 if a->>'p_source_reference_type'='salon_profile_booking_request' then
  update public.salon_profile_booking_requests set status='approved' where id=legacy_request.id and salon_id=o.salon_id and status='requested';
 end if;
 if to_regclass('public.booking_message_outbox') is not null then
  update public.booking_message_outbox set state='pending',detail=null,updated_at=now()
   where booking_id=b.id and state='skipped' and detail='Awaiting required deposit'
   and (event_key=desired||':'||(r->>'confirmation_status')||':'||extract(epoch from b.start_at)::text
    or event_key=desired||':'||(r->>'confirmation_status')||':'||extract(epoch from b.start_at)::text||':customer:'||b.customer_id::text);
 end if;
 return r;
end $$;
revoke all on function public.booking_deposit_finalize(uuid) from public,anon,authenticated;
grant execute on function public.booking_deposit_finalize(uuid) to service_role;

create function public.cancel_manual_booking_deposit(p_token uuid,p_session_expired boolean default false) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.booking_deposit_orders%rowtype;
begin
 select * into o from public.booking_deposit_orders where token=p_token and manual_entry is not null for update;
 if o.id is null or o.status<>'pending' or o.result is not null or (o.stripe_session is not null and not p_session_expired) then return false;end if;
 update public.booking_deposit_orders set manual_expires_at=now()-interval '1 second' where id=o.id;
 perform public.release_expired_manual_booking_deposits(o.salon_id);return true;
end $$;
revoke all on function public.cancel_manual_booking_deposit(uuid,boolean) from public,anon,authenticated;
grant execute on function public.cancel_manual_booking_deposit(uuid,boolean) to service_role;

create function public.guard_manual_booking_payment() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select 1 from public.booking_deposit_orders o where o.booking_id=new.id and o.manual_entry is not null and o.result is null
  and ((new.status not in ('pending','cancelled')) or new.confirmation_status='confirmed'
   or new.pos_ticket_id is not null or (new.payment_status is distinct from old.payment_status
   and new.payment_status in ('paid','authorized','waived') and o.status not in ('paid','refunded'))))
 then raise exception 'Customer payment must be verified before confirming this appointment';end if;
 return new;
end $$;
revoke all on function public.guard_manual_booking_payment() from public,anon,authenticated,service_role;
create trigger guard_manual_booking_payment before update of status,payment_status,confirmation_status,pos_ticket_id on public.bookings
 for each row execute function public.guard_manual_booking_payment();

-- Staff must use its authorized quote API for all-bookings payment scope.
do $$declare definition text;amended text;begin
 definition:=pg_get_functiondef('public.create_staff_appointment(uuid,jsonb)'::regprocedure);
 amended:=replace(definition,'coalesce(settings.payment_required_enabled,false) or coalesce(settings.deposit_required_enabled,false)',
  'public.manual_booking_deposit_required(p_salon)');
 if amended=definition then raise exception 'Review the installed staff payment guard';end if;
 execute amended;
end $$;

-- Older Portable versions remain compatible for online-only scope; they cannot
-- create an unpaid appointment when the owner chose all appointments.
do $$declare definition text;amended text;begin
 definition:=pg_get_functiondef('public.create_pos_portable_appointment_v2(uuid,text,text,text,text,uuid,uuid,timestamp with time zone,uuid)'::regprocedure);
 amended:=replace(definition,'coalesce(settings.payment_required_enabled,false) or coalesce(settings.deposit_required_enabled,false)',
  'public.manual_booking_deposit_required(salon)');
 if amended=definition then raise exception 'Review the installed Portable payment guard';end if;
 execute amended;
end $$;

alter function public.create_pos_portable_appointment_v3(uuid,text,jsonb) rename to create_pos_portable_appointment_v3_before_deposit_scope;
revoke all on function public.create_pos_portable_appointment_v3_before_deposit_scope(uuid,text,jsonb) from public,anon,authenticated,service_role;
create function public.create_pos_portable_appointment_v3(p_key_id uuid,p_session_signature text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare salon uuid; creator uuid; config jsonb; services jsonb; staff_ids jsonb;
begin
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.create') then raise exception 'Not authorized' using errcode='42501';end if;
 config:=public.public_booking_deposit(salon);
 if not public.manual_booking_deposit_required(salon) then return public.create_pos_portable_appointment_v3_before_deposit_scope(p_key_id,p_session_signature,p_payload);end if;
 select created_by into creator from public.pos_portable_access_keys where id=p_key_id and salon_id=salon and is_active;
 services:=case when jsonb_typeof(p_payload->'serviceIds')='array' then p_payload->'serviceIds' else jsonb_build_array(p_payload->>'serviceId') end;
 staff_ids:=case when jsonb_typeof(p_payload->'staffIds')='array' then p_payload->'staffIds' else
  (select jsonb_agg(p_payload->>'staffId') from jsonb_array_elements(services)) end;
 return public.prepare_manual_booking_deposit(salon,creator,'portable',jsonb_build_object(
  'customer',jsonb_build_object('customerId',p_payload->>'customerId','name',p_payload->>'customerName','phone',p_payload->>'customerPhone','email',p_payload->>'customerEmail'),
  'serviceIds',services,'staffIds',staff_ids,'parentServiceIds',p_payload->'parentServiceIds','startAt',p_payload->>'startAt',
  'idempotencyKey',coalesce(p_payload->>'idempotencyKey',p_payload->>'requestId',p_payload->>'key'),'publicNotes',p_payload->>'notes'));
end $$;
revoke all on function public.create_pos_portable_appointment_v3(uuid,text,jsonb) from public;
grant execute on function public.create_pos_portable_appointment_v3(uuid,text,jsonb) to anon,authenticated;

-- Add a checkout request key only at the booking call, after the offline
-- operation's original payload fingerprint and prior-result lookup are checked.
do $patch$ declare definition text;amended text;begin
 if to_regprocedure('public.replay_pos_portable_operation(uuid,text,uuid,text,timestamp with time zone,jsonb)') is not null then
  definition:=pg_get_functiondef('public.replay_pos_portable_operation(uuid,text,uuid,text,timestamp with time zone,jsonb)'::regprocedure);
  amended:=replace(definition,'public.create_pos_portable_appointment_v3(p_key_id,p_session_signature,p_payload);',
   'public.create_pos_portable_appointment_v3(p_key_id,p_session_signature,p_payload||jsonb_build_object(''idempotencyKey'',coalesce(p_payload->>''idempotencyKey'',p_payload->>''requestId'',p_payload->>''key'',p_operation_id::text)));');
  if amended=definition then raise exception 'Review the installed Portable booking replay';end if;
  execute amended;
 end if;
end $patch$;

create function public.read_pos_portable_manual_booking_deposit(p_key_id uuid,p_session_signature text,p_booking uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare salon uuid;creator uuid;
begin
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.create') then raise exception 'Not authorized' using errcode='42501';end if;
 select created_by into creator from public.pos_portable_access_keys where id=p_key_id and salon_id=salon and is_active;
 return public.read_manual_booking_deposit_link(salon,p_booking,creator);
end $$;
revoke all on function public.read_pos_portable_manual_booking_deposit(uuid,text,uuid) from public;
grant execute on function public.read_pos_portable_manual_booking_deposit(uuid,text,uuid) to anon,authenticated;

-- Preserve the authorized Portable policy response and add the effective payment
-- gate so offline clients can require a trusted reservation before checkout.
alter function public.get_pos_portable_booking_policy(uuid,text) rename to get_pos_portable_booking_policy_before_deposit_scope;
revoke all on function public.get_pos_portable_booking_policy_before_deposit_scope(uuid,text) from public,anon,authenticated,service_role;
create function public.get_pos_portable_booking_policy(p_key_id uuid,p_session_signature text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare policy jsonb; salon uuid;
begin
 policy:=public.get_pos_portable_booking_policy_before_deposit_scope(p_key_id,p_session_signature);
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null then raise exception 'Not authorized' using errcode='42501';end if;
 return policy||jsonb_build_object('manualDepositRequired',public.manual_booking_deposit_required(salon));
end $$;
revoke all on function public.get_pos_portable_booking_policy(uuid,text) from public;
grant execute on function public.get_pos_portable_booking_policy(uuid,text) to anon,authenticated;

-- Required-payment holds must not announce an appointment before checkout. Keep
-- the installed templates, contact privacy and BookSMS gates unchanged.
do $patch$ declare definition text;amended text;begin
 if to_regprocedure('public.enqueue_booking_message()') is not null then
  definition:=pg_get_functiondef('public.enqueue_booking_message()'::regprocedure);
  amended:=replace(definition,'if TG_OP=''UPDATE''',
   'if exists(select 1 from public.booking_deposit_orders where booking_id=new.id and manual_entry is not null and result is null) then return new;end if; if TG_OP=''UPDATE''');
  amended:=replace(amended,'(new.status,new.start_at,new.confirmation_status,new.customer_id)','(new.status,new.start_at,new.confirmation_status,new.customer_id,new.payment_status)');
  amended:=replace(amended,'(old.status,old.start_at,old.confirmation_status,old.customer_id)','(old.status,old.start_at,old.confirmation_status,old.customer_id,old.payment_status)');
  amended:=replace(amended,'(new.status,new.start_at,new.confirmation_status)','(new.status,new.start_at,new.confirmation_status,new.payment_status)');
  amended:=replace(amended,'(old.status,old.start_at,old.confirmation_status)','(old.status,old.start_at,old.confirmation_status,old.payment_status)');
  if amended=definition then raise exception 'Review the installed booking notification trigger';end if;
  execute amended;
  drop trigger enqueue_booking_message on public.bookings;
  create trigger enqueue_booking_message after insert or update of status,start_at,confirmation_status,customer_id,payment_status on public.bookings
   for each row execute function public.enqueue_booking_message();
 end if;
 if to_regprocedure('public.claim_booking_messages(integer,boolean,boolean)') is not null then
  definition:=pg_get_functiondef('public.claim_booking_messages(integer,boolean,boolean)'::regprocedure);
  amended:=replace(definition,'begin',
   'begin update public.booking_message_outbox m set state=''skipped'',detail=''Awaiting required deposit'',updated_at=now() where m.state in (''pending'',''unconfigured'') and exists(select 1 from public.booking_deposit_orders o where o.booking_id=m.booking_id and o.manual_entry is not null and o.result is null);');
  if amended=definition then raise exception 'Review the installed booking message worker';end if;
  execute amended;
 end if;
end $patch$;

notify pgrst,'reload schema';
commit;
