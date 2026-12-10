begin;

-- A customer's identity concern is separate from sentiment, money and reputation.
-- Source IDs are audit references, not new customer FKs that would block the
-- existing, authorized salon-customer consolidation mechanism.
create table public.customer_visit_identity_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_user_id uuid not null references public.users(id) on delete cascade,
  salon_id uuid not null references public.locations(id),
  customer_id uuid not null,
  record_kind text not null check(record_kind in ('visit','purchase','booking')),
  record_id uuid not null,
  normalized_phone text,
  status text not null check(status in ('pending_name_check','name_verified','needs_review')),
  report_count integer not null default 1,
  challenge_generation bigint,
  created_at timestamptz not null default now(),
  last_reported_at timestamptz not null default now(),
  name_verified_at timestamptz,
  unique(reporter_user_id,record_kind,record_id)
);
create table public.customer_identity_name_challenges (
  salon_id uuid not null references public.locations(id),
  normalized_phone text not null,
  reporter_user_id uuid not null references public.users(id) on delete cascade,
  latest_report_id uuid not null references public.customer_visit_identity_reports(id) on delete cascade,
  generation bigint not null default 1,
  status text not null check(status in ('pending_name_check','name_verified')),
  reported_at timestamptz not null default now(),
  name_verified_at timestamptz,
  primary key(salon_id,normalized_phone)
);
create table public.customer_visit_identity_report_events (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.customer_visit_identity_reports(id) on delete cascade,
  actor_user_id uuid references public.users(id) on delete set null,
  request_id uuid,
  event_type text not null check(event_type in ('reported','report_repeated','name_verified')),
  challenge_generation bigint,
  created_at timestamptz not null default now()
);
create unique index customer_identity_report_request on public.customer_visit_identity_report_events(actor_user_id,request_id) where request_id is not null;
create index customer_identity_reports_salon_phone on public.customer_visit_identity_reports(salon_id,normalized_phone,status);
alter table public.customer_visit_identity_reports enable row level security;
alter table public.customer_identity_name_challenges enable row level security;
alter table public.customer_visit_identity_report_events enable row level security;
revoke all on public.customer_visit_identity_reports,public.customer_identity_name_challenges,public.customer_visit_identity_report_events from public,anon,authenticated;

