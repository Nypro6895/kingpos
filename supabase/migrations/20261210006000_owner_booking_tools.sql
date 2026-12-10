begin;

-- Extend the existing backtracking planner; legacy eight-argument callers keep
-- their existing independent-service behavior. p_used already records the
-- chosen staff at each preceding service index, so children can reuse it.
do $patch$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.walk_portable_service_plan(uuid,uuid[],uuid[],timestamptz,uuid,integer,uuid[],integer)'::regprocedure),chr(13),'');
 definition:=replace(definition,'p_budget integer)','p_budget integer, p_parents integer[])');
 if position('p_parents integer[]' in definition)=0 then raise exception 'Booking planner signature changed'; end if;
 anchor:='and (p_staffs[p_index] is null or s.id=p_staffs[p_index])';
 if position(anchor in definition)=0 then raise exception 'Booking planner eligibility changed'; end if;
 definition:=replace(definition,anchor,anchor||E'\n     and (p_parents[p_index] is null or s.id=p_used[p_parents[p_index]])');
 anchor:='p_index+1,array_append(p_used,candidate.id),p_budget-spent)';
 if position(anchor in definition)=0 then raise exception 'Booking planner recursion changed'; end if;
 definition:=replace(definition,anchor,'p_index+1,array_append(p_used,candidate.id),p_budget-spent,p_parents)');
 execute definition;
end $patch$;
revoke all on function public.walk_portable_service_plan(uuid,uuid[],uuid[],timestamptz,uuid,integer,uuid[],integer,integer[]) from public,anon,authenticated;

