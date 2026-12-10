begin;

-- Attempt IDs are references, never bearer authority. Terminal access still
-- requires its current draft token; app access requires the verified recipient.
create table public.reported_check_in_approvals (
  id uuid primary key default gen_random_uuid(),
  terminal_hash text not null,
  draft_id uuid not null,
  salon_id uuid not null,
  normalized_phone text not null,
  recipient_user_id uuid references public.users(id) on delete set null,
  challenge_generation bigint not null,
  identity_revision bigint not null,
  customer_version integer not null,
  receipt_version integer not null,
  request_id uuid not null,
  status text not null default 'pending' check(status in ('pending','approved','declined','expired','cancelled','consuming','completed')),
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '3 minutes',
  response_request uuid,
  response_accepted boolean,
  response_actor uuid references public.users(id) on delete set null,
  responded_at timestamptz,
  consuming_transaction bigint,
  result jsonb,
  completed_at timestamptz,
  unique(terminal_hash,request_id)
);
create table public.reported_check_in_terminal_state (
  terminal_hash text primary key,
  draft_id uuid not null,
  normalized_phone text not null,
  identity_revision bigint not null default 1
);
create unique index reported_check_in_approval_active_terminal on public.reported_check_in_approvals(terminal_hash)
  where status in ('pending','approved','consuming');
create unique index reported_check_in_approval_response_request on public.reported_check_in_approvals(response_actor,response_request)
  where response_request is not null;
create index reported_check_in_approval_phone on public.reported_check_in_approvals(salon_id,normalized_phone,challenge_generation);
create index reported_check_in_approval_recent on public.reported_check_in_approvals(salon_id,normalized_phone,requested_at desc);
create table public.reported_check_in_approval_events (
  id bigint generated always as identity primary key,
  attempt_id uuid not null,
  actor_user_id uuid references public.users(id) on delete set null,
  event_type text not null check(event_type in ('requested','approved','declined','expired','cancelled','completed')),
  created_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb
);
alter table public.reported_check_in_approvals enable row level security;
alter table public.reported_check_in_approval_events enable row level security;
alter table public.reported_check_in_terminal_state enable row level security;
revoke all on public.reported_check_in_approvals,public.reported_check_in_approval_events,public.reported_check_in_terminal_state from public,anon,authenticated;

-- A missing name needs app confirmation, not loss of a valid phone binding.
-- Lost/reassigned/unverified phone proof still retires only that stale gate.
do $phone_proof$
declare body text; anchor text;
begin
  body:=pg_get_functiondef('public.retire_stale_visit_identity_challenges(uuid,uuid,text)'::regprocedure);
  anchor:='public.visit_identity_phone_proof_reason(challenge.reporter_user_id,challenge.normalized_phone,true)';
  if strpos(body,anchor)=0 then raise exception 'Review stale report proof before approval migration'; end if;
  execute replace(body,anchor,'public.visit_identity_phone_proof_reason(challenge.reporter_user_id,challenge.normalized_phone,false)');
  body:=pg_get_functiondef('public.report_my_visit_identity(text,uuid,uuid)'::regprocedure);
  anchor:='public.visit_identity_phone_proof_reason(actor,phone,true)';
  if strpos(body,anchor)=0 then raise exception 'Review report phone binding before approval migration'; end if;
  execute replace(body,anchor,'public.visit_identity_phone_proof_reason(actor,phone,false)');
end $phone_proof$;

create function public.reported_check_in_draft_is_idle(d public.pos_live_drafts)
returns boolean language sql immutable set search_path=pg_catalog,public as $$
  select d.status='draft' and coalesce(d.subtotal,0)=0 and coalesce(d.total,0)=0 and coalesce(d.tip,0)=0
    and coalesce((to_jsonb(d)->>'tax')::numeric,0)=0 and coalesce((to_jsonb(d)->>'discount')::numeric,0)=0
    and coalesce((to_jsonb(d)->>'total_before_tip')::numeric,0)=0
    and coalesce(d.staff_lines,'[]'::jsonb)='[]'::jsonb