-- Same ownership projections used by personal history/receipt/booking reads.
-- No caller-supplied phone, salon, account owner or customer ID is accepted.
create function public.visit_identity_report_context(p_kind text,p_record uuid,p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare salon uuid; customer uuid; record_phone text; account_phone text; verified boolean;
begin
  if p_actor is null or p_record is null then raise exception 'This history record is unavailable.' using errcode='42501'; end if;
  if p_kind='purchase' then
    select t.salon_id,c.id,c.phone into salon,customer,record_phone
    from public.pos_tickets t join public.customers c on c.id=t.customer_id and c.location_id=t.salon_id
    where t.id=p_record and t.status='closed' and c.customer_user_id=p_actor;
  elsif p_kind='visit' then
    select v.salon_id,c.id,c.phone into salon,customer,record_phone
    from public.customer_visits v join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id
    where v.id=p_record and c.customer_user_id=p_actor;
  elsif p_kind='booking' then
    select b.salon_id,c.id,c.phone into salon,customer,record_phone
    from public.bookings b join public.customers c on c.id=b.customer_id and c.location_id=b.salon_id
    where b.id=p_record and b.customer_user_id=p_actor;
  else raise exception 'Choose a valid history record.' using errcode='22023'; end if;
  if salon is null then raise exception 'This history record is unavailable.' using errcode='42501'; end if;
  select public.normalize_customer_claim_phone(u.phone) into account_phone from public.users u where u.id=p_actor and u.status='active';
  if not found then raise exception 'Sign in to report this record.' using errcode='42501'; end if;
  verified:=account_phone is not null and account_phone=public.normalize_customer_claim_phone(record_phone)
    and exists(select 1 from public.customer_verified_phones v where v.user_id=p_actor and v.normalized_phone=account_phone);
  return jsonb_build_object('salonId',salon,'customerId',customer,'phone',case when verified then account_phone else null end);
end $$;

create function public.visit_identity_report_view(r public.customer_visit_identity_reports)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',r.id,'status',r.status,'reportedAt',r.last_reported_at,'nameVerifiedAt',r.name_verified_at)
$$;

create function public.get_my_visit_identity_report(p_kind text,p_record uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); r public.customer_visit_identity_reports;
begin
  perform public.visit_identity_report_context(p_kind,p_record,actor);
  select * into r from public.customer_visit_identity_reports where reporter_user_id=actor and record_kind=p_kind and record_id=p_record;
  return jsonb_build_object('report',case when r.id is null then null else public.visit_identity_report_view(r) end);
end $$;

create function public.report_my_visit_identity(p_kind text,p_record uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); context jsonb; r public.customer_visit_identity_reports;
  previous public.customer_visit_identity_report_events; challenge public.customer_identity_name_challenges;
  salon uuid; customer uuid; phone text; account uuid; state text;
begin
  if actor is null then raise exception 'Sign in to report this record.' using errcode='42501'; end if;
  if p_request is null then raise exception 'Report request identity required.' using errcode='22023'; end if;
  context:=public.visit_identity_report_context(p_kind,p_record,actor);
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-report:'||actor::text||':'||p_request::text,0));
  select * into previous from public.customer_visit_identity_report_events where actor_user_id=actor and request_id=p_request;
  if previous.id is not null then
    select * into r from public.customer_visit_identity_reports where id=previous.report_id;
    if r.record_kind<>p_kind or r.record_id<>p_record then raise exception 'This report request has already been used.' using errcode='22023'; end if;
    return jsonb_build_object('report',public.visit_identity_report_view(r),'idempotent',true);
  end if;
  salon:=(context->>'salonId')::uuid; customer:=(context->>'customerId')::uuid; phone:=context->>'phone';
  if phone is not null then
    perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||salon::text||':'||phone,0));
  else
    perform pg_advisory_xact_lock(hashtextextended('visit-identity-record:'||actor::text||':'||p_kind||':'||p_record::text,0));
  end if;
  -- Revalidate after waiting; a name check must never be armed for an unrelated phone.
  context:=public.visit_identity_report_context(p_kind,p_record,actor);
  salon:=(context->>'salonId')::uuid; customer:=(context->>'customerId')::uuid;
  if phone is distinct from context->>'phone' then phone:=null; end if;
  state:=case when phone is null then 'needs_review' else 'pending_name_check' end;
  select * into r from public.customer_visit_identity_reports where reporter_user_id=actor and record_kind=p_kind and record_id=p_record for update;
  if r.id is not null and r.status=state and r.normalized_phone is not distinct from phone then
    -- A fresh browser request for the same unresolved concern is still the same
    -- report. Audit its retry without another notification or challenge reset.
    insert into public.customer_visit_identity_report_events(report_id,actor_user_id,request_id,event_type,challenge_generation)
      values(r.id,actor,p_request,'report_repeated',r.challenge_generation);
    return jsonb_build_object('report',public.visit_identity_report_view(r),'idempotent',true,'coalesced',true);
  end if;
  insert into public.customer_visit_identity_reports(reporter_user_id,salon_id,customer_id,record_kind,record_id,normalized_phone,status)
    values(actor,salon,customer,p_kind,p_record,phone,state)
  on conflict(reporter_user_id,record_kind,record_id) do update
    set status=excluded.status,normalized_phone=excluded.normalized_phone,report_count=customer_visit_identity_reports.report_count+1,
      last_reported_at=now(),name_verified_at=null
  returning * into r;
  if phone is not null then
    insert into public.customer_identity_name_challenges(salon_id,normalized_phone,reporter_user_id,latest_report_id,status)
      values(salon,phone,actor,r.id,'pending_name_check')
    on conflict(salon_id,normalized_phone) do update set reporter_user_id=excluded.reporter_user_id,latest_report_id=excluded.latest_report_id,
      generation=customer_identity_name_challenges.generation+1,status='pending_name_check',reported_at=now(),name_verified_at=null
    returning * into challenge;
    update public.customer_visit_identity_reports set challenge_generation=challenge.generation where id=r.id returning * into r;
  end if;
  insert into public.customer_visit_identity_report_events(report_id,actor_user_id,request_id,event_type,challenge_generation)
    values(r.id,actor,p_request,'reported',r.challenge_generation);
  -- Reuse the existing in-app concern audience, without review/reputation writes
  -- or any email/SMS. One request yields one recipient/event-key pair.
  select account_id into account from public.locations where id=salon;
  insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
  select account,salon,m.user_id,'owner_manager','visit_experience_issue','A customer reported an unrecognized visit',
    case when state='pending_name_check' then 'The next check-in with this number at your salon will ask for a name. View the saved report in the customer record.' else 'View the saved report in the customer record and contact support if help is needed.' end,
    '/customers/'||customer::text,'visit-identity-report:'||p_request::text
  from (
    select sm.user_id,sm.role_id from public.salon_memberships sm where sm.salon_id=salon and sm.status='active'
    union select am.user_id,am.role_id from public.account_memberships am where am.account_id=account and am.status='active'
  ) m join public.roles role on role.id=m.role_id
  where m.user_id<>actor and (upper(role.code)='OWNER' or exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where rp.role_id=m.role_id and p.code='customers.manage'))
  on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
  return jsonb_build_object('report',public.visit_identity_report_view(r),'idempotent',false);
