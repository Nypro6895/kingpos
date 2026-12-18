-- Run before and after the coordinated release, with authorized read-only access.
-- Aggregates only. A change between snapshots can reflect concurrent salon work.
begin read only;
set local statement_timeout='20s';
with verified as (
 select a.id, public.normalize_customer_claim_phone(a.phone) as phone
 from auth.users a where a.phone_confirmed_at is not null and a.phone is not null
), evidence as (
 select phone,id from verified where phone is not null
 union select v.normalized_phone,u.auth_user_id from public.customer_verified_phones v join public.users u on u.id=v.user_id
 union select public.normalize_customer_claim_phone(f.phone),f.user_id from auth.mfa_factors f
 where f.factor_type='phone' and f.status='verified'
)
select
 (select count(*) from verified) as confirmed_auth_numbers,
 (select count(*) from verified where phone is null) as invalid_confirmed_numbers,
 (select count(*) from (select phone from evidence group by phone having count(*)>1) s) as conflicting_holders,
 (select count(*) from public.account_signup_phones s where not exists(
   select 1 from verified v where v.id=s.auth_user_id and v.phone=s.normalized_phone)) as inactive_reservations,
 (select count(*) from public.users u join verified v on v.id=u.auth_user_id
   where v.phone is distinct from public.normalize_customer_claim_phone(u.phone)) as profile_mismatches,
 (select count(*) from auth.users a where a.phone is not null and a.phone_confirmed_at is null) as provider_unconfirmed_rows,
 (select count(*) from auth.users a where a.phone_change_sent_at>now()-interval '10 minutes'
   and nullif(a.phone_change,'') is not null) as recent_phone_challenges;

select count(*) as profiles, count(customer_user_id) as linked_profiles,
 coalesce(sum(hashtextextended(jsonb_build_array(id,location_id,customer_user_id,phone)::text,0)::numeric),0) as contact_snapshot
from public.customers;
select count(*) as bookings, count(customer_user_id) as owned_bookings,
 coalesce(sum(deposit_paid_cents),0) as paid_deposit_cents,
 coalesce(sum(hashtextextended(jsonb_build_array(id,salon_id,customer_id,customer_user_id,deposit_paid_cents)::text,0)::numeric),0) as booking_snapshot
from public.bookings;
select count(*) as closed_tickets, coalesce(sum(hashtextextended(jsonb_build_array(id,salon_id,customer_id)::text,0)::numeric),0) as closed_ticket_snapshot
from public.pos_tickets where status='closed';
rollback;
