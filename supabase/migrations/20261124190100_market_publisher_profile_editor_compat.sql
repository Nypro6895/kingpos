begin;

-- Keep the current approved-name lock and existing profile validation by
-- delegating to the PUBLIC current wrapper, never profile_save_base directly.
do $publisher_profile_editor_compat_preflight$
begin
 if not exists (
  select 1 from pg_catalog.pg_proc p
  where p.oid=pg_catalog.to_regprocedure('public.market_platform_profile_save(text,text,text,text)')
    and p.prosecdef and not p.proisstrict and not p.proleakproof
    and p.provolatile='v' and p.proparallel='u'
    and p.prorettype='boolean'::pg_catalog.regtype
    and p.prolang=(select l.oid from pg_catalog.pg_language l where l.lanname='plpgsql')
    and pg_catalog.md5(pg_catalog.replace(p.prosrc,E'\r\n',E'\n'))='029571f374194de413d2337f944e666c'
    and pg_catalog.array_length(p.proconfig,1)=1
    and exists(select 1 from pg_catalog.unnest(p.proconfig) as c(value)
      where pg_catalog.regexp_replace(c.value,'[[:space:]]','','g')='search_path=pg_catalog,market_platform')
 ) then
  raise exception using errcode='55000',message='Current publisher profile-save authority differs from the reviewed source. Review before applying the editor binding.';
 end if;
 -- Both the current wrapper and its existing base select by owner_id. Require
 -- a real immediate uniqueness authority before relying on that shared identity.
 -- INCLUDE columns do not count as uniqueness keys; owner_id must be the one key.
 if not exists (
  select 1 from pg_catalog.pg_index i
  join pg_catalog.pg_attribute a on a.attrelid=i.indrelid
    and a.attname='owner_id' and a.attnum>0 and not a.attisdropped
  where i.indrelid=pg_catalog.to_regclass('market_platform.organizations')
    and i.indisunique and i.indisvalid and i.indisready and i.indislive
    and i.indimmediate and i.indnkeyatts=1
    and i.indpred is null and i.indexprs is null
    and i.indkey[0]=a.attnum
 ) then
  raise exception using errcode='55000',message='Organization owner uniqueness authority is required. Review the schema before applying the editor binding.';
 end if;
 if pg_catalog.to_regprocedure('public.market_platform_profile_update(uuid,text,text,text,text)') is not null then
  raise exception using errcode='55000',message='Publisher profile editor binding already exists. Review its definition instead of overwriting it.';
 end if;
end $publisher_profile_editor_compat_preflight$;

-- Original approved organization-binding guard, calling the current authority.
create function public.market_platform_profile_update(p_organization uuid,p_name text,p_email text,p_website text,p_description text)
returns boolean language plpgsql security definer set search_path=pg_catalog,market_platform as $$
declare actor uuid:=market_platform.actor(); org uuid;
begin
 select id into org from organizations where owner_id=actor for update;
 if org is null or org is distinct from p_organization then
   raise exception using errcode='42501',message='Your publisher organization changed. Reload the profile before saving.';
 end if;
 return public.market_platform_profile_save(p_name,p_email,p_website,p_description);
end $$;
revoke all on function public.market_platform_profile_update(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.market_platform_profile_update(uuid,text,text,text,text) to authenticated;

commit;
