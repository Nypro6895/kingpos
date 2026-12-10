begin;

-- Scheduled admission and physical arrival are different events. Keep the
-- installed visit/ticket identity so offline POS drafts never carry fake IDs.
create or replace function public.customer_visit_has_arrived(p_visit public.customer_visits)
returns boolean language sql immutable set search_path=public as $$
 select coalesce(p_visit.origin_metadata->>'autoQueuedAppointment','false') <> 'true'
   or nullif(p_visit.origin_metadata->>'arrivalConfirmedAt','') is not null
$$;
revoke all on function public.customer_visit_has_arrived(public.customer_visits) from public,anon,authenticated;

create unique index if not exists customer_visits_one_active_appointment_uidx
 on public.customer_visits(appointment_id)
 where appointment_id is not null and status in ('waiting','in_service','checkout');

create or replace function public.copy_appointment_visit_services(p_visit public.customer_visits)
returns void language sql security definer set search_path=public as $$
 insert into public.customer_visit_services(visit_id,service_id,sort_order)
 select p_visit.id,l.service_id,row_number() over(order by l.display_order,l.id)::integer
 from public.booking_lines l join public.services s on s.id=l.service_id
  and s.salon_id=p_visit.salon_id and s.is_active
 where l.booking_id=p_visit.appointment_id and l.salon_id=p_visit.salon_id
  and l.line_status<>'cancelled' and l.service_id is not null
 on conflict(visit_id,service_id) do nothing
$$;
revoke all on function public.copy_appointment_visit_services(public.customer_visits) from public,anon,authenticated;

create or replace function public.confirm_customer_visit_arrival(p_visit_id uuid,p_metadata jsonb default '{}'::jsonb)
returns public.customer_visits language plpgsql security definer set search_path=public as $$
declare v public.customer_visits; salon uuid;
begin
 select salon_id into salon from customer_visits where id=p_visit_id;
 if salon is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||salon::text,0));
 select * into v from customer_visits where id=p_visit_id for update;
 if v.status not in ('waiting','in_service','checkout') then return v; end if;
 -- Include status in SET so the installed shared-ticket trigger runs when a
 -- previously scheduled customer actually arrives. Never create a POS payment.
 update customer_visits set status=status,source=case when appointment_id is null then 'walk_in' else 'appointment' end,
  origin_metadata=coalesce(origin_metadata,'{}'::jsonb)||coalesce(p_metadata,'{}'::jsonb)
   ||jsonb_build_object('arrivalConfirmedAt',coalesce(nullif(origin_metadata->>'arrivalConfirmedAt',''),statement_timestamp()::text))
 where id=v.id returning * into v;
 if v.appointment_id is not null then
  perform sync_customer_visit_booking_checked_in(v.id);
  perform copy_appointment_visit_services(v);
 end if;
 return v;
end $$;
revoke all on function public.confirm_customer_visit_arrival(uuid,jsonb) from public,anon,authenticated;

-- Identity resolution and all visit writers serialize on the same salon key.
-- An existing active customer's visit is reused, never another shared-phone
-- customer's row. The unique indexes also protect noncooperating old writers.
create or replace function public.create_or_reuse_customer_visit(
 p_salon_id uuid,p_customer_id uuid,p_source text default 'customer_screen',
 p_appointment_id uuid default null,p_origin_metadata jsonb default '{}'::jsonb)
returns public.customer_visits language plpgsql security definer set search_path=public as $$
declare v public.customer_visits; b public.bookings;
begin
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon_id::text,0));
 if not exists(select 1 from customers where id=p_customer_id and location_id=p_salon_id and status='active') then
  raise exception 'Customer is no longer available in this salon.';
 end if;
 if p_appointment_id is not null then
  select * into b from bookings where id=p_appointment_id and salon_id=p_salon_id and customer_id=p_customer_id for update;
  if b.id is null or customer_visit_normalize_booking_status(b.status) not in ('confirmed','checked_in') then
   raise exception 'This appointment is no longer available. Ask the front desk.';
  end if;
 end if;
 select * into v from customer_visits where salon_id=p_salon_id and customer_id=p_customer_id
  and status in ('waiting','in_service','checkout') order by checked_in_at,id limit 1 for update;
 if v.id is null then
  insert into customer_visits(salon_id,customer_id,appointment_id,source,status,origin_metadata)
  values(p_salon_id,p_customer_id,p_appointment_id,case when p_appointment_id is null then 'walk_in' else 'appointment' end,
   'waiting',coalesce(p_origin_metadata,'{}'::jsonb)) returning * into v;
 elsif v.appointment_id is null and p_appointment_id is not null and v.status='waiting' and v.ticket_id is null then
  update customer_visits set appointment_id=p_appointment_id,source='appointment' where id=v.id returning * into v;
 end if;
 return confirm_customer_visit_arrival(v.id,p_origin_metadata);