end $$;

create function public.get_salon_visit_identity_reports(p_salon uuid,p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.current_public_user_id() is null or not coalesce(public.user_has_salon_permission(p_salon,array['customers.manage']),false) then
    raise exception 'Customer management access required.' using errcode='42501';
  end if;
  if not exists(select 1 from public.customers where id=p_customer and location_id=p_salon) then
    raise exception 'Customer record is unavailable.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(public.visit_identity_report_view(r)||jsonb_build_object('recordKind',r.record_kind,'recordId',r.record_id,
    'occurredAt',case r.record_kind when 'visit' then (select v.checked_in_at from public.customer_visits v where v.id=r.record_id and v.salon_id=p_salon)
      when 'purchase' then (select coalesce(t.closed_at,t.opened_at) from public.pos_tickets t where t.id=r.record_id and t.salon_id=p_salon)
      else (select b.start_at from public.bookings b where b.id=r.record_id and b.salon_id=p_salon) end) order by r.last_reported_at desc)
    from (select reports.* from public.customer_visit_identity_reports reports
      where reports.salon_id=p_salon and (reports.customer_id=p_customer
        or reports.record_kind='visit' and exists(select 1 from public.customer_visits v where v.id=reports.record_id and v.salon_id=p_salon and v.customer_id=p_customer)
        or reports.record_kind='purchase' and exists(select 1 from public.pos_tickets t where t.id=reports.record_id and t.salon_id=p_salon and t.customer_id=p_customer)
        or reports.record_kind='booking' and exists(select 1 from public.bookings b where b.id=reports.record_id and b.salon_id=p_salon and b.customer_id=p_customer))
      order by reports.last_reported_at desc,reports.id desc limit 20) r),'[]'::jsonb);
end $$;

-- A normal phone entry stays exactly as it is. Only a pending report at this
-- salon adds a name check; no expected name or candidate list leaves this gate.
create function public.check_reported_pos_phone_name(p_salon uuid,p_phone text,p_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare challenge_phone text:=public.normalize_customer_claim_phone(p_phone); c public.customer_identity_name_challenges;
  account_name text; key text:=public.customer_name_key(p_name); first_key text;
begin
  if challenge_phone is null then return jsonb_build_object('ok',true); end if;
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||p_salon::text||':'||challenge_phone,0));
  select * into c from public.customer_identity_name_challenges where salon_id=p_salon and normalized_phone=challenge_phone and status='pending_name_check';
  if c.salon_id is null then return jsonb_build_object('ok',true); end if;
  if key='' then return jsonb_build_object('ok',false,'code','profile_required','nameCheckRequired',true,'message','Please enter your name to continue.'); end if;
  select u.display_name into account_name from public.users u
  where u.id=c.reporter_user_id and u.status='active' and public.normalize_customer_claim_phone(u.phone)=challenge_phone
    and exists(select 1 from public.customer_verified_phones v where v.user_id=u.id and v.normalized_phone=challenge_phone);
  first_key:=public.customer_name_key((regexp_split_to_array(btrim(coalesce(account_name,'')),E'\\s+'))[1]);
  if account_name is null or not (key=public.customer_name_key(account_name) or (coalesce(first_key,'')<>'' and key=first_key)) then
    return jsonb_build_object('ok',false,'code','identity_name_mismatch','message','This name could not be confirmed. Please use another phone number or check in from your signed-in Reylumi app.');
  end if;
  return jsonb_build_object('ok',true,'challengeGeneration',c.generation);
