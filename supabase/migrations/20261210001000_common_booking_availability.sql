begin;

-- Retain the existing signature and saved preferences for installed clients.
-- A new/moved appointment must be valid and in the future; every role then uses
-- the same salon/staff availability and concurrent reservation checks.
create or replace function public.assert_booking_time_policy(
 p_start timestamptz,p_end timestamptz,p_timezone text,p_same_day boolean,
 p_lead integer,p_advance integer,p_now timestamptz
) returns void language plpgsql immutable set search_path=public,pg_temp as $$
begin
 if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end) or p_end<=p_start then
   raise exception 'Choose a valid appointment time and duration.';
 end if;
 if p_start<=p_now then raise exception 'Choose a future appointment time. Past times cannot be booked.'; end if;
end; $$;
revoke all on function public.assert_booking_time_policy(timestamptz,timestamptz,text,boolean,integer,integer,timestamptz) from public,anon,authenticated;

create or replace function public.booking_salon_available(p_salon uuid,p_start timestamptz,p_end timestamptz)
returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare tz text; day date; last_day date; d date; lifecycle text; override_row public.salon_status_overrides%rowtype;
 special_row public.salon_special_hours%rowtype; special_today boolean; profile_hours boolean;
 row_window record; opens timestamptz; closes timestamptz; ranges tstzrange[]:='{}'; covered tstzmultirange;
begin
 if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end) or p_end<=p_start or p_end-p_start>interval '24 hours' then return false; end if;
 select public.normalize_salon_lifecycle_status(l.status),coalesce(nullif(s.operating_timezone_iana,''),'America/Chicago')
 into lifecycle,tz from public.locations l left join public.salon_settings s on s.salon_id=l.id where l.id=p_salon;
 if not found or lifecycle is distinct from 'active' then return false; end if;
 day:=(p_start at time zone tz)::date; last_day:=((p_end-interval '1 microsecond') at time zone tz)::date;
 if day<>last_day then return false; end if;
 select * into override_row from public.salon_status_overrides where salon_id=p_salon;
 if day>=override_row.starts_on and (override_row.reopens_on is null or day<override_row.reopens_on) then
   if override_row.mode='closed' then return false; end if;
   if override_row.mode='open' then return true; end if;
 end if;
 select exists(select 1 from public.salon_special_hours where salon_id=p_salon and local_date=day and is_active) into special_today;
 if exists(select 1 from public.salon_special_hours where salon_id=p_salon and local_date=day and is_active and status='closed') then return false; end if;
 select exists(select 1 from public.salon_operating_hours where salon_id=p_salon and is_active) into profile_hours;
 foreach d in array array[day-1,day] loop
   if d<>day and special_today then continue; end if;
   if d>=override_row.starts_on and (override_row.reopens_on is null or d<override_row.reopens_on) then
     if override_row.mode='open' then ranges:=array_append(ranges,tstzrange(d::timestamp at time zone tz,(d+1)::timestamp at time zone tz,'[)')); end if;
     continue;
   end if;
   select * into special_row from public.salon_special_hours where salon_id=p_salon and local_date=d and is_active;
   if found then
     if special_row.status='closed' then continue; end if;
     opens:=(d+special_row.opens_at_local) at time zone tz;
     closes:=(d+special_row.closes_at_local+case when special_row.closes_at_local<special_row.opens_at_local then interval '1 day' else interval '0' end) at time zone tz;
     if closes>opens then ranges:=array_append(ranges,tstzrange(opens,closes,'[)')); end if;
   elsif profile_hours then
     for row_window in select opens_at_local a,closes_at_local b from public.salon_operating_hours
       where salon_id=p_salon and is_active and day_of_week=extract(dow from d) loop
       opens:=(d+row_window.a) at time zone tz;
       closes:=(d+row_window.b+case when row_window.b<row_window.a then interval '1 day' else interval '0' end) at time zone tz;
       if closes>opens then ranges:=array_append(ranges,tstzrange(opens,closes,'[)')); end if;
     end loop;
   else
     -- Backward compatibility: old salons configured availability before profile
     -- hours existed. Their actual working rules remain the fallback, never 24h.
     for row_window in select starts_at_local a,ends_at_local b from public.staff_availability_rules
       where salon_id=p_salon and is_active and rule_type='working' and day_of_week=extract(dow from d)
       and (effective_start_date is null or effective_start_date<=d) and (effective_end_date is null or effective_end_date>=d) loop
       opens:=(d+row_window.a) at time zone tz;
       closes:=(d+row_window.b+case when row_window.b<row_window.a then interval '1 day' else interval '0' end) at time zone tz;
       if closes>opens then ranges:=array_append(ranges,tstzrange(opens,closes,'[)')); end if;
     end loop;
   end if;
 end loop;
 select range_agg(value) into covered from unnest(ranges) value;
 return coalesce(covered @> tstzrange(p_start,p_end,'[)'),false);
