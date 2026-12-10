begin;

-- Keep the existing notes/no-show/business save intact for every old caller.
do $copy$
declare definition text;
begin
 if to_regprocedure('public.save_pos_workspace_booking_before_start_only(uuid,timestamptz,jsonb)') is null then
  definition:=pg_get_functiondef('public.save_pos_workspace_booking(uuid,timestamptz,jsonb)'::regprocedure);
  if position('FUNCTION public.save_pos_workspace_booking(' in definition)=0 then
   raise exception 'The canonical appointment save could not be preserved.';
  end if;
  execute replace(definition,'FUNCTION public.save_pos_workspace_booking(', 'FUNCTION public.save_pos_workspace_booking_before_start_only(');
 end if;
end;$copy$;
revoke all on function public.save_pos_workspace_booking_before_start_only(uuid,timestamptz,jsonb) from public,anon,authenticated;

-- PostgreSQL interval days follow the session's wall clock. Isolate only this
-- new path in UTC so the canonical line shift preserves saved elapsed offsets,
-- including gaps, overnight bookings and a move across a daylight-saving change.
create or replace function public.save_pos_workspace_booking_start_only(p_booking uuid,p_expected timestamptz,p_changes jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare
 b public.bookings%rowtype;
 actor uuid:=public.current_public_user_id();
 new_start timestamptz;
 new_end timestamptz;
begin
 select * into b from public.bookings where id=p_booking for update;
 if b.id is null or actor is null or not public.user_has_salon_permission(b.salon_id,array['booking.manage']::text[]) then raise exception 'Not authorized';end if;
 if not public.salon_is_operational(b.salon_id) then raise exception 'This salon is not active.';end if;
 if p_expected is null or b.updated_at is distinct from p_expected then raise exception 'This appointment changed on another screen. Review the latest appointment before saving.';end if;
 if jsonb_typeof(p_changes) is distinct from 'object' or jsonb_typeof(p_changes->'shift_start_at') is distinct from 'string'
 or p_changes ?| array['start_at','end_at','lines'] then raise exception 'Choose a valid appointment start time.';end if;
 if b.status in ('completed','cancelled','no_show') then raise exception 'This appointment can no longer be edited.';end if;
 new_start:=(p_changes->>'shift_start_at')::timestamptz;
 if new_start is null or not isfinite(new_start) or b.start_at is null or b.end_at is null
 or not isfinite(b.start_at) or not isfinite(b.end_at) or b.end_at<=b.start_at then
  raise exception 'Choose a valid appointment start time.';
 end if;
 new_end:=new_start+(b.end_at-b.start_at);
 -- Delegate once in the same transaction. The preserved notes wrapper strips
 -- private note text, and the canonical reschedule moves existing line times;
 -- no service/price/duration snapshots or cleanup buffers are rebuilt.
 return public.save_pos_workspace_booking_before_start_only(p_booking,p_expected,
  (p_changes-'shift_start_at')||jsonb_build_object('start_at',new_start,'end_at',new_end));
end;$$;
revoke all on function public.save_pos_workspace_booking_start_only(uuid,timestamptz,jsonb) from public,anon,authenticated;

create or replace function public.save_pos_workspace_booking(p_booking uuid,p_expected timestamptz,p_changes jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_changes ? 'shift_start_at' then
  return public.save_pos_workspace_booking_start_only(p_booking,p_expected,p_changes);
 end if;
 return public.save_pos_workspace_booking_before_start_only(p_booking,p_expected,p_changes);
end;$$;
revoke all on function public.save_pos_workspace_booking(uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.save_pos_workspace_booking(uuid,timestamptz,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