$$;

create function public.reported_check_in_approval_replay_matches(a public.reported_check_in_approvals)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select a.recipient_user_id is not null
    and public.visit_identity_phone_proof_reason(a.recipient_user_id,a.normalized_phone,false) is null
    and exists(select 1 from public.pos_live_drafts d where d.id=a.draft_id and d.salon_id=a.salon_id
      and md5(d.token)=a.terminal_hash and public.reported_check_in_draft_is_idle(d)
      and d.customer_version=a.customer_version and d.receipt_version=a.receipt_version)
    and exists(select 1 from public.reported_check_in_terminal_state s where s.terminal_hash=a.terminal_hash
      and s.draft_id=a.draft_id and s.normalized_phone=a.normalized_phone and s.identity_revision=a.identity_revision)
    and exists(select 1 from public.customer_identity_name_challenges c where c.salon_id=a.salon_id
      and c.normalized_phone=a.normalized_phone
      and c.generation=a.challenge_generation and c.reporter_user_id=a.recipient_user_id)
$$;

create function public.reported_check_in_approval_matches(a public.reported_check_in_approvals)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.reported_check_in_approval_replay_matches(a)
    and exists(select 1 from public.customer_identity_name_challenges c where c.salon_id=a.salon_id
      and c.normalized_phone=a.normalized_phone and c.status='pending_name_check'
      and c.generation=a.challenge_generation and c.reporter_user_id=a.recipient_user_id)
$$;

create function public.reported_check_in_approval_view(a public.reported_check_in_approvals,p_app boolean default false)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',a.id,'status',a.status,'expiresAt',a.expires_at,'requestedAt',a.requested_at)
    ||case when p_app then jsonb_build_object('salonName',(select name from public.locations where id=a.salon_id)) else '{}'::jsonb end
$$;

-- Caller holds terminal lock, then challenge lock, then attempt row lock. Name,
-- app response and terminal completion use this same order; no GUC can mint proof.
create function public.refresh_reported_check_in_approval(p_attempt uuid)
returns public.reported_check_in_approvals language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals; next_status text;
begin
  select * into a from public.reported_check_in_approvals where id=p_attempt for update;
  if a.status in ('pending','approved') then
    next_status:=case when a.expires_at<=clock_timestamp() then 'expired'
      when not public.reported_check_in_approval_matches(a) then 'cancelled' end;
    if next_status is not null then
      update public.reported_check_in_approvals set status=next_status where id=a.id returning * into a;
      insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type)
        values(a.id,public.current_public_user_id(),next_status);
    end if;
  end if;
  return a;
end $$;

create function public.lock_reported_check_in_attempt(p_attempt uuid)
returns public.reported_check_in_approvals language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals;
begin
  select * into a from public.reported_check_in_approvals where id=p_attempt;
  if a.id is null then return a; end if;
  perform pg_advisory_xact_lock(hashtextextended('reported-checkin-terminal:'||a.terminal_hash,0));
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||a.salon_id::text||':'||a.normalized_phone,0));
  perform public.retire_stale_visit_identity_challenges(a.salon_id,a.recipient_user_id,a.normalized_phone);
  return public.refresh_reported_check_in_approval(a.id);
end $$;

