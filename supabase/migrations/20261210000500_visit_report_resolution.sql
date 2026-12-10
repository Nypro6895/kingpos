begin;

-- Extend the saved report; never reinterpret or reverse its underlying record.
alter table public.customer_visit_identity_reports
  add column resolution_method text,
  add column resolution_note text,
  add column resolved_at timestamptz,
  add column resolved_by_user_id uuid references public.users(id) on delete set null,
  add column review_reason text;
alter table public.customer_visit_identity_reports drop constraint customer_visit_identity_reports_status_check;
alter table public.customer_visit_identity_reports add constraint customer_visit_identity_reports_status_check
  check(status in ('pending_name_check','name_verified','needs_review','app_verified','reviewed','wrong_number'));
alter table public.customer_visit_identity_reports add constraint visit_identity_resolution_note_length check(length(resolution_note)<=500);
alter table public.customer_identity_name_challenges add column retirement_reason text;
alter table public.customer_identity_name_challenges drop constraint customer_identity_name_challenges_status_check;
alter table public.customer_identity_name_challenges add constraint customer_identity_name_challenges_status_check check(status in ('pending_name_check','name_verified','retired'));
alter table public.customer_visit_identity_report_events add column details jsonb not null default '{}'::jsonb;
alter table public.customer_visit_identity_report_events drop constraint customer_visit_identity_report_events_event_type_check;
alter table public.customer_visit_identity_report_events add constraint customer_visit_identity_report_events_event_type_check
  check(event_type in ('reported','report_repeated','name_verified','proof_retired','app_verified','owner_reviewed','owner_wrong_number'));

create function public.visit_identity_phone_proof_reason(p_user uuid,p_phone text,p_require_name boolean default true)
returns text language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare account_name text;
begin
  select u.display_name into account_name from public.users u where u.id=p_user and u.status='active'
    and public.normalize_customer_claim_phone(u.phone)=p_phone
    and exists(select 1 from public.customer_verified_phones v where v.user_id=u.id and v.normalized_phone=p_phone);
  if not found then return 'phone_unavailable'; end if;
  if p_require_name and public.customer_name_key(account_name)='' then return 'name_missing'; end if;
  return null;
end $$;

create function public.retire_stale_visit_identity_challenges(p_salon uuid,p_user uuid default null,p_phone text default null)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare candidate record; challenge public.customer_identity_name_challenges; r public.customer_visit_identity_reports; reason text;
begin
  for candidate in select salon_id,normalized_phone from public.customer_identity_name_challenges
    where salon_id=p_salon and status='pending_name_check' and (p_user is null or reporter_user_id=p_user)
      and (p_phone is null or normalized_phone=p_phone) order by normalized_phone loop
    perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||candidate.salon_id::text||':'||candidate.normalized_phone,0));
    select * into challenge from public.customer_identity_name_challenges
      where salon_id=candidate.salon_id and normalized_phone=candidate.normalized_phone and status='pending_name_check' for update;
    if challenge.salon_id is null then continue; end if;
    reason:=public.visit_identity_phone_proof_reason(challenge.reporter_user_id,challenge.normalized_phone,true);
    if reason is null then continue; end if;
    update public.customer_identity_name_challenges set status='retired',retirement_reason=reason
      where salon_id=challenge.salon_id and normalized_phone=challenge.normalized_phone and generation=challenge.generation;
    for r in update public.customer_visit_identity_reports set status='needs_review',review_reason=reason
      where salon_id=challenge.salon_id and normalized_phone=challenge.normalized_phone and reporter_user_id=challenge.reporter_user_id
        and status='pending_name_check' and challenge_generation<=challenge.generation returning * loop
      insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation,details)
        values(r.id,public.current_public_user_id(),'proof_retired',challenge.generation,jsonb_build_object('reason',reason));
    end loop;
  end loop;
end $$;

create or replace function public.visit_identity_report_view(r public.customer_visit_identity_reports)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object('id',r.id,'status',r.status,'reportedAt',r.last_reported_at,'nameVerifiedAt',r.name_verified_at,
    'resolvedAt',r.resolved_at,'resolutionMethod',r.resolution_method,'resolutionNote',r.resolution_note)
$$;

