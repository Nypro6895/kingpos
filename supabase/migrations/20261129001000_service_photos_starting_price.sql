begin;
alter table public.services add column image_enabled boolean not null default false;
alter table public.services add column image_path text;
alter table public.services add column price_is_starting boolean not null default false;
alter table public.services add constraint services_image_path_salon check (image_path is null or
 image_path ~ ('^'||salon_id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'));
do $patch$
declare definition text; anchor text; routine text; fields text;
begin
 definition:=pg_get_functiondef('public.save_shared_service_config_batch(uuid,jsonb)'::regprocedure);
 anchor:='declare config jsonb;';
 if position(anchor in definition)=0 then raise exception 'Review shared service save declarations.';end if;
 definition:=replace(definition,anchor,'declare config jsonb; saved jsonb;');
 anchor:=' return public.save_owned_service_config_batch(p_salon_id,p_configs);';
 if position(anchor in definition)=0 then raise exception 'Review shared service save return.';end if;
 definition:=replace(definition,anchor,$body$
 saved:=public.save_owned_service_config_batch(p_salon_id,p_configs);
 update public.services set
   image_enabled=case when item.value ? 'image_enabled' then (item.value->>'image_enabled')::boolean else image_enabled end,
   image_path=case when item.value ? 'image_path' then nullif(item.value->>'image_path','') else image_path end,
   price_is_starting=case when item.value ? 'price_is_starting' then (item.value->>'price_is_starting')::boolean else price_is_starting end
   from jsonb_array_elements(p_configs) with ordinality as item(value,ordinality)
   where id=(saved->'service_ids'->>(item.ordinality::integer-1))::uuid and salon_id=p_salon_id
    and (item.value ? 'image_enabled' or item.value ? 'image_path' or item.value ? 'price_is_starting');
 return saved;
$body$);
 execute definition;
 for routine in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'get_pos_portable_desk_data%' or p.proname in ('get_pos_portable_reference_data','get_pos_workspace_catalog')) loop
  if to_regprocedure(routine) is null then continue;end if;
  definition:=pg_get_functiondef(to_regprocedure(routine));
  if routine like '%workspace_catalog%' then
   anchor:=$sql$'base_price',base_price$sql$;
   fields:=$sql$, 'image_enabled',image_enabled, 'image_path',image_path, 'price_is_starting',price_is_starting$sql$;
  else
   anchor:=$sql$'base_price', services.base_price$sql$;
   fields:=$sql$, 'image_enabled',services.image_enabled, 'image_path',services.image_path, 'price_is_starting',services.price_is_starting$sql$;
  end if;
  if position(anchor in definition)=0 then if strpos(definition,'jsonb_build_object')=0 then continue;end if;raise exception 'Review Portable service projection: %',routine;end if;
  execute replace(definition,anchor,anchor||fields);
 end loop;
end $patch$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('service-images','service-images',true,61440,array['image/webp']);
create policy service_images_read on storage.objects for select to anon,authenticated using(bucket_id='service-images');
create policy service_images_insert on storage.objects for insert to authenticated with check(
 bucket_id='service-images' and public.user_has_salon_permission(((storage.foldername(name))[1])::uuid,array['services.manage']));
create policy service_images_update on storage.objects for update to authenticated using(
 bucket_id='service-images' and public.user_has_salon_permission(((storage.foldername(name))[1])::uuid,array['services.manage'])) with check(
 bucket_id='service-images' and public.user_has_salon_permission(((storage.foldername(name))[1])::uuid,array['services.manage']));
create policy service_images_delete on storage.objects for delete to authenticated using(
 bucket_id='service-images' and public.user_has_salon_permission(((storage.foldername(name))[1])::uuid,array['services.manage']));
notify pgrst,'reload schema';
commit;