create function public.reported_check_in_approval_is_current(p_attempt uuid,p_recipient uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce((select a.status='pending' and a.expires_at>now() and a.recipient_user_id=p_recipient
    and public.reported_check_in_approval_matches(a) from public.reported_check_in_approvals a where a.id=p_attempt),false)
$$;

create function public.begin_reported_check_in_approval(p_token text,p_phone text,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare d public.pos_live_drafts; c public.customer_identity_name_challenges; a public.reported_check_in_approvals;
  phone text:=public.normalize_customer_claim_phone(p_phone); terminal text:=md5(btrim(coalesce(p_token,''))); account uuid; revision bigint;
begin
  if p_request is null or phone is null then return jsonb_build_object('ok',false,'code','approval_unavailable','message','Enter your phone again to continue.'); end if;
  perform pg_advisory_xact_lock(hashtextextended('reported-checkin-terminal:'||terminal,0));
  select * into d from public.pos_live_drafts where token=btrim(p_token) and status='draft';
  if d.id is null or not public.reported_check_in_draft_is_idle(d) then return jsonb_build_object('ok',false,'code','approval_unavailable','message','This check-in request is no longer available.'); end if;
  insert into public.reported_check_in_terminal_state(terminal_hash,draft_id,normalized_phone) values(terminal,d.id,phone)
    on conflict(terminal_hash) do update set draft_id=excluded.draft_id,normalized_phone=excluded.normalized_phone,
      identity_revision=reported_check_in_terminal_state.identity_revision+case when reported_check_in_terminal_state.draft_id is distinct from excluded.draft_id or reported_check_in_terminal_state.normalized_phone is distinct from excluded.normalized_phone then 1 else 0 end
    returning identity_revision into revision;
  perform public.retire_stale_visit_identity_challenges(d.salon_id,null,phone);
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||d.salon_id::text||':'||phone,0));
  select * into c from public.customer_identity_name_challenges where salon_id=d.salon_id and normalized_phone=phone and status='pending_name_check';
  if c.salon_id is null then return jsonb_build_object('ok',false,'code','approval_not_required','message','Enter your phone again to continue.'); end if;
  select * into a from public.reported_check_in_approvals where terminal_hash=terminal and request_id=p_request;
  if a.id is not null then
    if a.normalized_phone<>phone or a.draft_id<>d.id or a.challenge_generation<>c.generation or a.recipient_user_id is distinct from c.reporter_user_id then
      return jsonb_build_object('ok',false,'code','request_changed','message','Start a new check-in after changing your details.');
    end if;
    a:=public.refresh_reported_check_in_approval(a.id);
    return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a));
  end if;
  select * into a from public.reported_check_in_approvals where terminal_hash=terminal and status in ('pending','approved') for update;
  if a.id is not null then
    a:=public.refresh_reported_check_in_approval(a.id);
    if a.status in ('pending','approved') and a.normalized_phone=phone and a.challenge_generation=c.generation and a.recipient_user_id=c.reporter_user_id then
      return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a));
    end if;
    if a.status in ('pending','approved') then
      update public.reported_check_in_approvals set status='cancelled' where id=a.id;
      insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type) values(a.id,public.current_public_user_id(),'cancelled');
    end if;
  end if;
  if (select count(*) from public.reported_check_in_approvals where salon_id=d.salon_id and normalized_phone=phone
      and requested_at>clock_timestamp()-interval '3 minutes')>=3 then
    return jsonb_build_object('ok',false,'code','approval_rate_limited','message','Please wait a few minutes before sending another confirmation. You can still enter your name.');
  end if;
  insert into public.reported_check_in_approvals(terminal_hash,draft_id,salon_id,normalized_phone,recipient_user_id,challenge_generation,identity_revision,customer_version,receipt_version,request_id)
    values(terminal,d.id,d.salon_id,phone,c.reporter_user_id,c.generation,revision,d.customer_version,d.receipt_version,p_request) returning * into a;
  insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type) values(a.id,public.current_public_user_id(),'requested');
  select account_id into account from public.locations where id=d.salon_id;
  insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
    values(account,d.salon_id,a.recipient_user_id,'customer','check_in_identity_confirmation','Confirm your salon check-in',
      'Someone is checking in with your number. Open this request to confirm whether it is you.',
      '/notifications/check-in/'||a.id::text,'check-in-identity:'||a.id::text)
    on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
  return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a));
end $$;

create function public.read_reported_check_in_approval(p_token text,p_attempt uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals;
begin
  select * into a from public.reported_check_in_approvals where id=p_attempt and terminal_hash=md5(btrim(coalesce(p_token,'')))
    and exists(select 1 from public.pos_live_drafts d where d.id=reported_check_in_approvals.draft_id and d.token=btrim(p_token));
  if a.id is null then return jsonb_build_object('ok',false,'code','approval_unavailable','message','This check-in request is no longer available.'); end if;
  a:=public.lock_reported_check_in_attempt(a.id);
  return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a));
