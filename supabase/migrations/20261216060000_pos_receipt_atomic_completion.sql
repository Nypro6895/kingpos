begin;

-- Observe idempotency only while holding the canonical command's own locks.
-- Return no private request metadata: every result first passes the unchanged
-- canonical command's authorization, payload fingerprint and replay validation.
-- This also works when a canonical command uses an EXCEPTION subtransaction;
-- tuple xmin and top-level transaction IDs are deliberately not consulted.
create function public.submit_pos_completion_receipt(
 p_salon uuid,p_key_id uuid,p_session_signature text,p_receipt jsonb,
 p_work_date date,p_request uuid,p_reward_request uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; request uuid; already_saved boolean:=false; result jsonb;
 shared uuid; d public.pos_portable_shared_drafts;
begin
 if p_key_id is not null then
  salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
  if salon is null or not coalesce(public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then
   raise exception 'Not authorized' using errcode='42501';
  end if;
  -- The exported Portable primitive takes these locks before request/draft
  -- locks. Preserve that order, including against older concurrent clients.
  perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
  perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||salon::text,0));
  shared:=nullif(p_receipt->>'sharedDraftId','')::uuid;
  if shared is not null then
   select * into d from public.pos_portable_shared_drafts where id=shared and salon_id=salon for update;
   already_saved:=coalesce(d.state='completed',false);
  end if;
  request:=nullif(p_receipt->>'requestId','')::uuid;
  if request is not null then
   perform pg_advisory_xact_lock(hashtextextended('ticket-input-request:'||salon::text||request::text,0));
   already_saved:=already_saved or exists(select 1 from public.pos_ticket_input_requests where salon_id=salon and request_id=request);
  end if;
  result:=public.submit_pos_portable_receipt(p_key_id,p_session_signature,p_receipt,p_work_date);
 elsif p_reward_request is not null then
  if not coalesce(public.user_has_salon_permission(p_salon,array['tickets.create','tickets.manage']),false) or not public.salon_is_operational(p_salon) then
   raise exception 'POS access required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('reward-checkout:'||p_salon||':'||p_reward_request,0));
  already_saved:=exists(select 1 from public.reward_settlements where salon_id=p_salon and request_id=p_reward_request);
  result:=public.reward_submit_owner(p_salon,p_reward_request,p_receipt);
 else
  if auth.uid() is null or not public.payroll_live_is_owner(p_salon) then
   raise exception 'Only the Owner can submit this ticket.' using errcode='42501';
  end if;
  if p_request is null then raise exception 'Reload this receipt before submitting.';end if;
  perform pg_advisory_xact_lock(hashtextextended('ticket-input-request:'||p_salon::text||p_request::text,0));
  already_saved:=exists(select 1 from public.pos_ticket_input_requests where salon_id=p_salon and request_id=p_request);
  result:=public.submit_owner_ticket_inputs(p_salon,p_receipt,p_request);
 end if;
 return jsonb_build_object('result',result,'firstSubmitted',not already_saved);
end;$$;
revoke all on function public.submit_pos_completion_receipt(uuid,uuid,text,jsonb,date,uuid,uuid) from public;
grant execute on function public.submit_pos_completion_receipt(uuid,uuid,text,jsonb,date,uuid,uuid) to anon,authenticated,service_role;

