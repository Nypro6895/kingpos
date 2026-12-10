begin;

-- Cancelling a pending request is a booking transition, never a no-show or a refund.
-- The booking lock serializes Confirm/Cancel and makes retries notification-idempotent.
create function public.cancel_assigned_booking_request(p_booking_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 actor uuid := public.current_public_user_id(); member uuid; b public.bookings%rowtype;
 account uuid; salon_name text; notice_body text; event text; queued boolean;
begin
 if actor is null then return jsonb_build_object('ok',false,'code','sign_in_required','message','Sign in required.'); end if;
 select * into b from public.bookings where id=p_booking_id for update;
 if b.id is null then return jsonb_build_object('ok',false,'code','not_found','message','Appointment not found.'); end if;
 member := public.current_user_staff_id_for_salon(b.salon_id);
 if member is null or not exists(select 1 from public.staff where id=member and salon_id=b.salon_id and is_active)
 or not exists(select 1 from public.booking_lines where booking_id=b.id and salon_id=b.salon_id and assigned_staff_id=member)
 then return jsonb_build_object('ok',false,'code','forbidden','message','This appointment is not assigned to you.'); end if;
 if b.status='cancelled' and exists(select 1 from public.booking_status_events where booking_id=b.id
   and event_type='cancelled' and metadata->>'staff_rebooking_request'='true') then
  return jsonb_build_object('ok',true,'already_cancelled',true,'booking_id',b.id);
 end if;
 if b.status not in ('pending','scheduled','confirmed') or (b.status<>'pending' and b.confirmation_status<>'requested')
 or b.pos_ticket_id is not null or b.start_at<=statement_timestamp()
 or exists(select 1 from public.booking_lines where booking_id=b.id and (line_status not in ('scheduled','cancelled','skipped') or started_at is not null or completed_at is not null)) then
  return jsonb_build_object('ok',false,'code','not_changeable','message','This request has changed. Refresh the schedule before responding.');
 end if;
 if not exists(select 1 from public.booking_lines where booking_id=b.id and assigned_staff_id=member and line_status='scheduled') then
  return jsonb_build_object('ok',false,'code','forbidden','message','This appointment is not assigned to you.');
 end if;
 if b.payment_status not in ('not_required','waived','refunded') or b.deposit_paid_cents>b.deposit_refunded_cents
 or exists(select 1 from public.booking_deposit_orders where booking_id=b.id and status in ('pending','paid','refund_pending')) then
  return jsonb_build_object('ok',false,'code','payment_review_required','message','Ask the salon owner to review the payment or deposit before cancelling.');
 end if;
 select account_id,name into account,salon_name from public.locations where id=b.salon_id;
 notice_body := coalesce(salon_name,'The salon')||' cannot accept your appointment on '||
  to_char(b.start_at at time zone b.salon_timezone_snapshot,'Mon DD, YYYY HH12:MI AM')||
  '. This appointment has been cancelled. Please choose another date or time: https://reylumi.com/book/'||b.salon_id::text;

 -- The normal booking trigger queues enabled email/BookSMS channels. Preserve its
 -- entitlement, preference and current-customer fences, then enrich only this event.
 update public.bookings set status='cancelled',confirmation_status='declined',cancelled_at=now(),
  cancellation_reason='Staff requested another date or time.',updated_by_user_id=actor,updated_at=now() where id=b.id;
 event := 'cancelled:declined:'||extract(epoch from b.start_at)::text||':customer:'||b.customer_id::text;
 update public.booking_message_outbox set message=notice_body where booking_id=b.id and event_key=event and state in ('pending','unconfigured');
 update public.booking_lines set line_status='cancelled' where booking_id=b.id and line_status='scheduled';
 insert into public.booking_status_events(salon_id,booking_id,event_type,old_status,new_status,actor_user_id,actor_staff_id,actor_source,metadata)
 values(b.salon_id,b.id,'cancelled',b.status,'cancelled',actor,member,'staff',jsonb_build_object('staff_rebooking_request',true));

 -- Reuse booking_change, so existing notification preferences/delivery apply.
 insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)
 select account,b.salon_id,b.customer_user_id,'customer','booking_change',b.id,'Please choose another appointment time',notice_body,
  '/my-bookings/'||b.id::text,'staff-rebook:'||b.id::text||':customer'
 where b.customer_user_id is not null
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)
 select account,b.salon_id,recipients.recipient_user_id,recipients.recipient_kind,'booking_change',b.id,
  'Appointment cancelled','The customer has been asked to choose another date or time.',
  case when recipients.recipient_kind='staff' then '/staff/appointments' else '/bookings' end||'?bookingId='||b.id::text||'&date='||to_char(b.start_at at time zone b.salon_timezone_snapshot,'YYYY-MM-DD'),
  'staff-rebook:'||b.id::text||':'||recipients.recipient_kind
 from (select distinct on (recipient_user_id) recipient_user_id,recipient_kind from (
  select public.financial_input_staff_recipient(b.salon_id,s.id) as recipient_user_id,'staff'::text as recipient_kind
   from public.staff s where s.salon_id=b.salon_id and s.is_active and exists(select 1 from public.booking_lines bl where bl.booking_id=b.id and bl.assigned_staff_id=s.id)
  union select recipient_user_id,recipient_kind from public.app_notifications where booking_id=b.id
   and notification_type='public_booking_created' and recipient_kind='owner_manager'
 ) candidates where recipient_user_id is not null order by recipient_user_id,case when recipient_kind='staff' then 0 else 1 end) recipients
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 update public.app_notifications set title='Booking request cancelled',read_at=coalesce(read_at,now()),updated_at=now()
  where booking_id=b.id and notification_type='public_booking_created' and recipient_kind in ('staff','owner_manager');
 queued := exists(select 1 from public.app_notifications where booking_id=b.id and recipient_user_id=b.customer_user_id and event_key='staff-rebook:'||b.id::text||':customer')
  or exists(select 1 from public.booking_message_outbox where booking_id=b.id and event_key=event and state in ('pending','unconfigured','sending','accepted'));
 return jsonb_build_object('ok',true,'booking_id',b.id,'noticeQueued',queued);