end $$;

create function public.cancel_reported_check_in_approval(p_token text,p_attempt uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals; result jsonb;
begin
  result:=public.read_reported_check_in_approval(p_token,p_attempt);
  if result->>'ok' is distinct from 'true' then return result; end if;
  select * into a from public.reported_check_in_approvals where id=p_attempt;
  if a.status in ('pending','approved') then
    update public.reported_check_in_approvals set status='cancelled' where id=a.id returning * into a;
    insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type) values(a.id,public.current_public_user_id(),'cancelled');
  end if;
  return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a));
end $$;

create function public.get_my_reported_check_in_approval(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals; actor uuid:=public.current_public_user_id();
begin
  select * into a from public.reported_check_in_approvals where id=p_attempt and recipient_user_id=actor;
  if a.id is null or actor is null or not exists(select 1 from public.users where id=actor and status='active') then
    raise exception 'This check-in request is unavailable.' using errcode='42501';
  end if;
  a:=public.lock_reported_check_in_attempt(a.id);
  return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a,true));
end $$;

create function public.respond_reported_check_in_approval(p_attempt uuid,p_accept boolean,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals; actor uuid:=public.current_public_user_id(); prior public.reported_check_in_approvals;
begin
  if p_request is null or p_accept is null then raise exception 'Choose whether this check-in is yours.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('reported-checkin-response:'||coalesce(actor::text,'')||':'||p_request::text,0));
  perform public.get_my_reported_check_in_approval(p_attempt);
  select * into a from public.reported_check_in_approvals where id=p_attempt;
  select * into prior from public.reported_check_in_approvals where response_actor=actor and response_request=p_request;
  if prior.id is not null and (prior.id<>a.id or prior.response_accepted is distinct from p_accept) then
    raise exception 'This confirmation request has already been used.' using errcode='22023';
  end if;
  if a.response_request is not null then
    if a.response_accepted is distinct from p_accept then raise exception 'This check-in response was already recorded.' using errcode='22023'; end if;
    return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a,true));
  end if;
  if a.status<>'pending' then return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a,true)); end if;
  update public.reported_check_in_approvals set status=case when p_accept then 'approved' else 'declined' end,
    response_request=p_request,response_accepted=p_accept,response_actor=actor,responded_at=now() where id=a.id returning * into a;
  insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type) values(a.id,actor,a.status);
  return jsonb_build_object('ok',true,'attempt',public.reported_check_in_approval_view(a,true));
end $$;

-- Public name/phone callers retain their signatures. Another phone, explicit
-- name, identity choice or new-profile action cancels only this terminal's wait.
create function public.fence_reported_check_in_approval(p_token text,p_phone text,p_name text,p_choice uuid,p_new boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare terminal text:=md5(btrim(coalesce(p_token,''))); a public.reported_check_in_approvals;
begin
  perform pg_advisory_xact_lock(hashtextextended('reported-checkin-terminal:'||terminal,0));
  update public.reported_check_in_terminal_state set normalized_phone=coalesce(public.normalize_customer_claim_phone(p_phone),''),identity_revision=identity_revision+1
    where terminal_hash=terminal and (normalized_phone is distinct from public.normalize_customer_claim_phone(p_phone)
      or nullif(btrim(coalesce(p_name,'')),'') is not null or p_choice is not null or coalesce(p_new,false));
  for a in select * from public.reported_check_in_approvals where terminal_hash=terminal and status in ('pending','approved') loop
    if a.normalized_phone is distinct from public.normalize_customer_claim_phone(p_phone) or nullif(btrim(coalesce(p_name,'')),'') is not null or p_choice is not null or coalesce(p_new,false) then
      update public.reported_check_in_approvals set status='cancelled' where id=a.id;
      insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type) values(a.id,public.current_public_user_id(),'cancelled');
    end if;
  end loop;