end $$;

create function public.finish_reported_pos_phone_name(p_salon uuid,p_phone text,p_name text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare challenge_phone text:=public.normalize_customer_claim_phone(p_phone); checked jsonb; c public.customer_identity_name_challenges; r public.customer_visit_identity_reports;
begin
  checked:=public.check_reported_pos_phone_name(p_salon,p_phone,p_name);
  if checked->>'ok' is distinct from 'true' or checked->>'challengeGeneration' is null then return; end if;
  update public.customer_identity_name_challenges set status='name_verified',name_verified_at=now()
    where salon_id=p_salon and normalized_phone=challenge_phone and status='pending_name_check' and generation=(checked->>'challengeGeneration')::bigint returning * into c;
  if c.salon_id is null then return; end if;
  for r in update public.customer_visit_identity_reports set status='name_verified',name_verified_at=now()
    where salon_id=p_salon and normalized_phone=challenge_phone and reporter_user_id=c.reporter_user_id
      and status='pending_name_check' and challenge_generation<=c.generation returning * loop
    insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation)
      values(r.id,public.current_public_user_id(),'name_verified',c.generation);
  end loop;
end $$;

-- Gate the shared resolver too, covering legacy direct lookup/create adapters.
alter function public.resolve_display_customer_identity(uuid,text,text,uuid,boolean) rename to resolve_display_customer_identity_before_identity_report;
revoke all on function public.resolve_display_customer_identity_before_identity_report(uuid,text,text,uuid,boolean) from public,anon,authenticated;
create function public.resolve_display_customer_identity(p_salon uuid,p_name text,p_phone text,p_choice uuid default null,p_new boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare checked jsonb;
begin
  checked:=public.check_reported_pos_phone_name(p_salon,p_phone,p_name);
  if checked->>'ok' is distinct from 'true' then return checked; end if;
  return public.resolve_display_customer_identity_before_identity_report(p_salon,p_name,p_phone,p_choice,p_new);
end $$;
revoke all on function public.resolve_display_customer_identity(uuid,text,text,uuid,boolean) from public,anon,authenticated;

-- Partial-number suggestions must not reveal the name being requested. Filter
-- only reported phone numbers at this salon; keep ordinary suggestions intact.
create or replace function public.search_pos_live_draft_customers_by_phone(p_token text,p_phone text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; digits text:=nullif(regexp_replace(coalesce(p_phone,''),'\D','','g'),''); result jsonb;
begin
  if digits is null or length(digits)<4 then return '[]'::jsonb; end if;
  select salon_id into salon from public.pos_live_drafts where token=btrim(coalesce(p_token,'')) and status='draft' limit 1;
  if salon is null then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone)
    order by case when public.normalize_customer_claim_phone(c.phone)=public.normalize_customer_claim_phone(p_phone) then 0 else 1 end,c.created_at desc,c.id desc),'[]'::jsonb)
  into result from (
    select customer.id,customer.name,customer.phone,customer.created_at from public.customers customer
    where customer.location_id=salon and customer.status='active'
      and regexp_replace(coalesce(customer.phone,''),'\D','','g') like '%'||digits||'%'
      and not exists(select 1 from public.customer_identity_name_challenges challenge where challenge.salon_id=salon
        and challenge.normalized_phone=public.normalize_customer_claim_phone(customer.phone) and challenge.status='pending_name_check')
    order by customer.created_at desc limit 3
  ) c;
  return result;
