begin;

-- Preserve the current canonical save, including its no-show classification
-- review, lifecycle, assignment, scheduling, and optimistic-version guards.
-- Notes never enter that function's general-purpose event metadata payload.
do $copy$
declare definition text;
begin
 if to_regprocedure('public.save_pos_workspace_booking_before_detail_notes(uuid,timestamptz,jsonb)') is null then
  definition:=pg_get_functiondef('public.save_pos_workspace_booking(uuid,timestamptz,jsonb)'::regprocedure);
  if position('FUNCTION public.save_pos_workspace_booking(' in definition)=0 then
   raise exception 'The canonical appointment save could not be preserved.';
  end if;
  execute replace(definition,'FUNCTION public.save_pos_workspace_booking(', 'FUNCTION public.save_pos_workspace_booking_before_detail_notes(');
 end if;
end;$copy$;
revoke all on function public.save_pos_workspace_booking_before_detail_notes(uuid,timestamptz,jsonb) from public,anon,authenticated;

create or replace function public.save_pos_workspace_booking(p_booking uuid,p_expected timestamptz,p_changes jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 b public.bookings%rowtype;
 actor uuid:=public.current_public_user_id();
 result uuid;
 key text;
 public_note text;
 internal_note text;
 public_changed boolean:=false;
 internal_changed boolean:=false;
begin
 select * into b from public.bookings where id=p_booking for update;
 if b.id is null or actor is null or not public.user_has_salon_permission(b.salon_id,array['booking.manage']::text[]) then raise exception 'Not authorized';end if;
 if not public.salon_is_operational(b.salon_id) then raise exception 'This salon is not active.';end if;
 if p_expected is null or b.updated_at is distinct from p_expected then raise exception 'This appointment changed on another screen. Review the latest appointment before saving.';end if;
 if jsonb_typeof(p_changes) is distinct from 'object' then raise exception 'Choose valid appointment changes.';end if;
 foreach key in array array['public_notes','internal_notes'] loop
  if p_changes ? key and (
   jsonb_typeof(p_changes->key) not in ('string','null')
   or char_length(p_changes->>key)>2000
  ) then raise exception 'Keep appointment notes within 2,000 characters.';end if;
 end loop;
 if p_changes ? 'public_notes' then
  public_note:=nullif(btrim(p_changes->>'public_notes'),'');
  -- The old notes column remains a public compatibility alias. Clearing or
  -- replacing a note must not reveal an older fallback in existing clients.
  public_changed:=b.public_notes is distinct from public_note or b.notes is distinct from public_note;
 end if;
 if p_changes ? 'internal_notes' then
  internal_note:=nullif(btrim(p_changes->>'internal_notes'),'');
  internal_changed:=b.internal_notes is distinct from internal_note;
 end if;
 if (public_changed or internal_changed) and b.status in ('completed','cancelled','no_show') then
  raise exception 'This appointment can no longer be edited.';
 end if;

 result:=public.save_pos_workspace_booking_before_detail_notes(p_booking,p_expected,p_changes-array['public_notes','internal_notes']);
 if public_changed or internal_changed then
  update public.bookings set
   public_notes=case when p_changes ? 'public_notes' then public_note else public_notes end,
   notes=case when p_changes ? 'public_notes' then public_note else notes end,
   internal_notes=case when p_changes ? 'internal_notes' then internal_note else internal_notes end,
   updated_by_user_id=actor,
   updated_at=clock_timestamp()
  where id=result and salon_id=b.salon_id;
  insert into public.booking_status_events(salon_id,booking_id,event_type,old_status,new_status,actor_user_id,actor_source,metadata)
  select b.salon_id,result,'notes_updated',b.status,current.status,actor,'manage',
   jsonb_build_object('publicNoteChanged',public_changed,'internalNoteChanged',internal_changed)
  from public.bookings current where current.id=result;
 end if;
 return result;
end;$$;
revoke all on function public.save_pos_workspace_booking(uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.save_pos_workspace_booking(uuid,timestamptz,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