-- Keep the original four-argument finalizer for existing clients. This narrow
-- overload adds a revision check under the same draft row lock. It admits only
-- the existing Portable salon authority and a canonical ticket in that salon.
create function public.finalize_pos_portable_live_draft(
 p_key_id uuid,p_session_signature text,p_token text,p_reset_seconds integer,
 p_expected_version integer,p_ticket uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; draft public.pos_live_drafts;
begin
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null then raise exception 'Portable POS authorization required' using errcode='42501';end if;
 if not exists(select 1 from public.pos_tickets t where t.id=p_ticket and t.salon_id=salon) then
  raise exception 'The saved ticket could not be verified.';
 end if;
 select * into draft from public.pos_live_drafts d
  where d.token=btrim(coalesce(p_token,'')) and d.salon_id=salon for update;
 if draft.id is null then return null;end if;
 if p_expected_version is null or draft.version is distinct from p_expected_version then
  raise exception 'This receipt changed on another screen. Review it before submitting.';
 end if;
 return public.finalize_pos_portable_live_draft(p_key_id,p_session_signature,p_token,p_reset_seconds);
end;$$;
revoke all on function public.finalize_pos_portable_live_draft(uuid,text,text,integer,integer,uuid) from public;
grant execute on function public.finalize_pos_portable_live_draft(uuid,text,text,integer,integer,uuid) to anon,authenticated,service_role;

-- Only compose existing canonical primitives. Their permissions, idempotency,
-- day/reset, booking, payment, Reward and shared-draft rules remain unchanged.
create function public.submit_pos_portable_receipt_and_finalize(
 p_key_id uuid,p_session_signature text,p_receipt jsonb,p_work_date date,
 p_expected_version integer,p_reset_seconds integer default 30
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public as $$
declare result jsonb; command jsonb; snapshot jsonb; token text:=nullif(btrim(p_receipt->>'liveDraftToken'),'');
begin
 command:=public.submit_pos_completion_receipt(null,p_key_id,p_session_signature,p_receipt,p_work_date,null,null);
 result:=command->'result';
 if nullif(result->>'ticketId','') is null then raise exception 'The saved ticket could not be verified.';end if;
 -- A validated replay is already durable. Never close a newer cart sharing
 -- the display token, change its revision or extend its completion deadline.
 if token is not null and (command->>'firstSubmitted')::boolean then
  snapshot:=public.finalize_pos_portable_live_draft(p_key_id,p_session_signature,token,p_reset_seconds,p_expected_version,(result->>'ticketId')::uuid);
 end if;
 return result||jsonb_build_object('liveDraft',snapshot);
end;$$;
revoke all on function public.submit_pos_portable_receipt_and_finalize(uuid,text,jsonb,date,integer,integer) from public;
grant execute on function public.submit_pos_portable_receipt_and_finalize(uuid,text,jsonb,date,integer,integer) to anon,authenticated,service_role;

-- The Owner adapter already performs these updates through this authenticated
-- role. An invoker wrapper retains those table/RLS grants and delegates the
-- financial command to the original Owner or Reward primitive.
create function public.submit_owner_ticket_inputs_and_finalize(
 p_salon uuid,p_receipt jsonb,p_request uuid,p_reward_request uuid default null,
 p_session uuid default null,p_expected_version integer default null
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public as $$
declare result jsonb; command jsonb; ticket uuid; draft public.pos_live_drafts;
 v_token text:=nullif(btrim(p_receipt->>'liveDraftToken'),''); snapshot jsonb;
begin
 command:=public.submit_pos_completion_receipt(p_salon,null,null,p_receipt,null,p_request,p_reward_request);
 result:=command->'result';
 ticket:=nullif(result->>'ticketId','')::uuid;
 if ticket is null then raise exception 'The saved ticket could not be verified.';end if;
 if not (command->>'firstSubmitted')::boolean then return result||jsonb_build_object('liveDraft',null);end if;
 if p_session is not null then
  update public.pos_desk_sessions set status='submitted',submitted_ticket_id=ticket,last_activity_at=now()
   where id=p_session and salon_id=p_salon;
 end if;
 if v_token is not null then
  select * into draft from public.pos_live_drafts d where d.token=v_token and d.salon_id=p_salon for update;
  if draft.id is not null then
   if p_expected_version is null or draft.version is distinct from p_expected_version then
    raise exception 'This receipt changed on another screen. Review it before submitting.';
   end if;
   update public.pos_live_drafts set completed_at=now(),customer_handoff_started_at=null,
    reset_at=now()+interval '30 seconds',status='closed',version=version+1
    where id=draft.id and salon_id=p_salon returning * into draft;
   snapshot:=to_jsonb(draft);
  end if;
 end if;
 return result||jsonb_build_object('liveDraft',snapshot);
end;$$;
revoke all on function public.submit_owner_ticket_inputs_and_finalize(uuid,jsonb,uuid,uuid,uuid,integer) from public,anon,service_role;
grant execute on function public.submit_owner_ticket_inputs_and_finalize(uuid,jsonb,uuid,uuid,uuid,integer) to authenticated;

notify pgrst,'reload schema';
commit;
