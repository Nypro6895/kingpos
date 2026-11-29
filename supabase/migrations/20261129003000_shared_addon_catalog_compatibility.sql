begin;
do $patch$
declare definition text;routine text;anchor text;fields text;
begin
 for routine in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'get_pos_portable_desk_data%' or p.proname in ('get_pos_portable_reference_data','get_pos_workspace_catalog')) loop
  definition:=pg_get_functiondef(to_regprocedure(routine));
  if routine like '%workspace_catalog%' then
   anchor:=$sql$'price_is_starting',price_is_starting$sql$;
   fields:=$sql$, 'add_on_service_ids',coalesce((select jsonb_agg(l.add_on_service_id order by l.display_order) from public.service_add_on_links l where l.parent_service_id=services.id and l.salon_id=services.salon_id and l.is_active),'[]'::jsonb)$sql$;
  else
   anchor:=$sql$'price_is_starting',services.price_is_starting$sql$;
   fields:=$sql$, 'add_on_service_ids',coalesce((select jsonb_agg(l.add_on_service_id order by l.display_order) from public.service_add_on_links l where l.parent_service_id=services.id and l.salon_id=services.salon_id and l.is_active),'[]'::jsonb)$sql$;
  end if;
  if position(anchor in definition)=0 then if strpos(definition,'jsonb_build_object')=0 then continue;end if;raise exception 'Review shared catalog projection: %',routine;end if;
  execute replace(definition,anchor,anchor||fields);
 end loop;
end $patch$;
notify pgrst,'reload schema';commit;