-- Keep the original ownership, request replay, notification and report-again
-- implementation. An absent account name is reviewable, not an impossible gate.
do $report_patch$
declare body text; anchor text;
begin
  body:=pg_get_functiondef('public.report_my_visit_identity(text,uuid,uuid)'::regprocedure);
  anchor:='state:=case when phone is null then ''needs_review'' else ''pending_name_check'' end;';
  if strpos(body,anchor)=0 then raise exception 'Review visit report state before resolution migration'; end if;
  body:=replace(body,anchor,'perform public.retire_stale_visit_identity_challenges(salon,actor,phone);'||chr(10)||
    'state:=case when phone is null or public.visit_identity_phone_proof_reason(actor,phone,true) is not null then ''needs_review'' else ''pending_name_check'' end;');
  anchor:='if phone is not null then'||chr(10)||'    insert into public.customer_identity_name_challenges';
  if strpos(body,anchor)=0 then raise exception 'Review visit report challenge before resolution migration'; end if;
  body:=replace(body,anchor,'if state=''pending_name_check'' then'||chr(10)||'    insert into public.customer_identity_name_challenges');
  anchor:='last_reported_at=now(),name_verified_at=null';
  if strpos(body,anchor)=0 then raise exception 'Review visit report rearm before resolution migration'; end if;
  body:=replace(body,anchor,anchor||',resolved_at=null,resolved_by_user_id=null,resolution_method=null,resolution_note=null,review_reason=null');
  execute body;
end $report_patch$;

create or replace function public.get_my_visit_identity_report(p_kind text,p_record uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); context jsonb; r public.customer_visit_identity_reports;
begin
  context:=public.visit_identity_report_context(p_kind,p_record,actor);
  select * into r from public.customer_visit_identity_reports where reporter_user_id=actor and record_kind=p_kind and record_id=p_record;
  if r.id is not null then perform public.retire_stale_visit_identity_challenges((context->>'salonId')::uuid,actor,r.normalized_phone); end if;
  select * into r from public.customer_visit_identity_reports where reporter_user_id=actor and record_kind=p_kind and record_id=p_record;
  return jsonb_build_object('report',case when r.id is null then null else public.visit_identity_report_view(r) end);
end $$;

-- Normal numbers still use the original resolver; stale proof retires only the
-- pending concern. No expected name, phone or name suggestions are returned.
create or replace function public.check_reported_pos_phone_name(p_salon uuid,p_phone text,p_name text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare phone text:=public.normalize_customer_claim_phone(p_phone); challenge public.customer_identity_name_challenges;
  account_name text; name_key text:=public.customer_name_key(p_name); first_key text;
begin
  if phone is null then return jsonb_build_object('ok',true); end if;
  perform public.retire_stale_visit_identity_challenges(p_salon,null,phone);
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||p_salon::text||':'||phone,0));
  select * into challenge from public.customer_identity_name_challenges where salon_id=p_salon and normalized_phone=phone and status='pending_name_check';
  if challenge.salon_id is null then return jsonb_build_object('ok',true); end if;
  if name_key='' then return jsonb_build_object('ok',false,'code','profile_required','nameCheckRequired',true,'message','Please enter your name to continue.'); end if;
  select u.display_name into account_name from public.users u where u.id=challenge.reporter_user_id;
  first_key:=public.customer_name_key((regexp_split_to_array(btrim(coalesce(account_name,'')),E'\\s+'))[1]);
  if account_name is null or not (name_key=public.customer_name_key(account_name) or (coalesce(first_key,'')<>'' and name_key=first_key)) then
    return jsonb_build_object('ok',false,'code','identity_name_mismatch','message','This name could not be confirmed. Please use another phone number or check in from your signed-in Reylumi app.');
  end if;
  return jsonb_build_object('ok',true,'challengeGeneration',challenge.generation);
end $$;

