begin;

-- Membership owns Market activation for enrolled salons. Keep the enrollment
-- marker after cancellation/deletion so old installs/trials cannot resurrect it.
-- Preserve billing, configuration, consent, customer history and wallet balances.
create table public.reylumi_membership_managed_salons (
 salon_id uuid primary key references public.locations(id) on delete cascade
);
alter table public.reylumi_membership_managed_salons enable row level security;
revoke all on public.reylumi_membership_managed_salons from public,anon,authenticated,service_role;
insert into public.reylumi_membership_managed_salons select distinct salon_id from public.reylumi_membership_terms;

-- Fulfillment readiness controls provider operations and paid sales, not the
-- membership activation badge. Unknown/external and unpublished plugins stay out.
create or replace function public.reylumi_membership_plugin_active(p_salon uuid,p_plugin text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select p_plugin=any(array['booking-policy','booking-deposit','checkin-receipt',
 'tax-company','booksms','vietnamese-language','print-check','payroll-data-download','service-relay','campaigns'])
 and exists(select 1 from reylumi_membership_active_term(p_salon))
 and (p_plugin in ('payroll-data-download','service-relay','campaigns') or exists(
 select 1 from market_billing_catalog c where c.plugin_id=p_plugin and c.publisher='Reylumi' and c.published))
$$;

create function public.reylumi_effective_plugin_access(p_salon uuid,p_plugin text,p_legacy boolean)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select case when exists(select 1 from reylumi_membership_managed_salons where salon_id=p_salon)
 then reylumi_membership_plugin_active(p_salon,p_plugin) else coalesce(p_legacy,false) end
$$;
revoke all on function public.reylumi_effective_plugin_access(uuid,text,boolean) from public,anon,authenticated,service_role;

create function public.reylumi_membership_prepare_salon(p_salon uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$begin
 insert into reylumi_membership_managed_salons values(p_salon) on conflict do nothing;
 insert into booking_policy_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 insert into booking_deposit_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 insert into checkin_receipt_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 insert into tax_company_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 insert into booksms_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 -- No trial, welcome-credit grant, provider credential, publication, automatic
 -- payment, SMS dispatch or language selection is created by enrollment.
 insert into vietnamese_plugin_subscriptions(salon_id,installed,trial_ends_at)
 values(p_salon,false,now()) on conflict do nothing;
 insert into check_writer_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 insert into campaign_wallets(salon_id) values(p_salon) on conflict do nothing;
end $$;
revoke all on function public.reylumi_membership_prepare_salon(uuid) from public,anon,authenticated,service_role;
create or replace function public.reylumi_membership_prepare_plugins() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$begin
 perform reylumi_membership_prepare_salon(new.salon_id);return new;
end $$;
do $$declare sid uuid;begin
 for sid in select distinct salon_id from reylumi_membership_terms loop
  perform reylumi_membership_prepare_salon(sid);
 end loop;
end $$;

-- Dynamic installations work for new grants, existing memberships, overlapping
-- terms, cancellation, hard deletion and expiry without a scheduled cleanup job.
-- Private view: RPCs retain their existing actor/Owner/public-token checks.
create view public.reylumi_effective_market_plugins as
 select p.salon_id,p.plugin_id from public.salon_market_plugins p
 where not exists(select 1 from public.reylumi_membership_managed_salons m where m.salon_id=p.salon_id)
 union
 select distinct t.salon_id,p.plugin_id from public.reylumi_membership_terms t
 cross join (values ('service-relay'::text),('payroll-data-download'),('campaigns')) p(plugin_id)
 where public.reylumi_membership_plugin_active(t.salon_id,p.plugin_id);
revoke all on public.reylumi_effective_market_plugins from public,anon,authenticated,service_role;

-- Repoint reads, preserving writes to the manual installation table. These are
-- existing security-definer product RPCs, never authorization or RLS helpers.
do $$declare f record;definition text;amended text;begin
 for f in select oid,proname from pg_proc where pronamespace='public'::regnamespace
 and prosecdef and proname not like 'reylumi_%' and prosrc ~ '(from|join) (public\.)?salon_market_plugins'
 loop
  definition:=pg_get_functiondef(f.oid);
  amended:=regexp_replace(definition,'(join|(?<!delete )from) (public\.)?salon_market_plugins\M','\1 public.reylumi_effective_market_plugins','gi');
  if amended<>definition then execute amended;end if;
 end loop;
end $$;

-- Install and subscription predicates use the same authoritative membership
-- state as Market/Settings; provider readiness, publication and consent stay.
do $$declare f record;definition text;amended text;plugin text;sid text;seen integer:=0;begin
 for f in select oid,proname from pg_proc where pronamespace='public'::regnamespace and proname=any(array[
 'issue_checkin_receipt','resolve_checkin_receipt','personal_qr_ensure_receipt_for_visit','staff_scan_available',
 'public_booking_policy','booking_deposit_save','public_booking_deposit',
 'tax_company_has_access','tax_company_settings','tax_company_connect','booksms_has_access','booksms_owner_state',
 'booksms_save','vietnamese_plugin_state','salon_language_offers','campaign_plugin_installed']) loop
  plugin:=case when f.proname like '%checkin_receipt%' or f.proname in ('staff_scan_available','personal_qr_ensure_receipt_for_visit') then 'checkin-receipt'
   when f.proname like '%booking_policy%' then 'booking-policy'
   when f.proname like '%booking_deposit%' then 'booking-deposit'
   when f.proname like 'tax_company_%' then 'tax-company'
   when f.proname in ('vietnamese_plugin_state','salon_language_offers') then 'vietnamese-language'
   when f.proname='campaign_plugin_installed' then 'campaigns' else 'booksms' end;
  sid:=case when f.proname='issue_checkin_receipt' then 'v.salon_id' when f.proname='tax_company_connect' then 'k.salon_id' else 'p_salon' end;
  definition:=pg_get_functiondef(f.oid);amended:=definition;
  -- Membership migration 202611240002 introduced these explicit OR predicates.
  amended:=regexp_replace(amended,'\((greatest\([^()]*\)>now\(\)|[a-z_.]*paid_until>now\(\)) or reylumi_membership_plugin_active\([^()]*\)\)',
   'reylumi_effective_plugin_access('||sid||','''||plugin||''',\1)','g');
  if f.proname='vietnamese_plugin_state' then
   amended:=replace(amended,'(greatest(row.trial_ends_at,coalesce(row.paid_until,row.trial_ends_at))>now() or reylumi_membership_plugin_active(p_salon,''vietnamese-language''))',
    'reylumi_effective_plugin_access(p_salon,''vietnamese-language'',greatest(row.trial_ends_at,coalesce(row.paid_until,row.trial_ends_at))>now())');
  end if;
  if f.proname='salon_language_offers' then
   amended:=replace(amended,'greatest(subscription.trial_ends_at,subscription.paid_until,reylumi_membership_plugin_until(p_salon,''vietnamese-language''))>now()',
    'reylumi_effective_plugin_access(p_salon,''vietnamese-language'',greatest(subscription.trial_ends_at,subscription.paid_until)>now())');
  end if;
  amended:=regexp_replace(amended,'\m(s|row|subscription|w)\.installed\M',
   'reylumi_effective_plugin_access('||sid||','''||plugin||''',\1.installed)','g');
  if f.proname in ('booking_deposit_save','public_booking_deposit') then
   amended:=regexp_replace(amended,'\mand installed\M','and reylumi_effective_plugin_access(p_salon,''booking-deposit'',installed)','g');
  end if;
  if amended=definition then raise exception 'Review automatic membership activation predicate for %',f.proname;end if;
  execute amended;seen:=seen+1;
 end loop;
 if seen<>16 then raise exception 'Expected 16 automatic membership predicates, found %',seen;end if;
end $$;

create or replace function public.check_writer_assert(p_salon uuid,p_actor uuid,p_paid boolean default true) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,p_actor,false),false)
 or not exists(select 1 from public.locations where id=p_salon and status='active')
 or not exists(select 1 from public.users where id=p_actor and status='active') then raise exception 'Check Writer requires the active salon Owner.';end if;
 if p_paid and not public.reylumi_effective_plugin_access(p_salon,'print-check',exists(
 select 1 from public.check_writer_subscriptions where salon_id=p_salon and
 ((paid_until>now() and payment_owner=p_actor) or (trial_ends_at>now() and trial_owner=p_actor))))
 then raise exception 'Activate Check Writer for this salon in Market.';end if;
end $$;

alter function public.reylumi_membership_runtime(uuid) rename to reylumi_membership_runtime_before_activation;
revoke all on function public.reylumi_membership_runtime_before_activation(uuid) from public,anon,authenticated,service_role;
create function public.reylumi_membership_runtime(p_salon uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$declare state jsonb;begin
 -- Original function retains all membership/read authorization and allowance sync.
 state:=reylumi_membership_runtime_before_activation(p_salon);
 return state||jsonb_build_object('managed',exists(select 1 from reylumi_membership_managed_salons where salon_id=p_salon));
end $$;
revoke all on function public.reylumi_membership_runtime(uuid) from public,anon;
grant execute on function public.reylumi_membership_runtime(uuid) to authenticated,service_role;

notify pgrst,'reload schema';
commit;
