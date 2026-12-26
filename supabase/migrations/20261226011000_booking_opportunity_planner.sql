begin;

-- A suffix only depends on its start time and outstanding parent/extra
-- bindings. Services are sequential. Remember which suffixes can finish,
-- stopping at the first witness when probing an alternative. Only the actual
-- path needs every eligible person, not every permutation of the team.
create function public.booking_opportunity_options(
 p_salon uuid,p_services uuid[],p_staffs uuid[],p_start timestamptz,p_parents integer[],p_online boolean,
 p_tz text,p_buffer integer,p_idx integer,p_bindings jsonb,p_probe boolean,p_memo jsonb,p_budget integer
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 parent_idx integer:=p_parents[p_idx];
 keep_parent boolean:=array_position(p_parents,coalesce(parent_idx,p_idx),p_idx+1) is not null;
 choices jsonb:='{}'; candidate record; ends timestamptz; next_bindings jsonb;
 destination text; tail jsonb; viable boolean;
begin
 for candidate in
   select s.id,s.display_name,v.id service_id,v.name,v.category,v.description,
     coalesce(a.custom_duration_minutes,v.duration_minutes) duration,
     coalesce(a.custom_price,v.base_price) price
   from public.staff s join public.staff_service_assignments a
     on a.staff_id=s.id and a.salon_id=p_salon and a.is_active
   join public.services v on v.id=a.service_id and v.salon_id=p_salon and v.is_active
   where s.salon_id=p_salon and s.is_active and v.id=p_services[p_idx]
     and (not p_online or (s.online_booking_enabled and a.online_bookable and v.online_booking_enabled))
     and (p_staffs[p_idx] is null or s.id=p_staffs[p_idx])
     and (parent_idx is null or s.id=(p_bindings->>parent_idx::text)::uuid)
     and (a.effective_start_date is null or a.effective_start_date<=(p_start at time zone p_tz)::date)
     and (a.effective_end_date is null or a.effective_end_date>=(p_start at time zone p_tz)::date)
   -- Try a short continuation first. This does not order the actual allocation.
   order by duration,s.id
 loop
   p_budget:=p_budget-1;
   if p_budget<0 then
     raise exception 'Schedule is too complex to recommend automatically. Choose a professional for one or more services.';
   end if;
   ends:=p_start+make_interval(mins=>candidate.duration+p_buffer);
   if p_online then
     if not public.booking_staff_available(p_salon,candidate.id,candidate.service_id,p_start,ends) then continue; end if;
   elsif not public.booking_staff_available_for_change(p_salon,candidate.id,candidate.service_id,p_start,ends,null,false,null) then
     continue;
   end if;
   next_bindings:=p_bindings;
   if parent_idx is null and keep_parent then
     next_bindings:=p_bindings||jsonb_build_object(p_idx,candidate.id);
   elsif parent_idx is not null and not keep_parent then
     next_bindings:=p_bindings-parent_idx::text;
   end if;

   -- Exclude a professional who cannot cover an extra or whose duration
   -- makes the next required service impossible, even when free right now.
   if p_idx<cardinality(p_services) then
     destination:=jsonb_build_array(p_idx+1,ends,next_bindings)::text;
     viable:=(p_memo->>destination)::boolean;
     if viable is null then
       tail:=public.booking_opportunity_options(p_salon,p_services,p_staffs,ends,p_parents,p_online,
         p_tz,p_buffer,p_idx+1,next_bindings,true,p_memo,p_budget);
       viable:=(tail->>'viable')::boolean;
       p_memo:=(tail->'memo')||jsonb_build_object(destination,viable);
       p_budget:=(tail->>'budget')::integer;
     end if;
     if not viable then continue; end if;
   end if;
   if p_probe then
     return jsonb_build_object('viable',true,'memo',p_memo,'budget',p_budget);
   end if;
   choices:=choices||jsonb_build_object(candidate.id,jsonb_build_object(
     'bindings',next_bindings,'line',jsonb_build_object(
       'serviceId',candidate.service_id,'serviceName',candidate.name,
       'category',candidate.category,'description',candidate.description,
       'staffId',candidate.id,'staffName',candidate.display_name,'price',candidate.price,
       'durationMinutes',candidate.duration,'bufferMinutes',p_buffer,'startAt',p_start,'endAt',ends)));
 end loop;
 return jsonb_build_object('viable',false,'choices',choices,'memo',p_memo,'budget',p_budget);
end $$;
revoke all on function public.booking_opportunity_options(
 uuid,uuid[],uuid[],timestamptz,integer[],boolean,text,integer,integer,jsonb,boolean,jsonb,integer
) from public,anon,authenticated,service_role;

create function public.booking_opportunity_schedule(
 p_salon uuid,p_services uuid[],p_staffs uuid[],p_start timestamptz,p_parents integer[],p_online boolean default false
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 settings public.booking_settings%rowtype; tz text; idx integer; starts timestamptz:=p_start;
 bindings jsonb:='{}'; memo jsonb:='{}'; budget integer:=2000; options jsonb; choices jsonb; selected jsonb;
 state jsonb; eligible uuid[]; chosen uuid; events jsonb:='[]'; lines jsonb:='[]';
begin
 -- Day grids also request closed times. Reject them once for the whole team.
 if not public.booking_salon_available(p_salon,p_start,p_start+interval '1 microsecond') then return null; end if;
 select * into settings from public.booking_settings where salon_id=p_salon;
 tz:=coalesce(settings.timezone_iana,public.get_salon_business_timezone(p_salon));

 for idx in 1..cardinality(p_services) loop
   options:=public.booking_opportunity_options(p_salon,p_services,p_staffs,starts,p_parents,p_online,
     tz,coalesce(settings.default_cleanup_buffer_minutes,0),idx,bindings,false,memo,budget);
   choices:=options->'choices';
   if choices='{}'::jsonb then return null; end if;
   memo:=options->'memo';
   budget:=(options->>'budget')::integer;
   select array_agg(id::uuid order by id::uuid) into eligible from jsonb_object_keys(choices) ids(id);
   if p_parents[idx] is null and p_staffs[idx] is null then
     if state is null then state:=public.booking_opportunity_state(p_salon); end if;
     chosen:=public.booking_opportunity_choose(state,eligible);
     state:=public.booking_opportunity_step(state,eligible,chosen);
     events:=events||jsonb_build_array(jsonb_build_object('eligible',eligible,'chosen',chosen));
   else
     -- A specified person or a parent binding admits exactly one choice.
     chosen:=eligible[1];
   end if;
   selected:=choices->chosen::text;
   if selected is null then return null; end if;
   lines:=lines||jsonb_build_array(selected->'line');
   starts:=(selected->'line'->>'endAt')::timestamptz;
   bindings:=selected->'bindings';
 end loop;
 return jsonb_build_object('lines',lines,'opportunities',events);
end $$;
revoke all on function public.booking_opportunity_schedule(uuid,uuid[],uuid[],timestamptz,integer[],boolean)
 from public,anon,authenticated,service_role;

-- Retain both existing validators, their output shape and their edit planner.
-- Only new automatic appointments need a read of the salon opportunity state.
-- Guard the exact insertion points so an upstream change cannot silently leave
-- a writer on the old daily ordering or expose the private eligible roster.
do $install$
declare
 spec record; definition text; original_call text; replacement text;
 output_anchor text:='''autoAssigned'',array_position(requested,null) is not null);';
begin
 for spec in select * from (values
   ('plan_portable_booking_services','uuid,uuid[],uuid,timestamptz,uuid,jsonb',
    'p_services','p_ignore_booking','null::integer[]',
    'walk_portable_service_plan(p_salon,p_services,requested,p_start,p_ignore_booking,1,array[]::uuid[],2000)'),
   ('plan_owner_booking_services','uuid,timestamptz,jsonb,uuid',
    'selected_service_ids','p_ignore','parents',
    'public.walk_portable_service_plan(p_salon,selected_service_ids,requested,p_start,p_ignore,1,array[]::uuid[],2000,parents)')
 ) as v(fn,args,services,ignored,parents,walker)
 loop
   definition:=replace(pg_get_functiondef(('public.'||spec.fn||'('||spec.args||')')::regprocedure),chr(13),'');
   original_call:='result:='||spec.walker||';';
   if position(original_call in definition)=0 or position(output_anchor in definition)=0
      or position('FUNCTION public.'||spec.fn||'(' in definition)=0 then
     raise exception 'Booking planner changed, review before installing opportunity ordering: %',spec.fn;
   end if;
   definition:=replace(definition,'FUNCTION public.'||spec.fn||'(','FUNCTION public.opportunity_'||spec.fn||'(');
   replacement:=format(
     'if %s is null and array_position(requested,null) is not null then
        result:=public.booking_opportunity_schedule(p_salon,%s,requested,p_start,%s,false);
        if result is null then return null; end if;
      else %s end if;',spec.ignored,spec.services,spec.parents,original_call);
   definition:=replace(definition,original_call,replacement);
   definition:=replace(definition,output_anchor,
     '''opportunities'',coalesce(result->''opportunities'',''[]''::jsonb),'||output_anchor);
   execute definition;
   execute format('alter function public.opportunity_%s(%s) set search_path=public,pg_temp',spec.fn,spec.args);
   execute format('revoke all on function public.opportunity_%s(%s) from public,anon,authenticated,service_role',spec.fn,spec.args);
 end loop;
end $install$;

create or replace function public.plan_portable_booking_services(
 p_salon uuid,p_services uuid[],p_staff uuid,p_start timestamptz,p_ignore_booking uuid default null,p_staff_ids jsonb default null
) returns jsonb language sql security definer set search_path=public,pg_temp as $$
 select public.opportunity_plan_portable_booking_services(p_salon,p_services,p_staff,p_start,p_ignore_booking,p_staff_ids)-'opportunities';
$$;
create or replace function public.plan_owner_booking_services(
 p_salon uuid,p_start timestamptz,p_lines jsonb,p_ignore uuid default null
) returns jsonb language sql security definer set search_path=public,pg_temp as $$
 select public.opportunity_plan_owner_booking_services(p_salon,p_start,p_lines,p_ignore)-'opportunities';
$$;
revoke all on function public.plan_portable_booking_services(uuid,uuid[],uuid,timestamptz,uuid,jsonb),
 public.plan_owner_booking_services(uuid,timestamptz,jsonb,uuid) from public,anon,authenticated;
commit;
