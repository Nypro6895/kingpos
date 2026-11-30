-- Search the same profile name customers see, while retaining the salon's
-- stable location identity. No tenant access or membership is granted here.
begin;
create or replace function public.reylumi_membership_salons(p_query text)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
 q text := btrim(coalesce(p_query,''));
 pattern text;
 sensitive boolean;
begin
 perform platform_admin_require_permission('admin.membership.read');
 if length(q)>100 then raise exception 'Invalid search'; end if;
 if length(q)<2 then return '[]'::jsonb; end if;
 sensitive := platform_admin_has_permission('admin.users.read_sensitive');
 -- Treat %, _ and backslashes as literal text rather than LIKE wildcards.
 pattern := '%' || replace(replace(replace(q, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
 return (
  select coalesce(jsonb_agg(to_jsonb(x) - 'rank' order by x.rank,lower(x.name),x.id),'[]'::jsonb)
  from (
   select l.id,l.name,nullif(btrim(s.business_name),'') as profile_name,
    case when sensitive then l.phone end as phone,l.city,l.status,
    case when lower(l.id::text)=lower(q) then 0
      when lower(l.name)=lower(q) or lower(btrim(s.business_name))=lower(q) then 1
      else 2 end as rank
   from public.locations l
   left join public.salon_settings s on s.salon_id=l.id
   where l.status='active' and (
    l.name ilike pattern escape E'\\'
    or s.business_name ilike pattern escape E'\\'
    or (length(q)>=8 and q ~* '^[0-9a-f-]+$' and left(lower(l.id::text),length(q))=lower(q))
    or (sensitive and l.phone ilike pattern escape E'\\')
   )
   order by rank,lower(l.name),l.id
   limit 20
  ) x
 );
end $$;
revoke all on function public.reylumi_membership_salons(text) from public,anon;
grant execute on function public.reylumi_membership_salons(text) to authenticated;
commit;
