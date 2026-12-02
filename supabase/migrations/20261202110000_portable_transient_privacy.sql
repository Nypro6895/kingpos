-- Forward integration of approved Nov28 transient privacy into Dec1 ID/session authority.
-- Preserve every modern wrapper, generation/window check and durable operation identity.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
alter table public.portable_workstation_intents
 add column payload_sha256 text check(payload_sha256 is null or payload_sha256 ~ '^[a-f0-9]{64}$'),
 add column ack_accepted boolean,
 add column acknowledged_at timestamptz;
create index portable_transient_pair_limit_expiry_idx on public.portable_workstation_pair_limits(window_started_at);
create index portable_transient_payload_scrub_idx on public.portable_workstation_intents(created_at,id) where payload<>'{}'::jsonb;

-- Edit only the private original event state machine; modern authority layers remain intact.
do $event_patch$
declare original text; definition text; before_fragment text; after_fragment text;
begin
 if to_regprocedure('public.portable_workstation_command_before_id_sessions(text,jsonb,jsonb)') is null
 or to_regprocedure('public.manage_portable_id(text,uuid,uuid,text,text,uuid)') is null then raise exception 'Dec1 Portable ID/session prerequisites unavailable';end if;
 select replace(prosrc,chr(13)||chr(10),chr(10)),replace(pg_get_functiondef(oid),chr(13)||chr(10),chr(10)) into original,definition from pg_proc where oid=to_regprocedure('public.portable_workstation_command_before_devices(text,jsonb,jsonb)');
 if md5(original) is distinct from '3f09562159e1ed70f58505a43c40c29b' then raise exception 'Review private Portable event source before transient privacy';end if;
 before_fragment:=' intent public.portable_workstation_intents%rowtype;';after_fragment:=' intent public.portable_workstation_intents%rowtype;
 incoming_hash text;';
 if (length(definition)-length(replace(definition,before_fragment,'')))/length(before_fragment)<>1 then raise exception 'Portable event patch marker changed';end if;
 definition:=replace(definition,before_fragment,after_fragment);
 before_fragment:='     select * into intent from portable_workstation_intents where id=(p_input->''payload''->>''id'')::uuid;
     if intent.id is not null then
       if intent.workstation_id<>w.id or intent.generation<>w.generation or intent.payload<>p_input->''payload'' then return jsonb_build_object(''error'',''Intent identity was reused.'',''status'',409);end if;
       if intent.acknowledged then return jsonb_build_object(''error'',''This customer action was already acknowledged.'',''status'',409);end if;
     else
       if (select count(*) from portable_workstation_intents where workstation_id=w.id and not acknowledged and created_at>stamp-interval ''1 minute'')>=20 then return jsonb_build_object(''error'',''Too many pending customer actions.'',''status'',429);end if;
       insert into portable_workstation_intents(id,workstation_id,generation,cart_id,revision,payload)
         values((p_input->''payload''->>''id'')::uuid,w.id,w.generation,p_input->''payload''->>''cartId'',p_input->''payload''->>''revision'',p_input->''payload'');
     end if;
';after_fragment:='     incoming_hash:=encode(sha256(convert_to((p_input->''payload'')::text,''UTF8'')),''hex'');
     select * into intent from portable_workstation_intents where id=(p_input->''payload''->>''id'')::uuid for update;
     if intent.id is not null then
       if intent.workstation_id<>w.id or intent.generation<>w.generation
          or coalesce(intent.payload_sha256,encode(sha256(convert_to(intent.payload::text,''UTF8'')),''hex''))<>incoming_hash
       then return jsonb_build_object(''error'',''Intent identity was reused.'',''status'',409);end if;
       if intent.acknowledged then
         -- Old backends retain the old fail-closed contract. Never redeliver an
         -- acknowledged intent to a reconnected employee that lost its map.
         if p_input->>''ackReplayVersion'' is distinct from ''1'' or intent.ack_accepted is null then
           return jsonb_build_object(''error'',''This customer action was already acknowledged.'',''status'',409);
         end if;
         update portable_workstations set event_sequence=event_sequence+1 where id=w.id returning * into w;
         return to_jsonb(w)||jsonb_build_object(''replayedAcknowledgement'',jsonb_build_object(
           ''id'',intent.id,''cartId'',intent.cart_id,''revision'',intent.revision,''accepted'',intent.ack_accepted));
       end if;
     else
       if (select count(*) from portable_workstation_intents where workstation_id=w.id and not acknowledged and created_at>stamp-interval ''1 minute'')>=20 then return jsonb_build_object(''error'',''Too many pending customer actions.'',''status'',429);end if;
       insert into portable_workstation_intents(id,workstation_id,generation,cart_id,revision,payload,payload_sha256)
         values((p_input->''payload''->>''id'')::uuid,w.id,w.generation,p_input->''payload''->>''cartId'',p_input->''payload''->>''revision'',''{}''::jsonb,incoming_hash);
     end if;
