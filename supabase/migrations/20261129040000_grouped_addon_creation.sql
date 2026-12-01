-- Create shared add-ons with their group in the same transaction as the parent.
begin;
alter function public.save_shared_service_config_batch(uuid,jsonb) rename to save_shared_service_config_batch_before_grouped_addons;
revoke all on function public.save_shared_service_config_batch_before_grouped_addons(uuid,jsonb) from public,anon,authenticated;

create function public.save_shared_service_config_batch(p_salon_id uuid,p_configs jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare config jsonb; extra jsonb; child_config jsonb; child_result jsonb; child_id uuid;
 normalized jsonb:='[]'; addon_ids jsonb; extra_price numeric; extra_minutes numeric;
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
   end loop;
   normalized:=normalized||jsonb_build_array(jsonb_set(config-'new_add_ons','{add_on_service_ids}',addon_ids));
 end loop;
 -- Keep existing permission, photo, staff override, ownership and final-graph guards.
 return public.save_shared_service_config_batch_before_grouped_addons(p_salon_id,normalized);
end $$;
revoke all on function public.save_shared_service_config_batch(uuid,jsonb) from public,anon;
grant execute on function public.save_shared_service_config_batch(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
