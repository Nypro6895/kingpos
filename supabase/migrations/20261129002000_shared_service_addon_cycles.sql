-- Validate the final graph after the whole salon batch, under its existing lock.
begin;
do $patch$
declare definition text;anchor text;
begin
 definition:=pg_get_functiondef('public.save_shared_service_config_batch(uuid,jsonb)'::regprocedure);
 anchor:=' return saved;';
 if position(anchor in definition)=0 then raise exception 'Review shared service save result.';end if;
 execute replace(definition,anchor,$body$
 if exists(with recursive reachable(origin,id) as (
  select parent_service_id,add_on_service_id from public.service_add_on_links where salon_id=p_salon_id and is_active
  union
  select r.origin,l.add_on_service_id from reachable r join public.service_add_on_links l on l.parent_service_id=r.id where l.salon_id=p_salon_id and l.is_active
 ) select 1 from reachable where origin=id) then
  raise exception 'Add-on links cannot contain a cycle or link a service to itself.';
 end if;
 return saved;
$body$);
end $patch$;
notify pgrst,'reload schema';
commit;