end $$;
revoke all on function public.create_or_reuse_customer_visit(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;

-- A customer request still awaiting confirmation is not an appointment arrival.
-- Calendar day boundaries use the salon timezone, including DST transitions.
create or replace function public.find_customer_visit_arrival_appointment(p_salon_id uuid,p_customer_id uuid)
returns table(appointment_id uuid,match_count integer) language plpgsql stable security definer set search_path=public as $$
declare day date:=get_salon_business_date(p_salon_id); zone text:=get_salon_business_timezone(p_salon_id);
begin
 return query select case when count(*)=1 then (array_agg(b.id order by b.start_at,b.id))[1] else null end,count(*)::integer
 from bookings b where b.salon_id=p_salon_id and b.customer_id=p_customer_id and b.pos_ticket_id is null
 and b.start_at>=day::timestamp at time zone zone and b.start_at<(day+1)::timestamp at time zone zone
 and customer_visit_normalize_booking_status(b.status) in ('confirmed','checked_in');
end $$;
revoke all on function public.find_customer_visit_arrival_appointment(uuid,uuid) from public,anon,authenticated;

create or replace function public.sync_due_appointment_visits(p_salon_id uuid)
returns void language plpgsql security definer set search_path=public as $$
declare day date:=get_salon_business_date(p_salon_id); zone text:=get_salon_business_timezone(p_salon_id);
 b public.bookings; v public.customer_visits;
begin
 if not salon_is_operational(p_salon_id) then return; end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon_id::text,0));
 -- Release only untouched scheduled admissions. Physical arrivals, service
 -- records, tickets and payments remain under their existing lifecycle.
 update customer_visits queued set status='cancelled',cancelled_at=statement_timestamp(),
  cancelled_reason='Appointment is no longer due.',origin_metadata=queued.origin_metadata||jsonb_build_object('autoQueueReleased',true)
 where queued.salon_id=p_salon_id and queued.status='waiting' and queued.ticket_id is null
 and queued.origin_metadata->>'autoQueuedAppointment'='true' and not customer_visit_has_arrived(queued)
 and not exists(select 1 from service_relay_tickets t where t.visit_id=queued.id)
 and not exists(select 1 from bookings appointment where appointment.id=queued.appointment_id and appointment.salon_id=p_salon_id
  and appointment.customer_id=queued.customer_id and appointment.pos_ticket_id is null
  and customer_visit_normalize_booking_status(appointment.status)='confirmed'
  and appointment.start_at<=statement_timestamp() and appointment.start_at>=day::timestamp at time zone zone
  and appointment.start_at<(day+1)::timestamp at time zone zone);
 for b in select booking.* from bookings booking join customers c on c.id=booking.customer_id
  and c.location_id=booking.salon_id and c.status='active'
  where booking.salon_id=p_salon_id and booking.pos_ticket_id is null
  and customer_visit_normalize_booking_status(booking.status)='confirmed'
  and booking.start_at<=statement_timestamp() and booking.start_at>=day::timestamp at time zone zone
  and booking.start_at<(day+1)::timestamp at time zone zone
  order by booking.start_at,booking.id for update of booking
 loop
  select * into v from customer_visits where appointment_id=b.id and salon_id=p_salon_id
   order by created_at desc,id limit 1 for update;
  if v.id is not null then
   if v.status='cancelled' and v.origin_metadata->>'autoQueueReleased'='true'
    and not customer_visit_has_arrived(v) and v.ticket_id is null
    and not exists(select 1 from customer_visits other where other.salon_id=p_salon_id and other.customer_id=b.customer_id
     and other.status in ('waiting','in_service','checkout')) then
    update customer_visits set status='waiting',checked_in_at=b.start_at,cancelled_at=null,cancelled_reason=null,
     origin_metadata=(origin_metadata-'autoQueueReleased')||jsonb_build_object('queuedStartAt',b.start_at)
     where id=v.id returning * into v;
    perform copy_appointment_visit_services(v);
   end if;
   continue;
  end if;
  select * into v from customer_visits where salon_id=p_salon_id and customer_id=b.customer_id
   and status in ('waiting','in_service','checkout') order by checked_in_at,id limit 1 for update;
  if v.id is not null then
   if v.appointment_id is null and v.status='waiting' and v.ticket_id is null then
    update customer_visits set appointment_id=b.id,source='appointment' where id=v.id returning * into v;
    perform copy_appointment_visit_services(v);
    -- This customer already physically checked in as a walk-in.
    if customer_visit_has_arrived(v) then perform sync_customer_visit_booking_checked_in(v.id); end if;
   end if;
   continue;
  end if;
  insert into customer_visits(salon_id,customer_id,appointment_id,source,status,checked_in_at,origin_metadata)
   values(p_salon_id,b.customer_id,b.id,'appointment','waiting',b.start_at,
    jsonb_build_object('autoQueuedAppointment',true,'queuedStartAt',b.start_at))
   on conflict do nothing returning * into v;
  if v.id is not null then perform copy_appointment_visit_services(v); end if;
 end loop;
