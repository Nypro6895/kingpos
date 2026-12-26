-- Manual appointment creation only. Do not count a slot read, a retry, an
-- edit, a cancelled payment hold, an explicit request or an add-on as a turn.
begin;

-- A reviewed slot is an optional optimistic guard for older and offline clients.
-- All prices and times are still obtained from the server's locked plan.
create function public.booking_check_opportunity_quote(p_plan jsonb,p_review jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
begin
 if p_review is null or p_review='null'::jsonb then return; end if;
 if jsonb_typeof(p_review)<>'array'
    or jsonb_array_length(p_review) is distinct from jsonb_array_length(p_plan->'lines')
    or exists (
      select from jsonb_array_elements(p_review) with ordinality x(line,ord)
      cross join lateral (select p_plan->'lines'->(x.ord::integer-1) as item) planned
      where x.line->>'serviceId' is distinct from item->>'serviceId'
        or (x.line->>'price')::numeric is distinct from (item->>'price')::numeric
        or (x.line->>'startAt')::timestamptz is distinct from (item->>'startAt')::timestamptz
        or (x.line->>'endAt')::timestamptz is distinct from (item->>'endAt')::timestamptz
    ) then
   raise exception 'The price or duration changed. Choose a time again to review the appointment.' using errcode='PBQ02';
 end if;
end $$;
revoke all on function public.booking_check_opportunity_quote(jsonb,jsonb) from public,anon,authenticated,service_role;

-- Called by the manager-only canonical creator after customer resolution. The
-- caller supplies intent and a quote, never an eligible roster or ledger delta.
create function public.booking_owner_opportunity_plan(p_salon uuid,p_start timestamptz,p_end timestamptz,p_lines jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 requested jsonb:='[]'; result jsonb:='[]'; plan jsonb; entry jsonb; parent jsonb; planned jsonb;
 idx integer:=0; parent_idx integer; automatic boolean;
begin
 perform public.booking_opportunity_lock(p_salon);
 if not exists(select from public.booking_settings where salon_id=p_salon and any_professional_enabled
     and coalesce(auto_assign_enabled,true)) then raise exception 'Choose a professional for each service.'; end if;
 if jsonb_array_length(p_lines) not between 1 and 20 then raise exception 'Choose between 1 and 20 services.'; end if;
 for entry in select value from jsonb_array_elements(p_lines) loop
   parent_idx:=nullif(entry->>'parent_display_order','')::integer;
   parent:=p_lines->parent_idx;
   if (entry->>'display_order')::integer is distinct from idx
      or coalesce(entry->>'line_type','service') is distinct from (case when parent_idx is null then 'service' else 'add_on' end)
      or (parent_idx is not null and (parent_idx<0 or parent_idx>=idx or parent->>'parent_display_order' is not null))
      or nullif(entry->>'assigned_staff_id','') is null
      or (parent_idx is not null and parent->>'assigned_staff_id' is distinct from entry->>'assigned_staff_id')
      or coalesce((entry->>'quantity')::numeric,1)<>1 then
     raise exception 'Check the selected services and professionals.';
   end if;
   automatic:=coalesce(parent,entry)->>'auto_assigned'='true';
   requested:=requested||jsonb_build_array(jsonb_build_object(
     'serviceId',entry->>'service_id','parentServiceId',parent->>'service_id',
     'staffId',case when automatic then null else entry->>'assigned_staff_id' end));
   idx:=idx+1;
 end loop;
 plan:=public.opportunity_plan_owner_booking_services(p_salon,p_start,requested,null);
 if plan is null or jsonb_array_length(plan->'lines') is distinct from idx then
   raise exception 'This professional was just booked at that time. Choose another available time.' using errcode='23P01';
 end if;
 idx:=0;
 for entry in select value from jsonb_array_elements(p_lines) loop
   planned:=plan->'lines'->idx;
   if planned->>'serviceId' is distinct from entry->>'service_id'
      or (plan->>'endAt')::timestamptz is distinct from p_end
      or (planned->>'startAt')::timestamptz is distinct from (entry->>'scheduled_start_at')::timestamptz
      or (planned->>'endAt')::timestamptz is distinct from (entry->>'scheduled_end_at')::timestamptz
      or (planned->>'price')::numeric is distinct from (entry->>'unit_price')::numeric
      or (planned->>'durationMinutes')::integer is distinct from (entry->>'duration_minutes')::integer
      or (planned->>'bufferMinutes')::integer is distinct from coalesce((entry->>'cleanup_buffer_minutes')::integer,0) then
     raise exception 'The price or duration changed. Choose a time again to review the appointment.' using errcode='PBQ02';
   end if;
   result:=result||jsonb_build_array(entry||jsonb_build_object('assigned_staff_id',planned->>'staffId'));
   idx:=idx+1;
 end loop;
 return jsonb_build_object('lines',result,'opportunities',plan->'opportunities');
end $$;
revoke all on function public.booking_owner_opportunity_plan(uuid,timestamptz,timestamptz,jsonb)
 from public,anon,authenticated,service_role;

-- Keep the existing invoker's RLS, operator, source and idempotency checks.
-- Use the authorized definer only after those checks. The private copy used
-- for payment holds is handled separately below and never advances here.
do $install$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.create_canonical_booking(text,text,text,uuid,uuid,timestamptz,text,text,jsonb,text,text,uuid,text,timestamptz,text)'::regprocedure),chr(13),'');
 if position('Staff must use the staff appointment flow' in definition)=0
    or position('manual_booking_deposit_required(p_salon_id)' in definition)=0
    or position('  line_item jsonb;' in definition)=0
    or position('  return new_booking_id;' in definition)=0
    or position('    public.current_public_user_id(),' in definition)=0 then
   raise exception 'Review canonical owner permissions, payment and insert guards';
 end if;
 definition:=replace(definition,'  line_item jsonb;','  line_item jsonb; opportunity_plan jsonb; replay_metadata jsonb:=''{}'';');
 anchor:=E'  insert into public.bookings (\n    salon_id,';
 if position(anchor in definition)=0 then raise exception 'Review owner canonical insert'; end if;
 definition:=replace(definition,anchor,$body$
  if exists(select from jsonb_array_elements(p_lines) l
       where l->>'auto_assigned'='true' and coalesce(l->>'line_type','service')='service') then
    opportunity_plan:=public.booking_owner_opportunity_plan(p_salon_id,p_start_at,p_end_at,p_lines);
    if p_lines is distinct from opportunity_plan->'lines' then
      -- Only the exact request originally resolved to these staff may retry
      -- a stale suggestion. Store no staff alternatives or caller details.
      replay_metadata:=jsonb_build_object('auto_quote_fingerprint',
        encode(sha256(convert_to(jsonb_build_array(p_lines,
          (select jsonb_agg(item->'assigned_staff_id' order by ord)
             from jsonb_array_elements(opportunity_plan->'lines') with ordinality x(item,ord)))::text,'UTF8')),'hex'));
    end if;
    p_lines:=opportunity_plan->'lines';
  end if;
  insert into public.bookings (
    salon_id,
    auto_assigned,$body$);
 definition:=replace(definition,'    public.current_public_user_id(),','    opportunity_plan is not null, public.current_public_user_id(),');
 if position(E'    actor_source\n  )' in definition)=0 or position(E'    p_actor_source\n  );' in definition)=0 then
   raise exception 'Review canonical booking event insert';
 end if;
 definition:=replace(definition,E'    actor_source\n  )',E'    actor_source, metadata\n  )');
 definition:=replace(definition,E'    p_actor_source\n  );',E'    p_actor_source, replay_metadata\n  );');
 definition:=replace(definition,'  return new_booking_id;',$body$
  if opportunity_plan is not null then
    perform public.booking_opportunity_apply(p_salon_id,opportunity_plan->'opportunities');
  end if;
  return new_booking_id;$body$);
 execute definition;

 -- Retain identity, source, status, notes, price, date, group and explicit
 -- assignment comparisons. Accept a staff mismatch only if the original
 -- request AND the current saved staff match this event's server fingerprint.
 definition:=replace(pg_get_functiondef('public.assert_owner_booking_retry(uuid,jsonb,jsonb,text,text)'::regprocedure),chr(13),'');
 anchor:=' if wanted is distinct from saved then';
 if position(anchor in definition)=0 then raise exception 'Review owner request replay checks'; end if;
 definition:=replace(definition,anchor,$body$
 if wanted is distinct from saved and prior.auto_assigned
    and (select jsonb_agg(item-'staff' order by ord) from jsonb_array_elements(wanted) with ordinality q(item,ord))
       = (select jsonb_agg(item-'staff' order by ord) from jsonb_array_elements(saved) with ordinality q(item,ord))
    and exists(
      select from public.booking_status_events e
       where e.booking_id=prior.id and e.salon_id=prior.salon_id and e.event_type='booking_created'
       and e.metadata->>'auto_quote_fingerprint'=encode(sha256(convert_to(jsonb_build_array(p_booking->'p_lines',
          (select jsonb_agg(item->'staff' order by ord)
            from jsonb_array_elements(saved) with ordinality x(item,ord)))::text,'UTF8')),'hex')
    ) then return; end if;
 if wanted is distinct from saved then$body$);
 execute definition;
end $install$;

-- The old one-service writer is also called with an explicit first staff by
-- v3. Only its direct automatic path consumes an opportunity here.
do $install$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.create_pos_portable_appointment_v2(uuid,text,text,text,text,uuid,uuid,timestamptz,uuid)'::regprocedure),chr(13),'');
 anchor:=' select a.* into assignment from staff_service_assignments a';
 if position(anchor in definition)=0 or position('declare salon uuid;' in definition)=0
    or position('if p_staff_id is null then perform public.advance_booking_staff_cycle(salon,chosen); end if;' in definition)=0
    or position('order by case when a.staff_id <= (select last_staff_id from booking_staff_cycle where salon_id=salon) then 1 else 0 end,a.staff_id' in definition)=0
    or position('booking-pos-customer-before-schedule-lock' in definition)=0 then
   raise exception 'Review Portable v2 scheduling and assignment';
 end if;
 definition:=replace(definition,'declare salon uuid;','declare salon uuid; opportunity_plan jsonb;');
 definition:=replace(definition,anchor,$body$
 if p_staff_id is null then
   opportunity_plan:=public.opportunity_plan_portable_booking_services(salon,array[p_service_id],null,p_start_at,null,null);
 end if;
 select a.* into assignment from staff_service_assignments a$body$);
 definition:=replace(definition,'order by case when a.staff_id <= (select last_staff_id from booking_staff_cycle where salon_id=salon) then 1 else 0 end,a.staff_id',
   'and a.staff_id=coalesce(p_staff_id,(opportunity_plan->''lines''->0->>''staffId'')::uuid)');
 definition:=replace(definition,'if p_staff_id is null then perform public.advance_booking_staff_cycle(salon,chosen); end if;',
   'if p_staff_id is null then perform public.booking_opportunity_apply(salon,opportunity_plan->''opportunities''); end if;');
 execute definition;

 definition:=replace(pg_get_functiondef('public.create_pos_portable_appointment_v3_before_deposit_scope(uuid,text,jsonb)'::regprocedure),chr(13),'');
 anchor:='perform pg_advisory_xact_lock(hashtextextended(''booking-schedule:''||salon::text,0));';
 if position(anchor in definition)=0 or position('plan:=plan_portable_booking_services(' in definition)=0
    or position(' result:=create_pos_portable_appointment_v2(' in definition)=0
    or position(' perform apply_portable_booking_plan(salon,(result->>''id'')::uuid,plan);' in definition)=0 then
   raise exception 'Review Portable v3 appointment save';
 end if;
 -- v2 can insert a new customer. Take the same Explore rank lock before
 -- schedule when necessary so a concurrent online booking cannot invert it.
 definition:=replace(definition,anchor,$body$
 if nullif(p_payload->>'customerId','') is null then perform pg_advisory_xact_lock(126031,1); end if;
 perform public.booking_opportunity_lock(salon);$body$);
 definition:=replace(definition,'plan:=plan_portable_booking_services(','plan:=public.opportunity_plan_portable_booking_services(');
 definition:=replace(definition,' result:=create_pos_portable_appointment_v2(',
   ' perform public.booking_check_opportunity_quote(plan,p_payload->''reviewedLines''); result:=create_pos_portable_appointment_v2(');
 anchor:=' perform apply_portable_booking_plan(salon,(result->>''id'')::uuid,plan);';
 definition:=replace(definition,anchor,anchor||' perform public.booking_opportunity_apply(salon,plan->''opportunities'');');
 execute definition;
end $install$;

-- The existing order owns a private, immutable snapshot of the selected plan.
-- Store opportunities alongside that snapshot, never inside the client input,
-- nor in the public receipt, and consume them only after verified payment.
do $install$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.create_pos_portable_appointment_v3(uuid,text,jsonb)'::regprocedure),chr(13),'');
 anchor:='''parentServiceIds'',p_payload->''parentServiceIds'',';
 if position(anchor in definition)=0 then raise exception 'Review Portable deposit request'; end if;
 execute replace(definition,anchor,anchor||'''reviewedLines'',p_payload->''reviewedLines'',');

 definition:=replace(pg_get_functiondef('public.prepare_manual_booking_deposit(uuid,uuid,text,jsonb)'::regprocedure),chr(13),'');
 if position('declare config jsonb;' in definition)=0 or position(' manual_request_key:=' in definition)=0
    or position('select public.plan_owner_booking_services($1,$2,$3,null)' in definition)=0
    or position('else plan:=public.plan_portable_booking_services(' in definition)=0
    or position(' cursor_at:=(plan->>''endAt'')::timestamptz;' in definition)=0
    or position(' insert into public.booking_deposit_orders(' in definition)=0
    or position(' perform public.release_expired_manual_booking_deposits(p_salon);' in definition)=0 then
   raise exception 'Review manual booking payment preparation';
 end if;
 definition:=replace(definition,'declare config jsonb;','declare config jsonb; reviewed_lines jsonb:=p_input->''reviewedLines'';');
 -- A retry recovers an existing order even if its preview has aged. Never
 -- replace a stored quote or let these optional guards change a request hash.
 definition:=replace(definition,' manual_request_key:=',' p_input:=p_input-''reviewedLines''; manual_request_key:=');
 anchor:=' perform public.release_expired_manual_booking_deposits(p_salon);';
 definition:=replace(definition,anchor,$body$
 if nullif(customer->>'customerId','') is null then perform pg_advisory_xact_lock(126031,1); end if;
 $body$||anchor);
 definition:=replace(definition,'select public.plan_owner_booking_services($1,$2,$3,null)',
   'select public.opportunity_plan_owner_booking_services($1,$2,$3,null)');
 definition:=replace(definition,'else plan:=public.plan_portable_booking_services(',
   'else plan:=public.opportunity_plan_portable_booking_services(');
 anchor:=' cursor_at:=(plan->>''endAt'')::timestamptz;';
 definition:=replace(definition,anchor,' perform public.booking_check_opportunity_quote(plan,reviewed_lines);'||anchor);
 anchor:=' insert into public.booking_deposit_orders(';
 definition:=replace(definition,anchor,$body$
 if p_entry in ('owner','portable') and jsonb_array_length(plan->'opportunities')>0 then
   if p_entry='owner' and not coalesce(setting.any_professional_enabled,false) then raise exception 'Choose a professional for each service.'; end if;
   args:=args||jsonb_build_object('opportunities',plan->'opportunities');
 end if;
 $body$||anchor);
 execute definition;

 definition:=replace(pg_get_functiondef('public.booking_deposit_finalize(uuid)'::regprocedure),chr(13),'');
 -- POS reads/edits and save_booking_edit lock schedule before booking. Keep
 -- that same order after the verified payment and existing replay checks.
 anchor:=' select * into b from public.bookings where id=o.booking_id and salon_id=o.salon_id for update;';
 if position(anchor in definition)=0 then raise exception 'Review manual payment booking lock'; end if;
 definition:=replace(definition,anchor,$body$
 if o.manual_entry in ('owner','portable') and o.args ? 'opportunities' then
   perform public.booking_opportunity_lock(o.salon_id);
 end if;
 $body$||anchor);
 anchor:=' update public.bookings set status=desired,confirmation_status=r->>''confirmation_status'',payment_status=';
 if position(anchor in definition)=0 or position('if o.result is not null then return o.result;end if;' in definition)=0
    or position('if o.manual_entry is null then return public.booking_deposit_finalize_before_manual_scope(p_order);end if;' in definition)=0
    or position(' update public.booking_deposit_orders set result=r,' in definition)=0 then
   raise exception 'Review manual booking payment completion';
 end if;
 definition:=replace(definition,anchor,$body$
 if o.manual_entry in ('owner','portable') and a ? 'opportunities' then
   perform public.booking_opportunity_apply(o.salon_id,a->'opportunities');
 end if;
 update public.bookings set auto_assigned=case when o.manual_entry in ('owner','portable') and a ? 'opportunities'
   then true else auto_assigned end, status=desired,confirmation_status=r->>'confirmation_status',payment_status=$body$);
 execute definition;
end $install$;
notify pgrst,'reload schema';
commit;
