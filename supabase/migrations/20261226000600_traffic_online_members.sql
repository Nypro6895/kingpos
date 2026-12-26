-- Only verified, currently visible member signals have a profile link.
-- The existing 30-minute visit keys and hourly history stay anonymous to
-- reports. Neither table gains an account identifier or profile fields.
begin;

create table reylumi_traffic.online_members (
  session_key text primary key references reylumi_traffic.current_visits(session_key) on delete cascade,
  auth_user_id uuid references public.users(auth_user_id) on update set null on delete cascade,
  seen_at timestamptz not null
);
create index traffic_online_recent on reylumi_traffic.online_members (seen_at);
create index traffic_online_auth on reylumi_traffic.online_members (auth_user_id);
alter table reylumi_traffic.online_members enable row level security;
revoke all on reylumi_traffic.online_members from public, anon, authenticated, service_role;

-- Also invalidate identity on a logout/account switch through the original
-- aggregate-only RPC. A legacy pulse can never extend the verification time.
create function reylumi_traffic.forget_member() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from reylumi_traffic.online_members where session_key = old.session_key;
  return new;
end;
$$;
revoke all on function reylumi_traffic.forget_member() from public, anon, authenticated, service_role;
create trigger traffic_member_changed after update of member_key on reylumi_traffic.current_visits
  for each row when (old.member_key is not null and old.member_key is distinct from new.member_key)
  execute function reylumi_traffic.forget_member();

create function reylumi_traffic.expire_online(batch_size integer) returns void
language sql set search_path = '' as $$
  delete from reylumi_traffic.online_members m where m.session_key in (
    select session_key from reylumi_traffic.online_members
    where seen_at <= statement_timestamp() - interval '5 minutes'
    order by seen_at limit batch_size for update skip locked
  );
$$;
revoke all on function reylumi_traffic.expire_online(integer) from public, anon, authenticated, service_role;

create function public.record_platform_traffic_online(
  p_session text, p_member text, p_channel text, p_country text, p_region text, p_city text,
  p_auth_user_id uuid
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (p_member is null) <> (p_auth_user_id is null) then
    raise exception 'Invalid member signal.' using errcode = '22023';
  end if;
  -- The original function validates input and holds its per-session lock
  -- until this transaction ends, including the identity refresh below.
  perform public.record_platform_traffic(p_session, p_member, p_channel, p_country, p_region, p_city);
  if p_member is not null then
    insert into reylumi_traffic.online_members(session_key, auth_user_id, seen_at)
      select v.session_key, u.auth_user_id, v.seen_at
      from reylumi_traffic.current_visits v
      join public.users u on u.auth_user_id = p_auth_user_id and u.status = 'active'
      join auth.users a on a.id = u.auth_user_id and a.deleted_at is null and not coalesce(a.is_anonymous,false)
        and (a.banned_until is null or a.banned_until <= statement_timestamp())
      where v.session_key = p_session and v.member_key = p_member
    on conflict (session_key) do update
      set auth_user_id = excluded.auth_user_id, seen_at = excluded.seen_at;
    if not found then
      -- Unresolved identities retain their aggregate count only.
      delete from reylumi_traffic.online_members where session_key = p_session;
    end if;
  end if;
  perform reylumi_traffic.expire_online(8);
end;
$$;
revoke all on function public.record_platform_traffic_online(text,text,text,text,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.record_platform_traffic_online(text,text,text,text,text,text,uuid) to service_role;

create function public.read_platform_traffic_online(p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  as_of timestamptz := statement_timestamp();
  result jsonb;
begin
  if not public.platform_admin_has_permission('admin.access')
    or not public.platform_admin_has_permission('admin.dashboard.read')
    or not public.platform_admin_has_permission('admin.users.read')
    or not exists (
      select 1 from public.platform_admin_current_actor() actor
      join public.users u on u.id = actor.actor_user_id and u.status = 'active'
      join auth.users a on a.id = u.auth_user_id and a.deleted_at is null and not coalesce(a.is_anonymous,false)
        and (a.banned_until is null or a.banned_until <= as_of)
      where actor.actor_role_slug = 'platform_owner'
    ) then
    raise exception 'Platform owner access required.' using errcode = '42501';
  end if;
  if p_offset is null or p_offset not between 0 and 1000000 or p_offset % 50 <> 0 then
    raise exception 'Invalid online member offset.' using errcode = '22023';
  end if;

  -- Resolve the same latest signal as the summary before joining profiles.
  -- Never attach a previous identity to an unbound pulse from a legacy client.
  with latest as (
    select distinct on (v.member_key) v.session_key, v.seen_at, v.channel, v.location
    from reylumi_traffic.current_visits v
    where v.member_key is not null and v.seen_at > as_of - interval '5 minutes'
    order by v.member_key, v.seen_at desc, v.session_key
  ), eligible as (
    select distinct on (u.id) u.id, v.seen_at, v.channel, v.location
    from latest v
    join reylumi_traffic.online_members m on m.session_key = v.session_key and m.seen_at = v.seen_at
    join public.users u on u.auth_user_id = m.auth_user_id and u.status = 'active'
    join auth.users a on a.id = u.auth_user_id and a.deleted_at is null and not coalesce(a.is_anonymous,false)
      and (a.banned_until is null or a.banned_until <= as_of)
    order by u.id, v.seen_at desc, v.session_key
  ), page as (
    select * from eligible order by seen_at desc, id limit 50 offset p_offset
  )
  select jsonb_build_object('asOf', as_of, 'total', (select count(*) from eligible),
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', coalesce(n.label, 'Unnamed member'),
      'channel', p.channel, 'location', p.location, 'seenAt', p.seen_at
    ) order by p.seen_at desc, p.id), '[]'::jsonb))
  into result from page p join public.users u on u.id = p.id
  left join lateral (
    -- Some imported display names default to email or phone. Never fall
    -- back to contact data on a dashboard that only needs the profile name.
    select left(btrim(candidate), 150) as label
    from (values (1, u.display_name), (2, concat_ws(' ', u.first_name, u.last_name))) names(priority, candidate)
    where nullif(btrim(candidate),'') is not null and candidate !~ '@|([0-9][^0-9]*){7}'
    order by priority limit 1
  ) n on true;
  return result;
end;
$$;
revoke all on function public.read_platform_traffic_online(integer) from public, anon, authenticated, service_role;
grant execute on function public.read_platform_traffic_online(integer) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('reylumi-traffic-online-expiration', '* * * * *',
      'select reylumi_traffic.expire_online(20000);');
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;
