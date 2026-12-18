begin;

alter table reylumi_security.phone_requests add column review_needed boolean not null default false,
 add column owner_missing_at timestamptz;
alter table reylumi_security.phone_retirements add column target_hash bytea;
create index phone_retirements_hash on reylumi_security.phone_retirements(target_hash) where source='auth';

-- Retired phone suppression needs equality, not retained plaintext contact data.
create function reylumi_security.hash_phone_retirement() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.target_hash is null and public.normalize_customer_claim_phone(new.target) is not null then
  new.target_hash:=sha256(convert_to(public.normalize_customer_claim_phone(new.target),'UTF8'));
  new.target:='retired:'||new.id::text;
 end if;
 return new;
end $$;
create trigger hash_phone_retirement before insert or update of target on reylumi_security.phone_retirements
 for each row execute function reylumi_security.hash_phone_retirement();
update reylumi_security.phone_retirements set target=target where target_hash is null;

create or replace function reylumi_security.phone_was_retired(p_phone text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from reylumi_security.phone_retirements t where t.source='auth'
  and (t.target_hash=sha256(convert_to(public.normalize_customer_claim_phone(p_phone),'UTF8'))
   or (t.target_hash is null and t.target=public.normalize_customer_claim_phone(p_phone))))
$$;

create table reylumi_security.phone_number_suppressions (
 hold_id uuid primary key references reylumi_security.phone_requests(id),target_hash bytea not null,
 created_at timestamptz not null default now()
);
create index phone_number_suppressions_hash on reylumi_security.phone_number_suppressions(target_hash);
alter table reylumi_security.phone_number_suppressions enable row level security;
revoke all on reylumi_security.phone_number_suppressions from public,anon,authenticated,service_role;
create function reylumi_security.phone_orphan_suppressed(p_phone text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from reylumi_security.phone_number_suppressions s
  where s.target_hash=sha256(convert_to(public.normalize_customer_claim_phone(p_phone),'UTF8')))
$$;

-- Erasure cannot silently release a disputed number. Preserve only a private
-- equality suppression and opaque case ID; remove the raw phone and user links.
create function reylumi_security.orphan_phone_holds(p_auth uuid) returns void
language plpgsql security definer set search_path='' as $$
declare r reylumi_security.phone_requests; contact text; current_phone text;
begin
 select public.normalize_customer_claim_phone(a.phone) into current_phone from auth.users a
  where a.id=p_auth and a.phone_confirmed_at is not null;
 -- Even an owner with no hold can leave future appointments and old links.
 -- Quarantine each relevant number once while its raw contact is still known.
 for contact in select distinct number from (
  select current_phone number
  union select public.normalize_customer_claim_phone(target) from reylumi_security.phone_requests
   where owner_id=p_auth and state in ('review','released','lost','disputed')
 ) contacts where number is not null loop
  perform public.quarantine_account_phone_contacts(contact,null);
 end loop;
 if current_phone is not null and not reylumi_security.phone_was_retired(current_phone) then
  insert into reylumi_security.phone_retirements(actor,target,source) values(p_auth,current_phone,'auth');
 end if;
 for r in select * from reylumi_security.phone_requests where owner_id=p_auth
  and state in ('review','released','lost','disputed') for update loop
  insert into reylumi_security.phone_number_suppressions(hold_id,target_hash)
  values(r.id,sha256(convert_to(public.normalize_customer_claim_phone(r.target),'UTF8'))) on conflict do nothing;
  update reylumi_security.phone_requests set owner_id=null,requester=null,target='orphan:'||r.id::text,
   state='disputed',review_needed=true,owner_missing_at=now(),updated_at=now() where id=r.id;
 end loop;
 -- Deleting only the requester never creates an indefinite dispute or revokes
 -- another living owner's contacts. Existing finite review/release expiry stays.
 update reylumi_security.phone_requests set requester=null,review_needed=true,updated_at=now() where requester=p_auth;
 update reylumi_security.phone_requests set owner_id=null,requester=null,target='archived:'||id::text,updated_at=now() where owner_id=p_auth;
 update reylumi_security.phone_retirements set actor=null where actor=p_auth;
end $$;
create function reylumi_security.orphan_phone_holds_before_erasure() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform reylumi_security.orphan_phone_holds(old.id);
 return old;
end $$;
create trigger orphan_phone_holds_before_erasure before delete on auth.users
 for each row execute function reylumi_security.orphan_phone_holds_before_erasure();
create function reylumi_security.orphan_phone_holds_after_erasure_state() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_schema='auth' then
  if new.deleted_at is not null then perform reylumi_security.orphan_phone_holds(new.id); end if;
 elsif new.status::text in ('deleted','anonymized') and old.auth_user_id is not null then
  perform reylumi_security.orphan_phone_holds(old.auth_user_id);
 end if;
 return new;
