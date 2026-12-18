-- Personal phone ownership. No historical backfill, reassignment of customers or Auth writes.
begin;
create table reylumi_security.phone_proofs (
  id uuid primary key, actor uuid not null references auth.users on delete cascade,
  sid uuid not null, purpose text not null check(purpose in ('change','request','release','lost','dispute','cancel','bind')),
  target text, previous text, email_hash bytea not null, digest text, failures int not null default 0,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '10 minutes',
  verified_at timestamptz, armed_until timestamptz, consumed_at timestamptz, request_id uuid, expected_holder uuid
);
create index phone_proof_actor on reylumi_security.phone_proofs(actor,created_at);
create index phone_proof_number on reylumi_security.phone_proofs(target,created_at);
create table reylumi_security.phone_requests (
  id uuid primary key default gen_random_uuid(), target text not null, owner_id uuid, requester uuid,
  state text not null check(state in ('review','released','completed','cancelled','disputed','lost','expired')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '7 days'
);
create index phone_requests_target on reylumi_security.phone_requests(target,state);
create unique index phone_request_open on reylumi_security.phone_requests(target)
  where state in ('review','released','lost','disputed');
-- Keep retired evidence out of active indexes. Never copy OTPs or session secrets.
create table reylumi_security.phone_retirements (
  id uuid primary key default gen_random_uuid(), actor uuid, target text not null,
  source text not null, original_at timestamptz, retired_at timestamptz not null default now()
);
create index phone_retired_target on reylumi_security.phone_retirements(target);
create table reylumi_security.phone_notices (
  id uuid primary key default gen_random_uuid(), actor uuid not null references auth.users on delete cascade,
  subject text not null, email_hash bytea, attempts int not null default 0, due_at timestamptz default now(),
  created_at timestamptz not null default now(), sent_at timestamptz
);
alter table reylumi_security.phone_proofs enable row level security;
alter table reylumi_security.phone_requests enable row level security;
alter table reylumi_security.phone_retirements enable row level security;
alter table reylumi_security.phone_notices enable row level security;
revoke all on reylumi_security.phone_proofs, reylumi_security.phone_requests,
  reylumi_security.phone_retirements, reylumi_security.phone_notices from public,anon,authenticated,service_role;

create function reylumi_security.phone_notice(actor_id uuid, event_title text) returns void
language plpgsql security definer set search_path='' as $$
declare recipient uuid; event_id uuid:=gen_random_uuid();
begin
 select id into recipient from public.users where auth_user_id=actor_id and status='active';
 if recipient is null then return; end if;
 insert into reylumi_security.phone_notices(id,actor,subject,email_hash)
 select event_id,id,event_title,sha256(convert_to(lower(email),'UTF8')) from auth.users
 where id=actor_id and email_confirmed_at is not null and email is not null;
 insert into public.app_notifications(recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 values(recipient,'customer','security_account_changed',event_title,
 'Review your phone in Settings. If you did not request this, secure your account and contact support.',
 '/settings?section=login-security','phone-security:'||event_id::text);
end $$;
revoke all on function reylumi_security.phone_notice(uuid,text) from public,anon,authenticated,service_role;

create function public.take_phone_security_notices(p_sent uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_sent is not null then
   update reylumi_security.phone_notices set sent_at=now(),due_at=null where id=p_sent and sent_at is null;
   return '[]';
 end if;
 delete from reylumi_security.phone_proofs where created_at<now()-interval '2 days';
 delete from reylumi_security.phone_notices where created_at<now()-interval '30 days';
 with batch as (
   select n.id,a.email from reylumi_security.phone_notices n join auth.users a on a.id=n.actor
   where n.sent_at is null and n.due_at<=now() and n.attempts<8 and a.email_confirmed_at is not null
     and n.email_hash=sha256(convert_to(lower(a.email),'UTF8')) and a.deleted_at is null
   order by n.due_at limit 5 for update of n skip locked
 ), leased as (
   update reylumi_security.phone_notices n set attempts=n.attempts+1,
    due_at=now()+interval '2 minutes'*power(2,n.attempts)
   from batch b where n.id=b.id returning n.id,n.subject,b.email
 ) select coalesce(jsonb_agg(to_jsonb(leased)),'[]'::jsonb) into result from leased;
 return result;
end $$;
revoke all on function public.take_phone_security_notices(uuid) from public,anon,authenticated;
grant execute on function public.take_phone_security_notices(uuid) to service_role;

-- Use the same evidence for signup, signed-in checks, publication and the final Auth transaction.
-- Unconfirmed signup hints and stale reservation rows have no authority.
create or replace function public.account_phone_available(p_phone text,p_except_auth uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
 with k as (select public.normalize_customer_claim_phone(p_phone) as phone)
 select phone is not null and not exists (
   select 1 from auth.users a where a.id is distinct from p_except_auth
    and public.normalize_customer_claim_phone(a.phone)=k.phone and a.phone_confirmed_at is not null
 ) and not exists (
   select 1 from public.customer_verified_phones v join public.users u on u.id=v.user_id
   where v.normalized_phone=k.phone and (u.auth_user_id is null or u.auth_user_id is distinct from p_except_auth)
 ) and not exists (
   select 1 from auth.mfa_factors f where f.status='verified' and f.factor_type='phone'
   and f.user_id is distinct from p_except_auth and public.normalize_customer_claim_phone(f.phone)=k.phone
 ) and not exists (
   select 1 from reylumi_security.phone_requests r where r.target=k.phone and
    (r.state in ('lost','disputed') or (r.state='released' and r.expires_at>now() and r.requester is distinct from p_except_auth)
     or (r.state='review' and r.expires_at>now() and r.owner_id is distinct from p_except_auth))
 ) from k
$$;

create function public.account_phone_contact_safe(p_phone text,p_user_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 with k as (select public.normalize_customer_claim_phone(p_phone) phone,
    (select auth_user_id from public.users where id=p_user_id and status='active') actor)
 select phone is not null and public.account_phone_available(phone,actor)
 and not exists(select 1 from reylumi_security.phone_requests r where r.target=k.phone and
   (r.state in ('lost','disputed') or (r.state in ('review','released') and r.expires_at>now())))
 and (not exists(select 1 from reylumi_security.phone_retirements t where t.target=k.phone and t.source='auth')
   or exists(select 1 from auth.users a where a.id=k.actor and a.phone_confirmed_at is not null
       and public.normalize_customer_claim_phone(a.phone)=k.phone)) from k
$$;
revoke all on function public.account_phone_contact_safe(text,uuid) from public,anon,authenticated;
grant execute on function public.account_phone_contact_safe(text,uuid) to service_role;
-- A signed provider callback can still carry a stale phone MFA destination.
-- Require an unambiguous account match and suppress disputed or lost contacts.
create function public.phone_auth_sms_allowed(p_auth uuid,p_phone text)
returns boolean language sql stable security definer set search_path='' as $$
 select p_auth is not null and public.account_phone_available(p_phone,p_auth)
  and not exists(select 1 from reylumi_security.phone_requests r
   where r.target=public.normalize_customer_claim_phone(p_phone) and r.state='review' and r.expires_at>now())
  and not exists(select 1 from public.users u where u.auth_user_id=p_auth and u.status<>'active')
  and not exists(select 1 from auth.users a where a.id=p_auth and (a.deleted_at is not null or a.banned_until>now()))
$$;
revoke all on function public.phone_auth_sms_allowed(uuid,text) from public,anon,authenticated;
grant execute on function public.phone_auth_sms_allowed(uuid,text) to service_role;

-- Replaced by 20261217210300 before rollout. Refuse releases if the protection is missing.
create function public.quarantine_account_phone_contacts(p_phone text,p_user_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin raise exception 'Phone contact protection is not installed'; end $$;
revoke all on function public.quarantine_account_phone_contacts(text,uuid) from public,anon,authenticated,service_role;

create function reylumi_security.live_phone_session(p_actor uuid,p_sid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.sessions s join auth.users a on a.id=s.user_id
   join public.users u on u.auth_user_id=a.id where a.id=p_actor and s.id=p_sid and u.status='active'
   and a.email_confirmed_at is not null and nullif(a.email,'') is not null and a.deleted_at is null
   and (a.banned_until is null or a.banned_until<=now()) and (s.not_after is null or s.not_after>now())
   and not exists(select 1 from reylumi_security.denied_legacy_sessions d where d.auth_session_id=s.id)
   and not exists(select 1 from public.account_login_sessions l where l.auth_session_id=s.id and l.revoked_at is not null)
   and (s.aal='aal2' or not exists(select 1 from auth.mfa_factors f where f.user_id=a.id and f.status='verified')))
$$;
revoke all on function reylumi_security.live_phone_session(uuid,uuid) from public,anon,authenticated,service_role;

-- Only the server can submit keyed digests. Email codes cannot log in, reset a
-- password, validate a transfer SMS or serve as a provider phone-change OTP.
create function public.phone_access_step(p_actor uuid,p_sid uuid,p_op text,p_purpose text,
 p_phone text default null,p_id uuid default null,p_digest text default null,p_request uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 k text:=public.normalize_customer_claim_phone(p_phone);
 prev text; actor_email bytea; actor_public uuid; owner_auth uuid; req reylumi_security.phone_requests;
 proof reylumi_security.phone_proofs; challenged boolean:=p_purpose='request';
 invalid constant jsonb:='{"error":"expired"}'; manual constant jsonb:='{"error":"review"}';
begin
 perform pg_advisory_xact_lock(hashtextextended('phone-actor:'||p_actor,0));
 if not reylumi_security.live_phone_session(p_actor,p_sid) then return invalid; end if;
 select case when a.phone_confirmed_at is not null then public.normalize_customer_claim_phone(a.phone) end,
   sha256(convert_to(lower(a.email),'UTF8')),u.id into prev,actor_email,actor_public
 from auth.users a join public.users u on u.auth_user_id=a.id where a.id=p_actor;
 if p_op='list' then
  return jsonb_build_object('phone',prev,
   'canReportLost',prev is not null and not exists(select 1 from reylumi_security.phone_requests h
     where h.target=prev and h.state in ('lost','disputed')),
   'requests',coalesce((select jsonb_agg(jsonb_build_object(
   'id',r.id,'suffix',right(r.target,4),'state',r.state,'incoming',r.owner_id=p_actor) order by r.updated_at desc)
   from reylumi_security.phone_requests r where p_actor in (r.requester,r.owner_id)
    and (r.state in ('disputed','lost') or (r.state in ('review','released') and r.expires_at>now()))),'[]'::jsonb));
 end if;
 if p_purpose not in ('change','request','release','lost','dispute','cancel') then return invalid; end if;
 if p_request is not null then
   select target into k from reylumi_security.phone_requests where id=p_request and p_actor in (owner_id,requester);
   if k is null or p_purpose not in ('release','dispute','cancel') then return invalid; end if;
 elsif p_purpose in ('release','dispute','cancel') then return invalid;
 elsif p_purpose='lost' then
   if k is distinct from prev or prev is null then return invalid; end if;
   k:=prev;
 elsif k is null and (p_purpose<>'change' or nullif(p_phone,'') is not null) then return invalid;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('account-phone:'||coalesce(k,prev,''),0));
 update reylumi_security.phone_requests set state='expired',updated_at=now()
 where target=k and state in ('review','released') and expires_at<=now();
 select * into req from reylumi_security.phone_requests where target=k and state in ('review','released','lost','disputed') for update;
 if p_request is not null and (req.id is distinct from p_request or
    (p_purpose='cancel' and req.requester is distinct from p_actor) or
    (p_purpose<>'cancel' and req.owner_id is distinct from p_actor) or
    (p_purpose='release' and (req.state<>'review' or k is distinct from prev)) or
    req.state not in ('review','released')) then return invalid; end if;
 if p_purpose='lost' and (prev is null or req.state in ('lost','disputed')) then return manual; end if;
 if p_purpose='request' then
   if req.id is not null or exists(select 1 from reylumi_security.phone_requests
    where target=k and ((state='completed' and updated_at>now()-interval '30 days') or
      (state='cancelled' and updated_at>now()-interval '1 day'))) then return manual; end if;
   select a.id into owner_auth from auth.users a join public.users u on u.auth_user_id=a.id
    where public.normalize_customer_claim_phone(a.phone)=k and a.phone_confirmed_at is not null
     and a.id<>p_actor and u.status='active' and a.deleted_at is null and a.email_confirmed_at is not null
     and (a.banned_until is null or a.banned_until<=now());
   if owner_auth is null or not public.account_phone_available(k,owner_auth) then return manual; end if;
 end if;
 if p_purpose='release' or (p_purpose='change' and prev is distinct from k and prev is not null) then
   if exists(select 1 from auth.mfa_factors f where f.user_id=p_actor and f.status='verified'
    and f.factor_type='phone' and public.normalize_customer_claim_phone(f.phone)=prev)
   then return '{"error":"mfa"}'; end if;
   if (p_purpose='release' or k is null) and not exists(select 1 from auth.identities i
     where i.user_id=p_actor and i.provider<>'phone') then return manual; end if;
 end if;
 if p_op in ('check','arm','throttle') or challenged then
  select * into proof from reylumi_security.phone_proofs where actor=p_actor and sid=p_sid
   and purpose='change' and target is not distinct from k and previous is not distinct from prev
   and email_hash=actor_email and verified_at is not null and consumed_at is null and expires_at>now() for update;
  if proof.id is null then return invalid; end if;
  if req.state='released' and (proof.verified_at<req.updated_at or req.requester is distinct from p_actor) then return invalid; end if;
  if p_op='check' then return '{"ok":true}'; end if;
  if p_op='arm' then
   if p_purpose<>'change' or (k is not null and not public.account_phone_available(k,p_actor)) then return manual; end if;
   if k is not null and not exists(select 1 from reylumi_security.phone_proofs where actor=p_actor
    and sid=p_sid and purpose='bind' and target=k and created_at>=proof.verified_at and expires_at>now())
   then return invalid; end if;
   update reylumi_security.phone_proofs set armed_until=now()+interval '45 seconds' where id=proof.id;
   return '{"ok":true}';
  end if;
 end if;
 if p_op in ('issue','throttle') then
  if p_op='throttle' then
    if p_purpose<>'change' or k is null or not public.account_phone_available(k,p_actor) then return manual; end if;
    p_purpose:='bind';
  elsif p_id is null or coalesce(p_digest,'') !~ '^[a-f0-9]{64}$' then return invalid; end if;
  if exists(select 1 from reylumi_security.phone_proofs where actor=p_actor and purpose=p_purpose
    and created_at>now()-interval '60 seconds')
   or (select count(*) from reylumi_security.phone_proofs where actor=p_actor and created_at>now()-interval '15 minutes'
      and (purpose in ('request','bind'))=(p_purpose in ('request','bind')))>=5
   or (p_purpose in ('request','bind') and (select count(*) from reylumi_security.phone_proofs
     where target=k and purpose in ('request','bind') and created_at>now()-interval '15 minutes')>=3)
   then return '{"error":"throttled"}'; end if;
  update reylumi_security.phone_proofs set consumed_at=now(),digest=null where actor=p_actor and consumed_at is null
    and (purpose=p_purpose or (p_purpose='change' and purpose in ('request','bind')));
  insert into reylumi_security.phone_proofs(id,actor,sid,purpose,target,previous,email_hash,digest,request_id,expected_holder)
   values(coalesce(p_id,gen_random_uuid()),p_actor,p_sid,p_purpose,k,prev,actor_email,p_digest,p_request,owner_auth);
  return '{"ok":true}';
 end if;
 if p_op<>'verify' or p_id is null then return invalid; end if;
 select * into proof from reylumi_security.phone_proofs where id=p_id and actor=p_actor and sid=p_sid
   and purpose=p_purpose and target is not distinct from k and previous is not distinct from prev and email_hash=actor_email
   and request_id is not distinct from p_request and consumed_at is null and verified_at is null and expires_at>now() for update;
 if proof.id is null or proof.failures>=5 or proof.expected_holder is distinct from owner_auth then return invalid; end if;
 if proof.digest is null or proof.digest is distinct from p_digest then
  update reylumi_security.phone_proofs set failures=failures+1,
   digest=case when failures>=4 then null else digest end where id=p_id;
  return '{"error":"code"}';
 end if;
 update reylumi_security.phone_proofs set digest=null,verified_at=now(),
   consumed_at=case when p_purpose not in ('change','release') then now() end where id=p_id;
 if p_purpose='request' then
   insert into reylumi_security.phone_requests(target,owner_id,requester,state)
    values(k,owner_auth,p_actor,'review');
   update reylumi_security.phone_proofs set consumed_at=now() where actor=p_actor and purpose='change' and consumed_at is null;
   perform reylumi_security.phone_notice(owner_auth,'A phone release was requested');
 elsif p_purpose='release' then
   update reylumi_security.phone_proofs set armed_until=now()+interval '45 seconds' where id=p_id;
 elsif p_purpose in ('lost','dispute') then
   if req.id is not null then
    update reylumi_security.phone_requests set state='disputed',updated_at=now() where id=req.id;
    perform reylumi_security.phone_notice(req.requester,'Phone request paused for review');
   else
    insert into reylumi_security.phone_requests(target,owner_id,state) values(k,p_actor,'lost');
   end if;
   perform public.quarantine_account_phone_contacts(k,actor_public);
   perform reylumi_security.phone_notice(p_actor,'Phone contact paused for review');
 elsif p_purpose='cancel' then
   update reylumi_security.phone_requests set state='cancelled',updated_at=now() where id=req.id;
   perform reylumi_security.phone_notice(req.owner_id,'Phone request withdrawn');
 end if;
 return '{"ok":true}';
end $$;
revoke all on function public.phone_access_step(uuid,uuid,text,text,text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.phone_access_step(uuid,uuid,text,text,text,uuid,text,uuid) to service_role;

-- An Auth change and the associated contact, capability protection and holder
-- index form one transaction. Failure anywhere rolls back the Auth mutation.
create or replace function public.reserve_account_signup_phone() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 k text; prev text; actor_public uuid; actor_status text; lock_key text;
 proof reylumi_security.phone_proofs; req reylumi_security.phone_requests;
begin
 if new.phone_confirmed_at is not null then k:=public.normalize_customer_claim_phone(new.phone); end if;
 if tg_op='UPDATE' and old.phone_confirmed_at is not null then prev:=public.normalize_customer_claim_phone(old.phone); end if;
 if k is not distinct from prev then return new; end if;
 for lock_key in select distinct x from unnest(array[k,prev]) x where x is not null order by x loop
   perform pg_advisory_xact_lock(hashtextextended('account-phone:'||lock_key,0));
 end loop;
 select id,status into actor_public,actor_status from public.users where auth_user_id=new.id for update;
 if k is not null and not public.account_phone_available(k,new.id) then
   raise exception 'Phone verification requires review' using errcode='23505';
 end if;
 if tg_op='UPDATE' and (k is not null or coalesce(actor_status,'active') not in ('deleted','anonymized','pending_deletion')) then
   select * into proof from reylumi_security.phone_proofs p where p.actor=new.id
     and p.previous is not distinct from prev and p.consumed_at is null and p.verified_at is not null
     and p.email_hash=sha256(convert_to(lower(new.email),'UTF8')) and p.expires_at>now() and p.armed_until>now()
     and ((p.purpose='change' and p.target is not distinct from k)
       or (p.purpose='release' and k is null and p.target=prev))
     and reylumi_security.live_phone_session(new.id,p.sid) order by p.verified_at desc limit 1 for update;
   if proof.id is null or actor_status is distinct from 'active' or exists(
     select 1 from auth.mfa_factors f where f.user_id=new.id and f.factor_type='phone'
       and f.status='verified' and public.normalize_customer_claim_phone(f.phone)=prev)
     or (k is null and not exists(select 1 from auth.identities i where i.user_id=new.id and i.provider<>'phone'))
   then raise exception 'Phone verification required' using errcode='42501'; end if;
   if k is not null and exists(select 1 from reylumi_security.phone_requests r where r.target=k
    and r.state='released' and r.expires_at>now() and (r.updated_at>proof.verified_at or r.requester is distinct from new.id
      or not exists(select 1 from public.users u join auth.users a on a.id=u.auth_user_id where a.id=r.owner_id
       and u.status='active' and a.deleted_at is null and (a.banned_until is null or a.banned_until<=now())))) then
    raise exception 'Request requires review' using errcode='42501';
   end if;
   if k is not null and (public.normalize_customer_claim_phone(old.phone_change) is distinct from k
      or old.phone_change_sent_at is null or old.phone_change_sent_at<proof.verified_at
      or old.phone_change_sent_at<now()-interval '10 minutes') then
     raise exception 'Fresh phone challenge required' using errcode='42501';
   end if;
   update reylumi_security.phone_proofs set consumed_at=now(),digest=null where actor=new.id and consumed_at is null;
 end if;
 if prev is not null then
   select * into req from reylumi_security.phone_requests where target=prev and state='review' for update;
   if proof.purpose='release' then
    if req.id is distinct from proof.request_id or req.owner_id is distinct from new.id or req.expires_at<=now()
      or not exists(select 1 from public.users u join auth.users a on a.id=u.auth_user_id
       where a.id=req.requester and u.status='active' and a.email_confirmed_at is not null and a.deleted_at is null
        and (a.banned_until is null or a.banned_until<=now())) then
      raise exception 'Request requires review' using errcode='42501';
    end if;
    update reylumi_security.phone_requests set state='released',expires_at=now()+interval '24 hours',updated_at=now() where id=req.id;
    perform reylumi_security.phone_notice(req.requester,'Phone ready for fresh verification');
   elsif req.id is not null then
    update reylumi_security.phone_requests set state='cancelled',updated_at=now() where id=req.id;
    perform reylumi_security.phone_notice(req.requester,'Phone request closed');
   end if;
   insert into reylumi_security.phone_retirements(actor,target,source,original_at) values(new.id,prev,'auth',old.phone_confirmed_at);
   perform public.quarantine_account_phone_contacts(prev,actor_public);
 end if;
 with retired as (
  delete from public.account_signup_phones s where s.auth_user_id=new.id or s.normalized_phone=k returning *
 ) insert into reylumi_security.phone_retirements(actor,target,source,original_at)
   select auth_user_id,normalized_phone,'reservation',created_at from retired;
 if actor_public is not null then
   with retired as (
     delete from public.customer_verified_phones v where v.user_id=actor_public
       and v.normalized_phone is distinct from k and v.normalized_phone=prev returning *
   ) insert into reylumi_security.phone_retirements(actor,target,source,original_at)
     select new.id,normalized_phone,verification_method,verified_at from retired;
 end if;
 if k is not null then
   insert into public.account_signup_phones(normalized_phone,auth_user_id) values(k,new.id);
   update reylumi_security.phone_requests set state='completed',updated_at=now()
     where target=k and requester=new.id and state='released' and expires_at>now();
   if actor_public is not null then
     insert into public.customer_verified_phones(user_id,normalized_phone,verification_method,verified_at)
     values(actor_public,k,'auth_phone',new.phone_confirmed_at)
     on conflict(normalized_phone) do update set verification_method='auth_phone',verified_at=excluded.verified_at
       where customer_verified_phones.user_id=excluded.user_id;
     if not found then raise exception 'Phone requires review'; end if;
   end if;
 end if;
 if actor_public is not null and actor_status='active' then
   update public.users set phone=k where id=actor_public and phone is distinct from k;
   perform reylumi_security.phone_notice(new.id,case when k is null then 'Account phone removed'
     when prev is null then 'Account phone verified' else 'Account phone replaced' end);
 end if;
 return new;
end $$;

-- A stale Profile save cannot reattach an old number or remove a verified one.
create function reylumi_security.guard_profile_phone() returns trigger
language plpgsql security definer set search_path='' as $$
declare expected text;
begin
 if new.status<>'active' or new.auth_user_id is null or (tg_op='UPDATE' and new.phone is not distinct from old.phone)
   or (tg_op='INSERT' and new.phone is null) then return new; end if;
 select public.normalize_customer_claim_phone(a.phone) into expected from auth.users a
 where a.id=new.auth_user_id and a.phone_confirmed_at is not null;
 if (new.phone is not null and expected is null) or public.normalize_customer_claim_phone(new.phone) is distinct from expected
   then raise exception 'Verify phone before saving' using errcode='42501'; end if;
 new.phone:=expected;
 return new;
end $$;
revoke all on function reylumi_security.guard_profile_phone() from public,anon,authenticated,service_role;
create trigger protect_verified_profile_phone before insert or update of phone on public.users
 for each row execute function reylumi_security.guard_profile_phone();

-- Preserve the OTP provider contract but never accept a QR/legacy row as a
-- completed phone-change challenge.
create or replace function public.begin_customer_phone_otp_challenge(
  p_phone text,
  p_provider text default 'supabase-auth'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_user_id uuid := public.current_public_user_id();
  challenge_row public.customer_phone_otp_challenges%rowtype;
  cooldown_until timestamptz;
  delivery_mode text := 'initial';
  locked_until_value timestamptz;
  normalized_phone_value text := public.normalize_customer_claim_phone(p_phone);
  resend_cooldown interval := interval '60 seconds';
  resend_limit integer := 3;
begin
  if actor_user_id is null then
    return jsonb_build_object('ok', false, 'code', 'sign_in_required');
  end if;

  if normalized_phone_value is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_phone');
  end if;

  if coalesce(p_provider, '') <> 'supabase-auth' then
    return jsonb_build_object('ok', false, 'code', 'database_error');
  end if;

  if exists (
    select 1
    from public.customer_verified_phones verified
    join public.users owner_user on owner_user.id = verified.user_id
    where verified.user_id = actor_user_id
      and verified.normalized_phone = normalized_phone_value
      and owner_user.status = 'active'
      and exists(select 1 from auth.users a where a.id=owner_user.auth_user_id
       and a.phone_confirmed_at is not null and public.normalize_customer_claim_phone(a.phone)=normalized_phone_value)
  ) then
    return jsonb_build_object(
      'ok', true,
      'status', 'already_verified',
      'normalizedPhone', normalized_phone_value,
      'resendAfterSeconds', 0
    );
  end if;

  perform pg_advisory_xact_lock(hashtextextended('account-phone:'||normalized_phone_value,0));
  select *
  into challenge_row
  from public.customer_phone_otp_challenges challenges
  where challenges.user_id = actor_user_id
    and challenges.normalized_phone = normalized_phone_value
    and challenges.status = 'pending'
  order by challenges.created_at desc
  limit 1
  for update;

  if challenge_row.id is not null then
    if challenge_row.locked_until is not null
      and challenge_row.locked_until > now()
    then
      return jsonb_build_object(
        'ok', false,
        'code', 'too_many_attempts',
        'retryAfterSeconds',
        public.customer_phone_otp_retry_after_seconds(challenge_row.locked_until)
      );
    end if;

    if challenge_row.expires_at <= now() then
      update public.customer_phone_otp_challenges
      set status = 'expired'
      where id = challenge_row.id;

      challenge_row.id := null;
    else
      cooldown_until := challenge_row.last_sent_at + resend_cooldown;

      if cooldown_until > now() then
        return jsonb_build_object(
          'ok', false,
          'code', 'send_throttled',
          'retryAfterSeconds',
          public.customer_phone_otp_retry_after_seconds(cooldown_until)
        );
      end if;

      if challenge_row.sent_count >= resend_limit then
        locked_until_value := now() + interval '15 minutes';

        update public.customer_phone_otp_challenges
        set locked_until = locked_until_value,
            metadata = metadata || jsonb_build_object('locked_reason', 'resend_limit')
        where id = challenge_row.id;

        return jsonb_build_object(
          'ok', false,
          'code', 'too_many_attempts',
          'retryAfterSeconds',
          public.customer_phone_otp_retry_after_seconds(locked_until_value)
        );
      end if;

      update public.customer_phone_otp_challenges
      set sent_count = sent_count + 1,
          last_sent_at = now(),
          expires_at = now() + interval '10 minutes'
      where id = challenge_row.id
      returning * into challenge_row;

      delivery_mode := 'resend';
    end if;
  end if;

  if challenge_row.id is null then
    insert into public.customer_phone_otp_challenges (
      user_id,
      normalized_phone,
      provider,
      status,
      sent_count,
      failed_attempt_count,
      first_sent_at,
      last_sent_at,
      expires_at
    )
    values (
      actor_user_id,
      normalized_phone_value,
      'supabase-auth',
      'pending',
      1,
      0,
      now(),
      now(),
      now() + interval '10 minutes'
    )
    returning * into challenge_row;
  end if;

  return jsonb_build_object(
    'ok', true,
    'status', 'pending',
    'challengeId', challenge_row.id,
    'deliveryMode', delivery_mode,
    'normalizedPhone', normalized_phone_value,
    'expiresAt', challenge_row.expires_at,
    'resendAfterSeconds', 60
  );
end;
$$;

notify pgrst,'reload schema';
commit;
