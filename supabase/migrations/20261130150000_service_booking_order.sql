-- Booking-only positions. Existing POS order, service IDs, add-ons and history stay intact.
alter table public.services
  add column booking_category_order integer check (booking_category_order >= 0),
  add column booking_service_order integer check (booking_service_order >= 0);

-- Existing public context serializes services with to_jsonb(services); the new
-- positions travel with the already-authorized service rows, without a new public read.
create or replace function public.save_service_workspace(
  p_salon_id uuid, p_configs jsonb, p_expected_order jsonb, p_order jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare current_order jsonb; result jsonb; item_count integer;
begin
  if not public.user_has_salon_permission(p_salon_id, array['services.manage']) then
    raise exception 'Not allowed to manage services.' using errcode = '42501';
  end if;
  if p_configs is null or jsonb_typeof(p_configs) <> 'array' or jsonb_array_length(p_configs) > 100 then
    raise exception 'Save at most 100 service configurations.';
  end if;
  if p_expected_order is null or p_order is null or jsonb_typeof(p_expected_order) <> 'array' or jsonb_typeof(p_order) <> 'array' then
    raise exception 'Invalid service order.';
  end if;
  -- Serialize reorders for this salon, including the empty-catalog case.
  perform 1 from public.locations where id = p_salon_id for update;
  perform 1 from public.services where salon_id = p_salon_id and booking_parent_service_id is null and deleted_at is null order by id for update;
  select coalesce(jsonb_agg(jsonb_build_object('serviceId',id,'category',nullif(btrim(category),''),
    'categoryOrder',booking_category_order,'serviceOrder',booking_service_order) order by id),'[]')
    into current_order from public.services where salon_id = p_salon_id and booking_parent_service_id is null and deleted_at is null;
  if current_order <> (select coalesce(jsonb_agg(value order by value->>'serviceId'),'[]') from jsonb_array_elements(p_expected_order)) then
    raise exception 'Service order changed in another session. Reload the service list before saving.' using errcode = '40001';
  end if;
  if jsonb_array_length(p_configs) > 0 then
    result := public.save_shared_service_config_batch(p_salon_id, p_configs);
    if result->>'ok' is distinct from 'true' then raise exception 'Service changes could not be saved.'; end if;
  else
    result := jsonb_build_object('ok',true,'service_ids','[]'::jsonb);
  end if;
  select count(*) into item_count from public.services where salon_id = p_salon_id and booking_parent_service_id is null and deleted_at is null;
  if jsonb_array_length(p_order) <> item_count
    or (select count(distinct value->>'serviceId') from jsonb_array_elements(p_order)) <> item_count
    or exists (
      select 1 from jsonb_array_elements(p_order) x
      left join public.services s on s.id = (x->>'serviceId')::uuid and s.salon_id = p_salon_id and s.booking_parent_service_id is null and s.deleted_at is null
      where s.id is null or x->>'category' is distinct from nullif(btrim(s.category),'')
        or jsonb_typeof(x->'categoryOrder') is distinct from 'number'
        or jsonb_typeof(x->'serviceOrder') is distinct from 'number'
        or (x->>'categoryOrder')::numeric <> trunc((x->>'categoryOrder')::numeric)
        or (x->>'serviceOrder')::numeric <> trunc((x->>'serviceOrder')::numeric)
        or (x->>'categoryOrder')::numeric not between 0 and 2147483647
        or (x->>'serviceOrder')::numeric not between 0 and 2147483647
    ) then raise exception 'Service order must include every current main service exactly once.'; end if;
  if exists (select 1 from jsonb_array_elements(p_order) x group by x->>'category'
      having count(distinct x->>'categoryOrder') <> 1 or count(distinct x->>'serviceOrder') <> count(*))
    or exists (select 1 from jsonb_array_elements(p_order) x group by x->>'categoryOrder'
      having count(distinct coalesce(x->>'category','')) <> 1) then
    raise exception 'Category and service positions must be unique.';
  end if;
  update public.services s set booking_category_order = (x->>'categoryOrder')::integer,
    booking_service_order = (x->>'serviceOrder')::integer
    from jsonb_array_elements(p_order) x where s.id = (x->>'serviceId')::uuid and s.salon_id = p_salon_id;
  return result;
end $$;
revoke all on function public.save_service_workspace(uuid,jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.save_service_workspace(uuid,jsonb,jsonb,jsonb) to authenticated;
