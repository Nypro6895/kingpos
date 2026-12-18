begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- The recovery code identifies its original user among all matching identifiers.
-- A shared/legacy phone must not select the oldest profile before checking proof.
-- No successful redemption grants a session or changes credentials/ownership.
create or replace function public.redeem_account_recovery_code(
 p_account_identifier text,p_code_digest text,p_contact_email text,p_contact_phone text,p_details text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 identifier text:=lower(btrim(coalesce(p_account_identifier,'')));
 digest text:=lower(btrim(coalesce(p_code_digest,'')));
 contact text:=lower(btrim(coalesce(p_contact_email,'')));
 details_value text:=left(btrim(coalesce(p_details,'')),2000);
 matching_codes uuid[]; code_id uuid; person_id uuid; request_id uuid;
 compromised boolean:=details_value like '[Account access: compromised]%';
 urgent boolean:=details_value like '[Account access: pending-deletion]%' or compromised or details_value like '[Account access: phone-dispute]%';
begin
 if length(identifier)>320 or digest !~ '^[a-f0-9]{64}$'
  or length(contact)>254 or contact !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
  or coalesce(length(p_contact_phone),0)>40 then
  return jsonb_build_object('submitted',true,'accepted',false);
 end if;
 select array_agg(c.id order by c.id) into matching_codes
 from public.account_recovery_codes c join public.users u on u.id=c.user_id
 where c.code_digest=digest and c.used_at is null and c.revoked_at is null
  and (lower(coalesce(u.email,''))=identifier
   or (position('@' in identifier)=0 and public.normalize_customer_claim_phone(identifier) is not null
    and public.normalize_customer_claim_phone(u.phone)=public.normalize_customer_claim_phone(identifier)));
 -- Ambiguous duplicated proofs fail closed; never choose a user by creation order.
 if coalesce(cardinality(matching_codes),0)<>1 then
  return jsonb_build_object('submitted',true,'accepted',false);
 end if;
 code_id:=matching_codes[1];
 select c.user_id into person_id from public.account_recovery_codes c
 where c.id=code_id and c.code_digest=digest and c.used_at is null and c.revoked_at is null for update;
 if person_id is null then return jsonb_build_object('submitted',true,'accepted',false); end if;
 update public.account_recovery_codes set used_at=now() where id=code_id;
 insert into public.account_recovery_requests(user_id,request_type,status,priority,risk_level,contact_email,contact_phone,details)
 values(person_id,case when compromised then 'account_compromised' else 'lost_access' end,'reviewing',
  case when urgent then 'urgent' else 'high' end,case when urgent then 'high' else 'medium' end,
  contact,nullif(btrim(coalesce(p_contact_phone,'')),''),nullif(details_value,'')) returning id into request_id;
 insert into public.account_recovery_request_events(request_id,actor_user_id,event_type,from_status,to_status,note,metadata)
 values(request_id,null,'created',null,'reviewing','Recovery code verified from the public account recovery form.',
  jsonb_build_object('verified_recovery_code',true,'recovery_code_id',code_id));
 insert into public.account_login_activity(user_id,activity_type,metadata)
 values(person_id,'recovery_code_redeemed',jsonb_build_object('request_id',request_id,'recovery_code_id',code_id,'source','public_account_recovery_form'));
 return jsonb_build_object('submitted',true,'accepted',true,'request_id',request_id);
end; $$;
-- All public attempts must pass the existing recovery abuse preflight in the
-- trusted server action. The code digest / matching user never leaves it.
revoke all on function public.redeem_account_recovery_code(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.redeem_account_recovery_code(text,text,text,text,text) to service_role;

-- An untrusted report is triage information, never proof or a phone-transfer
-- veto. Preserve guest support limits/idempotency and its private conversation.
create function public.submit_account_access_support(
 p_request_id uuid,p_name text,p_email text,p_message text,p_network_hash text,p_issue text
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb; report_id uuid;
begin
 if p_issue not in ('lost-phone','lost-mfa','lost-email','forgot-account','lost-all','compromised','phone-dispute','pending-deletion','restricted','business-authority')
  or p_issue is null or p_message is null or length(p_message)>4800 then raise exception 'Check the account access request.'; end if;
 result:=public.submit_support_contact(p_request_id,p_name,p_email,'[Account access: '||p_issue||']'||E'\n'||p_message,p_network_hash);
 select platform_report_id into report_id from public.support_inbox_threads where id=p_request_id;
 update public.platform_reports set
  category=case when p_issue='compromised' then 'account_takeover' else 'lost_access' end,
  priority=case when p_issue in ('compromised','phone-dispute','pending-deletion') then 'urgent' else priority end,
  support_context=support_context||jsonb_build_object('access_issue',p_issue,'recovery_contact',lower(btrim(p_email)),
   'identity_verified',false,'contact_verified',false,'reported_only',true),updated_at=now()
 where id=report_id and source='guest_support' and subject_user_id is null
  and not (support_context ? 'access_issue')
  and status in ('new','under_review','action_required');
 return result;
end; $$;
revoke all on function public.submit_account_access_support(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.submit_account_access_support(uuid,text,text,text,text,text) to service_role;

-- Existing independent identity/contact proof, permission checks, MFA assurance,
-- session revocation, ownership and deletion finalization guards stay in force.
notify pgrst,'reload schema';
commit;
