begin;

-- Keep the existing canonical save and all of its notes, scheduling, no-show,
-- state-transition and version guards. This new entry point only makes the
-- existing owner save and its notification bookkeeping one durable transaction.
create or replace function public.save_owner_workspace_booking(
 p_salon uuid,p_booking uuid,p_expected timestamptz,p_changes jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 b public.bookings%rowtype;
 committed public.bookings%rowtype;
 actor uuid:=public.current_public_user_id();
 old_staff uuid[];
 new_staff uuid[];
 history jsonb;
 result uuid;
 internal_notes_only boolean;
begin
 select * into b from public.bookings where id=p_booking and salon_id=p_salon for update;
 if b.id is null or actor is null or not coalesce(public.user_has_salon_permission(b.salon_id,array['booking.manage']::text[]),false) then
  raise exception 'Not authorized' using errcode='42501';
 end if;
 if not public.salon_is_operational(b.salon_id) then raise exception 'This salon is not active.';end if;
 if p_expected is null or b.updated_at is distinct from p_expected then
  return jsonb_build_object('ok',false,'code','conflict','message','This appointment changed on another screen. Review the latest appointment before saving.');
 end if;
 if jsonb_typeof(p_changes) is distinct from 'object' then raise exception 'Choose valid appointment changes.';end if;
 if p_changes->>'command'='confirm' and not coalesce((p_changes->>'acknowledge_no_show')::boolean,false) then
  history:=public.booking_no_show_history(b.salon_id,b.id);
  if jsonb_array_length(history)>0 then
   return jsonb_build_object('ok',false,'code','no_show_review_required','message','Review previous no-shows before confirming.','noShowHistory',history);
  end if;
 end if;

 select coalesce(array_agg(distinct assigned_staff_id) filter(where assigned_staff_id is not null),'{}'::uuid[])
 into old_staff from public.booking_lines where booking_id=b.id and salon_id=b.salon_id;
 result:=public.save_pos_workspace_booking(b.id,p_expected,p_changes);
 select * into committed from public.bookings where id=result and salon_id=b.salon_id;
 if committed.id is null then raise exception 'The saved appointment could not be verified.';end if;

 -- Preserve the prior quiet internal-note path. Private note text is neither
 -- passed to the notification producer nor returned to the calling client.
 internal_notes_only:=p_changes ? 'internal_notes' and not p_changes ?| array[
  'public_notes','start_at','end_at','shift_start_at','lines','assignments','command'
 ];
 if not internal_notes_only then
  select coalesce(array_agg(distinct assigned_staff_id) filter(where assigned_staff_id is not null),'{}'::uuid[])
  into new_staff from public.booking_lines where booking_id=b.id and salon_id=b.salon_id;
  perform public.notify_booking_change(b.id,'workspace_updated',actor,old_staff,new_staff);
 end if;
 if p_changes->>'command'='confirm' then
  -- The older public resolver only recognizes owner/manager role codes or an
  -- assigned staff member. A delegated booking.manage actor is authorized to
  -- confirm too. Resolve here behind the SAME checked booking.manage boundary
  -- without changing that public helper's callers or permission contract.
  update public.app_notifications set title='New booking confirmed',updated_at=now()
   where booking_id=b.id and committed.status='confirmed' and committed.confirmation_status='confirmed'
    and notification_type='public_booking_created' and title='New booking request'
    and recipient_kind in ('owner_manager','staff') and event_key is not null
    and (event_key like 'public_booking_created:'||b.id::text||':%'
     or event_key like 'public_booking_created_staff:'||b.id::text||':%');
 end if;

 -- Success is returned only when the booking, event, in-app notices and the
 -- existing trigger-managed email/BookSMS outbox all commit together.
 return jsonb_build_object('ok',true,'booking_id',committed.id,'status',committed.status,
  'confirmation_status',committed.confirmation_status,'updated_at',committed.updated_at);
end;$$;
revoke all on function public.save_owner_workspace_booking(uuid,uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.save_owner_workspace_booking(uuid,uuid,timestamptz,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
