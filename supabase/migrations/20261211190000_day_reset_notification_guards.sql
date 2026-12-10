begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Table-wide UPDATE grants must not turn a normal user cancellation into a
-- hidden maintenance reset. INVOKER sees the authenticated caller on a direct
-- REST write, and the trusted function owner inside the reset's DEFINER call.
create function public.protect_day_reset_marker() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare reset_owner oid;
begin
 if tg_op='INSERT' then
  if new.day_reset_at is null then return new;end if;
 elsif new.day_reset_at is not distinct from old.day_reset_at then return new;
 end if;
 select proowner into reset_owner from pg_catalog.pg_proc
  where oid='public.reset_unsubmitted_business_days(integer)'::regprocedure;
 if reset_owner is null or current_user::regrole::oid<>reset_owner then
  raise exception 'Day reset markers can only be changed by the authorized reset worker.' using errcode='42501';
 end if;
 return new;
end;$$;
revoke all on function public.protect_day_reset_marker() from public,anon,authenticated,service_role;
create trigger aa_protect_day_reset_marker before insert or update of day_reset_at on public.bookings
 for each row execute function public.protect_day_reset_marker();
create trigger aa_protect_day_reset_marker before insert or update of day_reset_at on public.customer_visits
 for each row execute function public.protect_day_reset_marker();
create trigger aa_protect_day_reset_marker before insert or update of day_reset_at on public.pos_tickets
 for each row execute function public.protect_day_reset_marker();

-- A day reset retires unfinished work. A receipt or any captured money is
-- financial evidence, including an open ticket with a partial payment.
create function public.day_reset_ticket_has_financial_evidence(p_ticket uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.pos_tickets t where t.id=p_ticket and
  (t.status='closed' or exists(select 1 from public.pos_payments p where p.ticket_id=t.id)
   or exists(select 1 from public.gift_card_ledger g where g.ticket_id=t.id)
   or exists(select 1 from public.reward_ledger r where r.ticket_id=t.id)
   or exists(select 1 from public.pos_ticket_staff_earnings e where e.ticket_id=t.id)));
$$;
create function public.day_reset_booking_has_financial_evidence(p_booking uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.bookings b where b.id=p_booking and
  (coalesce((to_jsonb(b)->>'deposit_paid_cents')::numeric,0)>0
   or coalesce((to_jsonb(b)->>'deposit_paid_amount')::numeric,0)>0
   or to_jsonb(b)->>'payment_status' in ('paid','partially_paid','partially_refunded','refunded','refund_pending')
   or exists(select 1 from public.booking_deposit_orders o where o.booking_id=b.id
    and (o.result is not null or o.status in ('paid','refunded','refund_pending')))
   or public.day_reset_ticket_has_financial_evidence(b.pos_ticket_id)
   or exists(select 1 from public.pos_tickets t where t.source_booking_id=b.id and public.day_reset_ticket_has_financial_evidence(t.id))
   or exists(select 1 from public.customer_visits v where v.appointment_id=b.id and public.day_reset_ticket_has_financial_evidence(v.ticket_id))));
$$;
create function public.day_reset_visit_has_financial_evidence(p_visit uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.customer_visits v where v.id=p_visit and
  (public.day_reset_ticket_has_financial_evidence(v.ticket_id)
   or public.day_reset_booking_has_financial_evidence(v.appointment_id)));
$$;
revoke all on function public.day_reset_ticket_has_financial_evidence(uuid),public.day_reset_booking_has_financial_evidence(uuid),public.day_reset_visit_has_financial_evidence(uuid) from public,anon,authenticated,service_role;

-- Use exact record links, never a global session flag or a caller-supplied
-- cancellation reason. Existing legitimate payment/financial notices remain.
create function public.notification_day_reset_suppressed(n public.app_notifications) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare linked text;
begin
 if n.booking_id is not null and n.notification_type in ('public_booking_created','booking_change','booking_reminder')
  and exists(select 1 from public.bookings b where b.id=n.booking_id and b.salon_id=n.salon_id and b.day_reset_at is not null) then return true;end if;
 if n.notification_type='service_relay_offer' then
  return exists(select 1 from public.service_relay_offers o join public.customer_visits v on v.id=o.visit_id
   where 'service-relay:'||o.id::text=n.event_key and v.salon_id=n.salon_id and v.day_reset_at is not null);
 end if;
 if n.notification_type='salon_check_in' and split_part(n.event_key,':',1) in ('check-in','check-in-manager') then
  linked:=split_part(n.event_key,':',2);
  if linked ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   return exists(select 1 from public.customer_visits v where v.id=linked::uuid and v.salon_id=n.salon_id and v.day_reset_at is not null);
  end if;
 end if;
 return false;
end;$$;
revoke all on function public.notification_day_reset_suppressed(public.app_notifications) from public,anon,authenticated,service_role;

create function public.suppress_day_reset_notification_insert() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if public.notification_day_reset_suppressed(new) then return null;end if;
 return new;
end;$$;
revoke all on function public.suppress_day_reset_notification_insert() from public,anon,authenticated,service_role;
create trigger aa_notification_day_reset_guard before insert on public.app_notifications
 for each row execute function public.suppress_day_reset_notification_insert();

