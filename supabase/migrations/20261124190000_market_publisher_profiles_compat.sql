begin;

-- Source-only forward compatibility for the reviewed current Market authority.
-- Fail closed on a different deployed authority or existing restored names; no
-- legacy function/table overwrite or collision is silently accepted.
do $publisher_profiles_compat_preflight$
begin
 if not exists (
  select 1 from pg_catalog.pg_proc p
  where p.oid=pg_catalog.to_regprocedure('public.market_platform_owner_workspace(uuid)')
    and p.prosecdef and not p.proisstrict and not p.proleakproof
    and p.provolatile='v' and p.proparallel='u'
    and p.prorettype='jsonb'::pg_catalog.regtype
    and p.prolang=(select l.oid from pg_catalog.pg_language l where l.lanname='plpgsql')
    and pg_catalog.md5(pg_catalog.replace(p.prosrc,E'\r\n',E'\n'))='1a1b12c851fdc941a3310b4075627671'
    and pg_catalog.array_length(p.proconfig,1)=1
    and exists(select 1 from pg_catalog.unnest(p.proconfig) as c(value)
      where pg_catalog.regexp_replace(c.value,'[[:space:]]','','g')='search_path=pg_catalog,market_platform')
 ) then
  raise exception using errcode='55000',message='Market owner-workspace authority differs from the reviewed source. Review before applying publisher compatibility.';
 end if;
 if pg_catalog.to_regclass('market_platform.publisher_profiles') is null then
  raise exception using errcode='55000',message='Current publisher profile table is required; this migration does not recreate it.';
 end if;
 if pg_catalog.to_regprocedure('market_platform.reserve_publisher_name()') is not null
 or pg_catalog.to_regprocedure('public.market_platform_publisher(uuid)') is not null
 or exists(select 1 from pg_catalog.pg_trigger t
   where t.tgrelid=pg_catalog.to_regclass('market_platform.organizations')
     and t.tgname='market_publisher_reserved_name' and not t.tgisinternal) then
  raise exception using errcode='55000',message='Publisher compatibility object already exists. Review its definition instead of overwriting it.';
 end if;
end $publisher_profiles_compat_preflight$;

-- New trigger only. Existing names are not rewritten, and official identity
-- remains a code-owned organization-ID registry rather than a display-name claim.
create function market_platform.reserve_publisher_name() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='UPDATE' then
   if new.name is not distinct from old.name then return new; end if;
 end if;
 if regexp_replace(lower(new.name),'[^a-z0-9]','','g') in
   ('reylumi','createdbyreylumi','officialreylumi','reylumiofficial') then
   raise exception using errcode='22023',message='This publisher name is reserved for Reylumi. Choose your own organization name.';
 end if;
 return new;
end $$;
revoke all on function market_platform.reserve_publisher_name() from public,anon,authenticated,service_role;
create trigger market_publisher_reserved_name before insert or update of name on market_platform.organizations
 for each row execute function market_platform.reserve_publisher_name();

-- Exact current owner function body plus the stable organization UUID only.
-- CREATE OR REPLACE preserves this existing function's owner and ACL; no grant
-- or revoke is issued for market_platform_owner_workspace here.
create or replace function public.market_platform_owner_workspace(p_salon uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,market_platform as $$
declare actor uuid:=market_platform.actor(); salon_name text;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,actor,false),false) then raise exception using errcode='42501',message='Active salon Owner access required.';end if;
 select name into salon_name from public.locations where id=p_salon and status='active' for share;
 if salon_name is null then raise exception using errcode='42501',message='Active salon required.';end if;
 return jsonb_build_object('salonId',p_salon,'salonName',salon_name,'observedAt',statement_timestamp(),
 'testPaymentsEnabled',(select commerce_test_enabled and commission_bps is not null from settings where id),
 'catalog',coalesce((select jsonb_agg(to_jsonb(v)||jsonb_build_object('publisher',o.name,'publisherId',o.id,'entitled',market_platform.entitled(p_salon,v.id),'connectionReady',exists(select 1 from app_credentials ac where ac.app_id=a.id)))
 from versions v join reviews r on r.version_id=v.id and r.decision='approved' join apps a on a.id=v.app_id and a.active
 join organizations o on o.id=a.organization_id join public.users u on u.id=o.owner_id and u.status='active' where v.erased_at is null),'[]'::jsonb),
 'installations',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'appId',i.app_id,'versionId',i.version_id,'state',i.state,'scopes',i.scopes,
 'usable',market_platform.connection_allowed(i.id),'connectionReady',exists(select 1 from app_credentials ac where ac.app_id=i.app_id))) from installations i where i.salon_id=p_salon),'[]'::jsonb));
end $$;

-- The final approved publisher projection: authenticated active actor only;
-- active organization owner; other viewers need approved active unerased apps.
-- Owner preview does not expose draft versions, support email or credentials.
create function public.market_platform_publisher(p_organization uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,market_platform as $$
declare actor uuid:=market_platform.actor(); result jsonb;
begin
 select jsonb_build_object('id',o.id,'name',o.name,'description',coalesce(p.description,''),'website',p.website,
   'plugins',coalesce((select jsonb_agg(jsonb_build_object('id',v.app_id,'name',v.manifest->>'name',
     'description',v.manifest->>'description','amountCents',(v.manifest->'price'->>'amountCents')::integer) order by v.manifest->>'name')
     from (select distinct on(a.id) v.* from apps a join versions v on v.app_id=a.id
       join reviews r on r.version_id=v.id and r.decision='approved'
       where a.organization_id=o.id and a.active and v.erased_at is null
       order by a.id, (split_part(v.version,'.',1))::numeric desc,
         (split_part(v.version,'.',2))::numeric desc, (split_part(v.version,'.',3))::numeric desc, v.id) v),'[]'::jsonb))
 into result from organizations o join public.users u on u.id=o.owner_id and u.status='active'
 left join publisher_profiles p on p.organization_id=o.id
 where o.id=p_organization and (o.owner_id=actor or exists(select 1 from apps a join versions v on v.app_id=a.id
   join reviews r on r.version_id=v.id and r.decision='approved'
   where a.organization_id=o.id and a.active and v.erased_at is null));
 return result;
end $$;
revoke all on function public.market_platform_publisher(uuid) from public,anon,authenticated,service_role;
grant execute on function public.market_platform_publisher(uuid) to authenticated;

commit;
