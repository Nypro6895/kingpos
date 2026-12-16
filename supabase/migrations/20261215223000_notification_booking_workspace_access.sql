begin;

-- A historical Staff copy can outlive its assignment. Reuse the existing
-- same-salon booking.view/Owner authority for its original recipient only.
-- Raw notice RLS and ordinary Staff assignment checks remain unchanged.
create function public.notification_open_target_with_booking_access(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
 actor uuid:=public.current_public_user_id();
 result jsonb;
 n public.app_notifications%rowtype;
 booking_date text;
begin
 result:=public.notification_open_target(p_id);
 if result is not null then return result;end if;
 if actor is null then return null;end if;
 select * into n from public.app_notifications a
 where a.id=p_id and a.recipient_user_id=actor and a.recipient_kind='staff'
  and a.notification_type in ('public_booking_created','booking_change') and a.booking_id is not null;
 if not found then return null;end if;
 n.recipient_kind:='owner_manager';
 -- This is the already-established management reader, not a new permission.
 -- It checks active actor/membership, the exact salon and booking.view.
 if not public.notification_recipient_can_access(n) then return null;end if;
 select to_char(b.start_at at time zone b.salon_timezone_snapshot,'YYYY-MM-DD')
 into booking_date from public.bookings b where b.id=n.booking_id and b.salon_id=n.salon_id;
 if not found then return null;end if;
 n.href:='/bookings?focusBookingId='||n.booking_id::text
  ||coalesce('&date='||booking_date,'')||'&view=day&tab=calendar';
 return to_jsonb(n);
end;$$;
revoke all on function public.notification_open_target_with_booking_access(uuid) from public,anon,service_role;
grant execute on function public.notification_open_target_with_booking_access(uuid) to authenticated;

-- Keep the closed current summary and assigned-line filtering. Only the
-- authorized resolver above supplies the effective reader for this notice.
create or replace function public.notification_preview(p_id uuid) returns jsonb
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
 result:=public.notification_open_target_with_booking_access(p_id);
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
revoke all on function public.notification_preview(uuid) from public,anon,service_role;
grant execute on function public.notification_preview(uuid) to authenticated;

-- Exact acknowledgements use the same current reader as the preview, including
-- an Owner opening their own historical Staff copy. This never marks a foreign
-- copy or widens raw row/list visibility, and repeated ACKs retain read_at.
create or replace function public.mark_visible_notifications(p_ids uuid[]) returns uuid[]
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); accepted uuid[];
begin
 if actor is null then raise exception 'Not authorized' using errcode='42501';end if;
 if coalesce(cardinality(p_ids),0)>50 then raise exception 'Too many notifications';end if;
 select coalesce(array_agg(n.id),'{}'::uuid[]) into accepted from public.app_notifications n
 where n.id=any(p_ids) and n.recipient_user_id=actor
  and (public.notification_visible_to_actor(n) or public.notification_open_target_with_booking_access(n.id) is not null);
 update public.app_notifications set read_at=coalesce(read_at,now()) where id=any(accepted) and recipient_user_id=actor;
 return accepted;
end;$$;
revoke all on function public.mark_visible_notifications(uuid[]) from public,anon,service_role;
grant execute on function public.mark_visible_notifications(uuid[]) to authenticated;

notify pgrst,'reload schema';
commit;