end $$;

-- Only completion can create this private consuming row for this transaction.
-- It is not accepted from parameters, JWT claims, headers or session settings.
alter function public.check_reported_pos_phone_name(uuid,text,text) rename to check_reported_pos_phone_name_before_approval;
create function public.check_reported_pos_phone_name(p_salon uuid,p_phone text,p_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.customer_identity_name_challenges; a public.reported_check_in_approvals; phone text:=public.normalize_customer_claim_phone(p_phone); account_name text;
begin
  if p_salon is null or phone is null then return jsonb_build_object('ok',true); end if;
  perform public.retire_stale_visit_identity_challenges(p_salon,null,phone);
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||p_salon::text||':'||phone,0));
  select * into c from public.customer_identity_name_challenges where salon_id=p_salon and normalized_phone=phone and status='pending_name_check';
  if c.salon_id is not null then
    select * into a from public.reported_check_in_approvals where salon_id=p_salon and normalized_phone=c.normalized_phone
      and recipient_user_id=c.reporter_user_id and challenge_generation=c.generation and status='consuming'
      and consuming_transaction=txid_current() and expires_at>clock_timestamp();
    if a.id is not null and public.reported_check_in_approval_matches(a) then return jsonb_build_object('ok',true,'challengeGeneration',c.generation); end if;
  end if;
  if c.salon_id is null then return jsonb_build_object('ok',true); end if;
  select u.display_name into account_name from public.users u where u.id=c.reporter_user_id;
  if public.customer_name_key(p_name)='' or public.customer_name_key(account_name)='' then
    return jsonb_build_object('ok',false,'code','profile_required','nameCheckRequired',true,'appConfirmationOnly',public.customer_name_key(account_name)='',
      'message',case when public.customer_name_key(account_name)='' then 'Confirm this check-in in your signed-in app to continue.' else 'Please enter your name to continue.' end);
  end if;
  if public.customer_name_key(p_name)<>public.customer_name_key(account_name) then
    return jsonb_build_object('ok',false,'code','identity_name_mismatch','nameCheckRequired',true,'appConfirmationOnly',false,
      'message','This name could not be confirmed. Please use another phone number or confirm in your signed-in app.');
  end if;
  return jsonb_build_object('ok',true,'challengeGeneration',c.generation);
end $$;

do $terminal_fence$
declare name text; body text; anchor text:='select salon_id into salon from public.pos_live_drafts where token=btrim(p_token) and status=''draft'';';
begin
  foreach name in array array['resolve_customer_display_submission_identity','resolve_customer_display_check_in_identity'] loop
    body:=pg_get_functiondef(('public.'||name||'(text,text,text,text,uuid,boolean)')::regprocedure);
    if strpos(body,anchor)=0 then raise exception 'Review % terminal guard before approval migration',name; end if;
    execute replace(body,anchor,'perform public.fence_reported_check_in_approval(p_token,p_phone,p_customer_name,p_identity_choice,p_new_customer);'||chr(10)||anchor);
  end loop;
end $terminal_fence$;

alter function public.finish_reported_pos_phone_name(uuid,text,text) rename to finish_reported_pos_phone_name_before_approval;
create function public.finish_reported_pos_phone_name(p_salon uuid,p_phone text,p_name text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals;
begin
  perform public.finish_reported_pos_phone_name_before_approval(p_salon,p_phone,p_name);
  for a in update public.reported_check_in_approvals set status='cancelled' where salon_id=p_salon
    and normalized_phone=public.normalize_customer_claim_phone(p_phone) and status in ('pending','approved')
    and not exists(select 1 from public.customer_identity_name_challenges c where c.salon_id=p_salon and c.normalized_phone=reported_check_in_approvals.normalized_phone and c.status='pending_name_check' and c.generation=reported_check_in_approvals.challenge_generation) returning * loop
    insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type) values(a.id,public.current_public_user_id(),'cancelled');
  end loop;
