begin;

-- A concise preview is an authorized read, never an acknowledgement or a
-- booking mutation. Derive the current revision and permitted service summary
-- in the same database snapshot as the existing notification destination.
create function public.notification_preview(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
 actor uuid:=public.current_public_user_id();
 result jsonb;
 appointment record;
 services text;
 professionals text;
 amount numeric;
 summary_start timestamptz;
begin
 if actor is null then return null;end if;
 result:=public.notification_open_target(p_id);
 if result is null or result->>'recipient_user_id' is distinct from actor::text then return null;end if;
 if result->>'notification_type' in ('public_booking_created','booking_change')
  and result->>'recipient_kind' in ('owner_manager','staff') and result->>'booking_id' is not null then
  select b.id,b.salon_id,b.start_at,b.updated_at,b.status,b.confirmation_status,
   b.salon_timezone_snapshot,c.name as customer_name
  into appointment from public.bookings b
  left join public.customers c on c.id=b.customer_id
  where b.id=(result->>'booking_id')::uuid and b.salon_id=(result->>'salon_id')::uuid;
  if not found then return null;end if;
  select string_agg(bl.service_name_snapshot,', ' order by bl.display_order,bl.id),
   string_agg(distinct s.display_name,', '),sum(bl.line_total),
   min(coalesce(bl.scheduled_start_at,appointment.start_at))
  into services,professionals,amount,summary_start
  from public.booking_lines bl
  left join public.staff s on s.id=bl.assigned_staff_id and s.salon_id=bl.salon_id
  where bl.booking_id=appointment.id and bl.salon_id=appointment.salon_id
   and (result->>'recipient_kind'<>'staff'
    or public.financial_input_staff_recipient(bl.salon_id,bl.assigned_staff_id)=actor);
  result:=result||jsonb_build_object(
   'booking_updated_at',appointment.updated_at,
   'booking_actionable',appointment.status in ('pending','scheduled') and appointment.confirmation_status is distinct from 'confirmed',
   'appointment_summary',concat_ws(' · ',
    coalesce(appointment.customer_name,'Customer'),services,professionals,
    to_char((case when result->>'recipient_kind'='staff' then coalesce(summary_start,appointment.start_at) else appointment.start_at end)
     at time zone appointment.salon_timezone_snapshot,'Mon DD, HH12:MI AM'),
    case when amount is not null then public.financial_notice_money(to_jsonb(amount)) end));
 end if;
 return result;
end;$$;
revoke all on function public.notification_preview(uuid) from public,anon;
grant execute on function public.notification_preview(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