end $$;
create trigger orphan_phone_holds_after_soft_erasure after update of deleted_at on auth.users
 for each row execute function reylumi_security.orphan_phone_holds_after_erasure_state();
create trigger orphan_phone_holds_after_profile_erasure after update of status on public.users
 for each row execute function reylumi_security.orphan_phone_holds_after_erasure_state();

-- Preserve the full current predicates; extend only their suppression source.
do $predicates$
declare definition text; anchor text;
begin
 definition:=pg_get_functiondef('public.account_phone_available(text,uuid)'::regprocedure);
 anchor:=' ) from k';
 if strpos(definition,'phone_orphan_suppressed')=0 then
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review installed account phone availability before orphan protection'; end if;
  execute replace(definition,anchor,' ) and not reylumi_security.phone_orphan_suppressed(k.phone) from k');
 end if;
 definition:=pg_get_functiondef('public.account_phone_contact_safe(text,uuid)'::regprocedure);
 anchor:='not exists(select 1 from reylumi_security.phone_retirements t where t.target=k.phone and t.source=''auth'')';
 if strpos(definition,'phone_was_retired')=0 then
  if strpos(definition,anchor)=0 then raise exception 'Review installed phone contact retirement predicate'; end if;
  execute replace(definition,anchor,'not reylumi_security.phone_was_retired(k.phone)');
 end if;
end $predicates$;

create table reylumi_security.phone_review_events (
 id uuid primary key default gen_random_uuid(),request_id uuid not null unique,
 hold_id uuid not null references reylumi_security.phone_requests(id),case_id uuid not null references public.platform_reports(id),
 actor_user_id uuid not null,owner_user_id uuid not null,decision text not null check(decision in ('retain','cancel')),
 evidence_hash bytea not null,created_at timestamptz not null default now()
);
alter table reylumi_security.phone_review_events enable row level security;
revoke all on reylumi_security.phone_review_events from public,anon,authenticated,service_role;

create function reylumi_security.require_phone_review_admin() returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_public_user_id(); sid_text text:=auth.jwt()->>'session_id'; sid uuid;
begin
 perform public.platform_admin_require_permission('admin.recovery.manage');
 perform public.platform_admin_require_permission('admin.users.read_sensitive');
 perform public.platform_admin_require_permission('admin.users.auth.manage');
 perform public.platform_admin_require_permission('admin.reports.update');
 if sid_text is null or sid_text !~ '^[0-9a-fA-F-]{36}$' then raise exception 'A fresh MFA admin session is required.' using errcode='42501'; end if;
 sid:=sid_text::uuid;
 if actor is null or coalesce(auth.jwt()->>'aal','')<>'aal2'
  or not reylumi_security.live_phone_session(auth.uid(),sid)
  or not exists(select 1 from jsonb_array_elements(coalesce(auth.jwt()->'amr','[]'::jsonb)) a
   where a->>'method' in ('totp','mfa/totp','mfa/phone') and coalesce(a->>'timestamp','') ~ '^[0-9]{1,12}$'
    and (a->>'timestamp')::bigint between extract(epoch from now()-interval '10 minutes') and extract(epoch from now()+interval '1 minute')) then
  raise exception 'A fresh MFA admin session is required.' using errcode='42501';
 end if;
 return actor;
end $$;

