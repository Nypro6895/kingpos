-- Public visits are ordered groups of one main service followed by its extras.
-- No booking or payment history is rewritten. Older quotes marked each extra
-- as automatic too. Only the main service may take a turn in the salon cycle.
begin;

create or replace function public.resolve_booking_staff_cycle(p_salon uuid,p_lines jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 cursor_staff uuid; candidate uuid; chosen uuid; items jsonb; main jsonb; item jsonb;
 result jsonb:='[]'; starts timestamptz; ends timestamptz; minutes integer; price numeric;
 available boolean; quote_changed boolean; automatic boolean;
begin
 if not exists(select 1 from jsonb_array_elements(p_lines) l
   where l->>'auto_assigned'='true' or l->>'line_type'='add_on') then return p_lines; end if;
 if exists(select 1 from jsonb_array_elements(p_lines) l
   where l->>'auto_assigned'='true' and l->>'line_type' is distinct from 'add_on') then
   -- Retain customer/rank -> schedule -> cycle lock order, shared with Portable.
   perform pg_advisory_xact_lock(hashtextextended('booking-schedule:'||p_salon::text,0));
   insert into booking_staff_cycle(salon_id) values(p_salon) on conflict do nothing;
   select last_staff_id into cursor_staff from booking_staff_cycle where salon_id=p_salon for update;
 end if;

 for items in
   with ordered as (
     select value, ord, (value->>'display_order')::integer as pos,
       count(*) filter(where value->>'line_type' is distinct from 'add_on')
         over(order by (value->>'display_order')::integer,ord) as group_no
     from jsonb_array_elements(p_lines) with ordinality as lines(value,ord)
   )
   select jsonb_agg(value order by pos,ord) from ordered group by group_no order by group_no
 loop
   main:=items->0;
   if main->>'line_type'='add_on' then raise exception 'Add-ons must follow a main service.'; end if;
   automatic:=coalesce(main->>'auto_assigned'='true',false);
   if automatic then
     chosen:=null;
     for candidate in
       select a.staff_id from staff_service_assignments a
       join staff st on st.id=a.staff_id and st.salon_id=p_salon
       where a.salon_id=p_salon and a.service_id=(main->>'service_id')::uuid
         and a.is_active and a.online_bookable and st.is_active and st.online_booking_enabled
       order by case when a.staff_id<=cursor_staff then 1 else 0 end,a.staff_id
     loop
       available:=true;
       quote_changed:=false;
       starts:=(main->>'scheduled_start_at')::timestamptz;
       for item in select value from jsonb_array_elements(items) loop
         select coalesce(a.custom_duration_minutes,s.duration_minutes)+coalesce(bs.default_cleanup_buffer_minutes,0),
                coalesce(a.custom_price,s.base_price) into minutes,price
         from staff_service_assignments a join services s on s.id=a.service_id and s.salon_id=p_salon
         left join booking_settings bs on bs.salon_id=p_salon
         where a.salon_id=p_salon and a.staff_id=candidate and a.service_id=(item->>'service_id')::uuid
           and a.is_active and a.online_bookable;
         ends:=starts+make_interval(mins=>minutes);
         if minutes is null or not public.booking_staff_available(p_salon,candidate,(item->>'service_id')::uuid,starts,ends) then
           available:=false;
           exit;
         end if;
         quote_changed:=quote_changed or starts is distinct from (item->>'scheduled_start_at')::timestamptz
           or ends is distinct from (item->>'scheduled_end_at')::timestamptz
           or price is distinct from (item->>'unit_price')::numeric;
         starts:=ends;
       end loop;
       if not available then continue; end if;
       -- A concurrent turn must never silently alter a quote, including an extra.
       if quote_changed then
         raise exception 'The next available professional has different pricing or duration. Please choose your time again to review the updated appointment.' using errcode='PBQ01';
       end if;
       chosen:=candidate;
       cursor_staff:=chosen;
       exit;
     end loop;
     if chosen is null then raise exception 'No available professional. Please choose another time.'; end if;
   end if;

   for item in select value from jsonb_array_elements(items) loop
     if automatic then item:=item||jsonb_build_object('assigned_staff_id',chosen); end if;
     if item->>'line_type'='add_on' then
       if nullif(item->>'parent_service_id','') is not null and
          (item->>'parent_service_id')::uuid is distinct from (main->>'service_id')::uuid then
         raise exception 'Add-on is attached to the wrong service.';
       end if;
       item:=item||jsonb_build_object('auto_assigned',false,'parent_service_id',main->>'service_id');
     end if;
     result:=result||jsonb_build_array(item);
   end loop;
 end loop;
 return result;
end $$;
revoke all on function public.resolve_booking_staff_cycle(uuid,jsonb) from public,anon,authenticated,service_role;

-- The legacy trigger falls back to the first compatible main service. That
-- would attach a shared extra to another group in a multi-service visit.
-- Resolve the parent only among main lines inserted in this same new booking.
do $patch$
declare definition text; anchor text;
begin
 definition:=replace(pg_get_functiondef('public.create_public_booking_before_online_window(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)'::regprocedure),chr(13),'');
 -- The legacy insert snapshots catalog fields. On a reviewed booking the
 -- selected professional's effective assignment is authoritative even when the
 -- service has no add-on links. Lock those rows through the insert so a catalog
 -- edit cannot change the values between validation and the existing triggers.
 -- The request key opts into stricter checks only. It never supplies a price.
 anchor:='    insert into public.booking_lines (';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1
   or position('line_service.base_price,' in definition)=0
   or position('line_service.duration_minutes,' in definition)=0 then
   raise exception 'Review public booking price snapshots before applying reviewed quotes';
 end if;
 definition:=replace(definition,anchor,$quote$    if p_idempotency_key like 'review-v1-%' then
      declare
        quote record;
        starts timestamptz := (line_item->>'scheduled_start_at')::timestamptz;
      begin
        select coalesce(a.custom_price,s.base_price) as price,
               coalesce(a.custom_duration_minutes,s.duration_minutes) as duration,
               bs.default_cleanup_buffer_minutes as cleanup
        into quote
        from public.services s
        join public.staff_service_assignments a on a.salon_id=s.salon_id and a.service_id=s.id
        join public.staff st on st.salon_id=s.salon_id and st.id=a.staff_id
        join public.booking_settings bs on bs.salon_id=s.salon_id
        where s.salon_id=p_salon_id and s.id=line_service.id
          and a.staff_id=(line_item->>'assigned_staff_id')::uuid
          and s.is_active and s.online_booking_enabled and a.is_active and a.online_bookable
          and st.is_active and st.online_booking_enabled
          and (a.effective_start_date is null or a.effective_start_date <= (starts at time zone bs.timezone_iana)::date)
          and (a.effective_end_date is null or a.effective_end_date >= (starts at time zone bs.timezone_iana)::date)
        for share of s,a,st,bs;
        if not found or starts is null
          or quote.price is distinct from (line_item->>'unit_price')::numeric
          or quote.cleanup is distinct from (line_item->>'cleanup_buffer_minutes')::integer
          or starts+make_interval(mins=>quote.duration+quote.cleanup)
             is distinct from (line_item->>'scheduled_end_at')::timestamptz then
          raise exception 'Review the updated professional, price and duration before booking.' using errcode='PBQ01';
        end if;
        line_service.base_price:=quote.price;
        line_service.duration_minutes:=quote.duration;
      end;
    end if;

$quote$||anchor);

 anchor:=E'      booking_id,\n      line_type,';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review public booking line insert before applying group assignment';
 end if;
 definition:=replace(definition,anchor,E'      booking_id,\n      parent_booking_line_id,\n      line_type,');
 anchor:=$line$      case when line_item ->> 'line_type' = 'add_on' then 'add_on' else 'service' end,$line$;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review public booking line type before applying group assignment';
 end if;
 execute replace(definition,anchor,$line$      case when line_item ->> 'line_type' = 'add_on' then (
        select l.id from public.booking_lines l
        where l.booking_id=new_booking_id and l.salon_id=p_salon_id and l.line_type='service'
          and l.service_id=(line_item->>'parent_service_id')::uuid
        order by l.display_order desc limit 1
      ) end,
$line$||anchor);

 -- Force only the existing add-on constraint to run inside the public payment
 -- savepoint. Its exception rolls back the appointment and cycle together,
 -- then the existing verified-payment handler can persist refund_pending.
 -- Manual reassignment still permits either row order until transaction end.
 definition:=pg_get_functiondef('public.booking_deposit_finalize_before_manual_scope(uuid)'::regprocedure);
 anchor:=' exception when raise_exception or exclusion_violation or check_violation then';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1
   or position('public.create_public_booking_before_online_window(' in definition)=0 then
   raise exception 'Review public deposit finalizer before applying add-on validation';
 end if;
 execute replace(definition,anchor,$check$ set constraints public.booking_addon_final_staff immediate;
 set constraints public.booking_addon_final_staff deferred;
 exception when sqlstate 'PBQ01' or raise_exception or exclusion_violation or check_violation then$check$);
end $patch$;
notify pgrst,'reload schema';
commit;