create or replace function public.finish_reported_pos_phone_name(p_salon uuid,p_phone text,p_name text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare phone text:=public.normalize_customer_claim_phone(p_phone); checked jsonb; challenge public.customer_identity_name_challenges; r public.customer_visit_identity_reports;
begin
  checked:=public.check_reported_pos_phone_name(p_salon,p_phone,p_name);
  if checked->>'ok' is distinct from 'true' or checked->>'challengeGeneration' is null then return; end if;
  update public.customer_identity_name_challenges set status='name_verified',name_verified_at=now(),retirement_reason=null
    where salon_id=p_salon and normalized_phone=phone and status='pending_name_check' and generation=(checked->>'challengeGeneration')::bigint returning * into challenge;
  if challenge.salon_id is null then return; end if;
  for r in update public.customer_visit_identity_reports set status='name_verified',name_verified_at=now(),resolved_at=now(),
    resolution_method='terminal_name',resolved_by_user_id=public.current_public_user_id(),resolution_note=null,review_reason=null
    where salon_id=p_salon and normalized_phone=phone and reporter_user_id=challenge.reporter_user_id
      and status='pending_name_check' and challenge_generation<=challenge.generation returning * loop
    insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation,details)
      values(r.id,public.current_public_user_id(),'name_verified',challenge.generation,jsonb_build_object('method','terminal_name'));
  end loop;
  -- A salon review is an outcome, not proof. Preserve that outcome when the
  -- still-requested name check later succeeds, and audit the proof separately.
  insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation,details)
    select report.id,public.current_public_user_id(),'name_verified',challenge.generation,jsonb_build_object('method','terminal_name','preservedOutcome',report.status)
    from public.customer_visit_identity_reports report where report.salon_id=p_salon and report.normalized_phone=phone
      and report.reporter_user_id=challenge.reporter_user_id and report.status in ('reviewed','wrong_number')
      and report.challenge_generation<=challenge.generation
      and not exists(select 1 from public.customer_visit_identity_report_events event where event.report_id=report.id and event.event_type='name_verified' and event.challenge_generation=challenge.generation);
end $$;

-- A fresh successful authenticated app check-in can confirm the account even
-- when its display name is absent. A login, QR issue or replay of an old request
-- cannot call this helper or satisfy its server-side request/visit evidence.
create function public.finish_authenticated_visit_identity_report(p_visit uuid,p_request uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); salon uuid; phone text; checked_at timestamptz; r public.customer_visit_identity_reports;
begin
  select v.salon_id,public.normalize_customer_claim_phone(u.phone),q.created_at into salon,phone,checked_at
  from public.customer_visits v join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id and c.customer_user_id=actor
  join public.users u on u.id=actor and u.status='active'
  join public.personal_qr_checkins q on q.user_id=actor and q.request_id=p_request and q.visit_id=v.id
  where v.id=p_visit and v.status in ('waiting','in_service','checkout') and public.normalize_customer_claim_phone(c.phone)=public.normalize_customer_claim_phone(u.phone);
  if salon is null or phone is null or public.visit_identity_phone_proof_reason(actor,phone,false) is not null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||salon::text||':'||phone,0));
  for r in update public.customer_visit_identity_reports set status='app_verified',resolved_at=now(),resolved_by_user_id=actor,
    resolution_method='signed_in_checkin',resolution_note=null,review_reason=null
    where salon_id=salon and normalized_phone=phone and reporter_user_id=actor
      and status in ('pending_name_check','needs_review') and last_reported_at<=checked_at returning * loop
    insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation,details)
      values(r.id,actor,'app_verified',r.challenge_generation,jsonb_build_object('method','signed_in_checkin','visitId',p_visit,'checkinRequest',p_request));
  end loop;
  insert into public.customer_visit_identity_report_events(report_id,actor_user_id,event_type,challenge_generation,details)
    select report.id,actor,'app_verified',report.challenge_generation,jsonb_build_object('method','signed_in_checkin','visitId',p_visit,'checkinRequest',p_request,'preservedOutcome',report.status)
    from public.customer_visit_identity_reports report where report.salon_id=salon and report.normalized_phone=phone and report.reporter_user_id=actor
      and report.status in ('reviewed','wrong_number') and report.last_reported_at<=checked_at
      and not exists(select 1 from public.customer_visit_identity_report_events event where event.report_id=report.id and event.event_type='app_verified' and event.details->>'checkinRequest'=p_request::text);
  if not exists(select 1 from public.customer_visit_identity_reports where salon_id=salon and normalized_phone=phone and reporter_user_id=actor and status='pending_name_check') then
    update public.customer_identity_name_challenges set status='retired',retirement_reason='signed_in_checkin'
      where salon_id=salon and normalized_phone=phone and reporter_user_id=actor and status='pending_name_check' and reported_at<=checked_at;
  end if;