end; $$;
revoke all on function public.cancel_assigned_booking_request(uuid) from public,anon;
grant execute on function public.cancel_assigned_booking_request(uuid) to authenticated;

create function public.confirm_pending_assigned_booking_request(p_booking_id uuid,p_acknowledge_no_show boolean default false) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.bookings%rowtype; member uuid;
begin
 if public.current_public_user_id() is null then return jsonb_build_object('ok',false,'message','Sign in required.'); end if;
 select * into b from public.bookings where id=p_booking_id for update;
 if b.id is null then return jsonb_build_object('ok',false,'message','Appointment not found.'); end if;
 member:=public.current_user_staff_id_for_salon(b.salon_id);
 if member is null or not exists(select 1 from public.staff where id=member and salon_id=b.salon_id and is_active)
 or not exists(select 1 from public.booking_lines where booking_id=b.id and assigned_staff_id=member and line_status not in ('cancelled','skipped')) then
  return jsonb_build_object('ok',false,'message','This appointment is not assigned to you.');
 end if;
 if b.status='confirmed' and b.confirmation_status='confirmed' then
  return jsonb_build_object('ok',true,'already_confirmed',true,'booking_id',b.id);
 end if;
 if b.status not in ('pending','scheduled','confirmed') or (b.status<>'pending' and b.confirmation_status<>'requested')
 or b.pos_ticket_id is not null or b.start_at<=statement_timestamp()
 or exists(select 1 from public.booking_lines where booking_id=b.id and (line_status not in ('scheduled','cancelled','skipped') or started_at is not null or completed_at is not null)) then
  return jsonb_build_object('ok',false,'message','This request has changed. Refresh the schedule before responding.');
 end if;
 return public.confirm_assigned_booking_with_review(b.id,p_acknowledge_no_show);
end; $$;
revoke all on function public.confirm_pending_assigned_booking_request(uuid,boolean) from public,anon;
grant execute on function public.confirm_pending_assigned_booking_request(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