';
 if (length(definition)-length(replace(definition,before_fragment,'')))/length(before_fragment)<>1 then raise exception 'Portable event patch marker changed';end if;
 definition:=replace(definition,before_fragment,after_fragment);
 before_fragment:='   elsif kind=''ack'' then
     update portable_workstation_intents set acknowledged=true where id=(p_input->''payload''->>''id'')::uuid and workstation_id=w.id and generation=w.generation
       and cart_id=p_input->''payload''->>''cartId'' and revision=p_input->''payload''->>''revision'';
     if not found then return jsonb_build_object(''error'',''Customer action expired.'',''status'',409);end if;
   end if;
';after_fragment:='   elsif kind=''ack'' then
     if jsonb_typeof(p_input->''payload''->''accepted'') is distinct from ''boolean'' then
       return jsonb_build_object(''error'',''Invalid customer acknowledgement.'',''status'',400);
     end if;
     select * into intent from portable_workstation_intents
       where id=(p_input->''payload''->>''id'')::uuid and workstation_id=w.id and generation=w.generation
         and cart_id=p_input->''payload''->>''cartId'' and revision=p_input->''payload''->>''revision'' for update;
     if not found then return jsonb_build_object(''error'',''Customer action expired.'',''status'',409);end if;
     if intent.acknowledged and (intent.ack_accepted is null or intent.ack_accepted is distinct from (p_input->''payload''->>''accepted'')::boolean) then
       return jsonb_build_object(''error'',''The customer acknowledgement outcome is already fixed.'',''status'',409);
     end if;
     update portable_workstation_intents set acknowledged=true,
       ack_accepted=coalesce(ack_accepted,(p_input->''payload''->>''accepted'')::boolean),
       acknowledged_at=coalesce(acknowledged_at,stamp),
       payload_sha256=coalesce(payload_sha256,encode(sha256(convert_to(payload::text,''UTF8'')),''hex'')),
       payload=''{}''::jsonb where id=intent.id;
   end if;
';
 if (length(definition)-length(replace(definition,before_fragment,'')))/length(before_fragment)<>1 then raise exception 'Portable event patch marker changed';end if;
 definition:=replace(definition,before_fragment,after_fragment);
 execute definition;
 select replace(prosrc,chr(13)||chr(10),chr(10)),replace(pg_get_functiondef(oid),chr(13)||chr(10),chr(10)) into original,definition from pg_proc where oid=to_regprocedure('public.portable_workstation_command_before_pair_ids(text,jsonb,jsonb)');
 if md5(original) is distinct from '1e1506a313b1ea47c58b29e52d93ae78' then raise exception 'Review Portable device wrapper before ACK metadata projection';end if;
 before_fragment:=' return to_jsonb(w)||jsonb_build_object(''can_interact'',coalesce(case when';after_fragment:=' return to_jsonb(w)||case when r ? ''replayedAcknowledgement'' then jsonb_build_object(''replayedAcknowledgement'',r->''replayedAcknowledgement'') else ''{}''::jsonb end||jsonb_build_object(''can_interact'',coalesce(case when';
 if (length(definition)-length(replace(definition,before_fragment,'')))/length(before_fragment)<>1 then raise exception 'Portable device return marker changed';end if;
 execute replace(definition,before_fragment,after_fragment);
end;$event_patch$;