create function public.plan_owner_booking_services(p_salon uuid,p_start timestamptz,p_lines jsonb,p_ignore uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare selected_service_ids uuid[]; requested uuid[]; parents integer[]; entry jsonb; service public.services;
 parent_index integer; idx integer:=0; result jsonb; lines jsonb; shared uuid; names text;
begin
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 20 then raise exception 'Choose between 1 and 20 services.'; end if;
 selected_service_ids:=array(select (value->>'serviceId')::uuid from jsonb_array_elements(p_lines));
 requested:=array(select nullif(value->>'staffId','')::uuid from jsonb_array_elements(p_lines));
 if array_position(selected_service_ids,null) is not null then raise exception 'Choose valid services.'; end if;
 if array_position(requested,null) is not null and not coalesce((select auto_assign_enabled from booking_settings where salon_id=p_salon),true) then raise exception 'Choose a professional for each service.'; end if;
 for entry in select value from jsonb_array_elements(p_lines) loop
  idx:=idx+1; parent_index:=null;
  select * into service from public.services where id=selected_service_ids[idx] and salon_id=p_salon and is_active;
  if service.id is null then raise exception 'Booking service must be active for this salon.'; end if;
  if nullif(entry->>'parentServiceId','') is not null then
   select ordinal::integer into parent_index from jsonb_array_elements(p_lines) with ordinality x(value,ordinal)
    where ordinal<idx and value->>'serviceId'=entry->>'parentServiceId' and nullif(value->>'parentServiceId','') is null limit 1;
   if parent_index is null or selected_service_ids[parent_index]=service.id or not exists(select 1 from service_add_on_links where salon_id=p_salon and is_active
      and parent_service_id=selected_service_ids[parent_index] and add_on_service_id=service.id) then raise exception 'Add-on is attached to the wrong service.'; end if;
   if exists(select 1 from jsonb_array_elements(p_lines) with ordinality x(value,ordinal)
      join public.services s on s.id=(value->>'serviceId')::uuid
      where ordinal<idx and value->>'parentServiceId'=entry->>'parentServiceId'
       and (s.id=service.id or (s.booking_add_on_group='one' and service.booking_add_on_group='one'))) then
    raise exception 'Choose at most one add-on from the single-choice group; duplicate extras are not allowed.';
   end if;
   if requested[idx] is not null and requested[parent_index] is not null and requested[idx]<>requested[parent_index] then raise exception 'Add-ons use the professional of their main service.'; end if;
  elsif service.booking_parent_service_id is not null or service.booking_add_on_group is not null
      or coalesce(btrim(service.category),'') ~* '^add[[:space:]-]?ons?$' then
   raise exception 'Add-ons must be attached to a main service.';
  end if;
  parents:=array_append(parents,parent_index);
 end loop;
 result:=public.walk_portable_service_plan(p_salon,selected_service_ids,requested,p_start,p_ignore,1,array[]::uuid[],2000,parents);
 lines:=result->'lines';
 if jsonb_typeof(lines) is distinct from 'array' then return null; end if;
 select case when count(distinct value->>'staffId')=1 then min(value->>'staffId')::uuid end,
  string_agg(distinct value->>'staffName',', ') into shared,names from jsonb_array_elements(lines);
 return jsonb_build_object('staffId',shared,'staffName',names,'startAt',p_start,'endAt',lines->-1->>'endAt','lines',lines,'autoAssigned',array_position(requested,null) is not null);
end $$;
revoke all on function public.plan_owner_booking_services(uuid,timestamptz,jsonb,uuid) from public,anon,authenticated;

-- Keep the shared read API and role checks. Only grouped input opts into the
-- parent constraint; installed flat staff/Portable callers remain compatible.
do $patch$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.read_booking_availability(uuid,date,jsonb,uuid,timestamptz)'::regprocedure),chr(13),'');
 anchor:='public.plan_portable_booking_services(p_salon,services,null,p_requested_start,p_ignore_booking,staff_ids)';
 if position(anchor in definition)=0 then raise exception 'Requested availability planner changed'; end if;
 definition:=replace(definition,anchor,'case when jsonb_path_exists(p_lines,''$[*] ? (@.parentServiceId != null)'') then public.plan_owner_booking_services(p_salon,p_requested_start,p_lines,p_ignore_booking) else '||anchor||' end');
 anchor:='public.plan_portable_booking_services(p_salon,services,null,slot,p_ignore_booking,staff_ids)';
 if position(anchor in definition)=0 then raise exception 'Day availability planner changed'; end if;
 definition:=replace(definition,anchor,'case when jsonb_path_exists(p_lines,''$[*] ? (@.parentServiceId != null)'') then public.plan_owner_booking_services(p_salon,slot,p_lines,p_ignore_booking) else '||anchor||' end');
 execute definition;
end $patch$;

-- Canonical insert snapshots retain their original transaction/auth/state
-- machinery. Attach each shared extra to the selected parent, even when the
-- same extra is offered by more than one main service in this appointment.
do $patch$
declare target regprocedure; definition text; anchor text;
begin
 for target in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('create_canonical_booking','create_canonical_booking_internal') loop
  definition:=replace(pg_get_functiondef(target),chr(13),'');
  anchor:=E'      booking_id,\n      line_type,';
  if position(anchor in definition)=0 then raise exception 'Canonical booking line insert changed: %',target; end if;
  definition:=replace(definition,anchor,E'      booking_id,\n      parent_booking_line_id,\n      line_type,');
  anchor:=E'      new_booking_id,\n      coalesce(line_item->>''line_type'', ''service''),';
  if position(anchor in definition)=0 then raise exception 'Canonical booking line values changed: %',target; end if;
  definition:=replace(definition,anchor,E'      new_booking_id,\n      case when nullif(line_item->>''parent_display_order'','''') is not null then (select id from public.booking_lines where booking_id=new_booking_id and display_order=(line_item->>''parent_display_order'')::integer and line_type=''service'' order by created_at limit 1) else nullif(line_item->>''parent_booking_line_id'','''')::uuid end,\n      coalesce(line_item->>''line_type'', ''service''),');
  if target::text like 'create_canonical_booking(%' or target::text like 'public.create_canonical_booking(%' then
   -- Record the authenticated operator in the original insert, before its
   -- lifecycle/notification triggers. Keep the trusted staff/payment clone's
   -- separate attribution path unchanged.
   anchor:=E'insert into public.bookings (\n    salon_id,';
   if position(anchor in definition)=0 then raise exception 'Canonical operator columns changed'; end if;
   definition:=replace(definition,anchor,anchor||E'\n    created_by_user_id,');
   anchor:=E'    p_salon_id,\n    p_customer_id,';
   if position(anchor in definition)=0 then raise exception 'Canonical operator values changed'; end if;
   definition:=replace(definition,anchor,E'    p_salon_id,\n    public.current_public_user_id(),\n    p_customer_id,');
   anchor:=E'begin\n';
   definition:=replace(definition,anchor,anchor||E'  if public.manual_booking_deposit_required(p_salon_id) then raise exception ''A deposit is required. Create a payment link from the appointment form.''; end if;\n');
  end if;
  execute definition;
 end loop;
end $patch$;

-- Idempotent owner retries return the same authorized booking. Serialize the
-- key before customer resolution so a lost response cannot duplicate clients.
-- The invoker RPC keeps customer RLS. Only this narrowly authorized assertion
-- can read the private payment policy on behalf of a booking manager.
create function public.assert_owner_booking_payment_policy(p_salon uuid) returns void
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if current_public_user_id() is null or not coalesce(user_has_salon_permission(p_salon,array['booking.manage']),false) then
  raise exception 'Missing required permission: booking.manage' using errcode='42501';
 end if;
 if public.manual_booking_deposit_required(p_salon) then
  raise exception 'A deposit is required. Create a payment link from the appointment form.';
 end if;
end $$;
revoke all on function public.assert_owner_booking_payment_policy(uuid) from public,anon;
grant execute on function public.assert_owner_booking_payment_policy(uuid) to authenticated;

-- Owners may verify the existence/status of a related customer account without
-- reading its private user profile. Leave users RLS and contact fields intact.
create function public.read_owner_booking_customer_account(p_salon uuid,p_user uuid,
 p_ref_type text default null,p_ref_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=current_public_user_id(); result jsonb;
begin
 if actor is null or not coalesce(user_has_salon_permission(p_salon,array['booking.manage']),false) then
  raise exception 'Missing required permission: booking.manage' using errcode='42501';
 end if;
 if p_user is null or (p_user is distinct from actor and not exists(
  select 1 from customers c where c.location_id=p_salon and c.customer_user_id=p_user and c.status='active') and not (
   p_ref_type is not distinct from 'salon_profile_booking_request' and exists(select 1 from salon_profile_booking_requests r
    where r.id=p_ref_id and r.salon_id=p_salon and r.customer_user_id=p_user and r.status='requested'))) then
  return null;
 end if;
 select jsonb_build_object('id',u.id,'status',u.status) into result from users u where u.id=p_user and u.status='active';
 return result;
end $$;
revoke all on function public.read_owner_booking_customer_account(uuid,uuid,text,uuid) from public,anon;
grant execute on function public.read_owner_booking_customer_account(uuid,uuid,text,uuid) to authenticated;

create function public.assert_owner_booking_customer_account(p_salon uuid,p_customer uuid,p_user uuid,
 p_reference_type text default null,p_reference_id uuid default null)
returns void language plpgsql stable security definer set search_path=public,pg_temp as $$
declare customer public.customers;
begin
 if current_public_user_id() is null or not coalesce(user_has_salon_permission(p_salon,array['booking.manage']),false) then
  raise exception 'Missing required permission: booking.manage' using errcode='42501';
 end if;
 select * into customer from customers c where c.id=p_customer and c.location_id=p_salon and c.status='active';
 if customer.id is null then raise exception 'Customer must belong to this salon.'; end if;
 if public.read_owner_booking_customer_account(p_salon,p_user,p_reference_type,p_reference_id) is null then
  raise exception 'Customer account was not found.';
 end if;
 if customer.customer_user_id is distinct from p_user and not (
  p_reference_type is not distinct from 'salon_profile_booking_request' and exists(select 1 from salon_profile_booking_requests r
   where r.id=p_reference_id and r.salon_id=p_salon and r.customer_user_id=p_user and r.status='requested')) then
  raise exception 'This customer account is not linked to the selected salon customer.' using errcode='42501';
 end if;
end $$;
revoke all on function public.assert_owner_booking_customer_account(uuid,uuid,uuid,text,uuid) from public,anon;
grant execute on function public.assert_owner_booking_customer_account(uuid,uuid,uuid,text,uuid) to authenticated;

create function public.assert_owner_booking_retry(p_existing uuid,p_booking jsonb,p_customer jsonb,
 p_reference_type text default null,p_reference_id text default null)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare prior public.bookings; customer public.customers; wanted jsonb; saved jsonb;
begin
 select * into prior from bookings where id=p_existing and salon_id=(p_booking->>'p_salon_id')::uuid
  and created_by_user_id=current_public_user_id();
 if prior.id is null or not coalesce(user_has_salon_permission(prior.salon_id,array['booking.manage']),false) then
  raise exception 'Missing required permission: booking.manage' using errcode='42501';
 end if;
 select * into customer from customers where id=prior.customer_id and location_id=prior.salon_id;
 if customer.id is null or
  (nullif(p_customer->>'id','') is not null and (p_customer->>'id')::uuid is distinct from prior.customer_id) or
  (nullif(p_customer->>'id','') is null and (
   nullif(btrim(p_customer->>'name'),'') is distinct from nullif(btrim(customer.name),'') or
   normalize_customer_claim_phone(p_customer->>'phone') is distinct from normalize_customer_claim_phone(customer.phone) or
   nullif(lower(btrim(p_customer->>'email')),'') is distinct from nullif(lower(btrim(customer.email)),''))) or
  coalesce(nullif(p_customer->>'user_id','')::uuid,customer.customer_user_id) is distinct from prior.customer_user_id or
  (p_booking->>'p_start_at')::timestamptz is distinct from prior.start_at or
  (p_booking->>'p_end_at')::timestamptz is distinct from prior.end_at or
  nullif(btrim(p_booking->>'p_public_notes'),'') is distinct from nullif(btrim(prior.public_notes),'') or
  nullif(btrim(p_booking->>'p_internal_notes'),'') is distinct from nullif(btrim(prior.internal_notes),'') or
  (p_booking->>'p_confirmation_mode') is distinct from prior.confirmation_mode or
  (p_booking->>'p_confirmation_status') is distinct from prior.confirmation_status or
  (p_booking->>'p_status') is distinct from prior.status or
  (p_booking->>'p_source') is distinct from prior.source or
  nullif(p_reference_type,'') is distinct from nullif(prior.source_reference_type,'') or
  nullif(p_reference_id,'') is distinct from nullif(prior.source_reference_id::text,'') then
  raise exception 'This appointment was already created with different details. Review the existing appointment before creating another.';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object(
  'service',nullif(entry.value->>'service_id','')::uuid,'staff',nullif(entry.value->>'assigned_staff_id','')::uuid,
  'start',nullif(entry.value->>'scheduled_start_at','')::timestamptz,'end',nullif(entry.value->>'scheduled_end_at','')::timestamptz,
  'type',coalesce(entry.value->>'line_type','service'),'order',coalesce((entry.value->>'display_order')::integer,0),
  'parent',coalesce((nullif(entry.value->>'parent_display_order',''))::integer,
   (select display_order from booking_lines where id=nullif(entry.value->>'parent_booking_line_id','')::uuid and booking_id=prior.id)),
  'quantity',coalesce((entry.value->>'quantity')::numeric,1),'price',coalesce((entry.value->>'unit_price')::numeric,0),
  'minutes',coalesce((entry.value->>'duration_minutes')::integer,30),'buffer',coalesce((entry.value->>'cleanup_buffer_minutes')::integer,0)
 ) order by coalesce((entry.value->>'display_order')::integer,0),entry.ordinal),'[]'::jsonb)
 into wanted from jsonb_array_elements(coalesce(p_booking->'p_lines','[]'::jsonb)) with ordinality entry(value,ordinal);
 select coalesce(jsonb_agg(jsonb_build_object('service',line.service_id,'staff',line.assigned_staff_id,
  'start',line.scheduled_start_at,'end',line.scheduled_end_at,'type',line.line_type,'order',line.display_order,
  'parent',parent.display_order,'quantity',line.quantity,'price',line.unit_price,'minutes',line.duration_minutes,'buffer',line.cleanup_buffer_minutes
 ) order by line.display_order,line.created_at,line.id),'[]'::jsonb)
 into saved from booking_lines line left join booking_lines parent on parent.id=line.parent_booking_line_id and parent.booking_id=prior.id
 where line.booking_id=prior.id and line.salon_id=prior.salon_id;
 if wanted is distinct from saved then
  raise exception 'This appointment was already created with different services or professionals. Review the existing appointment before creating another.';
 end if;
