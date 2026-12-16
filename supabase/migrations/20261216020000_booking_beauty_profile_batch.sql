begin;

-- Transport batching only. Every customer keeps the existing resolver's
-- authentication, salon relationship, customers.view and private-profile rules.
-- This wrapper has no table access or authority beyond its authenticated caller.
create or replace function public.resolve_beauty_profiles_for_salon_customers(
 p_salon_id uuid,p_customer_ids uuid[]
) returns table(customer_id uuid,payload jsonb)
language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare requested record;
begin
 if coalesce(cardinality(p_customer_ids),0)>100 then
  raise exception 'Choose at most 100 customers per profile read.' using errcode='22023';
 end if;
 for requested in
  select value as id,min(position) as ordinal
  from unnest(p_customer_ids) with ordinality input(value,position)
  where value is not null group by value order by min(position)
 loop
  customer_id:=requested.id;
  begin
   payload:=public.resolve_beauty_profile_for_salon_customer(p_salon_id,customer_id);
  exception when others then
   -- A failed optional profile must not hide valid siblings or expose SQL text.
   -- Query cancellation is intentionally not caught by WHEN OTHERS.
   payload:=jsonb_build_object('ok',false,'code','database_error','state','unavailable');
  end;
  return next;
 end loop;
end;$$;
revoke all on function public.resolve_beauty_profiles_for_salon_customers(uuid,uuid[]) from public,anon;
grant execute on function public.resolve_beauty_profiles_for_salon_customers(uuid,uuid[]) to authenticated;

notify pgrst,'reload schema';
commit;
