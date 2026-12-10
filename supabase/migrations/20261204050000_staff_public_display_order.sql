create or replace function public.set_staff_public_display_order(
  p_salon_id uuid,
  p_expected jsonb,
  p_ordered_staff_ids uuid[]
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  expected_count integer;
begin
  if auth.uid() is null
      or not coalesce(public.user_has_salon_permission(p_salon_id, array['staff.manage']), false)
      or not coalesce(public.user_has_salon_permission(p_salon_id, array['salon_settings.manage']), false) then
    raise exception 'Staff and salon settings permission required.' using errcode = '42501';
  end if;

  if jsonb_typeof(p_expected) is distinct from 'array' or p_ordered_staff_ids is null then
    raise exception 'Invalid public team order.' using errcode = '22023';
  end if;
  expected_count := jsonb_array_length(p_expected);
  if expected_count <> cardinality(p_ordered_staff_ids)
     or expected_count <> (select count(distinct id) from unnest(p_ordered_staff_ids) as candidate(id))
     or expected_count <> (select count(distinct staff_id) from jsonb_to_recordset(p_expected) as snapshot(staff_id uuid, display_order integer)) then
    raise exception 'Invalid public team order.' using errcode = '22023';
  end if;

  -- Use a fixed row-lock order and serialize changes to membership while
  -- validating the current roster. Concurrent booking/photo changes stay intact.
  perform id from public.locations where id = p_salon_id for update;
  perform id from public.staff where salon_id = p_salon_id order by id for update;

  if expected_count <> (select count(*) from public.staff where salon_id = p_salon_id)
    or expected_count <> (
      select count(*)
      from public.staff s
      join jsonb_to_recordset(p_expected) as snapshot(staff_id uuid, display_order integer)
        on snapshot.staff_id = s.id and snapshot.display_order = s.profile_display_order
      where s.salon_id = p_salon_id and s.id = any (p_ordered_staff_ids)
    ) then
    raise exception 'Team order changed.' using errcode = '40001';
  end if;

  update public.staff s
  set profile_display_order = (ordering.position - 1)::integer
  from unnest(p_ordered_staff_ids) with ordinality as ordering(staff_id, position)
  where s.id = ordering.staff_id and s.salon_id = p_salon_id
    and s.profile_display_order is distinct from (ordering.position - 1)::integer;
end;
$$;

revoke all on function public.set_staff_public_display_order(uuid, jsonb, uuid[]) from public;
grant execute on function public.set_staff_public_display_order(uuid, jsonb, uuid[]) to authenticated;
