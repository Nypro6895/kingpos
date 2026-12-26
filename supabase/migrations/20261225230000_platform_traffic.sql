-- The browser cannot write counts, choose an account, or read the visit keys.
-- Retain only hourly counts after the 30-minute session window closes.
begin;

create schema reylumi_traffic;
revoke all on schema reylumi_traffic from public, anon, authenticated, service_role;

create table reylumi_traffic.current_visits (
  session_key text primary key,
  member_key text,
  start_hour timestamptz not null,
  first_channel text not null,
  first_location text not null,
  seen_at timestamptz not null,
  channel text not null,
  location text not null
);
create index traffic_recent on reylumi_traffic.current_visits (seen_at);
create table reylumi_traffic.hourly (
  start_hour timestamptz not null,
  channel text not null,
  location text not null,
  members bigint not null check (members >= 0),
  guests bigint not null check (guests >= 0),
  primary key (start_hour, channel, location)
);
alter table reylumi_traffic.current_visits enable row level security;
alter table reylumi_traffic.hourly enable row level security;
revoke all on all tables in schema reylumi_traffic from public, anon, authenticated, service_role;

-- Indexed, bounded batches. Skip visits currently being refreshed. The read
-- path enforces the same retention boundary even if a scheduled run was missed.
create function reylumi_traffic.expire(batch_size integer) returns void
language plpgsql set search_path = '' set timezone = 'America/Chicago' as $$
begin
  delete from reylumi_traffic.current_visits v where v.session_key in (
    select session_key from reylumi_traffic.current_visits
    where seen_at <= now() - interval '30 minutes'
    order by seen_at limit batch_size for update skip locked
  );
  delete from reylumi_traffic.hourly h where (h.start_hour, h.channel, h.location) in (
    select start_hour, channel, location from reylumi_traffic.hourly
    where start_hour < date_trunc('month', now()) - interval '12 months'
    order by start_hour limit batch_size for update skip locked
  );
end;
$$;
revoke all on function reylumi_traffic.expire(integer) from public, anon, authenticated, service_role;

create function public.record_platform_traffic(
  p_session text, p_member text, p_channel text, p_country text, p_region text, p_city text
) returns void
language plpgsql security definer set search_path = '' set timezone = 'America/Chicago' as $$
declare
  previous reylumi_traffic.current_visits%rowtype;
  observed timestamptz;
  first_hour timestamptz;
  place text;
begin
  if p_session is null or p_session !~ '^[0-9a-f]{64}$'
    or (p_member is not null and p_member !~ '^[0-9a-f]{64}$')
    or p_channel is null or p_channel not in
      ('ios','android','windows','pwa','chrome','safari','firefox','edge','samsung','opera','other')
    or p_country !~ '^[A-Z]{2}$' or p_region !~ '^[A-Z0-9]{1,3}$'
    or (p_city is not null and (
      length(btrim(p_city)) not between 1 and 80 or p_city ~ '[[:cntrl:]0-9@/:<>,]'
      or p_city ~ '^[ .-]+$'
    )) then
    raise exception 'Invalid traffic signal.' using errcode = '22023';
  end if;
  place := coalesce(nullif(concat_ws(', ', btrim(p_city), p_region, p_country), ''), 'Unknown');

  -- Serialize only requests for the same browser, including its very first
  -- insert. A second tab cannot increment the same visit twice.
  perform pg_advisory_xact_lock(hashtextextended('reylumi.traffic.' || p_session, 0));
  select * into previous from reylumi_traffic.current_visits where session_key = p_session for update;
  observed := greatest(clock_timestamp(), previous.seen_at);
  if previous.session_key is null or previous.seen_at <= observed - interval '30 minutes'
    or previous.start_hour < date_trunc('month', observed) - interval '12 months'
    or (previous.member_key is not null and previous.member_key is distinct from p_member) then
    -- A logout or account switch starts another visit on the same browser.
    -- Capture the entry source for history. Live reports use the latest one.
    first_hour := date_trunc('hour', observed, 'UTC');
    insert into reylumi_traffic.hourly as h (start_hour, channel, location, members, guests)
    values (first_hour, p_channel, place, (p_member is not null)::int, (p_member is null)::int)
    on conflict (start_hour, channel, location) do update
      set members = h.members + excluded.members, guests = h.guests + excluded.guests;
    insert into reylumi_traffic.current_visits
      (session_key, member_key, start_hour, first_channel, first_location, seen_at, channel, location)
    values (p_session, p_member, first_hour, p_channel, place, observed, p_channel, place)
    on conflict (session_key) do update set member_key = excluded.member_key,
      start_hour = excluded.start_hour, first_channel = excluded.first_channel,
      first_location = excluded.first_location, seen_at = excluded.seen_at,
      channel = excluded.channel, location = excluded.location;
    -- Also make progress on installations without a scheduler or after downtime.
    perform reylumi_traffic.expire(8);
  else
    if previous.member_key is null and p_member is not null then
      -- Signing in during a guest visit changes the bucket it started in.
      update reylumi_traffic.hourly set guests = guests - 1, members = members + 1
      where start_hour = previous.start_hour and channel = previous.first_channel
        and location = previous.first_location;
    end if;
    update reylumi_traffic.current_visits set member_key = p_member, seen_at = observed,
      channel = p_channel, location = place where session_key = p_session;
  end if;