end $$;

alter function public.personal_qr_checkin(uuid,uuid[],uuid) rename to personal_qr_checkin_before_visit_report;
revoke all on function public.personal_qr_checkin_before_visit_report(uuid,uuid[],uuid) from public,anon,authenticated;
create function public.personal_qr_checkin(p_entry uuid,p_services uuid[],p_request uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); salon uuid; phone text; visit uuid;
begin
  select d.salon_id,public.normalize_customer_claim_phone(u.phone) into salon,phone from public.service_relay_entries e
    join public.pos_live_drafts d on d.token=e.display_token join public.users u on u.id=actor and u.status='active' where e.id=p_entry;
  -- Keep the same challenge->customer lock order as the terminal/report paths.
  if salon is not null and phone is not null then
    perform public.retire_stale_visit_identity_challenges(salon,actor,phone);
    perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||salon::text||':'||phone,0));
  end if;
  visit:=public.personal_qr_checkin_before_visit_report(p_entry,p_services,p_request);
  if visit is not null then perform public.finish_authenticated_visit_identity_report(visit,p_request); end if;
  return visit;
end $$;
revoke all on function public.personal_qr_checkin(uuid,uuid[],uuid) from public,anon;
grant execute on function public.personal_qr_checkin(uuid,uuid[],uuid) to authenticated;

create function public.resolve_salon_visit_identity_report(p_salon uuid,p_report uuid,p_outcome text,p_note text,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); r public.customer_visit_identity_reports; previous public.customer_visit_identity_report_events;
  snapshot_phone text; clean_note text:=btrim(coalesce(p_note,'')); account uuid;
begin
  if actor is null or not exists(select 1 from public.users where id=actor and status='active')
    or not coalesce(public.user_has_salon_permission(p_salon,array['customers.manage']),false) then raise exception 'Customer management access required.' using errcode='42501'; end if;
  if p_request is null or p_outcome is null or p_outcome not in ('reviewed','wrong_number') or length(clean_note) not between 3 and 500 then raise exception 'Choose an outcome and add a short review note.' using errcode='22023'; end if;
  select * into r from public.customer_visit_identity_reports where id=p_report and salon_id=p_salon;
  if r.id is null then raise exception 'Report unavailable.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('visit-identity-report:'||actor::text||':'||p_request::text,0));
  select * into previous from public.customer_visit_identity_report_events where actor_user_id=actor and request_id=p_request;
  if previous.id is not null then
    if previous.report_id<>r.id or previous.event_type<>'owner_'||p_outcome or previous.details->>'note' is distinct from clean_note then raise exception 'This review request has already been used.' using errcode='22023'; end if;
    return jsonb_build_object('report',public.visit_identity_report_view(r),'idempotent',true);
  end if;
  snapshot_phone:=r.normalized_phone;
  if snapshot_phone is not null then perform pg_advisory_xact_lock(hashtextextended('visit-identity-name:'||p_salon::text||':'||snapshot_phone,0)); end if;
  select * into r from public.customer_visit_identity_reports where id=p_report and salon_id=p_salon for update;
  if r.normalized_phone is distinct from snapshot_phone or r.status not in ('pending_name_check','needs_review') then raise exception 'This report changed. Reload before reviewing it.'; end if;
  update public.customer_visit_identity_reports set status=p_outcome,resolved_at=now(),resolved_by_user_id=actor,
    resolution_method='owner_'||p_outcome,resolution_note=clean_note,review_reason=null where id=r.id returning * into r;
  insert into public.customer_visit_identity_report_events(report_id,actor_user_id,request_id,event_type,challenge_generation,details)
    values(r.id,actor,p_request,'owner_'||p_outcome,r.challenge_generation,jsonb_build_object('note',clean_note));
  -- Reviewing a report never waives a still-valid requested name check. Only
  -- actual name/app proof or retirement of stale proof can clear that challenge.
  select account_id into account from public.locations where id=p_salon;
  insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
    values(account,p_salon,r.reporter_user_id,'customer','visit_experience_reply','Your visit report was reviewed',clean_note,
      '/support?from=/my-bookings&visitReport='||r.id::text,'visit-identity-resolution:'||p_request::text)
    on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
  return jsonb_build_object('report',public.visit_identity_report_view(r),'idempotent',false);
