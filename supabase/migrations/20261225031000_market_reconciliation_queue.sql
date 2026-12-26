begin;

-- Operational metadata is independent of purchase changes, provider sync time
-- and entitlement expiry. Old rows are due in their original creation order.
alter table public.market_card_purchases
 add column reconcile_attempted_at timestamptz,
 add column reconcile_progress_at timestamptz,
 add column reconcile_outcome text check (reconcile_outcome in ('started','synced','open','expired','failed'));
create index market_card_reconcile_due_idx on public.market_card_purchases
 ((coalesce(reconcile_attempted_at,created_at)),id)
 where status not in ('expired','canceled','refunded') and (session_id is not null or subscription_id is not null);

create function public.market_card_reconcile_queue()
returns jsonb language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 with candidates as (
  select id,reconcile_attempted_at,coalesce(reconcile_attempted_at,created_at) as due
  from public.market_card_purchases
  where status not in ('expired','canceled','refunded') and (session_id is not null or subscription_id is not null)
    and (reconcile_attempted_at is null or reconcile_attempted_at<now()-interval '5 minutes')
  order by coalesce(reconcile_attempted_at,created_at),id limit 30
 ), totals as (
  select count(*) filter (where session_id is null and subscription_id is null) as awaiting_ids,
    min(created_at) filter (where session_id is null and subscription_id is null) as oldest_awaiting,
    count(*) filter (where session_id is not null or subscription_id is not null) as linked
  from public.market_card_purchases where status not in ('expired','canceled','refunded')
 )
 select jsonb_build_object('awaitingIds',awaiting_ids,'oldestAwaitingAt',oldest_awaiting,'linked',linked,
  'lastProgressAt',(select max(reconcile_progress_at) from public.market_card_purchases),'oldestDueAt',(select min(due) from candidates),
  'purchases',coalesce((select jsonb_agg(jsonb_build_object('id',id,'attemptedAt',reconcile_attempted_at) order by due,id) from candidates),'[]'::jsonb))
 from totals;
$$;
revoke all on function public.market_card_reconcile_queue() from public,anon,authenticated;
grant execute on function public.market_card_reconcile_queue() to service_role;
notify pgrst,'reload schema';
commit;
