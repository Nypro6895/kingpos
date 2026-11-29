-- One automatic assignment cursor per salon; no booking-date reset.
begin;
create table public.booking_staff_cycle (
 salon_id uuid primary key references public.locations(id) on delete cascade,
 last_staff_id uuid,
 version bigint not null default 0
);
alter table public.booking_staff_cycle enable row level security;
revoke all on public.booking_staff_cycle from public,anon,authenticated;
-- Carry existing Portable automatic assignment history forward, without counting manual choices.
insert into public.booking_staff_cycle(salon_id,last_staff_id)
select distinct on (salon_id) salon_id,staff_id from public.bookings
where auto_assigned and staff_id is not null order by salon_id,created_at desc,id desc;

create function public.resolve_booking_staff_cycle(p_salon uuid,p_lines jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare cursor_staff uuid; item jsonb; chosen uuid; result jsonb:='[]';
 starts timestamptz; ends timestamptz; chosen_minutes integer; chosen_price numeric;
begin
 if not exists(select 1 from jsonb_array_elements(p_lines) l where l->>'auto_assigned'='true') then return p_lines; end if;
 -- Called after customer resolution, matching the existing rank -> schedule lock ordering.
 perform pg_advisory_xact_lock(hashtextextended('booking-schedule:'||p_salon::text,0));
 insert into booking_staff_cycle(salon_id) values(p_salon) on conflict do nothing;
 select last_staff_id into cursor_staff from booking_staff_cycle where salon_id=p_salon for update;
 for item in select value from jsonb_array_elements(p_lines) order by (value->>'display_order')::integer loop
   if item->>'auto_assigned'='true' then
     starts:=(item->>'scheduled_start_at')::timestamptz;
     ends:=(item->>'scheduled_end_at')::timestamptz;
     select a.staff_id,coalesce(a.custom_duration_minutes,s.duration_minutes)+coalesce(bs.default_cleanup_buffer_minutes,0),coalesce(a.custom_price,s.base_price)
       into chosen,chosen_minutes,chosen_price
     from staff_service_assignments a join staff st on st.id=a.staff_id
       join services s on s.id=a.service_id left join booking_settings bs on bs.salon_id=s.salon_id
     where a.salon_id=p_salon and a.service_id=(item->>'service_id')::uuid
       and a.is_active and a.online_bookable and st.online_booking_enabled
       and booking_staff_available(p_salon,a.staff_id,a.service_id,starts,
         starts+make_interval(mins=>coalesce(a.custom_duration_minutes,s.duration_minutes)+coalesce(bs.default_cleanup_buffer_minutes,0)))
     order by case when a.staff_id<=cursor_staff then 1 else 0 end,a.staff_id limit 1;
     if chosen is null then raise exception 'No available professional. Please choose another time.'; end if;
     -- A concurrent rotation must never silently change an accepted quote or paid checkout.
     if starts+make_interval(mins=>chosen_minutes) is distinct from ends
       or chosen_price is distinct from (item->>'unit_price')::numeric then
       raise exception 'The next available professional has different pricing or duration. Please choose your time again to review the updated appointment.';
     end if;
     item:=item||jsonb_build_object('assigned_staff_id',chosen);
     cursor_staff:=chosen;
   end if;
   result:=result||jsonb_build_array(item);
 end loop;
 return result;
end $$;
create function public.advance_booking_staff_cycle(p_salon uuid,p_staff uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
 insert into booking_staff_cycle(salon_id,last_staff_id,version) values(p_salon,p_staff,1)
 on conflict(salon_id) do update set last_staff_id=excluded.last_staff_id,version=booking_staff_cycle.version+1;
end $$;
revoke all on function public.resolve_booking_staff_cycle(uuid,jsonb),public.advance_booking_staff_cycle(uuid,uuid) from public,anon,authenticated;

-- Keep existing authentication, idempotency, deposit, customer and scheduling guards.
do $patch$
declare definition text; anchor text;
begin
 definition:=pg_get_functiondef('public.create_public_booking_without_deposit(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)'::regprocedure);
 definition:=replace(definition,chr(13),'');
 anchor:='  insert into public.bookings (';
 if position(anchor in definition)=0 then raise exception 'Public booking insertion changed; review cycle patch.'; end if;
 definition:=replace(definition,anchor,'  p_lines:=public.resolve_booking_staff_cycle(p_salon_id,p_lines);'||chr(10)||anchor);
 anchor:='  perform public.notify_public_booking_created(new_booking_id);';
 if position(anchor in definition)=0 then raise exception 'Public booking completion changed; review cycle patch.'; end if;
 definition:=replace(definition,anchor,$body$
  for line_item in select value from jsonb_array_elements(p_lines) order by (value->>'display_order')::integer loop
    if line_item->>'auto_assigned'='true' then
      perform public.advance_booking_staff_cycle(p_salon_id,(line_item->>'assigned_staff_id')::uuid);
    end if;
  end loop;
$body$||anchor);
 execute definition;

 definition:=pg_get_functiondef('public.create_pos_portable_appointment_v2(uuid,text,text,text,text,uuid,uuid,timestamptz,uuid)'::regprocedure);
 definition:=replace(definition,chr(13),'');
 anchor:=$old$order by (select count(*) from bookings b where b.salon_id=salon and b.staff_id=a.staff_id and b.auto_assigned
   and b.status not in ('cancelled','no_show') and (b.start_at at time zone tz)::date=(p_start_at at time zone tz)::date),
   (select max(b.created_at) from bookings b where b.salon_id=salon and b.staff_id=a.staff_id and b.auto_assigned) nulls first,a.staff_id$old$;
 anchor:=replace(anchor,chr(13),'');
 if position(anchor in definition)=0 then raise exception 'Portable assignment order changed; review cycle patch.'; end if;
 definition:=replace(definition,anchor,$new$order by case when a.staff_id <= (select last_staff_id from booking_staff_cycle where salon_id=salon) then 1 else 0 end,a.staff_id$new$);
 anchor:=' select display_name into staff_name from staff where id=chosen;';
 if position(anchor in definition)=0 then raise exception 'Portable completion changed; review cycle patch.'; end if;
 definition:=replace(definition,anchor,' if p_staff_id is null then perform public.advance_booking_staff_cycle(salon,chosen); end if;'||chr(10)||anchor);
 execute definition;
end $patch$;

alter function public.get_public_booking_context(uuid,timestamptz,timestamptz) rename to get_public_booking_context_before_staff_cycle;
revoke all on function public.get_public_booking_context_before_staff_cycle(uuid,timestamptz,timestamptz) from public,anon,authenticated;
create function public.get_public_booking_context(target_salon_id uuid,p_range_start timestamptz default now(),p_range_end timestamptz default now()+interval '60 days')
returns jsonb language plpgsql security definer set search_path=public as $$
declare payload jsonb;
begin
 payload:=public.get_public_booking_context_before_staff_cycle(target_salon_id,p_range_start,p_range_end);
 if payload->>'state'='ready' then
   payload:=payload||jsonb_build_object('staff_cycle',coalesce((select jsonb_build_object('last_staff_id',last_staff_id,'version',version::text) from booking_staff_cycle where salon_id=target_salon_id),jsonb_build_object('last_staff_id',null,'version','0')));
 end if;
 return payload;
end $$;
revoke all on function public.get_public_booking_context(uuid,timestamptz,timestamptz) from public;
grant execute on function public.get_public_booking_context(uuid,timestamptz,timestamptz) to anon,authenticated;
notify pgrst,'reload schema';
commit;
