begin;

-- claim_booking_messages is SECURITY DEFINER, but the worker subsequently saves
-- its provider outcome through PostgREST as service_role. Browser roles get no
-- write grant. Without this grant an accepted send could remain stuck sending.
grant select, update on public.booking_message_outbox to service_role;

-- A customer correction must not expose the replacement customer's live
-- appointment summary through the previous customer's historical notice.
do $patch$
declare definition text;
 anchor text := 'when n.notification_type=''owner_transfer_invite'' or n.salon_id is null or n.recipient_kind=''customer'' then true';
 replacement text := 'when n.recipient_kind=''customer'' and n.booking_id is not null and n.notification_type in (''public_booking_created'',''booking_change'',''booking_reminder'') then exists(select 1 from public.bookings b where b.id=n.booking_id and b.salon_id=n.salon_id and b.customer_user_id=n.recipient_user_id) ';
begin
 definition:=pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure);
 if position(anchor in definition)=0 then raise exception 'Unexpected customer notice access predicate; review the release baseline'; end if;
 execute replace(definition,anchor,replacement||anchor);
end; $patch$;

-- Match the version actually reviewed, while holding the same booking lock as
-- the underlying transition. Never confirm/cancel a newly rescheduled request
-- based on the date/time shown in an older notification or booking sheet.
create function public.respond_current_assigned_booking_request(
 p_booking_id uuid,p_command text,p_expected_updated_at timestamptz,p_acknowledge_no_show boolean default false
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.bookings%rowtype; member uuid;
begin
 if public.current_public_user_id() is null then return jsonb_build_object('ok',false,'message','Sign in required.'); end if;
 select * into b from public.bookings where id=p_booking_id for update;
 member:=public.current_user_staff_id_for_salon(b.salon_id);
 if b.id is null or member is null or not exists(select 1 from public.staff where id=member and salon_id=b.salon_id and is_active)
 or not exists(select 1 from public.booking_lines where booking_id=b.id and salon_id=b.salon_id and assigned_staff_id=member) then
  return jsonb_build_object('ok',false,'message','This appointment is not assigned to you.');
 end if;
 if p_expected_updated_at is null or b.updated_at is distinct from p_expected_updated_at then
  return jsonb_build_object('ok',false,'code','stale_booking','message','The appointment has changed. Open it to review the current date and time.');
 end if;
 if p_command='confirm' then return public.confirm_pending_assigned_booking_request(b.id,p_acknowledge_no_show); end if;
 if p_command='cancel' then return public.cancel_assigned_booking_request(b.id); end if;
 return jsonb_build_object('ok',false,'message','Invalid booking response.');
end; $$;
revoke all on function public.respond_current_assigned_booking_request(uuid,text,timestamptz,boolean) from public,anon;
grant execute on function public.respond_current_assigned_booking_request(uuid,text,timestamptz,boolean) to authenticated;

-- The inbox already supplies the appointment context and checked object link.
-- Keep its instruction concise; only email/SMS need the full public rebook URL.
do $patch$
declare definition text; anchor text := '''Please choose another appointment time'',notice_body,';
begin
 definition:=pg_get_functiondef('public.cancel_assigned_booking_request(uuid)'::regprocedure);
 if position(anchor in definition)=0 then raise exception 'Unexpected cancellation notice body; review the release baseline'; end if;
 definition:=replace(definition,anchor,'''Please choose another appointment time'',''This appointment has been cancelled. Please choose another date or time.'',');
 definition:=replace(definition,'''The customer has been asked to choose another date or time.''','''Appointment cancelled; a new date or time is needed.''');
 execute definition;
end; $patch$;

-- Keep Owner action rules intact. Staff must also be able to review a legacy
-- confirmed/requested booking, and must not see a quick action for a past or
-- ticket-linked request that the transition would reject.
do $patch$
declare definition text;
 old_predicate text := '(n.recipient_kind in (''owner_manager'',''staff'') and b.status in (''pending'',''scheduled'') and b.confirmation_status is distinct from ''confirmed'')';
 new_predicate text := '((n.recipient_kind=''owner_manager'' and b.status in (''pending'',''scheduled'') and b.confirmation_status is distinct from ''confirmed'') or (n.recipient_kind=''staff'' and b.status in (''pending'',''scheduled'',''confirmed'') and (b.status=''pending'' or b.confirmation_status=''requested'') and b.start_at>statement_timestamp() and b.pos_ticket_id is null))';
begin
 definition:=pg_get_functiondef('public.notification_feed(text,uuid,uuid,boolean,timestamptz,uuid,integer)'::regprocedure);
 if position(old_predicate in definition)=0 then raise exception 'Unexpected notification_feed action predicate; review the release baseline'; end if;
 definition:=replace(definition,old_predicate,'(n.notification_type not in (''payment_receipt'',''salon_check_in'') and '||new_predicate||')');
 definition:=replace(definition,'case when b.id is not null then ''Appointment ''',
  'case when b.id is not null and n.notification_type not in (''payment_receipt'',''salon_check_in'') and (n.recipient_kind<>''customer'' or b.customer_user_id=n.recipient_user_id) then ''Appointment ''');
 execute definition;
end; $patch$;

do $patch$
declare definition text;
 old_predicate text := 'b.status in (''pending'',''scheduled'') and b.confirmation_status is distinct from ''confirmed''';
 new_predicate text := '((b.status in (''pending'',''scheduled'') and b.confirmation_status is distinct from ''confirmed'') or (n.recipient_kind=''staff'' and b.status=''confirmed'' and b.confirmation_status=''requested'')) and (n.recipient_kind<>''staff'' or b.pos_ticket_id is null)';
begin
 definition:=pg_get_functiondef('public.notification_delivery_relevant(public.app_notifications)'::regprocedure);
 if position(old_predicate in definition)=0 then raise exception 'Unexpected booking delivery predicate; review the release baseline'; end if;
 execute replace(definition,old_predicate,new_predicate);
end; $patch$;
notify pgrst,'reload schema';
commit;
