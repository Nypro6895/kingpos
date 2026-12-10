begin;

-- Opening a booking notice reveals the existing day view. Choosing Details is
-- a separate, explicit action in that view; a push never opens the editor.
create or replace function public.notification_open_target(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
 n public.app_notifications%rowtype;
 e public.financial_input_events%rowtype;
 target text;
 preference text;
 booking_date text;
 assigned_line uuid;
 assigned_date text;
begin
 select * into n from public.app_notifications a
 where a.id=p_id and public.notification_visible_to_actor(a);
 if not found then return null; end if;
 n:=public.notification_recipient_record(n);
 target:=n.href;
 preference:=public.notification_effective_preference_type(n);

 -- Preserve the exact saved-change destination and own-Staff privacy handling.
 if n.notification_type in ('financial_input_updated','ticket_recorded') then
  select * into e from public.financial_input_events f
  where f.id::text=split_part(n.event_key,':',2) and f.salon_id=n.salon_id;
  if found then
   if preference='financial_input_updated.staff' or n.recipient_kind='staff' then
    target:='/staff/my-work?inputEvent='||e.id::text||case when e.kind='ticket' then '&eventDate=' else '&tab=payroll&payPeriodStart=' end||e.business_date::text||'#input-history';
    n.recipient_kind:='staff';
   elsif e.kind='ticket' and e.source_id is not null then
    target:='/pos-tickets/'||e.source_id::text||'?inputEvent='||e.id::text;
   end if;
  end if;
 end if;

 select to_char(b.start_at at time zone b.salon_timezone_snapshot,'YYYY-MM-DD')
 into booking_date from public.bookings b where b.id=n.booking_id and b.salon_id=n.salon_id;
 if n.booking_id is not null and n.notification_type not in ('payment_receipt','salon_check_in') then
  if n.recipient_kind='customer' then
   target:='/my-bookings/'||n.booking_id::text;
  elsif n.recipient_kind='staff' then
   -- A booking may contain several professionals and span two salon dates.
   -- Focus an actually assigned line belonging to this person, never line one
   -- merely because it belongs to the same booking.
   select bl.id,to_char(coalesce(bl.scheduled_start_at,b.start_at) at time zone b.salon_timezone_snapshot,'YYYY-MM-DD')
   into assigned_line,assigned_date
   from public.booking_lines bl
   join public.bookings b on b.id=bl.booking_id and b.salon_id=bl.salon_id
   join public.staff s on s.id=bl.assigned_staff_id and s.salon_id=bl.salon_id and s.is_active
   where b.id=n.booking_id and b.salon_id=n.salon_id
    and public.financial_input_staff_recipient(s.salon_id,s.id)=n.recipient_user_id
   order by coalesce(bl.scheduled_start_at,b.start_at),bl.display_order,bl.id
   limit 1;
   target:='/staff/appointments?focusBookingId='||n.booking_id::text
    ||coalesce('&focusLineId='||assigned_line::text,'')
    ||coalesce('&date='||coalesce(assigned_date,booking_date),'')||'&view=day';
  else
   target:='/bookings?focusBookingId='||n.booking_id::text
    ||coalesce('&date='||booking_date,'')||'&view=day&tab=calendar';
  end if;
 end if;
 n.href:=target;
 return to_jsonb(n);
end;$$;
revoke all on function public.notification_open_target(uuid) from public,anon;
grant execute on function public.notification_open_target(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
