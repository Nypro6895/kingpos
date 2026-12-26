-- A booking opportunity belongs to one salon, across dates and entry points.
-- Keep the old cursor as the tiebreaker. Historic visits lack a reliable list
-- of alternatives, so do not infer balances from bookings or daily POS turns.
begin;
alter table public.booking_staff_cycle
  add column opportunity_balances jsonb not null default '{}'::jsonb;
revoke all on table public.booking_staff_cycle from public, anon, authenticated;

create function public.booking_opportunity_lock(p_salon uuid)
returns void language sql volatile security definer set search_path=public,pg_temp as $$
  select pg_advisory_xact_lock(hashtextextended('booking-schedule:'||p_salon::text,0))
$$;

create function public.booking_opportunity_state(p_salon uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select coalesce(
    (select jsonb_build_object('last',last_staff_id,'balances',opportunity_balances)
       from public.booking_staff_cycle where salon_id=p_salon),
    '{"last":null,"balances":{}}'::jsonb)
$$;

-- All eligible candidates receive the same 1/k. Comparing the pre-increment
-- balances gives the same winner. Round only for comparison to absorb repeating
-- decimals; persisted increments retain far more precision than the comparison.
create function public.booking_opportunity_choose(p_state jsonb,p_eligible uuid[])
returns uuid language sql immutable parallel safe set search_path=public,pg_temp as $$
  select id from unnest(p_eligible) as candidates(id) where id is not null
  order by round(coalesce((p_state->'balances'->>id::text)::numeric,0),9) desc,
           case when id <= (p_state->>'last')::uuid then 1 else 0 end, id
  limit 1
$$;

-- This pure transition is also used by speculative multi-service planning.
create function public.booking_opportunity_step(p_state jsonb,p_eligible uuid[],p_chosen uuid)
returns jsonb language plpgsql immutable parallel safe set search_path=public,pg_temp as $$
declare
  balances jsonb := coalesce(p_state->'balances','{}'::jsonb);
  updated jsonb;
  n integer := cardinality(p_eligible);
begin
  if p_chosen is null or n is null or n=0 or array_position(p_eligible,p_chosen) is null
     or n<>(select count(distinct id) from unnest(p_eligible) as candidates(id)) then
    raise exception 'Invalid booking opportunity';
  end if;
  -- A forced assignment earns 1 and costs 1. Even its tie position is unchanged.
  if n=1 then return p_state; end if;
  select jsonb_object_agg(id::text,
      coalesce((balances->>id::text)::numeric,0) + (1.000000000000000000::numeric / n)
      - case when id=p_chosen then 1 else 0 end)
    into updated from unnest(p_eligible) as candidates(id);
  return jsonb_build_object('last',p_chosen,'balances',balances||updated);
end $$;

-- No RPC callers may supply events. Writers build the alternatives under the
-- schedule lock, or replay a server-only snapshot on successful hold payment.
-- Existing booking/order idempotency guards surround this transaction.
create function public.booking_opportunity_apply(p_salon uuid,p_events jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare
  state jsonb;
  event jsonb;
  ids uuid[];
begin
  if p_events is null or p_events='[]'::jsonb then return; end if;
  perform public.booking_opportunity_lock(p_salon);
  insert into public.booking_staff_cycle(salon_id) values(p_salon) on conflict do nothing;
  select jsonb_build_object('last',last_staff_id,'balances',opportunity_balances)
    into strict state from public.booking_staff_cycle where salon_id=p_salon for update;
  for event in select value from jsonb_array_elements(p_events) loop
    ids:=array(select value::uuid from jsonb_array_elements_text(event->'eligible'));
    state:=public.booking_opportunity_step(state,ids,(event->>'chosen')::uuid);
  end loop;
  update public.booking_staff_cycle
    set last_staff_id=(state->>'last')::uuid, opportunity_balances=state->'balances',
        version=version+jsonb_array_length(p_events)
    where salon_id=p_salon;
end $$;

revoke all on function public.booking_opportunity_lock(uuid),
  public.booking_opportunity_state(uuid), public.booking_opportunity_choose(jsonb,uuid[]),
  public.booking_opportunity_step(jsonb,uuid[],uuid), public.booking_opportunity_apply(uuid,jsonb)
  from public, anon, authenticated, service_role;

-- Read the existing online catalogue and its scoring state in one server call.
-- Anonymous and authenticated get_public_booking_context responses stay unchanged.
create function public.get_booking_opportunity_context(
  target_salon_id uuid, p_range_start timestamptz, p_range_end timestamptz)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  payload jsonb := public.get_public_booking_context(target_salon_id,p_range_start,p_range_end);
  cycle jsonb;
begin
  if payload->>'state'='ready' then
    select jsonb_build_object('last_staff_id',c.last_staff_id,'version',c.version::text,
      'balances',coalesce((select jsonb_object_agg(s->>'id',c.opportunity_balances->(s->>'id'))
        from jsonb_array_elements(payload->'staff') s
        where c.opportunity_balances ? (s->>'id')),'{}'::jsonb))
    into cycle from public.booking_staff_cycle c where c.salon_id=target_salon_id;
    if cycle is not null then payload:=jsonb_set(payload,'{staff_cycle}',cycle); end if;
  end if;
  return payload;
end $$;
revoke all on function public.get_booking_opportunity_context(uuid,timestamptz,timestamptz)
  from public,anon,authenticated;
grant execute on function public.get_booking_opportunity_context(uuid,timestamptz,timestamptz) to service_role;
notify pgrst,'reload schema';
commit;
