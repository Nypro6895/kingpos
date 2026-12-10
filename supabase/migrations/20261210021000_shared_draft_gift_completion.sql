begin;

-- Gift-only sales create their receipt through gift_card_ensure_sale_ticket,
-- outside the ordinary service receipt writer. Keep that entire existing
-- issuance/approval/payment transaction, while closing the shared draft in the
-- same transaction. Mixed Gift/service checkout already uses the shared draft
-- receipt guard and must not increment its revision a second time.
alter function public.gift_card_pos(uuid,text,jsonb,uuid,text) rename to gift_card_pos_before_shared_draft;
revoke all on function public.gift_card_pos_before_shared_draft(uuid,text,jsonb,uuid,text) from public,anon,authenticated,service_role;

create function public.gift_card_pos(p_salon uuid,p_op text,p_args jsonb default '{}',p_key uuid default null,p_signature text default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare session public.gift_card_sessions; draft public.pos_portable_shared_drafts; booking public.bookings;
 shared_id uuid; expected integer; result jsonb; receipt public.pos_tickets; canonical jsonb;
begin
 if not coalesce(public.gift_card_pos_allowed(p_salon,p_key,p_signature),false) then raise exception 'POS access required'; end if;
 if p_op not in ('submit','collect') then
  return public.gift_card_pos_before_shared_draft(p_salon,p_op,p_args,p_key,p_signature);
 end if;

 -- Match the ordinary shared/relay writer's lock order before the existing
 -- Gift implementation locks its session and enters the receipt writer.
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||p_salon::text,0));
 perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||p_salon::text,0));
 select * into session from public.gift_card_sessions
  where id=(p_args->>'sessionId')::uuid and salon_id=p_salon for update;
 if session.id is null then raise exception 'Session unavailable'; end if;
 shared_id:=nullif(session.receipt->>'sharedDraftId','')::uuid;
 if shared_id is null then
  return public.gift_card_pos_before_shared_draft(p_salon,p_op,p_args,p_key,p_signature);
 end if;
 if p_key is null or public.pos_portable_access_salon_id(p_key,p_signature) is distinct from p_salon
  or not coalesce(public.pos_portable_access_has_capability(p_key,p_signature,'portable.pos.use'),false) then raise exception 'POS access required'; end if;

 select * into draft from public.pos_portable_shared_drafts where id=shared_id and salon_id=p_salon for update;
 if draft.id is null then raise exception 'Ticket not found in this salon'; end if;
 if draft.booking_id is not null and (draft.visit_id is null or nullif(draft.payload#>>'{draft,sourceBookingId}','') is not null)
  and not coalesce(public.pos_portable_access_has_capability(p_key,p_signature,'portable.book.view'),false) then raise exception 'Booking access required'; end if;
 if draft.state='cancelled' then raise exception 'This ticket is already closed. Refresh Saved tickets.'; end if;
 if draft.state='completed' then
  -- Only the same completed Gift session may recover its original delivery
  -- result. A second pending session cannot issue another card for this draft.
  if session.status<>'completed' or draft.receipt_id is null
   or nullif(session.result->>'ticketId','')::uuid is distinct from draft.receipt_id then
   raise exception 'This ticket is already submitted. Refresh Saved tickets.';
  end if;
  return public.gift_card_pos_before_shared_draft(p_salon,p_op,p_args,p_key,p_signature);
 end if;
 expected:=nullif(session.receipt->>'sharedDraftRevision','')::integer;
 if expected is null or expected<>draft.revision then raise exception 'Ticket changed on another register. Refresh Saved tickets before submitting.'; end if;
 if nullif(draft.payload#>>'{draft,customerId}','')::uuid is distinct from session.customer_id
  or nullif(session.receipt->>'customerId','')::uuid is distinct from session.customer_id then raise exception 'Customer and saved ticket do not match'; end if;
 if draft.visit_id is not null and nullif(session.receipt->>'customerVisitId','')::uuid is distinct from draft.visit_id then raise exception 'Check-in and saved ticket do not match'; end if;
 if draft.booking_id is not null and draft.visit_id is null
  and nullif(session.receipt->>'sourceBookingId','')::uuid is distinct from draft.booking_id then raise exception 'Appointment and saved ticket do not match'; end if;

 -- Pure Gift collect does not enter the ordinary booking receipt guard. Keep
 -- its existing optional version-review rule before either kind of Gift
 -- checkout can adopt an arrival or issue a card. Completed retries returned
 -- above must continue to replay even if the booking changed after payment.
 if nullif(session.receipt->>'sourceBookingId','') is not null
  and nullif(session.receipt->>'sourceBookingUpdatedAt','') is not null then
  select * into booking from public.bookings
   where id=(session.receipt->>'sourceBookingId')::uuid and salon_id=p_salon for update;
  if booking.id is null or (session.receipt->>'sourceBookingUpdatedAt')::timestamptz is distinct from booking.updated_at then
   raise exception 'This appointment changed. Reopen it in Booking before submitting the ticket.';
  end if;
 end if;

 -- Retail-only checkout bypasses the ordinary receipt writer. Adopt only a
 -- real later arrival for this booking/customer without changing the Gift
 -- receipt or its customer approval hash. Mixed checkout performs the same
 -- adoption inside the ordinary shared receipt guard.
 if coalesce(session.total,0)=0 then
  select * into draft from public.pos_portable_adopt_shared_draft_arrival(p_salon,shared_id);
 end if;

 result:=public.gift_card_pos_before_shared_draft(p_salon,p_op,p_args,p_key,p_signature);
 select * into receipt from public.pos_tickets
  where id=nullif(result->>'ticketId','')::uuid and salon_id=p_salon;
 if receipt.id is null or receipt.status<>'closed' or receipt.customer_id is distinct from session.customer_id then
  raise exception 'Gift checkout did not produce the expected ticket';
 end if;
 perform public.pos_portable_bind_shared_draft_receipt(p_salon,shared_id,receipt.id);
 select * into draft from public.pos_portable_shared_drafts where id=shared_id and salon_id=p_salon for update;
 if draft.state='completed' and draft.receipt_id is distinct from receipt.id then raise exception 'This saved ticket has a different receipt'; end if;
 canonical:=jsonb_build_object('ok',true,'ticketId',receipt.id,'ticketNumber',receipt.ticket_number,'salonId',p_salon);
 if draft.state<>'completed' then
  update public.pos_portable_shared_drafts set state='completed',receipt_id=receipt.id,
   revision=revision+1,updated_at=now(),submit_result=canonical,
   submit_hash=md5((session.receipt-'sharedDraftRevision'-'liveDraftToken')::text)
   where id=shared_id;
 else
  -- A mixed checkout or the installed receipt trigger already closed it.
  -- Fill only missing replay metadata; do not touch its revision or payload.
  update public.pos_portable_shared_drafts set submit_result=coalesce(submit_result,canonical),
   submit_hash=coalesce(submit_hash,md5((session.receipt-'sharedDraftRevision'-'liveDraftToken')::text))
   where id=shared_id;
 end if;
 return result;
end $$;

revoke all on function public.gift_card_pos(uuid,text,jsonb,uuid,text) from public;
grant execute on function public.gift_card_pos(uuid,text,jsonb,uuid,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