end; $$;
revoke all on function public.booking_salon_available(uuid,timestamptz,timestamptz) from public,anon,authenticated;

-- Preserve the owning eligibility/break/time-off/overlap implementations and
-- advisory/exclusion locks. Add the missing salon intersection to both paths.
do $patch$
declare signature text; definition text;
begin
 foreach signature in array array[
  'public.booking_staff_available(uuid,uuid,uuid,timestamptz,timestamptz,uuid,boolean)',
  'public.booking_staff_available_for_change(uuid,uuid,uuid,timestamptz,timestamptz,uuid,boolean,uuid)'
 ] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if position('booking_salon_available' in definition)=0 then
   if position('if p_staff is null' in definition)=0 then raise exception 'Availability implementation changed: %',signature; end if;
   definition:=replace(definition,'if p_staff is null','if not public.booking_salon_available(p_salon,p_start,p_end) then return false; end if;'||chr(10)||'  if p_staff is null');
   execute definition;
  end if;
 end loop;
end; $patch$;

-- Installed single-service Portable callers retain their original capability
-- and availability checks with the same future-only rule as current clients.
do $legacy_slots$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.get_pos_portable_booking_slots(uuid,text,uuid,uuid,date)'::regprocedure),chr(13),'');
 if position('-- common-future-only-slots' in definition)=0 then
  anchor:=' or p_date>(statement_timestamp() at time zone tz)::date+coalesce(settings.maximum_advance_window_days,60)';
  if position(anchor in definition)=0 then raise exception 'Legacy Portable date guard changed; review integration';end if;
  definition:=replace(definition,anchor,'');
  anchor:=' if not coalesce(settings.same_day_booking_enabled,false) and p_date=(statement_timestamp() at time zone tz)::date then return ''[]''; end if;';
  if position(anchor in definition)=0 then raise exception 'Legacy Portable same-day guard changed; review integration';end if;
  definition:=replace(definition,anchor,' -- common-future-only-slots');
  anchor:=' and slot>=statement_timestamp()+make_interval(mins=>coalesce(settings.minimum_lead_time_minutes,120))';
  if position(anchor in definition)=0 then raise exception 'Legacy Portable lead guard changed; review integration';end if;
  definition:=replace(definition,anchor,'');
  anchor:=' and slot<=statement_timestamp()+make_interval(days=>coalesce(settings.maximum_advance_window_days,60))';
  if position(anchor in definition)=0 then raise exception 'Legacy Portable advance guard changed; review integration';end if;
  execute replace(definition,anchor,'');
 end if;
end $legacy_slots$;

-- Preserve the authenticated customer binding, manage-token lookup, terminal
-- status rules and installed reschedule row locks. Only the time rule changes.
do $reschedule_time$
declare definition text; anchor text; replacement text;
begin
 definition:=replace(pg_get_functiondef('public.reschedule_customer_booking(uuid,timestamptz)'::regprocedure),chr(13),'');
 if position('-- common-future-only-reschedule' in definition)=0 then
  anchor:=E'  if p_start_at < now() + make_interval(mins => coalesce(settings_row.minimum_lead_time_minutes, 120)) then\n    return jsonb_build_object(''ok'', false, ''code'', ''lead_time'');\n  end if;\n\n  if p_start_at > now() + make_interval(days => coalesce(settings_row.maximum_advance_window_days, 60)) then\n    return jsonb_build_object(''ok'', false, ''code'', ''advance_window'');\n  end if;';
  if position(anchor in definition)=0 then raise exception 'Customer reschedule time guard changed; review integration';end if;
  replacement:=E'  -- common-future-only-reschedule\n  if not isfinite(p_start_at) or p_start_at<=statement_timestamp() then\n    return jsonb_build_object(''ok'', false, ''code'', ''invalid_time'');\n  end if;';
  execute replace(definition,anchor,replacement);
 end if;
 definition:=replace(pg_get_functiondef('public.reschedule_public_booking_by_manage_token(text,timestamptz)'::regprocedure),chr(13),'');
 if position('-- common-future-only-reschedule' in definition)=0 then
  anchor:='  delta := p_start_at - booking_row.start_at;';
  if position(anchor in definition)=0 then raise exception 'Guest reschedule start resolver changed; review integration';end if;
  replacement:=E'  -- common-future-only-reschedule\n  if p_start_at is null or not isfinite(p_start_at) or p_start_at<=statement_timestamp() then\n    return jsonb_build_object(''ok'', false, ''code'', ''invalid_time'');\n  end if;\n\n'||anchor;
  execute replace(definition,anchor,replacement);
 end if;
