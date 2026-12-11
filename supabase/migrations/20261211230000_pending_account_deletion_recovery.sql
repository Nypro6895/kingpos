begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Recovery is a separate own-account operation. The general session decision,
-- restrictive application/Storage policies, and their active-only rule stay intact.
create function reylumi_security.require_pending_account_deletion_recovery() returns uuid
language plpgsql security definer set search_path='' as $$
declare aid uuid:=auth.uid(); sid uuid; person public.users%rowtype;
begin
 if auth.role() is distinct from 'authenticated' or aid is null then
  raise exception 'Account deletion recovery is unavailable.' using errcode='42501';
 end if;
 begin sid:=nullif(auth.jwt()->>'session_id','')::uuid;
 exception when invalid_text_representation then
  raise exception 'Account deletion recovery is unavailable.' using errcode='42501';
 end;
 if sid is null then raise exception 'Account deletion recovery is unavailable.' using errcode='42501';end if;
 select * into person from public.users where auth_user_id=aid;
 if person.id is null then raise exception 'Account deletion recovery is unavailable.' using errcode='42501';end if;
 -- Same order as the original request/cancel: advisory account lock, then user.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('account-deletion:'||person.id::text,0));
 -- Finalization holds the user before its status trigger deletes Auth sessions.
 -- Keep that same user -> Auth order rather than creating a recovery deadlock.
 select * into person from public.users where id=person.id and auth_user_id=aid for update;
 perform 1 from auth.sessions s where s.id=sid and s.user_id=aid
  and (nullif(to_jsonb(s)->>'not_after','') is null or (to_jsonb(s)->>'not_after')::timestamptz>clock_timestamp()) for key share;
 if not found or exists(select 1 from reylumi_security.denied_legacy_sessions d where d.auth_session_id=sid)
  or exists(select 1 from public.account_login_sessions s where s.auth_session_id=sid and s.auth_user_id=aid and s.revoked_at is not null) then
  raise exception 'Account deletion recovery is unavailable.' using errcode='42501';
 end if;
 if exists(select 1 from auth.mfa_factors f where f.user_id=aid and f.status='verified')
  and coalesce(auth.jwt()->>'aal','')<>'aal2' then
  raise exception 'Two-factor verification is required.' using errcode='42501';
 end if;
 if person.id is null or person.status is distinct from 'pending_deletion'
  or person.deletion_requested_at is null or person.deletion_scheduled_for is null
  or person.deletion_scheduled_for<=clock_timestamp() or person.deleted_at is not null or person.anonymized_at is not null
  or person.deletion_finalization_started_at is not null or person.deletion_finalized_at is not null
  or coalesce(person.deletion_finalization_attempts,0)<>0 or person.deletion_finalization_failed_at is not null
  or exists(select 1 from public.account_erasure_jobs j where j.user_id=person.id) then
  -- Even an expired lease, failed/queued attempt, or completed job never permits
  -- restoration. Finalization owns the same user row before creating a job.
  raise exception 'Account deletion recovery is unavailable.' using errcode='42501';
 end if;
 return person.id;
end;$$;
revoke all on function reylumi_security.require_pending_account_deletion_recovery() from public,anon,authenticated,service_role;

create function reylumi_security.guard_account_deletion_recovery() returns void
language plpgsql security definer set search_path='' as $$
begin
 if public.reylumi_account_session_state()->>'allowed'='true' then return;end if;
 perform reylumi_security.require_pending_account_deletion_recovery();
end;$$;
revoke all on function reylumi_security.guard_account_deletion_recovery() from public,anon,authenticated,service_role;

-- Preserve the original RPC OIDs, signatures, owners, ACLs and business bodies.
-- Every allowlisted legacy endpoint validates authority before its first read/write.
do $guard_legacy$
declare signature text; expected text; actual text; definition text; needle text;
begin
 for signature,expected in select * from (values
  ('public.get_my_account_deletion_receipt()','3ff30220940749802381638a4935927bfc83e8238cc3484ad899b2537ea5149f'),
  ('public.cancel_account_deletion()','09eddc19ac92cdf0a428db91726a37a81025635fc43ddc4075ef16832f5ee525')
 ) checks(signature,expected) loop
  select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') into actual
   from pg_proc where oid=to_regprocedure(signature) and prosecdef and prorettype in ('uuid'::regtype,'jsonb'::regtype);
  if actual is distinct from expected then raise exception 'Unexpected deletion recovery RPC preimage: %',signature;end if;
  definition:=replace(pg_get_functiondef(to_regprocedure(signature)),chr(13),'');
  needle:=E'begin\n';
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
   raise exception 'Unexpected deletion recovery RPC body: %',signature;
  end if;
  execute replace(definition,needle,needle||E' perform reylumi_security.guard_account_deletion_recovery();\n');
 end loop;
