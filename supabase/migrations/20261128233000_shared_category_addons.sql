-- Promote owned extras into a reusable catalog without deleting IDs or links.
begin;
alter table public.services drop constraint services_owned_addon_group;
alter table public.services add constraint services_owned_addon_group check (
 (booking_add_on_group is null or booking_add_on_group in ('one','many')) and
 (booking_parent_service_id is null or (booking_parent_service_id <> id and booking_add_on_group is not null))
);
update public.services set category='Add-ons',booking_parent_service_id=null
 where booking_parent_service_id is not null;

create or replace function public.get_public_salon_profile_services(target_salon_id uuid)
returns table(id uuid,name text,category text,base_price numeric,duration_minutes integer,description text)
language sql stable as $$
 select id,name,category,base_price,duration_minutes,description from public.services
 where salon_id=target_salon_id and is_active=true and online_booking_enabled=true
 and booking_parent_service_id is null and booking_add_on_group is null
 and coalesce(btrim(category),'') !~* '^add[[:space:]-]?ons?$'
 and public.salon_profile_public_salon_exists(target_salon_id)
 order by name
$$;

-- A shared add-on belongs to the selected parent through the existing link table.
-- Keep staff overrides, historical snapshots, duplicate and single-choice guards.
create or replace function public.assert_owned_booking_addon_group()
returns trigger language plpgsql set search_path=public as $$
declare child public.services; parent_line public.booking_lines;
begin
 select * into child from services where id=new.service_id;
 if TG_OP='INSERT' and (child.booking_parent_service_id is not null or child.booking_add_on_group is not null
   or coalesce(btrim(child.category),'') ~* '^add[[:space:]-]?ons?$'
   or exists(select 1 from service_add_on_links where parent_service_id=child.id and is_active)) then
  select coalesce(a.custom_price,child.base_price),coalesce(a.custom_duration_minutes,child.duration_minutes)
   into new.unit_price,new.duration_minutes from (select 1) seed
   left join staff_service_assignments a on a.service_id=child.id and a.staff_id=new.assigned_staff_id and a.salon_id=new.salon_id;
  new.line_total := new.unit_price*new.quantity;
 end if;
 if child.booking_parent_service_id is null and child.booking_add_on_group is null
   and coalesce(btrim(child.category),'') !~* '^add[[:space:]-]?ons?$' then return new; end if;
 if new.parent_booking_line_id is null then
  select l.id into new.parent_booking_line_id from booking_lines l
   join service_add_on_links link on link.parent_service_id=l.service_id
    and link.add_on_service_id=child.id and link.salon_id=new.salon_id and link.is_active
   where l.booking_id=new.booking_id and l.line_type='service' order by l.display_order limit 1;
 end if;
 if new.line_type is distinct from 'add_on' or new.parent_booking_line_id is null then
  raise exception 'Add-ons must be attached to a main service.';
 end if;
 select * into parent_line from booking_lines where id=new.parent_booking_line_id;
 if parent_line.booking_id is distinct from new.booking_id or parent_line.salon_id is distinct from new.salon_id
   or parent_line.line_type is distinct from 'service' or not exists(
    select 1 from service_add_on_links where parent_service_id=parent_line.service_id
      and add_on_service_id=child.id and salon_id=new.salon_id and is_active) then
  raise exception 'Add-on is attached to the wrong service.';
 end if;
 perform 1 from booking_lines where id=new.parent_booking_line_id for update;
 if exists(select 1 from booking_lines l join services s on s.id=l.service_id
  where l.parent_booking_line_id=new.parent_booking_line_id and l.id<>new.id and l.line_status <> 'cancelled'
  and (l.service_id=new.service_id or (child.booking_add_on_group='one' and s.booking_add_on_group='one'))) then
  raise exception 'Choose at most one add-on from the single-choice group; duplicate extras are not allowed.';
 end if;
 return new;
end $$;
-- Shared saves use the existing permission guard, staff override retention and
-- projection batching. Only links are submitted; no per-parent extras are cloned.
create or replace function public.save_shared_service_config_batch(p_salon_id uuid,p_configs jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare config jsonb;
begin
 if not public.user_has_salon_permission(p_salon_id,array['services.manage']) then
  raise exception 'Not allowed to manage services.' using errcode='42501';
 end if;
 if jsonb_typeof(p_configs) is distinct from 'array' or jsonb_array_length(p_configs) not between 1 and 100 then
  raise exception 'Save between 1 and 100 service configurations.';
 end if;
 for config in select value from jsonb_array_elements(p_configs) loop
  if config ? 'booking_add_ons' then raise exception 'Select shared add-on IDs instead.'; end if;
  if coalesce(btrim(config->>'category'),'') ~* '^add[[:space:]-]?ons?$'
    and jsonb_array_length(coalesce(config->'add_on_service_ids','[]'))>0 then
   raise exception 'An add-on cannot contain other add-ons.';
  end if;
  if exists(select 1 from jsonb_array_elements_text(coalesce(config->'add_on_service_ids','[]')) selected
    where not exists(select 1 from services s where s.id=selected.value::uuid and s.salon_id=p_salon_id)) then
   raise exception 'Add-on does not belong to this salon.';
  end if;
 end loop;
 return public.save_owned_service_config_batch(p_salon_id,p_configs);
end $$;
revoke all on function public.save_shared_service_config_batch(uuid,jsonb) from public,anon;
grant execute on function public.save_shared_service_config_batch(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
