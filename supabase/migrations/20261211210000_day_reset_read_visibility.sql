begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Maintenance-reset rows are retained for integrity, but are not a customer's
-- cancellation or a salon's operational history. Restrictive SELECT policies
-- intersect existing authorization; real cancellations retain a NULL marker.
create policy day_reset_live_booking_read on public.bookings as restrictive
 for select to authenticated using(day_reset_at is null);
create policy day_reset_live_visit_read on public.customer_visits as restrictive
 for select to authenticated using(day_reset_at is null);
create policy day_reset_live_ticket_read on public.pos_tickets as restrictive
 for select to authenticated using(day_reset_at is null);
create policy day_reset_live_booking_line_read on public.booking_lines as restrictive
 for select to authenticated using(exists(select 1 from public.bookings b
  where b.id=booking_id and b.salon_id=booking_lines.salon_id and b.day_reset_at is null));
create policy day_reset_live_booking_event_read on public.booking_status_events as restrictive
 for select to authenticated using(exists(select 1 from public.bookings b
  where b.id=booking_id and b.salon_id=booking_status_events.salon_id and b.day_reset_at is null));

-- Existing safe customer/guest projections run as DEFINER and therefore need
-- their own predicate, before ordering/limits. Preserve each function's ACL,
-- ownership, session checks, projection, and capability-validation behavior.
do $reads$
declare signature text; anchor text; replacement text; expected integer; definition text; matches integer;
begin
 for signature,anchor,replacement,expected in select * from (values
  ('public.get_customer_booking_rows(uuid,text,timestamptz,integer)',
   'where b.customer_user_id=actor_id',
   'where b.day_reset_at is null and b.customer_user_id=actor_id',1),
  ('public.current_user_owns_booking(uuid,uuid)',
   'where b.id=p_booking_id',
   'where b.day_reset_at is null and b.id=p_booking_id',1),
  ('public.get_assigned_booking_contacts(uuid[])',
   'where b.id=any(p_booking_ids)',
   'where b.day_reset_at is null and b.id=any(p_booking_ids)',1),
  ('public.get_customer_activity_before_history(integer)',
   'where customer_user_id = actor_user_id',
   'where day_reset_at is null and customer_user_id = actor_user_id',2),
  ('public.get_booking_history_evidence(uuid[])',
   'from bookings where id=any(p_bookings)',
   'from bookings where day_reset_at is null and id=any(p_bookings)',1),
  ('public.get_public_booking_by_manage_token(text)',
   'where bookings.customer_cancellation_token_hash = raw_token',
   'where bookings.day_reset_at is null and bookings.customer_cancellation_token_hash = raw_token',1),
  ('public.reschedule_public_booking_by_manage_token(text,timestamptz)',
   'where customer_cancellation_token_hash = raw_token',
   'where day_reset_at is null and customer_cancellation_token_hash = raw_token',1),
  ('public.cancel_public_booking_by_manage_token(text,text)',
   'where customer_cancellation_token_hash=raw_token',
   'where day_reset_at is null and customer_cancellation_token_hash=raw_token',1),
  ('public.claim_guest_booking_by_manage_token(text)',
   'where customer_cancellation_token_hash = normalized_token',
   'where day_reset_at is null and customer_cancellation_token_hash = normalized_token',1)
 ) changes(signature,anchor,replacement,expected)
 loop
  definition:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
  if strpos(definition,replacement)>0 then raise exception 'Unexpected already-modified reset read: %',signature;end if;
  matches:=(length(definition)-length(replace(definition,anchor,'')))/length(anchor);
  if matches<>expected then raise exception 'Review reset read boundary for %: expected %, found %',signature,expected,matches;end if;
  execute replace(definition,anchor,replacement);
 end loop;
end;$reads$;

notify pgrst,'reload schema';
commit;