-- This decision closes only an owner-matched protection after independent case
-- verification. It cannot grant credentials, set a phone, release to a claimant,
-- clear MFA, touch salon history, or restore gift/reward ownership.
create function public.admin_review_phone_hold(p_user_id uuid,p_case_id uuid,p_hold_id uuid,p_expected timestamptz,p_decision text,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; owner_auth uuid; r reylumi_security.phone_requests; c public.platform_reports;
 recovery public.account_recovery_requests; prior reylumi_security.phone_review_events; evidence text;
begin
 actor:=reylumi_security.require_phone_review_admin();
 perform public.platform_admin_normalize_reason(p_reason);
 if p_request_id is null or p_decision is null or p_decision not in ('retain','cancel') or actor=p_user_id then
  raise exception 'Select a different owner and an explicit review decision.' using errcode='22023'; end if;
 select auth_user_id into owner_auth from public.users where id=p_user_id and status='active';
 if owner_auth is null then raise exception 'An active identified original owner is required. Keep the protection for manual review.'; end if;
 select * into r from reylumi_security.phone_requests where id=p_hold_id;
 if r.id is null or r.owner_id is distinct from owner_auth or r.owner_missing_at is not null then
  raise exception 'This phone hold does not belong to the verified account.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('account-phone:'||r.target,0));
 select * into r from reylumi_security.phone_requests where id=p_hold_id for update;
 if r.owner_id is distinct from owner_auth or r.owner_missing_at is not null then raise exception 'This phone hold changed. Refresh before reviewing.'; end if;
 select * into c from public.platform_reports where id=p_case_id and subject_user_id=p_user_id for update;
 select * into recovery from public.account_recovery_requests where admin_case_id=p_case_id and user_id=p_user_id for update;
 evidence:=btrim(coalesce(c.support_context->>'verification_evidence',''));
 if c.id is null or c.category not in ('lost_access','account_takeover')
  or not(c.source='admin_user_security' or c.support_context->>'admin_user_security'='true')
  or c.status not in ('new','under_review','action_required','resolved') or c.support_context->>'identity_verified' is distinct from 'true'
  or length(evidence)<10 or not public.recovery_contact_verified(c.id)
  or recovery.id is null or recovery.status not in ('approved','resolved') then
  raise exception 'An approved original-owner recovery case with independent identity evidence and a verified recovery contact is required.' using errcode='42501';
 end if;
 select * into prior from reylumi_security.phone_review_events where request_id=p_request_id;
 if prior.id is not null then
  if prior.hold_id is distinct from p_hold_id or prior.case_id is distinct from p_case_id or prior.owner_user_id is distinct from p_user_id
   or prior.actor_user_id is distinct from actor or prior.decision is distinct from p_decision then raise exception 'This review request has already been used.'; end if;
  return jsonb_build_object('ok',true,'state',r.state,'idempotent',true);
 end if;
 if r.updated_at is distinct from p_expected or r.state not in ('lost','disputed') then raise exception 'This phone hold changed. Refresh before reviewing.'; end if;
 insert into reylumi_security.phone_review_events(request_id,hold_id,case_id,actor_user_id,owner_user_id,decision,evidence_hash)
 values(p_request_id,r.id,c.id,actor,p_user_id,p_decision,sha256(convert_to(evidence,'UTF8')));
 update reylumi_security.phone_requests set state=case when p_decision='cancel' then 'cancelled' else state end,
  review_needed=p_decision<>'cancel',updated_at=now() where id=r.id returning * into r;
 insert into public.platform_admin_audit_logs(actor_user_id,action,target_type,target_id,reason,metadata)
 values(actor,'phone.protection.reviewed','platform_report',c.id,p_reason,
  jsonb_build_object('hold_id',r.id,'decision',p_decision,'review_request_id',p_request_id,'owner_user_id',p_user_id));
 perform reylumi_security.phone_notice(owner_auth,case when p_decision='cancel' then 'Phone review completed; fresh verification is required' else 'Phone protection remains under review' end);
 return jsonb_build_object('ok',true,'state',r.state,'idempotent',false);
end $$;
revoke all on function public.admin_review_phone_hold(uuid,uuid,uuid,timestamptz,text,text,uuid) from public,anon,service_role;
grant execute on function public.admin_review_phone_hold(uuid,uuid,uuid,timestamptz,text,text,uuid) to authenticated;

alter function public.admin_user_workspace(uuid) rename to admin_user_workspace_before_phone_review;
revoke all on function public.admin_user_workspace_before_phone_review(uuid) from public,anon,authenticated,service_role;
create function public.admin_user_workspace(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; target_auth uuid;
begin
 result:=public.admin_user_workspace_before_phone_review(p_user_id);
 select auth_user_id into target_auth from public.users where id=p_user_id;
 return result||jsonb_build_object('phone_holds',case when public.platform_admin_has_permission('admin.recovery.manage')
  and public.platform_admin_has_permission('admin.users.read_sensitive') and public.platform_admin_has_permission('admin.users.auth.manage') then
  coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'suffix',right(r.target,4),'state',r.state,'updated_at',r.updated_at,'review_needed',r.review_needed))
   from reylumi_security.phone_requests r where r.owner_id=target_auth and r.state in ('lost','disputed') and r.owner_missing_at is null),'[]'::jsonb)
  else '[]'::jsonb end);
end $$;
revoke all on function public.admin_user_workspace(uuid) from public,anon,service_role;
grant execute on function public.admin_user_workspace(uuid) to authenticated;

create function public.admin_phone_orphan_reviews() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.platform_admin_require_permission('admin.recovery.manage');
 perform public.platform_admin_require_permission('admin.users.read_sensitive');
 return coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'since',r.owner_missing_at)) from (
  select id,owner_missing_at from reylumi_security.phone_requests where owner_missing_at is not null and review_needed
  order by owner_missing_at,id limit 100) r),'[]'::jsonb);
end $$;
revoke all on function public.admin_phone_orphan_reviews() from public,anon,service_role;
grant execute on function public.admin_phone_orphan_reviews() to authenticated;
revoke all on function reylumi_security.hash_phone_retirement(),reylumi_security.phone_was_retired(text),
 reylumi_security.phone_orphan_suppressed(text),reylumi_security.orphan_phone_holds_before_erasure(),
 reylumi_security.orphan_phone_holds(uuid),reylumi_security.orphan_phone_holds_after_erasure_state(),
 reylumi_security.require_phone_review_admin() from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