end $$;
revoke all on function public.sync_due_appointment_visits(uuid) from public,anon,authenticated;

-- Keep the current queue shape, grants and capability-checked callers intact.
-- The original query executes after admission in the same volatile call.
alter function public.customer_visit_queue_rows(uuid,integer) rename to customer_visit_queue_rows_before_due;
revoke all on function public.customer_visit_queue_rows_before_due(uuid,integer) from public,anon,authenticated;
create function public.customer_visit_queue_rows(p_salon_id uuid,p_limit integer default 25)
returns table(id uuid,salon_id uuid,customer_id uuid,customer_name text,customer_phone text,appointment_id uuid,
 appointment_start_at timestamptz,ticket_id uuid,source text,status text,checked_in_at timestamptz,service_label text,
 requested_services jsonb,assigned_staff_id uuid,assigned_staff_name text)
language plpgsql volatile security definer set search_path=public as $$
begin
 perform sync_due_appointment_visits(p_salon_id);
 return query select * from customer_visit_queue_rows_before_due(p_salon_id,p_limit);
end $$;
revoke all on function public.customer_visit_queue_rows(uuid,integer) from public,anon,authenticated;
alter function public.get_customer_visit_queue(uuid,integer) volatile;

-- Installed customer-display core branches must confirm an existing scheduled
-- visit too; successful request replay continues to use the original wrapper.
do $patch$
declare fn text; definition text;
 anchor text:=$old$    return jsonb_build_object(
      'ok', true,
      'mode', 'check_in',
      'state', 'already_checked_in',$old$;
 addition text:=$new$    if visit_row.appointment_id is null and visit_row.status='waiting' then
      select match.appointment_id,match.match_count into appointment_candidate,appointment_count
      from public.find_customer_visit_arrival_appointment(draft_row.salon_id,customer_row.id) match;
      if appointment_count=1 then
        update public.customer_visits set appointment_id=appointment_candidate,source='appointment'
        where id=visit_row.id returning * into visit_row;
      end if;
    end if;
    visit_row:=public.confirm_customer_visit_arrival(visit_row.id,
      jsonb_build_object('source','customer_display','token',draft_row.token));
$new$;
begin
 foreach fn in array array['resolve_customer_display_submission_identity_core','resolve_customer_display_check_in_identity_core'] loop
  definition:=replace(pg_get_functiondef(to_regprocedure('public.'||fn||'(text,text,text,text,uuid,boolean)')),chr(13),'');
  if position(anchor in definition)=0 then raise exception 'Review % existing-visit check-in before integration',fn; end if;
  execute replace(definition,anchor,addition||anchor);
 end loop;
end $patch$;

-- Timed queue admission must not announce an arrival or issue a receipt/QR.
-- Actual arrival on the same row dispatches the installed notification once.
do $patch$
declare definition text; anchor text; at_position integer; activity_function regprocedure;
begin
 definition:=replace(pg_get_functiondef('public.notify_salon_check_in()'::regprocedure),chr(13),'');
 anchor:=' if new.status<>''waiting'' then return new; end if;';
 if position(anchor in definition)=0 then raise exception 'Review arrival notification guard'; end if;
 definition:=replace(definition,anchor,anchor||E'\n if not public.customer_visit_has_arrived(new) then return new; end if;\n if tg_op=''UPDATE'' and public.customer_visit_has_arrived(old) then return new; end if;');
 execute definition;
 definition:=replace(pg_get_functiondef('public.phone_checkin_ensure_visit_ticket()'::regprocedure),chr(13),'');
 anchor:=' if new.ticket_id is null and new.status in (''waiting'',''in_service'',''checkout'')';
 if position(anchor in definition)=0 then raise exception 'Review shared arrival ticket guard'; end if;
 execute replace(definition,anchor,E' if not public.customer_visit_has_arrived(new) then return new; end if;\n'||anchor);
 definition:=replace(pg_get_functiondef('public.phone_checkin_operations(uuid,date)'::regprocedure),chr(13),'');
 anchor:='where v.salon_id=p_salon and v.checked_in_at>=';
 if position(anchor in definition)=0 then raise exception 'Review Today arrival count guard'; end if;
 execute replace(definition,anchor,'where public.customer_visit_has_arrived(v) and v.salon_id=p_salon and v.checked_in_at>=');
 -- Customer history records physical visits, not an automatically due slot.
 -- Journey metadata wraps the history read. Patch the authoritative visit
 -- query beneath that wrapper, preserving all later receipt/journey metadata.
 activity_function:=coalesce(to_regprocedure('public.get_customer_activity_before_journey(integer)'),
   'public.get_customer_activity(integer)'::regprocedure);
 definition:=replace(pg_get_functiondef(activity_function),chr(13),'');
 anchor:='where c.customer_user_id=actor and v.status<>''cancelled''';
 if position(anchor in definition)=0 then raise exception 'Review activity arrival guard'; end if;
 execute replace(definition,anchor,'where public.customer_visit_has_arrived(v) and c.customer_user_id=actor and v.status<>''cancelled''');
 -- Appointment evidence also labels checkedInAt as a physical arrival.
 -- Keep scheduled admissions out of both linked evidence and merge suggestions.
 definition:=replace(pg_get_functiondef('public.get_booking_history_evidence(uuid[])'::regprocedure),chr(13),'');
 anchor:='from customer_visits v where v.salon_id=b.salon_id and v.status<>''cancelled''';
 if position(anchor in definition)=0 then raise exception 'Review appointment arrival evidence guard'; end if;
 definition:=replace(definition,anchor,'from customer_visits v where public.customer_visit_has_arrived(v) and v.salon_id=b.salon_id and v.status<>''cancelled''');
 anchor:='where vid is null and tid is null and b.status not in(''cancelled'',''no_show'') and v.status<>''cancelled''';
 if position(anchor in definition)=0 then raise exception 'Review appointment arrival suggestion guard'; end if;
 execute replace(definition,anchor,'where public.customer_visit_has_arrived(v) and vid is null and tid is null and b.status not in(''cancelled'',''no_show'') and v.status<>''cancelled''');
 -- A second kiosk/phone scan confirms the appointment; it must not replace
 -- its booked services with a fresh walk-in selection.
 definition:=replace(pg_get_functiondef('public.update_customer_visit_requested_services(text,uuid,uuid[])'::regprocedure),chr(13),'');
 anchor:='  with normalized as ('; at_position:=position(anchor in definition);
 if at_position=0 then raise exception 'Review appointment check-in service preservation'; end if;
 definition:=substring(definition for at_position-1)||$guard$  if visit_row.appointment_id is not null then
    return jsonb_build_object('ok',true,'visit',public.customer_visit_public_payload(visit_row,customer_row));
  end if;
$guard$||substring(definition from at_position);
 execute definition;
 definition:=replace(pg_get_functiondef('public.service_relay_payload(uuid)'::regprocedure),chr(13),'');
 anchor:='''customerName'',c.name,';
 if position(anchor in definition)=0 then raise exception 'Review held visit appointment metadata'; end if;
 execute replace(definition,anchor,anchor||'''appointmentId'',v.appointment_id,');
 definition:=replace(pg_get_functiondef('public.personal_qr_visit(uuid)'::regprocedure),chr(13),'');
 anchor:='''checkedInAt'',v.checked_in_at,';
 if position(anchor in definition)=0 then raise exception 'Review Personal QR appointment metadata'; end if;
 execute replace(definition,anchor,anchor||'''appointmentId'',v.appointment_id,');
end $patch$;
drop trigger notification_salon_check_in on public.customer_visits;
create trigger notification_salon_check_in after insert or update on public.customer_visits
 for each row execute function public.notify_salon_check_in();

-- A genuine service transition is also arrival evidence. Scheduled-only
-- cleanup/cancellation must never pass this guard.
create function public.confirm_customer_visit_service_arrival() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if not customer_visit_has_arrived(new) and (new.status in ('in_service','checkout','completed') or new.ticket_id is not null) then
  new.origin_metadata:=new.origin_metadata||jsonb_build_object('arrivalConfirmedAt',statement_timestamp());
 end if;
 return new;
end $$;
revoke all on function public.confirm_customer_visit_service_arrival() from public,anon,authenticated;
create trigger customer_visit_service_arrival before update of status,ticket_id on public.customer_visits
 for each row execute function public.confirm_customer_visit_service_arrival();

-- Human selection in Owner POS prepares the existing held-ticket mechanism
-- only after arrival; salons without that plugin keep their normal receipt.
create function public.prepare_owner_waiting_visit(p_salon uuid,p_visit uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare v customer_visits; c customers; shared jsonb;
begin
 if not coalesce(user_has_salon_permission(p_salon,array['tickets.manage']),false) or not salon_is_operational(p_salon) then
  raise exception 'POS access required' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon::text,0));
 select * into v from customer_visits where id=p_visit and salon_id=p_salon and status='waiting' for update;
 if v.id is null then raise exception 'This customer is no longer waiting. Refresh the list.'; end if;
 v:=confirm_customer_visit_arrival(v.id);
 select * into c from customers where id=v.customer_id and location_id=p_salon and status='active';
 if c.id is null then raise exception 'Customer is no longer available in this salon.'; end if;
 if exists(select 1 from service_relay_tickets where visit_id=v.id and salon_id=p_salon) then
  shared:=service_relay_payload(v.id);
 end if;
 return jsonb_build_object('visitId',v.id,'customer',jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'email',c.email),
  'requestedServices',customer_visit_requested_services_json(v.id),'sharedTicket',shared);