end $$;
revoke all on function public.assert_owner_booking_retry(uuid,jsonb,jsonb,text,text) from public,anon;
grant execute on function public.assert_owner_booking_retry(uuid,jsonb,jsonb,text,text) to authenticated;

do $patch$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.create_owner_booking_atomic(jsonb,jsonb,text,text)'::regprocedure),chr(13),'');
 anchor:=' perform pg_advisory_xact_lock(hashtextextended(''customer-identity:''||salon::text,0));';
 if position(anchor in definition)=0 then raise exception 'Owner atomic identity guard changed'; end if;
 definition:=replace(definition,anchor,E' perform public.assert_owner_booking_payment_policy(salon);\n if nullif(p_booking->>''p_idempotency_key'','''') is not null then\n  perform pg_advisory_xact_lock(hashtextextended(''owner-booking-key:''||salon::text||'':''||(p_booking->>''p_idempotency_key''),0));\n  select b.id into booking_id from public.bookings b where b.salon_id=salon and b.created_by_user_id=actor and b.idempotency_key=p_booking->>''p_idempotency_key'';\n  if booking_id is not null then return jsonb_build_object(''booking_id'',booking_id,''customer_id'',customer_id); end if;\n end if;
'||$reference$
 if p_source_reference_type='salon_profile_booking_request' then
  if nullif(p_source_reference_id,'') is null then raise exception 'This booking request is no longer available.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('booking-request:'||salon::text||':'||(p_source_reference_id::uuid)::text,0));
  perform 1 from public.salon_profile_booking_requests request
   where request.id=p_source_reference_id::uuid and request.salon_id=salon and request.status='requested'
    and request.customer_user_id is not null and request.customer_user_id=coalesce(customer_user,
     (select c.customer_user_id from public.customers c where c.id=customer_id and c.location_id=salon)) for update;
  if not found then
   raise exception 'This booking request is no longer available for the selected customer.';
  end if;
  if exists(select 1 from public.bookings b where b.salon_id=salon and b.source_reference_type=p_source_reference_type
   and b.source_reference_id=p_source_reference_id::uuid and b.status<>'cancelled') then
   raise exception 'This request already has an appointment. Open its linked appointment instead.';
  end if;
 end if;
$reference$||anchor);
 definition:=replace(definition,'if booking_id is not null then return jsonb_build_object(''booking_id'',booking_id,''customer_id'',customer_id); end if;',
  'if booking_id is not null then perform public.assert_owner_booking_retry(booking_id,p_booking,p_customer,p_source_reference_type,p_source_reference_id); return jsonb_build_object(''booking_id'',booking_id,''customer_id'',(select b.customer_id from public.bookings b where b.id=booking_id)); end if;');
 anchor:='source_reference_id=p_source_reference_id';
 if position(anchor in definition)=0 then raise exception 'Owner source reference assignment changed'; end if;
 definition:=replace(definition,anchor,'source_reference_id=nullif(p_source_reference_id,'''')::uuid');
 anchor:=E'  if not exists(select 1 from users where id=customer_user and status<>''deleted'') then\n   raise exception ''Customer account was not found.'' using errcode=''P0001'';\n  end if;';
 if position(anchor in definition)=0 then raise exception 'Owner account existence assertion changed'; end if;
 definition:=replace(definition,anchor,'  perform public.assert_owner_booking_customer_account(salon,customer_id,customer_user,p_source_reference_type,nullif(p_source_reference_id,'''')::uuid);');
 execute definition;
end $patch$;

-- Existing linked-addon validation already locks parents and checks groups.
-- Also preserve the effective assignment and require the parent's staff.
do $patch$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.assert_owned_booking_addon_group()'::regprocedure),chr(13),'');
 anchor:='and a.salon_id=new.salon_id;';
 if position(anchor in definition)=0 then raise exception 'Add-on assignment snapshot changed'; end if;
 definition:=replace(definition,anchor,'and a.salon_id=new.salon_id and a.is_active and (a.effective_start_date is null or a.effective_start_date<=(new.scheduled_start_at at time zone coalesce((select timezone_iana from booking_settings where salon_id=new.salon_id),get_salon_business_timezone(new.salon_id)))::date) and (a.effective_end_date is null or a.effective_end_date>=(new.scheduled_start_at at time zone coalesce((select timezone_iana from booking_settings where salon_id=new.salon_id),get_salon_business_timezone(new.salon_id)))::date);');
 anchor:=' perform 1 from booking_lines where id=new.parent_booking_line_id for update;';
 if position(anchor in definition)=0 then raise exception 'Add-on parent lock changed'; end if;
 -- Final staff equality is deferred below so a batch can reassign parent and
 -- children in either row order without permitting a mismatched final result.
 execute definition;
end $patch$;
drop trigger if exists owned_booking_addon_group on public.booking_lines;
create trigger owned_booking_addon_group before insert or update of service_id,parent_booking_line_id,assigned_staff_id
 on public.booking_lines for each row execute function public.assert_owned_booking_addon_group();
create function public.assert_final_booking_addon_staff() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare line public.booking_lines; parent public.booking_lines;
begin
 select * into line from booking_lines where id=new.id;
 if line.id is null or line.line_status='cancelled' then return null; end if;
 if line.line_type='add_on' and line.parent_booking_line_id is null then
  raise exception 'Add-ons must be attached to a main service.';
 end if;
 if line.parent_booking_line_id is not null then
  select * into parent from booking_lines where id=line.parent_booking_line_id;
  if parent.id is null or parent.id=line.id or parent.booking_id is distinct from line.booking_id or parent.salon_id is distinct from line.salon_id
   or parent.line_type is distinct from 'service' or parent.line_status='cancelled' or line.line_type is distinct from 'add_on'
   or not exists(select 1 from service_add_on_links link where link.salon_id=line.salon_id
    and link.parent_service_id=parent.service_id and link.add_on_service_id=line.service_id and link.is_active) then
   raise exception 'Add-on is attached to the wrong service. Choose its current main service and options.';
  end if;
  if parent.id is null or line.assigned_staff_id is distinct from parent.assigned_staff_id then
   raise exception 'Add-ons use the professional of their main service. Reassign the main service and its add-ons together.';
  end if;
 elsif exists(select 1 from booking_lines child where child.parent_booking_line_id=line.id and child.line_status<>'cancelled'
  and (child.assigned_staff_id is distinct from line.assigned_staff_id or not exists(select 1 from service_add_on_links link
   where link.salon_id=line.salon_id and link.parent_service_id=line.service_id and link.add_on_service_id=child.service_id and link.is_active))) then
  raise exception 'Update the main service and its add-ons together using the same professional and current service options.';
 end if;
 return null;
end $$;
revoke all on function public.assert_final_booking_addon_staff() from public,anon,authenticated;
create constraint trigger booking_addon_final_staff after insert or update of service_id,parent_booking_line_id,assigned_staff_id,line_status
 on public.booking_lines deferrable initially deferred for each row execute function public.assert_final_booking_addon_staff();
notify pgrst,'reload schema';
commit;