end $reschedule_time$;

create or replace function public.read_booking_availability(
 p_salon uuid,p_date date,p_lines jsonb,p_ignore_booking uuid default null,p_requested_start timestamptz default null
) returns jsonb language plpgsql volatile security definer set search_path=public,pg_temp as $$
declare own_staff uuid; manager boolean; settings public.booking_settings%rowtype; tz text;
 services uuid[]; staff_ids jsonb; slot timestamptz; plan jsonb; requested jsonb; slots jsonb:='[]'; result jsonb;
begin
 if public.current_public_user_id() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 manager:=coalesce(public.user_has_salon_permission(p_salon,array['booking.manage']),false);
 own_staff:=public.current_user_staff_id_for_salon(p_salon);
 if not manager and (own_staff is null or not coalesce((public.salon_staff_booking_creation(p_salon)->>'enabled')::boolean,false)) then
   raise exception 'Booking access denied' using errcode='42501';
 end if;
 if p_ignore_booking is not null and not exists(select 1 from public.bookings b where b.id=p_ignore_booking and b.salon_id=p_salon and (manager or b.staff_id=own_staff)) then
   raise exception 'Appointment access denied' using errcode='42501';
 end if;
 if p_date is null or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>20 then
   raise exception 'Choose a date and between 1 and 20 services.';
 end if;
 select array_agg((value->>'serviceId')::uuid order by ordinal),jsonb_agg(nullif(value->>'staffId','') order by ordinal)
 into services,staff_ids from jsonb_array_elements(p_lines) with ordinality x(value,ordinal);
 if array_position(services,null) is not null then raise exception 'Choose valid services.'; end if;
 select * into settings from public.booking_settings where salon_id=p_salon;
 tz:=coalesce(settings.timezone_iana,public.get_salon_business_timezone(p_salon),'America/Chicago');
 if to_regprocedure('public.release_expired_manual_booking_deposits(uuid)') is not null then
   execute 'select public.release_expired_manual_booking_deposits($1)' using p_salon;
 end if;
 result:=jsonb_build_object('timezone',tz,'checkedAt',statement_timestamp(),'slots','[]'::jsonb,'requested',null);
 if p_requested_start is not null then
   if (p_requested_start at time zone tz)::date<>p_date or p_requested_start<=statement_timestamp() then return result; end if;
   plan:=public.plan_portable_booking_services(p_salon,services,null,p_requested_start,p_ignore_booking,staff_ids);
   if plan is not null then requested:=plan||jsonb_build_object('startLocal',to_char(p_requested_start at time zone tz,'YYYY-MM-DD"T"HH24:MI')); end if;
   return result||jsonb_build_object('requested',requested);
 end if;
 if p_date<(statement_timestamp() at time zone tz)::date then return result; end if;
 for slot in select * from generate_series(p_date::timestamp at time zone tz,(p_date+1)::timestamp at time zone tz-interval '1 minute',
   make_interval(mins=>greatest(1,least(240,coalesce(settings.slot_interval_minutes,15))))) loop
   if slot<=statement_timestamp() then continue; end if;
   plan:=public.plan_portable_booking_services(p_salon,services,null,slot,p_ignore_booking,staff_ids);
   if plan is not null then slots:=slots||jsonb_build_array(plan||jsonb_build_object('startLocal',to_char(slot at time zone tz,'YYYY-MM-DD"T"HH24:MI'))); end if;
 end loop;
 return result||jsonb_build_object('slots',slots);
end; $$;
revoke all on function public.read_booking_availability(uuid,date,jsonb,uuid,timestamptz) from public,anon;
grant execute on function public.read_booking_availability(uuid,date,jsonb,uuid,timestamptz) to authenticated;

-- Installed Portable wrappers keep their signatures/capability guards while
-- using the same future-only rule, including explicit dates beyond old limits.
do $patch$
declare signature text; definition text;
begin
 foreach signature in array array[
  'public.get_pos_portable_booking_slots_v2(uuid,text,uuid[],uuid,date,uuid)',
  'public.get_pos_portable_booking_slots_v3(uuid,text,uuid[],uuid,date,uuid,jsonb)'
 ] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  definition:=replace(definition,' or p_date>(statement_timestamp() at time zone tz)::date+coalesce(settings.maximum_advance_window_days,60)','');
  execute definition;
 end loop;
end; $patch$;
notify pgrst,'reload schema';
commit;