end $$;

-- Owner reads refresh stale proof after checking their existing permission.
do $owner_read$
declare body text; anchor text:='if not exists(select 1 from public.customers where id=p_customer and location_id=p_salon) then';
  auth_anchor text:='if public.current_public_user_id() is null or not coalesce(public.user_has_salon_permission(p_salon,array[''customers.manage'']),false) then';
begin
  body:=pg_get_functiondef('public.get_salon_visit_identity_reports(uuid,uuid)'::regprocedure);
  if strpos(body,anchor)=0 or strpos(body,auth_anchor)=0 then raise exception 'Review owner report read before resolution migration'; end if;
  body:=replace(body,auth_anchor,'if public.current_public_user_id() is null or not exists(select 1 from public.users where id=public.current_public_user_id() and status=''active'') or not coalesce(public.user_has_salon_permission(p_salon,array[''customers.manage'']),false) then');
  body:=replace(body,anchor,'perform public.retire_stale_visit_identity_challenges(p_salon,null);'||chr(10)||anchor);
  body:=regexp_replace(body,'\mSTABLE\M','VOLATILE');
  execute body;
end $owner_read$;

create function public.get_visit_identity_report_support_context(p_report uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); r public.customer_visit_identity_reports; name text; path text;
begin
  select * into r from public.customer_visit_identity_reports where id=p_report;
  if actor is null or r.id is null or not exists(select 1 from public.users where id=actor and status='active')
    or not (r.reporter_user_id=actor or coalesce(public.user_has_salon_permission(r.salon_id,array['customers.manage']),false)) then
    raise exception 'This visit report is unavailable.' using errcode='42501';
  end if;
  perform public.retire_stale_visit_identity_challenges(r.salon_id,r.reporter_user_id,r.normalized_phone);
  select * into r from public.customer_visit_identity_reports where id=p_report;
  select l.name into name from public.locations l where l.id=r.salon_id;
  path:=case when r.reporter_user_id<>actor then '/customers/'||r.customer_id::text
    when r.record_kind='purchase' then '/activity/receipts/'||r.record_id::text
    when r.record_kind='booking' then '/my-bookings?details='||r.record_id::text else '/activity' end;
  return jsonb_build_object('visit_identity_report_id',r.id,'visit_identity_status',r.status,'visit_identity_record_kind',r.record_kind,
    'visit_identity_record_id',r.record_id,'salon_id',r.salon_id,'salon_name',name,'path',path);
end $$;

alter function public.submit_user_support_case(uuid,text,text,text,jsonb) rename to submit_user_support_case_before_visit_context;
revoke all on function public.submit_user_support_case_before_visit_context(uuid,text,text,text,jsonb) from public,anon,authenticated;
create function public.submit_user_support_case(p_request_id uuid,p_category text,p_summary text,p_message text,p_context jsonb default '{}')
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare report text:=p_context->>'visit_identity_report_id'; context jsonb;
begin
  if p_context is null or jsonb_typeof(p_context)<>'object' then raise exception 'Please check your request.'; end if;
  context:=p_context-array['visit_identity_report_id','visit_identity_status','visit_identity_record_kind','visit_identity_record_id'];
  if report is not null then
    if report !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'This visit report is unavailable.' using errcode='42501'; end if;
    context:=context||public.get_visit_identity_report_support_context(report::uuid);
  end if;
  return public.submit_user_support_case_before_visit_context(p_request_id,p_category,p_summary,p_message,context);
end $$;
revoke all on function public.submit_user_support_case(uuid,text,text,text,jsonb) from public,anon;
grant execute on function public.submit_user_support_case(uuid,text,text,text,jsonb) to authenticated;

revoke all on function public.visit_identity_phone_proof_reason(uuid,text,boolean),public.retire_stale_visit_identity_challenges(uuid,uuid,text),public.finish_authenticated_visit_identity_report(uuid,uuid) from public,anon,authenticated;
revoke all on function public.resolve_salon_visit_identity_report(uuid,uuid,text,text,uuid),public.get_visit_identity_report_support_context(uuid) from public,anon;
grant execute on function public.resolve_salon_visit_identity_report(uuid,uuid,text,text,uuid),public.get_visit_identity_report_support_context(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