end $$;

create function public.complete_reported_check_in_attempt(p_token text,p_attempt uuid,p_phone text,p_name text,p_via_app boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.reported_check_in_approvals; read_result jsonb; canonical_result jsonb; r public.customer_visit_identity_reports;
  visit uuid; valid boolean:=false; account_name text; method text:=case when p_via_app then 'terminal_app_confirmation' else 'terminal_name' end;
begin
  read_result:=public.read_reported_check_in_approval(p_token,p_attempt);
  if read_result->>'ok' is distinct from 'true' then return read_result; end if;
  select * into a from public.reported_check_in_approvals where id=p_attempt;
  if a.normalized_phone is distinct from public.normalize_customer_claim_phone(p_phone) then return jsonb_build_object('ok',false,'code','approval_unavailable','message','Enter your phone again to continue.'); end if;
  if a.status='completed' then
    if public.reported_check_in_approval_replay_matches(a) then return a.result; end if;
    return jsonb_build_object('ok',false,'code','approval_unavailable','message','This check-in request is no longer available.');
  end if;
  if a.status not in ('pending','approved') or (p_via_app and a.status<>'approved') then
    return jsonb_build_object('ok',false,'code','approval_'||a.status,'message',case a.status when 'pending' then 'Confirm this check-in in your app to continue.' else 'This check-in was not confirmed. Use another phone number or start again.' end);
  end if;
  if not p_via_app then
    select display_name into account_name from public.users where id=a.recipient_user_id;
    if public.customer_name_key(account_name)='' or public.customer_name_key(p_name)<>public.customer_name_key(account_name) then
      update public.reported_check_in_approvals set status='declined' where id=a.id;
      insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type,details)
        values(a.id,public.current_public_user_id(),'declined',jsonb_build_object('method','terminal_name'));
      return jsonb_build_object('ok',false,'code','identity_name_mismatch','message','This name could not be confirmed. Please use another phone number or start again.');
    end if;
  end if;
  update public.reported_check_in_approvals set status='consuming',consuming_transaction=txid_current() where id=a.id;
  begin
    canonical_result:=public.resolve_customer_display_check_in_identity_before_report(p_token,a.normalized_phone,null,'reported-app:'||a.id::text,null,false);
    if canonical_result->>'ok' is distinct from 'true' then raise exception 'Canonical check-in did not complete.' using errcode='P0002'; end if;
    visit:=nullif(canonical_result->'visit'->>'id','')::uuid;
    valid:=exists(select 1 from public.customer_visits v join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id
      where v.id=visit and v.salon_id=a.salon_id and c.customer_user_id=a.recipient_user_id
      and public.normalize_customer_claim_phone(c.phone)=a.normalized_phone and v.status in ('waiting','in_service','checkout'));
    if not valid or not public.reported_check_in_approval_matches((select x from public.reported_check_in_approvals x where x.id=a.id)) then
      raise exception 'Confirmed account check-in could not be verified.' using errcode='P0002';
    end if;
  exception when others then
    update public.reported_check_in_approvals set status='cancelled',consuming_transaction=null where id=a.id;
    insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type,details)
      values(a.id,public.current_public_user_id(),'cancelled',jsonb_build_object('reason','checkin_failed'));
    return jsonb_build_object('ok',false,'code','approval_unavailable','message','This check-in could not be completed. Please start again.');
  end;
  for r in update public.customer_visit_identity_reports set status=case when p_via_app then 'app_verified' else 'name_verified' end,
    name_verified_at=case when p_via_app then name_verified_at else now() end,resolved_at=now(),resolved_by_user_id=case when p_via_app then a.recipient_user_id else public.current_public_user_id() end,
    resolution_method=method,resolution_note=null,review_reason=null
    where salon_id=a.salon_id and normalized_phone=a.normalized_phone and reporter_user_id=a.recipient_user_id
      and status in ('pending_name_check','needs_review') and challenge_generation<=a.challenge_generation returning * loop
    insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation,details)
      values(r.id,case when p_via_app then a.recipient_user_id else public.current_public_user_id() end,case when p_via_app then 'app_verified' else 'name_verified' end,a.challenge_generation,
        jsonb_build_object('method',method,'attemptId',a.id,'visitId',visit));
  end loop;
  update public.customer_identity_name_challenges set status=case when p_via_app then 'retired' else 'name_verified' end,
    name_verified_at=case when p_via_app then name_verified_at else now() end,
    retirement_reason=case when p_via_app then 'terminal_app_confirmation' else null end
    where salon_id=a.salon_id and normalized_phone=a.normalized_phone and reporter_user_id=a.recipient_user_id and generation=a.challenge_generation and status='pending_name_check';
  update public.reported_check_in_approvals set status='completed',result=canonical_result,completed_at=now(),consuming_transaction=null where id=a.id returning * into a;
  insert into public.reported_check_in_approval_events(attempt_id,actor_user_id,event_type,details)
    values(a.id,case when p_via_app then a.recipient_user_id else public.current_public_user_id() end,'completed',jsonb_build_object('method',method,'visitId',visit));
  with cancelled as (update public.reported_check_in_approvals set status='cancelled' where salon_id=a.salon_id and normalized_phone=a.normalized_phone
    and challenge_generation<=a.challenge_generation and status in ('pending','approved') returning id)
    insert into public.reported_check_in_approval_events(attempt_id,event_type) select id,'cancelled' from cancelled;
  return a.result;
