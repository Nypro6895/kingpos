begin;
-- Private to the public appointment writer. The existing retry guard runs first.
-- Online, Owner and POS share one availability search, with online-only flags
-- applied to every main and extra for public traffic.
create or replace function public.resolve_booking_staff_cycle(p_salon uuid,p_lines jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  items jsonb := '[]'; result jsonb := '[]'; plan jsonb; planned jsonb;
  line jsonb; main jsonb; idx integer := 0; main_idx integer;
  services uuid[] := '{}'; staff_ids uuid[] := '{}'; parents integer[] := '{}';
  automatic boolean; has_auto boolean := false;
begin
  if not exists(select 1 from jsonb_array_elements(p_lines) l
    where l->>'auto_assigned'='true' or l->>'line_type'='add_on') then return p_lines; end if;
  for line in
    select value from jsonb_array_elements(p_lines) with ordinality
    order by (value->>'display_order')::integer,ordinality
  loop
    idx:=idx+1;
    if line->>'line_type'='add_on' then
      if main is null then raise exception 'Add-ons must follow a main service.'; end if;
      if nullif(line->>'parent_service_id','') is not null and
         (line->>'parent_service_id')::uuid is distinct from (main->>'service_id')::uuid then
        raise exception 'Add-on is attached to the wrong service.';
      end if;
      line:=line||jsonb_build_object('auto_assigned',false,'parent_service_id',main->>'service_id');
      parents:=array_append(parents,main_idx);
    else
      main:=line;
      main_idx:=idx;
      automatic:=coalesce(main->>'auto_assigned'='true',false);
      has_auto:=has_auto or automatic;
      parents:=array_append(parents,null::integer);
    end if;
    -- An explicit line cannot become automatic because of a missing ID.
    if not automatic and nullif(line->>'assigned_staff_id','') is null then
      raise exception 'Please choose a professional.';
    end if;
    services:=array_append(services,(line->>'service_id')::uuid);
    staff_ids:=array_append(staff_ids,case when not automatic then (line->>'assigned_staff_id')::uuid end);
    items:=items||jsonb_build_array(line);
  end loop;
  if not has_auto then return items; end if;
  perform public.booking_opportunity_lock(p_salon);
  if not exists(select from public.booking_settings where salon_id=p_salon and any_professional_enabled) then
    raise exception 'Please choose a professional.';
  end if;
  plan:=public.booking_opportunity_schedule(p_salon,services,staff_ids,
    (items->0->>'scheduled_start_at')::timestamptz,parents,true);
  if plan is null then raise exception 'No available professional. Please choose another time.'; end if;
  for idx in 1..cardinality(services) loop
    line:=items->(idx-1);
    planned:=plan->'lines'->(idx-1);
    -- Price never weights the allocation. A concurrent winner with a different
    -- quote must not silently change an accepted appointment or paid order.
    if staff_ids[idx] is null then
      if (planned->>'price')::numeric is distinct from (line->>'unit_price')::numeric
         or (planned->>'startAt')::timestamptz is distinct from (line->>'scheduled_start_at')::timestamptz
         or (planned->>'endAt')::timestamptz is distinct from (line->>'scheduled_end_at')::timestamptz then
        raise exception 'The next available professional has different pricing or duration. Please choose your time again to review the updated appointment.' using errcode='PBQ01';
      end if;
      line:=line||jsonb_build_object('assigned_staff_id',planned->>'staffId');
    end if;
    result:=result||jsonb_build_array(line);
  end loop;
  -- Same transaction and deposit savepoint as the appointment. Any subsequent
  -- insert failure, conflict or refund path rolls back this allocation.
  perform public.booking_opportunity_apply(p_salon,plan->'opportunities');
  return result;
end $$;
revoke all on function public.resolve_booking_staff_cycle(uuid,jsonb) from public,anon,authenticated,service_role;

-- This writer already invokes the resolver before the insert. The transaction
-- now records all opportunities there, so remove only the old second advance.
do $patch$
declare
  definition text;
  old_advance text := $old$  for line_item in select value from jsonb_array_elements(p_lines) order by (value->>'display_order')::integer loop
    if line_item->>'auto_assigned'='true' then
      perform public.advance_booking_staff_cycle(p_salon_id,(line_item->>'assigned_staff_id')::uuid);
    end if;
  end loop;$old$;
begin
  definition:=replace(pg_get_functiondef('public.create_public_booking_before_online_window(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)'::regprocedure),chr(13),'');
  old_advance:=replace(old_advance,chr(13),'');
  if (length(definition)-length(replace(definition,old_advance,'')))<>length(old_advance)
     or position('p_lines:=public.resolve_booking_staff_cycle(p_salon_id,p_lines)' in definition)=0
     or position('review-v1-' in definition)=0 then
    raise exception 'Review public booking writer before applying booking opportunity migration';
  end if;
  execute replace(definition,old_advance,'');
end $patch$;
notify pgrst,'reload schema';
commit;