end;
$$;
revoke all on function public.record_platform_traffic(text,text,text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_platform_traffic(text,text,text,text,text,text) to service_role;

create function public.read_platform_traffic(p_period text, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' set timezone = 'America/Chicago' as $$
declare
  as_of timestamptz := statement_timestamp();
  retained_from timestamptz := date_trunc('month', as_of) - interval '12 months';
  coverage timestamptz;
  step_size interval;
  page_size integer;
  first_bucket timestamptz;
  page_end timestamptz;
  page_start timestamptz;
  result jsonb;
begin
  if not public.platform_admin_has_permission('admin.access') or not exists (
    select 1 from public.platform_admin_require_permission('admin.dashboard.read') a
    join public.users u on u.id = a.actor_user_id
    where a.actor_role_slug = 'platform_owner' and u.status = 'active'
  ) then
    raise exception 'Platform owner access required.' using errcode = '42501';
  end if;
  if p_period is null or p_period not in ('hour','day','week','month')
    or p_offset is null or p_offset not between 0 and 400 then
    raise exception 'Invalid traffic period.' using errcode = '22023';
  end if;
  page_size := case p_period when 'hour' then 24 when 'day' then 30 else 12 end;
  step_size := ('1 ' || p_period)::interval;
  -- A real hour is always 3600 seconds, including both fall-back 1 AMs.
  -- Calendar days/weeks/months follow Chicago midnight and ISO Monday.
  page_end := (case when p_period = 'hour' then date_trunc('hour', as_of, 'UTC')
                    else date_trunc(p_period, as_of) end)
              + step_size - step_size * (page_size * p_offset);
  if page_end <= retained_from then
    raise exception 'Traffic period has expired.' using errcode = '22023';
  end if;
  first_bucket := page_end - step_size * page_size;
  page_start := greatest(first_bucket, retained_from);
  select min(start_hour) into coverage from reylumi_traffic.hourly where start_hour >= retained_from;

  with active as (
    select distinct on ((member_key is null), coalesce(member_key,session_key))
      member_key is not null as signed_in, channel, location
    from reylumi_traffic.current_visits
    where seen_at > as_of - interval '5 minutes'
    order by (member_key is null), coalesce(member_key,session_key), seen_at desc, session_key
  ), observations as (
    select 'live' as scope, null::timestamptz as bucket, channel, location,
           signed_in::int as members, (not signed_in)::int as guests from active
    union all
    select 'history', case when p_period = 'hour' then start_hour else date_trunc(p_period, start_hour) end,
           channel, location, members, guests from reylumi_traffic.hourly
    where start_hour >= page_start and start_hour < page_end
  ), totals as (
    select scope, bucket, channel, location, sum(members) as members, sum(guests) as guests,
           sum(members + guests) as visits, grouping(bucket,channel,location) as level
    from observations
    group by grouping sets ((scope), (scope,bucket), (scope,channel), (scope,location))
  ), places as (
    select scope, location, visits, row_number() over (partition by scope order by visits desc, location) as position
    from totals where level = 6
  ), sections as (
    select s.scope, jsonb_build_object(
      'members', coalesce(t.members,0), 'guests', coalesce(t.guests,0),
      'channels', coalesce((
        select jsonb_agg(jsonb_build_object('label', channel, 'count', visits) order by visits desc, channel)
        from totals where scope = s.scope and level = 5
      ), '[]'::jsonb),
      'locations', coalesce((
        select jsonb_agg(jsonb_build_object('label', label, 'count', count_here) order by rank_here)
        from (
          select case when position <= 10 then location else 'Other locations' end as label,
                 sum(visits) as count_here, min(position) as rank_here
          from places where scope = s.scope group by 1
        ) top_places
      ), '[]'::jsonb)
    ) as body
    from (values ('live'),('history')) s(scope)
    left join totals t on t.scope = s.scope and t.level = 7
  )
  select jsonb_build_object(
    'asOf', as_of, 'period', p_period, 'offset', p_offset,
    'start', page_start, 'end', page_end, 'coverageStart', coverage,
    'canGoBack', coalesce(coverage < page_start and p_offset < 400, false),
    'live', (select body from sections where scope = 'live'),
    'history', (select body from sections where scope = 'history'),
    'buckets', (
      select jsonb_agg(jsonb_build_object('start', b.ts, 'members', coalesce(t.members,0),
        'guests', coalesce(t.guests,0)) order by b.ts)
      from generate_series(first_bucket, page_end - step_size, step_size) b(ts)
      left join totals t on t.scope = 'history' and t.level = 3 and t.bucket = b.ts
      where b.ts + step_size > retained_from
    )
  ) into result;
  return result;
end;
$$;
revoke all on function public.read_platform_traffic(text,integer) from public, anon, authenticated, service_role;
grant execute on function public.read_platform_traffic(text,integer) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('reylumi-traffic-expiration', '* * * * *', 'select reylumi_traffic.expire(20000);');
  end if;
end;
$$;
notify pgrst, 'reload schema';
commit;