end $$;

create function public.complete_reported_check_in_approval(p_token text,p_attempt uuid,p_phone text)
returns jsonb language sql security definer set search_path=pg_catalog,public as $$
  select public.complete_reported_check_in_attempt(p_token,p_attempt,p_phone,null,true)
$$;
create function public.complete_reported_check_in_name(p_token text,p_attempt uuid,p_phone text,p_name text)
returns jsonb language sql security definer set search_path=pg_catalog,public as $$
  select public.complete_reported_check_in_attempt(p_token,p_attempt,p_phone,p_name,false)
$$;

revoke all on function public.complete_reported_check_in_attempt(text,uuid,text,text,boolean),public.reported_check_in_draft_is_idle(public.pos_live_drafts),public.reported_check_in_approval_replay_matches(public.reported_check_in_approvals),public.reported_check_in_approval_matches(public.reported_check_in_approvals),public.reported_check_in_approval_view(public.reported_check_in_approvals,boolean),public.refresh_reported_check_in_approval(uuid),public.lock_reported_check_in_attempt(uuid),public.fence_reported_check_in_approval(text,text,text,uuid,boolean),public.check_reported_pos_phone_name_before_approval(uuid,text,text),public.finish_reported_pos_phone_name_before_approval(uuid,text,text) from public,anon,authenticated;
revoke all on function public.check_reported_pos_phone_name(uuid,text,text),public.finish_reported_pos_phone_name(uuid,text,text) from public,anon,authenticated;
revoke all on function public.reported_check_in_approval_is_current(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reported_check_in_approval_is_current(uuid,uuid) to service_role;
revoke all on function public.begin_reported_check_in_approval(text,text,uuid),public.read_reported_check_in_approval(text,uuid),public.cancel_reported_check_in_approval(text,uuid),public.complete_reported_check_in_approval(text,uuid,text),public.complete_reported_check_in_name(text,uuid,text,text) from public;
grant execute on function public.begin_reported_check_in_approval(text,text,uuid),public.read_reported_check_in_approval(text,uuid),public.cancel_reported_check_in_approval(text,uuid),public.complete_reported_check_in_approval(text,uuid,text),public.complete_reported_check_in_name(text,uuid,text,text) to anon,authenticated;
revoke all on function public.get_my_reported_check_in_approval(uuid),public.respond_reported_check_in_approval(uuid,boolean,uuid) from public,anon;
grant execute on function public.get_my_reported_check_in_approval(uuid),public.respond_reported_check_in_approval(uuid,boolean,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
