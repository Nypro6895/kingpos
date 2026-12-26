-- Read-only snapshot for authorized operations. No order, account, customer,
-- appointment or provider identifiers leave this query. Amounts are USD cents.
begin read only;
set local statement_timeout = '15s';
with unresolved as (
  select
    case when o.manual_entry is null then 'public' else 'manual' end as channel,
    o.status,
    case when o.paid_at is null then 'payment time unknown'
         when o.paid_at >= now() - interval '15 minutes' then 'under 15 minutes'
         else 'at least 15 minutes' end as age,
    case when o.booking_id is not null then 'linked, result missing'
         when exists (select 1 from public.bookings b
           where b.salon_id = o.salon_id and b.idempotency_key = o.request_key)
           then 'existing booking with same key'
         else 'no matching booking' end as booking_state,
    (o.result is not null) as has_result,
    (o.refunded_cents > 0) as has_refund_record,
    (o.stripe_intent is null or o.stripe_session is null) as missing_provider_reference,
    o.amount_cents, o.refunded_cents
  from public.booking_deposit_orders o
  where not o.is_test and o.status in ('paid','refund_pending')
    and (o.booking_id is null or o.result is null)
)
select channel, status, age, booking_state, has_result, has_refund_record, missing_provider_reference,
       count(*) as orders, sum(amount_cents) as recorded_paid_cents,
       sum(refunded_cents) as recorded_refunded_cents,
       sum(amount_cents - refunded_cents) as recorded_outstanding_cents
from unresolved
group by 1,2,3,4,5,6,7
order by 1,2,3,4,5,6,7;
rollback;
