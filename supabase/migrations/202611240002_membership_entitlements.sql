begin;

-- Membership is an independent entitlement. Never manufacture paid time, payer
-- ownership, installations, provider credentials or consent from an admin grant.
create function public.reylumi_membership_active_term(p_salon uuid)
returns table(id uuid,ends_at timestamptz,config jsonb)
language sql stable security definer set search_path=public,pg_temp as $$
 select t.id,t.ends_at,v.config from reylumi_membership_terms t
 join reylumi_membership_versions v on v.id=t.version_id
 join locations l on l.id=t.salon_id
 where t.salon_id=p_salon and l.status='active' and t.cancelled_at is null
 and t.starts_at<=now() and t.ends_at>now() order by t.ends_at desc,t.id limit 1
$$;
create function public.reylumi_membership_plugin_active(p_salon uuid,p_plugin text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select p_plugin=any(array['booking-policy','booking-deposit','checkin-receipt',
 'tax-company','booksms','vietnamese-language','print-check','payroll-data-download',
 'service-relay','campaigns']) and exists(select 1 from reylumi_membership_active_term(p_salon))
 and (p_plugin in ('payroll-data-download','service-relay','campaigns') or exists(
 select 1 from market_billing_catalog c where c.plugin_id=p_plugin and c.publisher='Reylumi'
 -- BookSMS's fulfillment flag approves its separately sold monthly price and
 -- allowance. Membership supplies its own immutable allowance, just as the
 -- existing free trial has access without opening separate paid purchases.
 and c.published and (c.fulfillment_ready or p_plugin='booksms')))
$$;
create function public.reylumi_membership_plugin_until(p_salon uuid,p_plugin text)
returns timestamptz language sql stable security definer set search_path=public,pg_temp as $$
 select ends_at from reylumi_membership_active_term(p_salon)
 where reylumi_membership_plugin_active(p_salon,p_plugin)
$$;
revoke all on function public.reylumi_membership_active_term(uuid),
 public.reylumi_membership_plugin_active(uuid,text),public.reylumi_membership_plugin_until(uuid,text)
 from public,anon,authenticated;
grant execute on function public.reylumi_membership_plugin_active(uuid,text) to service_role;
alter function public.reylumi_membership_sync(uuid) set search_path=public,pg_temp;

create function public.reylumi_membership_prepare_plugins() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$begin
 -- A settings row is not an installation or payment. Existing settings and
 -- paid subscriptions win every conflict. Vietnamese's automatic trial is
 -- deliberately not started here; its Owner-controlled install remains intact.
 insert into booking_policy_subscriptions(salon_id) values(new.salon_id) on conflict do nothing;
 insert into booking_deposit_subscriptions(salon_id) values(new.salon_id) on conflict do nothing;
 insert into checkin_receipt_subscriptions(salon_id) values(new.salon_id) on conflict do nothing;
 insert into tax_company_subscriptions(salon_id) values(new.salon_id) on conflict do nothing;
 insert into booksms_subscriptions(salon_id) values(new.salon_id) on conflict do nothing;
 return new;
end $$;
revoke all on function public.reylumi_membership_prepare_plugins() from public,anon,authenticated,service_role;
create trigger reylumi_membership_prepare_plugins after insert on public.reylumi_membership_terms
for each row execute function public.reylumi_membership_prepare_plugins();
insert into booking_policy_subscriptions(salon_id) select distinct salon_id from reylumi_membership_terms where cancelled_at is null and ends_at>now() on conflict do nothing;
insert into booking_deposit_subscriptions(salon_id) select distinct salon_id from reylumi_membership_terms where cancelled_at is null and ends_at>now() on conflict do nothing;
insert into checkin_receipt_subscriptions(salon_id) select distinct salon_id from reylumi_membership_terms where cancelled_at is null and ends_at>now() on conflict do nothing;
insert into tax_company_subscriptions(salon_id) select distinct salon_id from reylumi_membership_terms where cancelled_at is null and ends_at>now() on conflict do nothing;
insert into booksms_subscriptions(salon_id) select distinct salon_id from reylumi_membership_terms where cancelled_at is null and ends_at>now() on conflict do nothing;

create function public.reylumi_membership_runtime(p_salon uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare term record;
begin
 if current_setting('role',true)<>'service_role' and not (
  coalesce(lifecycle_user_is_salon_owner(p_salon,current_public_user_id(),false),false)
  or coalesce(user_is_salon_member(p_salon),false)
  or coalesce(platform_admin_has_permission('admin.membership.read'),false))
 then raise exception 'Salon access required';end if;
 select * into term from reylumi_membership_active_term(p_salon);
 if not found then return jsonb_build_object('active',false,'plugins','[]'::jsonb,'balances','[]'::jsonb);end if;
 perform reylumi_membership_sync(term.id);
 return jsonb_build_object('active',true,'membership_id',term.id,'ends_at',term.ends_at,
 'plugins',(select coalesce(jsonb_agg(plugin),'[]'::jsonb) from unnest(array['booking-policy','booking-deposit','checkin-receipt','tax-company',
 'booksms','vietnamese-language','print-check','payroll-data-download','service-relay','campaigns']) plugin
 where reylumi_membership_plugin_active(p_salon,plugin)),
 'balances',(select coalesce(jsonb_agg(jsonb_build_object('resource',b.resource,'amount',b.amount,
 'balance',b.amount+coalesce((select sum(delta) from reylumi_membership_ledger where bucket_id=b.id),0),
 'starts_at',b.starts_at,'ends_at',b.ends_at)),'[]'::jsonb) from reylumi_membership_buckets b
 where b.membership_id=term.id and b.starts_at<=now() and b.ends_at>now()));
end $$;
revoke all on function public.reylumi_membership_runtime(uuid) from public,anon;
grant execute on function public.reylumi_membership_runtime(uuid) to authenticated,service_role;

-- This private primitive is used only behind existing product authorization.
-- A reference binds to its original resource and units; retries cannot spend
-- twice, change a charge, underflow a bucket or borrow another salon's quota.
create table public.reylumi_membership_usage (
 reference text primary key, salon_id uuid not null references locations(id),
 bucket_id uuid not null references reylumi_membership_buckets(id),
 resource text not null,units integer not null check(units>0),created_at timestamptz not null default now()
);
alter table public.reylumi_membership_usage enable row level security;
revoke all on public.reylumi_membership_usage from public,anon,authenticated,service_role;
create function public.reylumi_membership_consume(p_salon uuid,p_resource text,p_units integer,p_reference text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare term record;bucket reylumi_membership_buckets;used reylumi_membership_usage;balance bigint;
begin
 if p_resource not in ('sms','email','campaign','ai') or p_units is null or p_units<=0
 or p_units>10000000 or length(coalesce(p_reference,'')) not between 1 and 240
 then raise exception 'Invalid membership usage';end if;
 perform pg_advisory_xact_lock(hashtextextended('membership-use:'||p_reference,0));
 select * into used from reylumi_membership_usage where reference=p_reference;
 if found then
  if used.salon_id<>p_salon or used.resource<>p_resource or used.units<>p_units then raise exception 'Usage reference already has different values';end if;
  return true;
 end if;
 select * into term from reylumi_membership_active_term(p_salon);
 if not found then return false;end if;
 perform reylumi_membership_sync(term.id);
 select * into bucket from reylumi_membership_buckets where membership_id=term.id and resource=p_resource
 and starts_at<=now() and ends_at>now() for update;
 if not found then return false;end if;
 select bucket.amount+coalesce(sum(delta),0) into balance from reylumi_membership_ledger where bucket_id=bucket.id;
 if balance<p_units then return false;end if;
 insert into reylumi_membership_usage(reference,salon_id,bucket_id,resource,units) values(p_reference,p_salon,bucket.id,p_resource,p_units);
 insert into reylumi_membership_ledger(bucket_id,delta,reason,request_id)
 values(bucket.id,-p_units,'Usage: '||p_reference,gen_random_uuid());
 return true;
end $$;
revoke all on function public.reylumi_membership_consume(uuid,text,integer,text) from public,anon,authenticated,service_role;

-- Amend entitlement predicates, preserving the current function's role checks,
-- installation switches, publish switches and provider requirements.
do $$ declare item record; definition text; amended text; plugin text; salon_expression text;seen integer:=0;
begin
 for item in select oid,proname from pg_proc where pronamespace='public'::regnamespace and proname=any(array[
 'issue_checkin_receipt','resolve_checkin_receipt','personal_qr_ensure_receipt_for_visit','staff_scan_available',
 'public_booking_policy','booking_deposit_save','public_booking_deposit',
 'tax_company_has_access','tax_company_settings','tax_company_connect','booksms_has_access','booksms_owner_state'
 ]) loop
  seen:=seen+1;
  plugin:=case when item.proname like '%checkin_receipt%' or item.proname in ('staff_scan_available','personal_qr_ensure_receipt_for_visit') then 'checkin-receipt'
   when item.proname like '%booking_policy%' then 'booking-policy'
   when item.proname like '%booking_deposit%' then 'booking-deposit'
   when item.proname like 'tax_company_%' then 'tax-company' else 'booksms' end;
  salon_expression:=case when item.proname='issue_checkin_receipt' then 'v.salon_id'
   when item.proname='tax_company_connect' then 'k.salon_id' else 'p_salon' end;
  definition:=pg_get_functiondef(item.oid);
  amended:=regexp_replace(definition,'greatest\((([a-z_]+\.)?paid_until),\s*([a-z_]+\.)?trial_ends_at\)\s*>\s*now\(\)',
   '(greatest(\1,\3trial_ends_at)>now() or reylumi_membership_plugin_active('||salon_expression||','''||plugin||'''))','g');
  -- Some receipt functions predate trials and still have a plain paid gate.
  if amended=definition then amended:=regexp_replace(definition,'\m([a-z_]+\.)?paid_until\s*>\s*now\(\)',
   '(\1paid_until>now() or reylumi_membership_plugin_active('||salon_expression||','''||plugin||'''))','g');end if;
  if item.proname='booksms_has_access' then amended:=replace(amended,'s.monthly_limit>0','(s.monthly_limit>0 or reylumi_membership_plugin_active(p_salon,''booksms''))');end if;
  if amended=definition then raise exception 'Review membership predicate for %',item.proname;end if;
  execute amended;
 end loop;
 if seen<>12 then raise exception 'Expected 12 current membership runtime predicates, found %',seen;end if;
end $$;

create or replace function public.booksms_save(p_actor uuid,p_salon uuid,p_installed boolean,p_encrypted text,p_public jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not coalesce(lifecycle_user_is_salon_owner(p_salon,p_actor,false),false)
 or not exists(select 1 from locations where id=p_salon and status='active') then raise exception 'Active salon owner access required.';end if;
 if reylumi_membership_plugin_active(p_salon,'booksms') then
  insert into booksms_subscriptions(salon_id) values(p_salon) on conflict do nothing;
 end if;
 perform 1 from booksms_subscriptions where salon_id=p_salon and
 (greatest(paid_until,trial_ends_at)>now() or reylumi_membership_plugin_active(p_salon,'booksms')) for update;
 if not found then raise exception 'Activate BookSMS access before configuring SMS.';end if;
 update booksms_subscriptions set installed=p_installed,encrypted_config=p_encrypted,public_config=p_public,updated_at=now() where salon_id=p_salon;
end $$;
revoke all on function public.booksms_save(uuid,uuid,boolean,text,jsonb) from public,anon,authenticated;
grant execute on function public.booksms_save(uuid,uuid,boolean,text,jsonb) to service_role;

-- Legacy callers continue to reserve one send. New dispatchers reserve actual
-- GSM/UTF-16 segments against membership allowance with a durable message ID.
create table public.reylumi_membership_sms_reservations (
 reference text primary key,salon_id uuid not null references locations(id),
 segments integer not null check(segments between 1 and 1000),
 source text check(source in ('membership','paid')),paid_period date,released boolean not null default false,
 created_at timestamptz not null default now()
);
alter table public.reylumi_membership_sms_reservations enable row level security;
revoke all on public.reylumi_membership_sms_reservations from public,anon,authenticated,service_role;
create function public.booksms_reserve_send(p_salon uuid,p_reminder boolean,p_reference text,p_segments integer)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare allowance integer;used integer;month date:=date_trunc('month',now() at time zone 'UTC')::date;
begin
 if p_segments is null or p_segments not between 1 and 1000 or length(coalesce(p_reference,'')) not between 1 and 200 then raise exception 'Invalid SMS reservation';end if;
 perform 1 from booksms_subscriptions where salon_id=p_salon for update;
 if not booksms_allows(p_salon,p_reminder) then return false;end if;
 -- Never send the same outbox message again after an uncertain provider result.
 insert into reylumi_membership_sms_reservations(reference,salon_id,segments) values(p_reference,p_salon,p_segments) on conflict do nothing;
 if not found then return false;end if;
 if reylumi_membership_plugin_active(p_salon,'booksms') and reylumi_membership_consume(p_salon,'sms',p_segments,'booksms:'||p_reference) then
  update reylumi_membership_sms_reservations set source='membership' where reference=p_reference;return true;
 end if;
 select monthly_limit into allowance from booksms_subscriptions where salon_id=p_salon and greatest(paid_until,trial_ends_at)>now();
 if allowance is not null then
  insert into booksms_usage(salon_id,period) values(p_salon,month) on conflict do nothing;
  update booksms_usage set sends=sends+1 where salon_id=p_salon and period=month and sends<allowance returning sends into used;
  if found then
   update reylumi_membership_sms_reservations set source='paid',paid_period=month where reference=p_reference;return true;
  end if;
 end if;
 delete from reylumi_membership_sms_reservations where reference=p_reference;
 return false;
end $$;
revoke all on function public.booksms_reserve_send(uuid,boolean,text,integer) from public,anon,authenticated;
grant execute on function public.booksms_reserve_send(uuid,boolean,text,integer) to service_role;
create function public.booksms_release_send(p_salon uuid,p_reference text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare reservation reylumi_membership_sms_reservations;usage reylumi_membership_usage;
begin
 select * into reservation from reylumi_membership_sms_reservations where reference=p_reference and salon_id=p_salon for update;
 if not found then return false;end if;
 if reservation.released then return true;end if;
 if reservation.source='membership' then
  select * into usage from reylumi_membership_usage where reference='booksms:'||p_reference and salon_id=p_salon;
  if not found then raise exception 'SMS reservation usage missing';end if;
  perform 1 from reylumi_membership_buckets where id=usage.bucket_id for update;
  insert into reylumi_membership_ledger(bucket_id,delta,reason,request_id)
  values(usage.bucket_id,usage.units,'SMS rejected before delivery: '||p_reference,gen_random_uuid());
 elsif reservation.source='paid' then
  update booksms_usage set sends=greatest(0,sends-1) where salon_id=p_salon and period=reservation.paid_period;
 end if;
 update reylumi_membership_sms_reservations set released=true where reference=p_reference;
 return true;
end $$;
revoke all on function public.booksms_release_send(uuid,text) from public,anon,authenticated;
grant execute on function public.booksms_release_send(uuid,text) to service_role;
create or replace function public.booksms_reserve_send(p_salon uuid,p_reminder boolean) returns boolean
language sql security definer set search_path=public,pg_temp as $$
 select booksms_reserve_send(p_salon,p_reminder,gen_random_uuid()::text,1)
$$;

-- Check Writer keeps active Owner identity and all signing/crypto/output gates.
create or replace function public.check_writer_assert(p_salon uuid,p_actor uuid,p_paid boolean default true) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,p_actor,false),false)
 or not exists(select 1 from public.locations where id=p_salon and status='active')
 or not exists(select 1 from public.users where id=p_actor and status='active') then raise exception 'Check Writer requires the active salon Owner.';end if;
 if p_paid and not public.reylumi_membership_plugin_active(p_salon,'print-check') and not exists(
 select 1 from public.check_writer_subscriptions where salon_id=p_salon and
 ((paid_until>now() and payment_owner=p_actor) or (trial_ends_at>now() and trial_owner=p_actor)))
 then raise exception 'Activate Check Writer for this salon in Market.';end if;
end $$;

-- Translation remains an explicit installation and a per-user language choice.
create function public.reylumi_membership_language_activation(p_salon uuid,p_original uuid,p_subscription_until timestamptz)
returns uuid language sql stable security definer set search_path=public,pg_temp as $$
 select case when p_subscription_until>now() then p_original else
 (select md5('membership-language:'||id::text||':'||p_original::text)::uuid
 from reylumi_membership_active_term(p_salon) where reylumi_membership_plugin_active(p_salon,'vietnamese-language')) end
$$;
revoke all on function public.reylumi_membership_language_activation(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;
do $$declare definition text;amended text;begin
 definition:=pg_get_functiondef('public.vietnamese_plugin_state(uuid)'::regprocedure);
 amended:=replace(definition,'greatest(row.trial_ends_at,coalesce(row.paid_until,row.trial_ends_at))>now()',
 '(greatest(row.trial_ends_at,coalesce(row.paid_until,row.trial_ends_at))>now() or reylumi_membership_plugin_active(p_salon,''vietnamese-language''))');
 if amended=definition then raise exception 'Review Vietnamese membership predicate';end if;execute amended;
 definition:=pg_get_functiondef('public.salon_language_offers(uuid,boolean)'::regprocedure);
 amended:=replace(definition,'greatest(subscription.trial_ends_at,subscription.paid_until)',
 'greatest(subscription.trial_ends_at,subscription.paid_until,reylumi_membership_plugin_until(p_salon,''vietnamese-language''))');
 if amended=definition then raise exception 'Review salon language membership offers';end if;
 amended:=replace(amended,'subscription.language_activation',
 'reylumi_membership_language_activation(p_salon,subscription.language_activation,greatest(subscription.trial_ends_at,subscription.paid_until))');
 amended:=replace(amended,'subscription.staff_language_activation',
 'reylumi_membership_language_activation(p_salon,subscription.staff_language_activation,greatest(subscription.trial_ends_at,subscription.paid_until))');
 execute amended;
end $$;

-- Campaign credits are reserved from the expiring membership bucket separately
-- from purchased wallet credit. The allocation follows actual delivery and
-- restores unused membership credit to its original bucket, never to cash.
create table public.reylumi_membership_campaign_allocations (
 id bigint generated always as identity primary key,campaign_id uuid not null references owner_campaigns(id),
 salon_id uuid not null references locations(id),bucket_id uuid references reylumi_membership_buckets(id),
 remaining_member integer not null check(remaining_member>=0),remaining_paid integer not null check(remaining_paid>=0)
);
alter table public.reylumi_membership_campaign_allocations enable row level security;
create index reylumi_membership_campaign_allocations_campaign on public.reylumi_membership_campaign_allocations(campaign_id,id);
revoke all on public.reylumi_membership_campaign_allocations from public,anon,authenticated,service_role;
create function public.reylumi_membership_campaign_prepare(p_salon uuid,p_campaign uuid,p_cost integer)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare term record;bucket reylumi_membership_buckets;balance bigint:=0;wallet integer;member integer;existing integer;tracked boolean;
begin
 select available_credits into wallet from campaign_wallets where salon_id=p_salon for update;
 if p_cost is null or p_cost<=0 then return;end if;
 tracked:=exists(select 1 from reylumi_membership_campaign_allocations where campaign_id=p_campaign);
 select * into term from reylumi_membership_active_term(p_salon);
 if found then
  perform reylumi_membership_sync(term.id);
  select * into bucket from reylumi_membership_buckets where membership_id=term.id and resource='campaign' and starts_at<=now() and ends_at>now() for update;
  if found then select bucket.amount+coalesce(sum(delta),0) into balance from reylumi_membership_ledger where bucket_id=bucket.id;end if;
 end if;
 if coalesce(wallet,0)+balance<p_cost or (balance<=0 and not tracked) then return;end if;
 member:=least(balance,p_cost);
 if not tracked then
  select greatest(0,reserved_credits-spent_cents-released_credits) into existing from owner_campaigns where id=p_campaign and salon_id=p_salon;
  if existing>0 then insert into reylumi_membership_campaign_allocations(campaign_id,salon_id,remaining_member,remaining_paid) values(p_campaign,p_salon,0,existing);end if;
 end if;
 insert into reylumi_membership_campaign_allocations(campaign_id,salon_id,bucket_id,remaining_member,remaining_paid)
 values(p_campaign,p_salon,bucket.id,member,p_cost-member);
 if member>0 then
  insert into reylumi_membership_ledger(bucket_id,delta,reason,request_id) values(bucket.id,-member,'Campaign reservation: '||p_campaign,gen_random_uuid());
  update campaign_wallets set available_credits=available_credits+member where salon_id=p_salon;
 end if;
end $$;
create function public.reylumi_membership_campaign_settle() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare allocation reylumi_membership_campaign_allocations;spend integer;refund integer;member integer;paid integer;
begin
 spend:=greatest(0,new.spent_cents-old.spent_cents);
 refund:=greatest(0,new.released_credits-old.released_credits)+greatest(0,old.reserved_credits-new.reserved_credits);
 if (spend=0 and refund=0) or not exists(select 1 from reylumi_membership_campaign_allocations where campaign_id=new.id) then return new;end if;
 for allocation in select * from reylumi_membership_campaign_allocations where campaign_id=new.id and remaining_member>0 order by id for update loop
  exit when spend<=0;
  member:=least(spend,allocation.remaining_member);
  update reylumi_membership_campaign_allocations set remaining_member=remaining_member-member where id=allocation.id;
  spend:=spend-member;
 end loop;
 for allocation in select * from reylumi_membership_campaign_allocations where campaign_id=new.id and remaining_paid>0 order by id for update loop
  exit when spend<=0;paid:=least(spend,allocation.remaining_paid);
  update reylumi_membership_campaign_allocations set remaining_paid=remaining_paid-paid where id=allocation.id;
  spend:=spend-paid;
 end loop;
 for allocation in select * from reylumi_membership_campaign_allocations where campaign_id=new.id and remaining_paid>0 order by id desc for update loop
  exit when refund<=0;paid:=least(refund,allocation.remaining_paid);
  update reylumi_membership_campaign_allocations set remaining_paid=remaining_paid-paid where id=allocation.id;
  refund:=refund-paid;
 end loop;
 for allocation in select * from reylumi_membership_campaign_allocations where campaign_id=new.id and remaining_member>0 order by id desc for update loop
  exit when refund<=0;
  member:=least(refund,allocation.remaining_member);
  if member>0 then
   update campaign_wallets set available_credits=available_credits-member where salon_id=new.salon_id;
   insert into reylumi_membership_ledger(bucket_id,delta,reason,request_id) values(allocation.bucket_id,member,'Campaign unused reserve: '||new.id,gen_random_uuid());
  end if;
  update reylumi_membership_campaign_allocations set remaining_member=remaining_member-member where id=allocation.id;
  refund:=refund-member;
 end loop;
 return new;
end $$;
create trigger reylumi_membership_campaign_settle after update on public.owner_campaigns
for each row execute function public.reylumi_membership_campaign_settle();
revoke all on function public.reylumi_membership_campaign_prepare(uuid,uuid,integer),public.reylumi_membership_campaign_settle() from public,anon,authenticated,service_role;

-- These are the current inner accounting implementations. Outer pause/Owner
-- checks stay intact. Fail closed if another source changed the insertion site.
do $$declare definition text;amended text;begin
 definition:=pg_get_functiondef('public.campaign_credit_fund_before_pause(uuid,uuid,uuid,boolean)'::regprocedure);
 amended:=replace(definition,'if w.available_credits<c.total_price_cents then',
 'perform reylumi_membership_campaign_prepare(p_salon,p_id,c.total_price_cents); select * into w from campaign_wallets where salon_id=p_salon; if w.available_credits<c.total_price_cents then');
 if amended=definition then raise exception 'Review membership campaign funding integration';end if;execute amended;
 definition:=pg_get_functiondef('public.campaign_credit_renew_before_pause(uuid)'::regprocedure);
 amended:=replace(definition,'if w.available_credits<cost then',
 'perform reylumi_membership_campaign_prepare(sid,p_id,cost); select * into w from campaign_wallets where salon_id=sid; if w.available_credits<cost then');
 if amended=definition then raise exception 'Review membership campaign renewal integration';end if;execute amended;
 definition:=pg_get_functiondef('public.campaign_set_credit_limit(uuid,uuid,uuid,integer,boolean)'::regprocedure);
 amended:=replace(definition,'if delta>w.available_credits then',
 'if delta>0 then perform reylumi_membership_campaign_prepare(p_salon,p_campaign,delta);select * into w from campaign_wallets where salon_id=p_salon;end if; if delta>w.available_credits then');
 if amended=definition then raise exception 'Review membership campaign limit integration';end if;execute amended;
end $$;

-- Membership delivery allowance is available before considering an already
-- consented automatic purchase. Refresh while holding the established wallet
-- lock; demand reads then use the same usable allowance as actual funding.
create function public.reylumi_membership_campaign_balance(p_salon uuid) returns bigint
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(sum(b.amount+coalesce((select sum(delta) from reylumi_membership_ledger where bucket_id=b.id),0)),0)
 from reylumi_membership_buckets b join reylumi_membership_active_term(p_salon) t on t.id=b.membership_id
 where b.resource='campaign' and b.starts_at<=now() and b.ends_at>now()
$$;
create function public.reylumi_membership_campaign_refresh(p_salon uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$declare target uuid;begin
 select id into target from reylumi_membership_active_term(p_salon);
 if target is not null then perform reylumi_membership_sync(target);end if;
end $$;
revoke all on function public.reylumi_membership_campaign_balance(uuid),public.reylumi_membership_campaign_refresh(uuid) from public,anon,authenticated,service_role;
do $$declare definition text;amended text;begin
 definition:=pg_get_functiondef('public.campaign_credit_has_active_demand(uuid,uuid)'::regprocedure);
 amended:=replace(definition,'w.available_credits','(w.available_credits+reylumi_membership_campaign_balance(p_salon))');
 if amended=definition then raise exception 'Review membership automatic campaign demand';end if;execute amended;
 definition:=pg_get_functiondef('public.campaign_credit_order(uuid,uuid,integer,boolean)'::regprocedure);
 amended:=replace(definition,'demand:=public.campaign_credit_has_active_demand(p_salon,p_owner);',
 'perform reylumi_membership_campaign_refresh(p_salon);demand:=public.campaign_credit_has_active_demand(p_salon,p_owner);');
 if amended=definition then raise exception 'Review membership automatic campaign order';end if;execute amended;
end $$;
alter function public.campaign_credit_claim(uuid) rename to campaign_credit_claim_before_membership;
revoke all on function public.campaign_credit_claim_before_membership(uuid) from public,anon,authenticated,service_role;
create function public.campaign_credit_claim(p_order uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$declare sid uuid;begin
 select salon_id into sid from campaign_credit_orders where id=p_order;
 perform 1 from campaign_wallets where salon_id=sid for update;
 perform reylumi_membership_campaign_refresh(sid);
 return campaign_credit_claim_before_membership(p_order);
end $$;
revoke all on function public.campaign_credit_claim(uuid) from public,anon,authenticated;
grant execute on function public.campaign_credit_claim(uuid) to service_role;

notify pgrst,'reload schema';
commit;