end $$;
revoke all on function public.prepare_owner_waiting_visit(uuid,uuid) from public,anon,authenticated;
grant execute on function public.prepare_owner_waiting_visit(uuid,uuid) to authenticated;

-- Preserve the explicitly selected visit through normal Owner POS settlement.
-- All existing receipt/payment/reward guards run before this association.
alter function public.submit_owner_workspace_receipt_core(uuid,text,jsonb,date) rename to submit_owner_workspace_receipt_before_waiting;
revoke all on function public.submit_owner_workspace_receipt_before_waiting(uuid,text,jsonb,date) from public,anon,authenticated;
create function public.submit_owner_workspace_receipt_core(p_key_id uuid,p_session_signature text,p_receipt jsonb,p_work_date date default current_date)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; selected_visit uuid:=nullif(p_receipt->>'customerVisitId','')::uuid; selected_customer uuid:=nullif(p_receipt->>'customerId','')::uuid; linked jsonb; v customer_visits;
begin
 if selected_visit is not null then
  select * into v from customer_visits where id=selected_visit and salon_id=p_key_id and customer_id=selected_customer for update;
  if v.id is null then raise exception 'The selected visit belongs to a different customer. Refresh this ticket.'; end if;
 end if;
 result:=submit_owner_workspace_receipt_before_waiting(p_key_id,p_session_signature,p_receipt,p_work_date);
 if selected_visit is not null and nullif(result->>'ticketId','') is not null then
  if not exists(select 1 from pos_tickets where id=(result->>'ticketId')::uuid and salon_id=p_key_id and customer_id=selected_customer and status='closed') then
   raise exception 'The selected visit can be completed only by its closed receipt.';
  end if;
  select * into v from customer_visits where id=selected_visit;
  if v.ticket_id=(result->>'ticketId')::uuid and v.status='completed' then return result; end if;
  if v.status not in ('waiting','in_service','checkout') then raise exception 'This selected visit is no longer active. Refresh this ticket.'; end if;
  linked:=complete_customer_visit_for_ticket_core(p_key_id,selected_customer,(result->>'ticketId')::uuid,selected_visit);
  if not coalesce((linked->>'ok')::boolean,false) then raise exception 'Could not associate this receipt with the selected visit.'; end if;
 end if;
 return result;
end $$;
revoke all on function public.submit_owner_workspace_receipt_core(uuid,text,jsonb,date) from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