-- Preserve the installed consent, recipient, provider, manual-deposit,
-- revision/idempotence and interrupted-send rules. Add one early reset gate.
do $guards$
declare definition text; signature text; marker text; guard text; parts text[]; anchor text;
begin
 for signature,marker,guard in select * from (values
  ('public.enqueue_booking_message()','-- day-reset-message-enqueue',E' if new.day_reset_at is not null then return new;end if;\n'),
  ('public.claim_booking_messages(integer,boolean,boolean)','-- day-reset-message-claim',E' update public.booking_message_outbox m set state=''skipped'',detail=''Unsubmitted day ended; no customer cancellation notice.'',updated_at=now() from public.bookings b where b.id=m.booking_id and b.salon_id=m.salon_id and b.day_reset_at is not null and m.state in (''pending'',''unconfigured'');\n'),
  ('public.claim_booking_link_recovery_messages(integer,boolean,boolean)','-- day-reset-recovery-claim',E' update public.booking_link_recovery_targets t set state=''skipped'' from public.bookings b where b.id=t.booking_id and b.salon_id=t.salon_id and b.day_reset_at is not null and t.state=''pending'';\n'),
  ('public.booking_message_manage_path(uuid)','-- day-reset-after-claim-validation',E' if exists(select 1 from public.booking_message_outbox reset_message join public.bookings reset_booking on reset_booking.id=reset_message.booking_id and reset_booking.salon_id=reset_message.salon_id where reset_message.id=p_message_id and reset_booking.day_reset_at is not null) then return null;end if;\n'),
  ('public.consolidate_phone_after_visit()','-- day-reset-no-customer-consolidation',E' if new.day_reset_at is not null then return new;end if;\n'),
  ('public.notification_delivery_relevant(public.app_notifications)','-- day-reset-push-relevance',E' if public.notification_day_reset_suppressed(n) then return false;end if;\n')
 ) guards(signature,marker,guard) loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if position(marker in definition)>0 then continue;end if;
  parts:=regexp_match(definition,'(begin[[:space:]]+)','i');
  if parts is null then raise exception 'Review reset notification guard body: %',signature;end if;
  anchor:=parts[1];
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review unique reset notification guard body: %',signature;end if;
  execute replace(definition,anchor,anchor||marker||E'\n'||guard);
 end loop;
 definition:=pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure);
 marker:='and not public.notification_day_reset_suppressed(n)';
 if position(marker in definition)=0 then
  anchor:='and not public.financial_notice_suppressed(n)';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review current reset notification visibility predicate';end if;
  execute replace(definition,anchor,marker||E'\n '||anchor);
 end if;
end;$guards$;

-- Narrow the existing reset; do not change its locks, business-date rules,
-- draft clearing, submitted/offline data, earnings, or reconciliation behavior.
do $reset$
declare definition text; anchor text;
begin
 definition:=pg_get_functiondef('public.reset_unsubmitted_business_days(integer)'::regprocedure);
 if position('-- day-reset-preserve-financial-evidence' in definition)=0 then
  -- Exclude retained work before LIMIT too; otherwise old paid rows can keep
  -- occupying the first batch and starve another salon's unfinished work.
  anchor:='select salon_id from public.bookings where status in';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset booking candidates';end if;
  definition:=replace(definition,anchor,'select salon_id from public.bookings where not public.day_reset_booking_has_financial_evidence(id) and status in');
  anchor:='select salon_id from public.customer_visits where status in';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset visit candidates';end if;
  definition:=replace(definition,anchor,'select salon_id from public.customer_visits where not public.day_reset_visit_has_financial_evidence(id) and status in');
  anchor:='select salon_id from public.service_relay_tickets where pos_ticket_id is null';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset relay candidates';end if;
  definition:=replace(definition,anchor,'select salon_id from public.service_relay_tickets where not public.day_reset_visit_has_financial_evidence(visit_id) and pos_ticket_id is null');
  anchor:='where b.salon_id=salon and not exists';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset booking selection';end if;
  definition:=replace(definition,anchor,'where b.salon_id=salon and not public.day_reset_booking_has_financial_evidence(b.id) and not exists');
  anchor:='where v.salon_id=salon and v.status';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset visit selection';end if;
  definition:=replace(definition,anchor,'where v.salon_id=salon and not public.day_reset_visit_has_financial_evidence(v.id) and v.status');
  anchor:='t.pos_ticket_id is null and t.status not in';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>2 then raise exception 'Review reset relay selection';end if;
  definition:=replace(definition,anchor,'t.pos_ticket_id is null and not public.day_reset_visit_has_financial_evidence(t.visit_id) and t.status not in');
  anchor:='not exists(select 1 from public.pos_payments p where p.ticket_id=t.id)';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>2 then raise exception 'Review reset ticket financial evidence selection';end if;
  definition:=replace(definition,anchor,'not public.day_reset_ticket_has_financial_evidence(t.id) and '||anchor);
  anchor:=') active order by salon_id limit';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset operational salon selection';end if;
  definition:=replace(definition,anchor,') active where public.salon_is_operational(salon_id) order by salon_id limit');
  definition:=regexp_replace(definition,'(begin[[:space:]]+)',E'\\1 -- day-reset-preserve-financial-evidence\n','i');
  if position('-- day-reset-preserve-financial-evidence' in definition)=0 then raise exception 'Review reset function marker boundary';end if;
  execute definition;
 end if;
end;$reset$;

-- Deliberately no worker invocation or cron activation here. The job installed
-- inactive by235500 is enabled only after coordinator source/guard postflight.
notify pgrst,'reload schema';
commit;