end;$guard_legacy$;

create function public.get_pending_account_deletion_recovery() returns jsonb
language plpgsql security definer set search_path='' as $$
declare person_id uuid; person public.users%rowtype; receipt uuid;
begin
 person_id:=reylumi_security.require_pending_account_deletion_recovery();
 select * into person from public.users where id=person_id;
 receipt:=public.get_my_account_deletion_receipt();
 if receipt is null then raise exception 'Account deletion recovery is unavailable.' using errcode='42501';end if;
 return jsonb_build_object('status','pending_deletion','scheduledFor',person.deletion_scheduled_for,'receiptToken',receipt);
end;$$;
revoke all on function public.get_pending_account_deletion_recovery() from public,anon,authenticated,service_role;
grant execute on function public.get_pending_account_deletion_recovery() to authenticated;

-- The original status trigger intentionally revokes EVERY Auth session. Capture
-- the receipt atomically inside the already-authorized request transaction;
-- never preserve or recreate a revoked session to finish this handoff.
create function public.request_account_deletion_with_receipt(
 p_continue_without_transfer boolean default false,
 p_backup_acknowledged boolean default false,
 p_reason text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare person_id uuid; result jsonb; person public.users%rowtype; receipt uuid;
begin
 if auth.role() is distinct from 'authenticated' or public.reylumi_account_session_state()->>'allowed' is distinct from 'true' then
  raise exception 'An active verified session is required.' using errcode='42501';
 end if;
 select id into person_id from public.users where auth_user_id=auth.uid() and status='active';
 if person_id is null then raise exception 'An active verified session is required.' using errcode='42501';end if;
 result:=public.request_account_deletion(p_continue_without_transfer,p_backup_acknowledged,p_reason);
 select * into person from public.users where id=person_id for update;
 if result->>'ok' is distinct from 'true' or person.status is distinct from 'pending_deletion'
  or person.deletion_requested_at is null or person.deletion_scheduled_for<=clock_timestamp() then
  raise exception 'Account deletion could not be scheduled.';
 end if;
 insert into public.account_deletion_receipts(user_id,requested_at,scheduled_for)
 values(person.id,person.deletion_requested_at,person.deletion_scheduled_for)
 on conflict(user_id,requested_at) do update set scheduled_for=excluded.scheduled_for returning token into receipt;
 return result||jsonb_build_object('receiptToken',receipt);
end;$$;
revoke all on function public.request_account_deletion_with_receipt(boolean,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.request_account_deletion_with_receipt(boolean,boolean,text) to authenticated;

-- Permit routing to exactly these authenticated POST RPCs, not data admission.
-- Each endpoint above owns its private session/MFA/grace check. Never recognize
-- a caller's header, query parameter, JSON field or arbitrary GUC as permission.
do $request_path$
declare definition text; actual text; needle text;
begin
 select encode(sha256(convert_to(replace(prosrc,chr(13),''),'UTF8')),'hex') into actual
  from pg_proc where oid='public.reylumi_request_guard()'::regprocedure and not prosecdef;
 if actual is distinct from 'b62714984085d66fc0969c5d9531e22df17af675dc1449d4cc386f847ee93970' then raise exception 'Unexpected account request guard preimage';end if;
 definition:=replace(pg_get_functiondef('public.reylumi_request_guard()'::regprocedure),chr(13),'');
 needle:='if state->>''allowed''<>''true'' then raise exception ''Session expired. Sign in again.'' using errcode=''PT401''; end if;';
 if position(needle in definition)=0 then raise exception 'Unexpected account request guard structure';end if;
 execute replace(definition,needle,$replacement$if state->>'allowed'<>'true' then
     if current_setting('request.method',true)='POST' and current_setting('request.path',true) in
       ('/rpc/get_pending_account_deletion_recovery','/rpc/get_my_account_deletion_receipt','/rpc/cancel_account_deletion') then
       return;
     end if;
     raise exception 'Session expired. Sign in again.' using errcode='PT401';
    end if;$replacement$);
end;$request_path$;
notify pgrst,'reload schema';
commit;
