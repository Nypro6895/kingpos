-- Keep the existing RPC contracts. Only the private writer returns the exact
-- add-on IDs created in its transaction for the booking-order writer.
begin;

create function public.save_shared_service_config_batch_result(p_salon_id uuid,p_configs jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare config jsonb; extra jsonb; child_config jsonb; child_result jsonb; child_id uuid;
 normalized jsonb:='[]'; addon_ids jsonb; created_add_on_ids jsonb:='[]'; saved jsonb; extra_price numeric; extra_minutes numeric;
begin
 if not coalesce(public.user_has_salon_permission(p_salon_id,array['services.manage']),false) then
   raise exception 'Not allowed to manage services.' using errcode='42501';
 end if;
 if jsonb_typeof(p_configs) is distinct from 'array' or jsonb_array_length(p_configs) not between 1 and 100 then
   raise exception 'Save between 1 and 100 service configurations.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('owned-service-config:'||p_salon_id::text,0));
 -- Lock referenced catalog rows before child creation runs catalog/ranking triggers.
 perform s.id from public.services s where s.salon_id=p_salon_id and s.id in (
   select nullif(value->>'service_id','')::uuid from jsonb_array_elements(p_configs)
   union select ids.value::uuid from jsonb_array_elements(p_configs) configs
     cross join lateral jsonb_array_elements_text(coalesce(configs.value->'add_on_service_ids','[]')) ids
 ) order by s.id for update;
 for config in select value from jsonb_array_elements(p_configs) loop
   if exists(select 1 from public.services s where s.salon_id=p_salon_id and s.id=nullif(config->>'service_id','')::uuid
     and to_jsonb(s)->>'deleted_at' is not null) then
     raise exception 'This service was deleted. Refresh before saving.';
   end if;
   if config ? 'new_add_ons' and (jsonb_typeof(config->'new_add_ons') is distinct from 'array'
     or jsonb_array_length(config->'new_add_ons')>40) then raise exception 'Invalid new add-ons.';end if;
   if coalesce(btrim(config->>'category'),'') ~* '^add[[:space:]-]?ons?$'
     and jsonb_array_length(coalesce(config->'new_add_ons','[]'))>0 then
     raise exception 'An add-on cannot contain other add-ons.';
   end if;
   addon_ids:=coalesce(config->'add_on_service_ids','[]');
   for extra in select value from jsonb_array_elements(coalesce(config->'new_add_ons','[]')) loop
     extra_price:=(extra->>'base_price')::numeric;
     extra_minutes:=(extra->>'duration_minutes')::numeric;
     if jsonb_typeof(extra) is distinct from 'object' or extra ? 'service_id'
       or coalesce(btrim(extra->>'name'),'')='' or length(btrim(extra->>'name'))>120
       or coalesce(extra->>'selection_group','') not in ('one','many')
       or extra_price is null or extra_price<0 or extra_price::text in ('NaN','Infinity','-Infinity')
       or extra_minutes is null or extra_minutes::text in ('NaN','Infinity','-Infinity')
       or extra_minutes<>trunc(extra_minutes) or extra_minutes not between 1 and 1440 then
       raise exception 'Invalid add-on name, group, extra price or time.';
     end if;
     child_config:=jsonb_build_object('name',btrim(extra->>'name'),'category','Add-ons',
       'base_price',extra_price,'duration_minutes',extra_minutes::integer,
       'is_active',coalesce((config->>'is_active')::boolean,true),
       'online_booking_enabled',coalesce((config->>'is_active')::boolean,true) and coalesce((config->>'online_booking_enabled')::boolean,false),
       'booking_staff_ids',coalesce(config->'booking_staff_ids','[]'),'add_on_service_ids','[]'::jsonb);
     child_result:=public.save_shared_service_config_batch_before_grouped_addons(p_salon_id,jsonb_build_array(child_config));
     child_id:=(child_result->'service_ids'->>0)::uuid;
     if child_id is null then raise exception 'The new add-on could not be saved.';end if;
     update public.services set booking_add_on_group=extra->>'selection_group' where id=child_id and salon_id=p_salon_id;
     addon_ids:=addon_ids||jsonb_build_array(child_id);
     created_add_on_ids:=created_add_on_ids||jsonb_build_array(child_id);
   end loop;
   normalized:=normalized||jsonb_build_array(jsonb_set(config-'new_add_ons','{add_on_service_ids}',addon_ids));
 end loop;
 -- Keep existing permission, photo, staff override, ownership and final-graph guards.
 saved:=public.save_shared_service_config_batch_before_grouped_addons(p_salon_id,normalized);
 return saved || jsonb_build_object('created_add_on_ids',created_add_on_ids);
end $$;
revoke all on function public.save_shared_service_config_batch_result(uuid,jsonb) from public,anon,authenticated;

create or replace function public.save_shared_service_config_batch(p_salon_id uuid,p_configs jsonb)
returns jsonb language sql security definer set search_path=pg_catalog,public as $$
  select public.save_shared_service_config_batch_result(p_salon_id,p_configs) - 'created_add_on_ids';
$$;
revoke all on function public.save_shared_service_config_batch(uuid,jsonb) from public,anon;
grant execute on function public.save_shared_service_config_batch(uuid,jsonb) to authenticated;

create or replace function public.save_service_workspace(
  p_salon_id uuid, p_configs jsonb, p_expected_order jsonb, p_order jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog,public as $$
declare
  current_order jsonb;
  result jsonb;
  created_add_on_ids jsonb := '[]';
  item_count integer;
  added_count integer;
  add_on_category text;
  add_on_category_order bigint;
  first_add_on_service_order bigint;
begin
  if not coalesce(public.user_has_salon_permission(p_salon_id, array['services.manage']),false) then
    raise exception 'Not allowed to manage services.' using errcode = '42501';
  end if;
  if p_configs is null or jsonb_typeof(p_configs) <> 'array' or jsonb_array_length(p_configs) > 100 then
    raise exception 'Save at most 100 service configurations.';
  end if;
  if p_expected_order is null or p_order is null or jsonb_typeof(p_expected_order) <> 'array' or jsonb_typeof(p_order) <> 'array' then
    raise exception 'Invalid service order.';
  end if;
  -- Take the same advisory lock as ordinary catalog saves before row locks.
  perform pg_advisory_xact_lock(hashtextextended('owned-service-config:'||p_salon_id::text,0));
  perform 1 from public.locations where id = p_salon_id for update;
  perform 1 from public.services where salon_id = p_salon_id and booking_parent_service_id is null and deleted_at is null order by id for update;
  select coalesce(jsonb_agg(jsonb_build_object('serviceId',id,'category',nullif(btrim(category),''),
    'categoryOrder',booking_category_order,'serviceOrder',booking_service_order) order by id),'[]')
    into current_order from public.services where salon_id = p_salon_id and booking_parent_service_id is null and deleted_at is null;
  if current_order <> (select coalesce(jsonb_agg(value order by value->>'serviceId'),'[]') from jsonb_array_elements(p_expected_order)) then
    raise exception 'Service order changed in another session. Reload the service list before saving.' using errcode = '40001';
  end if;
  if jsonb_array_length(p_configs) > 0 then
    result := public.save_shared_service_config_batch_result(p_salon_id, p_configs);
    created_add_on_ids := result->'created_add_on_ids';
    if result->>'ok' is distinct from 'true' or jsonb_typeof(created_add_on_ids) is distinct from 'array' then
      raise exception 'Service changes could not be saved.';
    end if;
  else
    result := jsonb_build_object('ok',true,'service_ids','[]'::jsonb);
  end if;
  -- Client positions refer to the catalog it read before this save. Only IDs
  -- returned by this transaction's grouped writer may be added automatically.
  added_count := jsonb_array_length(created_add_on_ids);
  select count(*) into item_count from public.services where salon_id = p_salon_id and booking_parent_service_id is null and deleted_at is null;
  if jsonb_array_length(p_order) <> jsonb_array_length(current_order)
    or jsonb_array_length(p_order) + added_count <> item_count
    or (select count(distinct (value->>'serviceId')::uuid) from jsonb_array_elements(p_order)) <> jsonb_array_length(p_order)
    or exists (
      select 1 from jsonb_array_elements_text(created_add_on_ids) added(id)
      left join public.services s on s.id = added.id::uuid and s.salon_id = p_salon_id
        and s.booking_parent_service_id is null and s.deleted_at is null
        and btrim(s.category) ~* '^add[[:space:]-]?ons?$' and s.booking_add_on_group in ('one','many')
      where s.id is null
    )
    or exists (
      select 1 from jsonb_array_elements(p_order) x
      left join public.services s on s.id = (x->>'serviceId')::uuid and s.salon_id = p_salon_id and s.booking_parent_service_id is null and s.deleted_at is null
      left join jsonb_array_elements(current_order) old on (old->>'serviceId')::uuid = s.id
      where s.id is null or old is null
        or x->>'category' is distinct from nullif(btrim(s.category),'')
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
  if added_count > 0 then
    -- The underlying writer reuses the existing category spelling.
    select min(btrim(s.category)) into add_on_category
    from jsonb_array_elements_text(created_add_on_ids) added(id) join public.services s on s.id = added.id::uuid
    having count(distinct btrim(s.category)) = 1;
    if add_on_category is null then raise exception 'Saved add-ons do not share a category.'; end if;

    select coalesce(
        max((x->>'categoryOrder')::bigint) filter (where x->>'category' = add_on_category),
        coalesce(max((x->>'categoryOrder')::bigint), -1) + 1
      ),
      coalesce(max((x->>'serviceOrder')::bigint) filter (where x->>'category' = add_on_category), -1) + 1
    into add_on_category_order, first_add_on_service_order
    from jsonb_array_elements(p_order) x;
    if add_on_category_order > 2147483647 or first_add_on_service_order + added_count - 1 > 2147483647 then
      raise exception 'Service positions exceed the supported range.';
    end if;
    update public.services s
    set booking_category_order = add_on_category_order::integer,
        booking_service_order = (first_add_on_service_order + added.position - 1)::integer
    from jsonb_array_elements_text(created_add_on_ids) with ordinality added(id, position)
    where s.id = added.id::uuid and s.salon_id = p_salon_id;
  end if;
  return result - 'created_add_on_ids';
end $$;
revoke all on function public.save_service_workspace(uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.save_service_workspace(uuid,jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