end $$;
revoke all on function public.search_pos_live_draft_customers_by_phone(text,text) from public;
grant execute on function public.search_pos_live_draft_customers_by_phone(text,text) to anon,authenticated;

-- A stale pre-report suggestion or manually supplied customer ID cannot skip
-- the name prompt through the legacy display-confirm endpoint.
alter function public.confirm_pos_live_draft_customer(text,uuid,text) rename to confirm_pos_live_draft_customer_before_report;
revoke all on function public.confirm_pos_live_draft_customer_before_report(text,uuid,text) from public,anon,authenticated;
create function public.confirm_pos_live_draft_customer(p_token text,p_customer_id uuid,p_request_id text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; phone text; checked jsonb;
begin
  select d.salon_id,c.phone into salon,phone from public.pos_live_drafts d join public.customers c on c.location_id=d.salon_id and c.id=p_customer_id
    where d.token=btrim(coalesce(p_token,'')) and d.status='draft';
  if salon is not null then
    checked:=public.check_reported_pos_phone_name(salon,phone,null);
    if checked->>'ok' is distinct from 'true' then raise exception 'Please enter your phone and name to continue.'; end if;
  end if;
  return public.confirm_pos_live_draft_customer_before_report(p_token,p_customer_id,p_request_id);
end $$;
revoke all on function public.confirm_pos_live_draft_customer(text,uuid,text) from public;
grant execute on function public.confirm_pos_live_draft_customer(text,uuid,text) to anon,authenticated;

-- Keep each tested terminal transaction and idempotent request implementation.
-- Check before those functions can look up, merge, reuse visits or award points;
-- resolve only after the complete terminal transaction reports success.
do $wrappers$
declare name text;
begin
  foreach name in array array['resolve_customer_display_submission_identity','resolve_customer_display_check_in_identity'] loop
    execute format('alter function public.%I(text,text,text,text,uuid,boolean) rename to %I',name,name||'_before_report');
    execute format('revoke all on function public.%I(text,text,text,text,uuid,boolean) from public,anon,authenticated',name||'_before_report');
    execute format($definition$
      create function public.%I(p_token text,p_phone text,p_customer_name text default null,p_request_id text default null,p_identity_choice uuid default null,p_new_customer boolean default false)
      returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $body$
      declare salon uuid; checked jsonb; result jsonb;
      begin
        select salon_id into salon from public.pos_live_drafts where token=btrim(p_token) and status='draft';
        if salon is not null then
          checked:=public.check_reported_pos_phone_name(salon,p_phone,p_customer_name);
          if checked->>'ok' is distinct from 'true' then return checked; end if;
        end if;
        result:=public.%I(p_token,p_phone,p_customer_name,p_request_id,p_identity_choice,p_new_customer);
        if salon is not null and result->>'ok'='true' then perform public.finish_reported_pos_phone_name(salon,p_phone,p_customer_name); end if;
        return result;
      end $body$
    $definition$,name,name||'_before_report');
    execute format('revoke all on function public.%I(text,text,text,text,uuid,boolean) from public',name);
    execute format('grant execute on function public.%I(text,text,text,text,uuid,boolean) to anon,authenticated',name);
  end loop;
end $wrappers$;

revoke all on function public.visit_identity_report_context(text,uuid,uuid),public.visit_identity_report_view(public.customer_visit_identity_reports),public.check_reported_pos_phone_name(uuid,text,text),public.finish_reported_pos_phone_name(uuid,text,text) from public,anon,authenticated;
revoke all on function public.get_my_visit_identity_report(text,uuid),public.report_my_visit_identity(text,uuid,uuid) from public,anon;
grant execute on function public.get_my_visit_identity_report(text,uuid),public.report_my_visit_identity(text,uuid,uuid) to authenticated;
revoke all on function public.get_salon_visit_identity_reports(uuid,uuid) from public,anon;
grant execute on function public.get_salon_visit_identity_reports(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
