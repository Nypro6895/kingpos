-- Customer presentation only. Durations, prices, assignments and scheduling stay canonical.
begin;
alter table public.services add column show_duration_on_booking boolean not null default true;

-- Extend the private shared writer that every catalog/order/add-on save already uses.
-- Omitted values from older clients preserve the stored choice.
do $patch$
declare definition text; anchor text;
begin
 definition:=pg_get_functiondef('public.save_shared_service_config_batch_before_grouped_addons(uuid,jsonb)'::regprocedure);
 anchor:=' for config in select value from jsonb_array_elements(p_configs) loop';
 if position(anchor in definition)=0 then raise exception 'Review service duration validation anchor.'; end if;
 definition:=replace(definition,anchor,anchor||$validation$
  if config ? 'show_duration_on_booking' and jsonb_typeof(config->'show_duration_on_booking') is distinct from 'boolean' then
    raise exception 'Service duration visibility must be boolean.';
  end if;
$validation$);
 anchor:=$field$price_is_starting=case when item.value ? 'price_is_starting' then (item.value->>'price_is_starting')::boolean else price_is_starting end$field$;
 if position(anchor in definition)=0 then raise exception 'Review service duration update anchor.'; end if;
 definition:=replace(definition,anchor,anchor||$field$,
   show_duration_on_booking=case when item.value ? 'show_duration_on_booking' then (item.value->>'show_duration_on_booking')::boolean else show_duration_on_booking end$field$);
 anchor:=$where$item.value ? 'image_path' or item.value ? 'price_is_starting'$where$;
 if position(anchor in definition)=0 then raise exception 'Review service duration predicate anchor.'; end if;
 definition:=replace(definition,anchor,anchor||$where$ or item.value ? 'show_duration_on_booking'$where$);
 execute definition;
end $patch$;

-- Keep the original six-column public RPC intact for existing clients and dependencies.
create function public.get_public_salon_profile_services_with_duration(target_salon_id uuid)
returns table(id uuid,name text,category text,base_price numeric,duration_minutes integer,description text,show_duration_on_booking boolean)
language sql stable security definer set search_path=pg_catalog,public as $$
 select original.id,original.name,original.category,original.base_price,original.duration_minutes,original.description,
   service.show_duration_on_booking
 from public.get_public_salon_profile_services(target_salon_id) original
 join public.services service on service.id=original.id and service.salon_id=target_salon_id
 where public.salon_profile_public_salon_exists(target_salon_id)
$$;
revoke all on function public.get_public_salon_profile_services_with_duration(uuid) from public;
grant execute on function public.get_public_salon_profile_services_with_duration(uuid) to anon,authenticated;

-- Manage-token authorization stays in the original function. Extend only its line DTO.
do $patch$
declare definition text; anchor text;
begin
 definition:=pg_get_functiondef('public.get_public_booking_by_manage_token(text)'::regprocedure);
 anchor:=$field$'duration_minutes', booking_lines.duration_minutes,$field$;
 if position(anchor in definition)=0 then raise exception 'Review guest booking duration projection anchor.'; end if;
 definition:=replace(definition,anchor,anchor||$field$
        'show_duration_on_booking', coalesce((select service.show_duration_on_booking from public.services service
          where service.id=booking_lines.service_id and service.salon_id=booking_lines.salon_id),true),$field$);
 execute definition;
end $patch$;
notify pgrst,'reload schema';
commit;