create function public.portable_workstation_maintain_transients() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare stamp timestamptz:=clock_timestamp(); removed_limits integer; cleared_selections integer; scrubbed_ack integer; scrubbed_pending integer; cleared_previews integer;
begin
 -- Bounded metadata-only batches. A timeout/invalid projection cannot settle or erase a draft.
 with selected as(select identifier_hash from public.portable_workstation_pair_limits where window_started_at<stamp-interval '15 minutes' order by window_started_at limit 250 for update skip locked)
 delete from public.portable_workstation_pair_limits p using selected s where p.identifier_hash=s.identifier_hash;get diagnostics removed_limits=row_count;
 with selected as(select id from public.portable_workstations where customer_selection is not null
  and case when pg_input_is_valid(customer_selection->>'expiresAt','timestamptz') then (customer_selection->>'expiresAt')::timestamptz<=stamp else false end
  order by id limit 250 for update skip locked)
 update public.portable_workstations p set customer_selection=null from selected s where p.id=s.id;get diagnostics cleared_selections=row_count;
 with selected as(select id from public.portable_workstation_intents where acknowledged and payload<>'{}'::jsonb order by created_at,id limit 250 for update skip locked)
 update public.portable_workstation_intents p set payload_sha256=coalesce(payload_sha256,encode(sha256(convert_to(payload::text,'UTF8')),'hex')),payload='{}'::jsonb
 from selected s where p.id=s.id;get diagnostics scrubbed_ack=row_count;
 with selected as(select id from public.portable_workstation_intents where not acknowledged and payload<>'{}'::jsonb
  and (payload_sha256 is null or payload_sha256=encode(sha256(convert_to(payload::text,'UTF8')),'hex')) order by created_at,id limit 250 for update skip locked)
 update public.portable_workstation_intents p set payload_sha256=coalesce(payload_sha256,encode(sha256(convert_to(payload::text,'UTF8')),'hex')),payload='{}'::jsonb
 from selected s where p.id=s.id;get diagnostics scrubbed_pending=row_count;
 with selected as(select projection.id from public.portable_workstations projection join public.pos_live_drafts closed_draft
  on closed_draft.id=projection.draft_id and closed_draft.salon_id=projection.salon_id
  where closed_draft.status='closed' and closed_draft.reset_at is not null and closed_draft.reset_at<=stamp
   and (projection.lease_until is null or projection.lease_until<=stamp) and not projection.dirty and not projection.pending and projection.latest_envelope is not null
   and projection.latest_envelope->>'kind'='preview' and projection.latest_envelope->>'workstationId'=projection.id::text
   and projection.latest_envelope->>'generation'=projection.generation::text
   and projection.latest_envelope->'payload'->>'cartId'=projection.cart_id and projection.latest_envelope->'payload'->>'revision'=projection.revision
   and coalesce(projection.latest_envelope->'payload'->'busy','false'::jsonb)='false'::jsonb
   and case when jsonb_typeof(projection.latest_envelope->'expiresAt')='number' then (projection.latest_envelope->>'expiresAt')::numeric<=extract(epoch from stamp)*1000 else false end
   and not exists(select 1 from public.portable_workstation_intents i where i.workstation_id=projection.id and not i.acknowledged)
  order by projection.id limit 250 for update of projection skip locked)
 update public.portable_workstations p set latest_envelope=null from selected s where p.id=s.id;get diagnostics cleared_previews=row_count;
 return jsonb_build_object('maintenanceVersion',1,'expiredPairLimitsRemoved',removed_limits,'expiredSelectionsCleared',cleared_selections,'acknowledgedPayloadsScrubbed',scrubbed_ack,'pendingPayloadsScrubbed',scrubbed_pending,'expiredClosedPreviewsCleared',cleared_previews);
end;$$;
revoke all on function public.portable_workstation_maintain_transients() from public,anon,authenticated,service_role;

-- Add the service maintenance action around the latest entrypoint; ordinary calls delegate unchanged.
alter function public.portable_workstation_command(text,jsonb,jsonb) rename to portable_workstation_command_before_transient_privacy;
revoke all on function public.portable_workstation_command_before_transient_privacy(text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.portable_workstation_command(p_action text,p_actor jsonb,p_input jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role' is distinct from 'service_role' then raise exception 'Server authority required.' using errcode='42501';end if;
 if p_action='maintenance' then return public.portable_workstation_maintain_transients();end if;
 return public.portable_workstation_command_before_transient_privacy(p_action,p_actor,p_input);
end;$$;
revoke all on function public.portable_workstation_command(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.portable_workstation_command(text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
