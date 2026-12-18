begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- Appointment time is not arrival. Keep the old helper signature for installed
-- callers, but a queue read must never manufacture a physical visit.
create or replace function public.sync_due_appointment_visits(p_salon_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin return; end $$;
revoke all on function public.sync_due_appointment_visits(uuid) from public,anon,authenticated;

-- A check-in keeps its original booking plan. Only an authorized desk action
-- can override a booked line for this visit; it does not rewrite the booking,
-- financial records, staff work, or the visit/ticket identity.
create table public.appointment_visit_assignment_state (
 visit_id uuid primary key references public.customer_visits(id) on delete cascade,
 revision integer not null default 0 check(revision>=0)
);
create table public.appointment_visit_staff_overrides (
 visit_id uuid not null references public.customer_visits(id) on delete cascade,
 booking_line_id uuid not null references public.booking_lines(id) on delete cascade,
 staff_id uuid not null references public.staff(id),
 revision integer not null check(revision>0),
 changed_at timestamptz not null default statement_timestamp(),
 changed_by uuid,
 source text not null default 'manual' check(source in ('manual','existing_work','any_staff')),
 primary key(visit_id,booking_line_id)
);
alter table public.appointment_visit_assignment_state enable row level security;
alter table public.appointment_visit_staff_overrides enable row level security;
revoke all on public.appointment_visit_assignment_state,public.appointment_visit_staff_overrides from public,anon,authenticated;
alter table public.service_relay_offers add column booking_line_id uuid references public.booking_lines(id) on delete set null;
alter table public.service_relay_offers add column assignment_revision integer not null default 0;
alter table public.service_relay_offers add column priority_released boolean not null default false;
alter table public.service_relay_lines add column booking_line_id uuid references public.booking_lines(id) on delete set null;
create index appointment_relay_line_history on public.service_relay_offers(visit_id,booking_line_id,staff_id,assignment_revision,status);

create function public.appointment_visit_assignments(p_visit uuid)
returns table(booking_line_id uuid,service_id uuid,service_name text,staff_id uuid,staff_name text,display_order integer,assignment_revision integer)
language sql stable security definer set search_path=pg_catalog,public as $$
 select l.id,l.service_id,l.service_name_snapshot,coalesce(o.staff_id,l.assigned_staff_id,b.staff_id),s.display_name,l.display_order,coalesce(o.revision,0)
 from public.customer_visits v join public.bookings b on b.id=v.appointment_id and b.salon_id=v.salon_id
 join public.booking_lines l on l.booking_id=b.id and l.salon_id=v.salon_id and l.line_status<>'cancelled' and l.service_id is not null
 left join public.appointment_visit_staff_overrides o on o.visit_id=v.id and o.booking_line_id=l.id
 left join public.staff s on s.id=coalesce(o.staff_id,l.assigned_staff_id,b.staff_id) and s.salon_id=v.salon_id
 where v.id=p_visit order by l.display_order,l.id
$$;
create function public.appointment_visit_next_assignment(p_visit uuid)
returns table(booking_line_id uuid,service_id uuid,staff_id uuid,assignment_revision integer)
language sql stable security definer set search_path=pg_catalog,public as $$
 select a.booking_line_id,a.service_id,a.staff_id,a.assignment_revision
 from public.appointment_visit_assignments(p_visit) a
 where not exists(select 1 from public.service_relay_offers o where o.visit_id=p_visit and o.status='done'
  and (o.booking_line_id=a.booking_line_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.booking_line_id=a.booking_line_id)
   or (o.booking_line_id is null and o.staff_id=a.staff_id
    and (o.requested_service_id=a.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=a.service_id and l.booking_line_id is null))
    and a.booking_line_id=(select z.booking_line_id from public.appointment_visit_assignments(p_visit) z where z.service_id=a.service_id and z.staff_id=a.staff_id order by z.display_order,z.booking_line_id limit 1))))
 order by a.display_order,a.booking_line_id limit 1
$$;
create function public.appointment_visit_assignment_json(p_visit uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
 select coalesce(jsonb_agg(jsonb_build_object('bookingLineId',a.booking_line_id,'serviceId',a.service_id,'serviceName',a.service_name,
  'staffId',a.staff_id,'staffName',a.staff_name,'canReassign',not exists(
   select 1 from public.service_relay_offers o where o.visit_id=p_visit and (o.status='working' or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id))
   and (o.booking_line_id=a.booking_line_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.booking_line_id=a.booking_line_id)
    or (o.booking_line_id is null and o.staff_id=a.staff_id and (o.requested_service_id=a.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=a.service_id and l.booking_line_id is null))))))
  order by a.display_order,a.booking_line_id),'[]'::jsonb) from public.appointment_visit_assignments(p_visit) a
$$;
revoke all on function public.appointment_visit_assignments(uuid),public.appointment_visit_next_assignment(uuid),public.appointment_visit_assignment_json(uuid) from public,anon,authenticated;

-- A previously accepted/priced service is real work, including work affected
-- by the old dispatcher bug. Preserve its unambiguous staff ownership for
-- this visit. Unaccepted offers receive no such compatibility exception.
-- Ambiguous historical work is a deployment review boundary, never a guess.
do $existing_work$
declare r record;rev integer;
begin
 if exists(
  select 1 from public.customer_visits v join public.booking_lines b on b.booking_id=v.appointment_id and b.salon_id=v.salon_id and b.line_status<>'cancelled'
  join public.service_relay_offers o on o.visit_id=v.id and (o.requested_service_id=b.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=b.service_id))
  where v.ticket_id is null and v.status in ('waiting','in_service','checkout') and public.customer_visit_has_arrived(v)
  and (o.status='working' or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id))
  group by v.id,b.service_id having count(distinct o.staff_id)>1 or count(distinct b.id)>1
 ) then raise exception 'Review ambiguous existing appointment work before applying appointment staff binding. No work or payment has been changed.';end if;
 for r in
  select v.id visit_id,b.id booking_line_id,min(o.staff_id::text)::uuid staff_id
  from public.customer_visits v join public.booking_lines b on b.booking_id=v.appointment_id and b.salon_id=v.salon_id and b.line_status<>'cancelled'
  join public.service_relay_offers o on o.visit_id=v.id and (o.requested_service_id=b.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=b.service_id))
  where v.ticket_id is null and v.status in ('waiting','in_service','checkout') and public.customer_visit_has_arrived(v)
  and (o.status='working' or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id))
  group by v.id,b.id having count(distinct o.staff_id)=1
 loop
  insert into public.appointment_visit_assignment_state(visit_id) values(r.visit_id) on conflict do nothing;
  update public.appointment_visit_assignment_state set revision=revision+1 where visit_id=r.visit_id returning revision into rev;
  insert into public.appointment_visit_staff_overrides(visit_id,booking_line_id,staff_id,revision,source)
   values(r.visit_id,r.booking_line_id,r.staff_id,rev,'existing_work');
 end loop;
 update public.service_relay_lines l set booking_line_id=a.booking_line_id
 from public.service_relay_offers o cross join lateral public.appointment_visit_assignments(o.visit_id) a
 where l.offer_id=o.id and l.service_id=a.service_id and o.staff_id=a.staff_id
 and exists(select 1 from public.customer_visits v where v.id=o.visit_id and v.ticket_id is null and v.status in ('waiting','in_service','checkout'))
 and (select count(*) from public.appointment_visit_assignments(o.visit_id) z where z.service_id=l.service_id and z.staff_id=o.staff_id)=1;
 update public.service_relay_offers o set booking_line_id=a.booking_line_id,assignment_revision=a.assignment_revision
 from public.customer_visits v cross join lateral public.appointment_visit_assignments(v.id) a
 where o.visit_id=v.id and o.requested_service_id=a.service_id and o.staff_id=a.staff_id
 and v.ticket_id is null and v.status in ('waiting','in_service','checkout') and o.status in ('working','done')
 and (select count(*) from public.appointment_visit_assignments(v.id) z where z.service_id=o.requested_service_id and z.staff_id=o.staff_id)=1;
end $existing_work$;

-- Validate every path that creates/accepts an offer, including older Scan and
-- claim RPCs. The stored recipient must own the booked service, even if a client
-- submits a stale offer or calls an older entry point directly.
create function public.guard_appointment_visit_offer() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v public.customer_visits; a record;rev integer;
begin
 if new.status not in ('offered','working') then return new; end if;
 select * into v from public.customer_visits where id=new.visit_id;
 if v.id is null or not public.customer_visit_has_arrived(v) or v.status not in ('waiting','in_service','checkout') or v.ticket_id is not null then
  raise exception 'This customer has not checked in or this visit is no longer available.';
 end if;
 if v.appointment_id is null then return new; end if;
 if new.booking_line_id is null then
  select * into a from public.appointment_visit_next_assignment(v.id);
  if a.booking_line_id is null then raise exception 'This appointment has no remaining assigned service.'; end if;
  new.booking_line_id:=a.booking_line_id;new.requested_service_id:=a.service_id;new.assignment_revision:=a.assignment_revision;
 else
  select * into a from public.appointment_visit_assignments(v.id) x where x.booking_line_id=new.booking_line_id;
 end if;
 if a.booking_line_id is not null and a.staff_id is null then
  if not exists(select 1 from public.staff s join public.staff_service_assignments x on x.staff_id=s.id and x.salon_id=s.salon_id
   where s.id=new.staff_id and s.salon_id=v.salon_id and s.is_active and s.pos_enabled and x.service_id=a.service_id and x.is_active
   and (x.effective_start_date is null or x.effective_start_date<=public.get_salon_business_date(v.salon_id))
   and (x.effective_end_date is null or x.effective_end_date>=public.get_salon_business_date(v.salon_id))) then raise exception 'This service is not enabled for the selected staff member.';end if;
  insert into public.appointment_visit_assignment_state(visit_id) values(v.id) on conflict do nothing;
  update public.appointment_visit_assignment_state set revision=revision+1 where visit_id=v.id returning revision into rev;
  insert into public.appointment_visit_staff_overrides(visit_id,booking_line_id,staff_id,revision,source) values(v.id,a.booking_line_id,new.staff_id,rev,'any_staff');
  a.staff_id:=new.staff_id;new.assignment_revision:=rev;
 end if;
 if a.booking_line_id is null or a.staff_id is null or a.staff_id is distinct from new.staff_id
  or a.service_id is distinct from new.requested_service_id then
  raise exception 'This appointment service is assigned to another staff member. Ask the front desk to change staff.';
 end if;
 return new;
end $$;
revoke all on function public.guard_appointment_visit_offer() from public,anon,authenticated;
create trigger appointment_visit_offer_guard before insert or update of status,staff_id,requested_service_id,booking_line_id on public.service_relay_offers
 for each row execute function public.guard_appointment_visit_offer();

-- Bind actual priced lines to exact booked lines. This permits main service
-- and add-on amounts in one save without incorrectly finishing a second copy
-- of the same service booked to another staff member (or another line).
create function public.bind_appointment_relay_line() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare o public.service_relay_offers;v public.customer_visits;selected uuid;
begin
 select * into o from public.service_relay_offers where id=new.offer_id;
 select * into v from public.customer_visits where id=o.visit_id;
 if v.appointment_id is null then return new;end if;
 if new.booking_line_id is not null and exists(select 1 from public.appointment_visit_assignments(v.id) a where a.booking_line_id=new.booking_line_id and a.service_id=new.service_id and a.staff_id=o.staff_id) then return new;end if;
 if not exists(select 1 from public.appointment_visit_assignments(v.id) a where a.service_id=new.service_id) then new.booking_line_id:=null;return new;end if;
 select a.booking_line_id into selected from public.appointment_visit_assignments(v.id) a where a.service_id=new.service_id and a.staff_id=o.staff_id
 and not exists(select 1 from public.service_relay_lines l join public.service_relay_offers x on x.id=l.offer_id where x.visit_id=v.id and l.id<>new.id and l.booking_line_id=a.booking_line_id)
 order by (a.booking_line_id=o.booking_line_id) desc,a.display_order,a.booking_line_id limit 1;
 if selected is null then raise exception 'This booked service belongs to another staff member or already has a saved line.';end if;
 new.booking_line_id:=selected;return new;
end $$;
revoke all on function public.bind_appointment_relay_line() from public,anon,authenticated;
create trigger appointment_relay_line_binding before insert or update of offer_id,service_id,booking_line_id on public.service_relay_lines
 for each row execute function public.bind_appointment_relay_line();

-- A finished first service is a handoff to the next booked staff member, not
-- checkout. Keep the installed paid-receipt authority and active-work branch.
do $reconcile_remaining_services$
declare d text;anchor text;
begin
 d:=pg_get_functiondef('public.staff_scan_reconcile(uuid)'::regprocedure);
 anchor:='when exists(select 1 from service_relay_lines l join service_relay_offers x on x.id=l.offer_id where x.visit_id=v.id and x.status=''done'') then ''checkout''';
 if strpos(d,anchor)=0 then raise exception 'Review shared appointment service handoff';end if;
 execute replace(d,anchor,'when v.appointment_id is not null and exists(select 1 from public.appointment_visit_next_assignment(v.id)) then ''waiting'''||chr(10)||'   '||anchor);
end $reconcile_remaining_services$;

create or replace function public.pos_dispatch_service_relay(p_salon uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare t record; next_service uuid; chosen uuid; day date; bound_line uuid; bound_staff uuid; bound_revision integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||p_salon::text,0));
 if not exists(select 1 from public.reylumi_effective_market_plugins where salon_id=p_salon and plugin_id='service-relay') then return; end if;
 perform public.staff_scan_reconcile(p_salon);day:=public.get_salon_business_date(p_salon);
 -- Old scheduled admissions remain stored but cannot reserve a staff member.
 update public.service_relay_offers o set status='expired' from public.customer_visits v,public.service_relay_tickets r
 where v.id=o.visit_id and r.visit_id=v.id and r.salon_id=p_salon and o.status='offered'
 and (not public.customer_visit_has_arrived(v) or v.status in ('cancelled','completed') or v.ticket_id is not null);
 insert into public.service_relay_tickets(visit_id,salon_id)
 select v.id,v.salon_id from public.customer_visits v where v.salon_id=p_salon and v.status='waiting' and v.ticket_id is null
 and v.day_reset_at is null and public.customer_visit_has_arrived(v) and v.checked_in_at>=now()-interval '24 hours'
 on conflict(visit_id) do nothing;
 update public.service_relay_tickets r set status='waiting',revision=r.revision+1 from public.customer_visits v
 where r.salon_id=p_salon and r.visit_id=v.id and r.status='cancelled' and v.status='waiting' and v.ticket_id is null
 and v.day_reset_at is null and public.customer_visit_has_arrived(v) and v.checked_in_at>=now()-interval '24 hours';
 update public.service_relay_offers o set status='expired' from public.service_relay_tickets r
 where r.visit_id=o.visit_id and r.salon_id=p_salon and o.status='offered' and (r.status in ('cancelled','completed') or o.expires_at<=now());
 -- Expire unaccepted offers whose booked assignment was explicitly changed.
 update public.service_relay_offers o set status='expired' from public.customer_visits v
 where v.id=o.visit_id and v.salon_id=p_salon and v.appointment_id is not null and o.status='offered'
 and not exists(select 1 from public.appointment_visit_assignments(v.id) a where a.staff_id=o.staff_id
  and (o.booking_line_id=a.booking_line_id or (o.booking_line_id is null and o.requested_service_id=a.service_id)));
 -- Appointment priority can reclaim a waiting offer, never a staff member
 -- already working or an offer with saved/priced services.
 update public.service_relay_offers o set status='expired',priority_released=true from public.customer_visits walkin
 where walkin.id=o.visit_id and walkin.salon_id=p_salon and walkin.appointment_id is null and o.status='offered'
 and not exists(select 1 from public.service_relay_lines l where l.offer_id=o.id)
 and exists(select 1 from public.customer_visits booked cross join lateral public.appointment_visit_next_assignment(booked.id) a
  where booked.salon_id=p_salon and booked.appointment_id is not null and booked.status='waiting' and booked.ticket_id is null
  and booked.day_reset_at is null and public.customer_visit_has_arrived(booked) and (a.staff_id is null or a.staff_id=o.staff_id)
  and exists(select 1 from public.staff s left join public.staff_workdays w on w.staff_id=s.id and w.salon_id=p_salon and w.work_date=day
   where s.id=o.staff_id and s.salon_id=p_salon and s.is_active and s.pos_enabled and (s.account_user_id is not null or s.user_id is not null)
   and coalesce(w.status,'not_checked_in') not in ('checked_out','auto_checked_out','unavailable')
   and (not coalesce((select staff_check_in_enabled from public.pos_settings where salon_id=p_salon),false) or w.status='working')
   and exists(select 1 from public.staff_service_assignments capability where capability.staff_id=s.id and capability.salon_id=p_salon and capability.service_id=a.service_id and capability.is_active
    and (capability.effective_start_date is null or capability.effective_start_date<=day) and (capability.effective_end_date is null or capability.effective_end_date>=day)))
  and not exists(select 1 from public.service_relay_offers prior where prior.visit_id=booked.id and prior.staff_id=a.staff_id
   and prior.status in ('declined','expired') and prior.assignment_revision=a.assignment_revision
   and (prior.booking_line_id=a.booking_line_id or (prior.booking_line_id is null and prior.requested_service_id=a.service_id))));
 for t in select r.*,v.appointment_id from public.service_relay_tickets r join public.customer_visits v on v.id=r.visit_id and v.salon_id=r.salon_id
  where r.salon_id=p_salon and r.status in ('waiting','in_service') and (not r.scan_mode or v.appointment_id is not null)
  and v.day_reset_at is null and v.ticket_id is null and public.customer_visit_has_arrived(v)
  and v.status in ('waiting','in_service','checkout')
  order by (v.appointment_id is null),v.checked_in_at,r.queue_number for update of r
 loop
  if exists(select 1 from public.service_relay_offers where visit_id=t.visit_id and status in ('offered','working')) then continue; end if;
  next_service:=null;bound_line:=null;bound_staff:=null;bound_revision:=0;chosen:=null;
  if t.appointment_id is not null then
   select a.booking_line_id,a.service_id,a.staff_id,a.assignment_revision into bound_line,next_service,bound_staff,bound_revision
   from public.appointment_visit_next_assignment(t.visit_id) a;
  else
   select vs.service_id into next_service from public.customer_visit_services vs where vs.visit_id=t.visit_id
    and not exists(select 1 from public.service_relay_offers o where o.visit_id=t.visit_id and o.status='done'
     and (o.requested_service_id=vs.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=vs.service_id)))
    order by vs.sort_order,vs.id limit 1;
  end if;
  if next_service is null then
   if exists(select 1 from public.service_relay_offers where visit_id=t.visit_id and status='done') then
    update public.service_relay_tickets set status='checkout',revision=revision+1 where visit_id=t.visit_id;
    update public.customer_visits set status='checkout' where id=t.visit_id;
   end if;
   continue;
  end if;
  -- A booked client waits for the booked staff. Decline, expiry, attendance or
  -- a busy staff member never turn that appointment into a rotation walk-in.
  select s.id into chosen from public.staff s left join public.staff_workdays w on w.staff_id=s.id and w.salon_id=p_salon and w.work_date=day
  where s.salon_id=p_salon and s.is_active and s.pos_enabled and (s.account_user_id is not null or s.user_id is not null)
  and (t.appointment_id is null or bound_staff is null or s.id=bound_staff)
  and coalesce(w.status,'not_checked_in') not in ('checked_out','auto_checked_out','unavailable')
  and (not coalesce((select staff_check_in_enabled from public.pos_settings where salon_id=p_salon),false) or w.status='working')
  and exists(select 1 from public.staff_service_assignments a where a.staff_id=s.id and a.salon_id=p_salon and a.service_id=next_service and a.is_active
   and (a.effective_start_date is null or a.effective_start_date<=day) and (a.effective_end_date is null or a.effective_end_date>=day))
  and not exists(select 1 from public.service_relay_offers o where o.staff_id=s.id and o.status in ('offered','working'))
  and not exists(select 1 from public.service_relay_offers o where o.visit_id=t.visit_id and o.staff_id=s.id and o.status in ('declined','expired') and not o.priority_released
   and (case when t.appointment_id is null then o.requested_service_id=next_service
    else (o.booking_line_id=bound_line or (o.booking_line_id is null and o.requested_service_id=next_service)) and o.assignment_revision=bound_revision end))
  order by coalesce(w.queue_turn_count,(select count(*) from public.pos_ticket_item_turn_parts p where p.staff_id=s.id and p.salon_id=p_salon and p.work_date=day and p.turn_type='large'))+public.pos_service_relay_pending_turns(p_salon,s.id),
   w.check_in_sequence nulls last,s.display_name,s.id limit 1;
  if chosen is not null then
   insert into public.service_relay_offers(visit_id,staff_id,requested_service_id,booking_line_id,assignment_revision)
    values(t.visit_id,chosen,next_service,bound_line,coalesce(bound_revision,0));
  end if;
 end loop;
end $$;
revoke all on function public.pos_dispatch_service_relay(uuid) from public,anon,authenticated;

-- Confirming an old scheduled row reuses its identity but records its real
-- arrival time. Its caller/workspace refresh dispatches after check-in has
-- released the identity lock, preserving the existing lock ordering.
do $arrival$
declare d text;anchor text;
begin
 d:=pg_get_functiondef('public.confirm_customer_visit_arrival(uuid,jsonb)'::regprocedure);
 anchor:='update customer_visits set status=status,source=';
 if strpos(d,anchor)=0 then raise exception 'Review installed arrival timestamp boundary';end if;
 d:=replace(d,anchor,'update customer_visits set checked_in_at=case when public.customer_visit_has_arrived(v) then checked_in_at else statement_timestamp() end,status=status,source=');
 execute d;
end $arrival$;

-- Actual appointment arrivals enter booked dispatch. Walk-in scan workflows
-- retain their current explicit connection mode and nonfinancial identity.
do $arrival_ticket$
declare d text;
begin
 d:=pg_get_functiondef('public.phone_checkin_ensure_visit_ticket()'::regprocedure);
 if strpos(d,'values(new.id,new.salon_id,true,new.status)')=0 then raise exception 'Review installed check-in ticket mode';end if;
 execute replace(d,'values(new.id,new.salon_id,true,new.status)','values(new.id,new.salon_id,new.appointment_id is null,new.status)');
end $arrival_ticket$;

-- Keep all return shapes/ACLs and installed day-reset wrappers. Filter before
-- limits, then preserve appointment-first ordering in downstream aggregates.
do $queues$
declare d text;item record;
begin
 d:=pg_get_functiondef('public.customer_visit_queue_rows_before_due(uuid,integer)'::regprocedure);
 if strpos(d,'and visits.status = ''waiting''')=0 or strpos(d,'order by visits.checked_in_at asc, visits.id asc')=0 then raise exception 'Review installed queue boundary';end if;
 d:=replace(d,'and visits.status = ''waiting''','and visits.status = ''waiting'' and visits.day_reset_at is null and public.customer_visit_has_arrived(visits)');
 d:=replace(d,'order by visits.checked_in_at asc, visits.id asc','order by (visits.appointment_id is null), visits.checked_in_at asc, visits.id asc');
 d:=replace(d,'bookings.staff_id,'||chr(10)||'      (array_agg', '(select a.staff_id from public.appointment_visit_assignments(visits.id) a order by a.display_order,a.booking_line_id limit 1),'||chr(10)||'      (array_agg');
 d:=replace(d,'coalesce(booking_staff.display_name, min(line_staff.display_name)) as assigned_staff_name','coalesce((select a.staff_name from public.appointment_visit_assignments(visits.id) a order by a.display_order,a.booking_line_id limit 1), booking_staff.display_name, min(line_staff.display_name)) as assigned_staff_name');
 execute d;
 for item in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  and p.proname in ('get_pos_portable_waiting_queue','get_pos_portable_desk_data','get_owner_pos_data','get_owner_pos_data_before_day_reset','get_pos_workspace_data','get_pos_workspace_data_before_day_reset','owner_waiting_reminders','staff_scan_workspace','service_relay_workspace_before_day_reset')
 loop
  d:=pg_get_functiondef(item.oid);
  d:=replace(d,'order by queue.checked_in_at, queue.id','order by (queue.appointment_id is null), queue.checked_in_at, queue.id');
  d:=replace(d,'order by v.checked_in_at,v.id','order by (v.appointment_id is null),v.checked_in_at,v.id');
  d:=replace(d,'where v.salon_id=p_salon and v.ticket_id is null','where public.customer_visit_has_arrived(v) and v.day_reset_at is null and v.salon_id=p_salon and v.ticket_id is null');
  d:=replace(d,'where v.salon_id=p_salon'||chr(10)||'  and v.status','where public.customer_visit_has_arrived(v) and v.day_reset_at is null and v.salon_id=p_salon'||chr(10)||'  and v.status');
  d:=replace(d,'v.status=''waiting''','v.status=''waiting'' and public.customer_visit_has_arrived(v)');
  execute d;
 end loop;
 -- Portable protocol 2 used a separate UNION of due bookings. Keep the CTE
 -- projection for binary/API compatibility but make it empty unconditionally.
 d:=pg_get_functiondef('public.get_pos_portable_waiting_queue_v2(uuid,text)'::regprocedure);
 if strpos(d,'), eligible_bookings as (')=0 or strpos(d,'where b.salon_id=salon and c.status=''active''')=0 then raise exception 'Review protocol-2 appointment admission';end if;
 d:=replace(d,'where b.salon_id=salon and c.status=''active''','where false and b.salon_id=salon and c.status=''active''');
 d:=replace(d,'where v.salon_id=salon and v.status=''waiting''','where public.customer_visit_has_arrived(v) and v.day_reset_at is null and v.salon_id=salon and v.status=''waiting''');
 d:=replace(d,'order by queue_at,queue_id','order by (item->>''appointmentId'' is null),queue_at,queue_id');
 d:=replace(d,'''assignedStaffId'',v.staff_id,''assignedStaffName'',(select display_name from staff where id=v.staff_id and salon_id=salon)',
  '''assignedStaffId'',coalesce((select a.staff_id from public.appointment_visit_assignments(v.id) a order by a.display_order,a.booking_line_id limit 1),v.staff_id),''assignedStaffName'',coalesce((select a.staff_name from public.appointment_visit_assignments(v.id) a order by a.display_order,a.booking_line_id limit 1),(select display_name from staff where id=v.staff_id and salon_id=salon))');
 execute d;
end $queues$;

-- An old cached scheduled-only Waiting card cannot itself confirm arrival.
do $stale_selection$
declare d text;anchor text;
begin
 d:=pg_get_functiondef('public.prepare_owner_waiting_visit(uuid,uuid)'::regprocedure);
 anchor:=' v:=confirm_customer_visit_arrival(v.id);';
 if strpos(d,anchor)=0 then raise exception 'Review Owner Waiting selection boundary';end if;
 execute replace(d,anchor,' if not public.customer_visit_has_arrived(v) then raise exception ''This customer has not checked in. Refresh Waiting.'';end if;'||chr(10)||anchor);
end $stale_selection$;

-- Add the same assignment projection to the existing ticket shape; no browser
-- receives direct access to the private assignment tables.
do $payload$
declare d text;anchor text:='''appointmentId'',v.appointment_id,';
begin
 d:=pg_get_functiondef('public.service_relay_payload(uuid)'::regprocedure);
 if strpos(d,anchor)=0 then raise exception 'Review appointment ticket payload';end if;
 d:=replace(d,anchor,anchor||'''appointmentAssignments'',public.appointment_visit_assignment_json(v.id),');
 d:=replace(d,'''id'',l.id,','''id'',l.id,''bookingLineId'',l.booking_line_id,');
 d:=replace(d,'''id'',o.id,','''id'',o.id,''bookingLineId'',o.booking_line_id,');
 execute d;
end $payload$;

create function public.get_appointment_visit_assignment(p_salon uuid,p_visit uuid,p_key uuid default null,p_signature text default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v public.customer_visits;day date:=public.get_salon_business_date(p_salon);
begin
 if not coalesce(public.user_has_salon_permission(p_salon,array['tickets.manage']),false)
 and not coalesce(public.pos_portable_access_salon_id(p_key,p_signature)=p_salon and public.pos_portable_access_has_capability(p_key,p_signature,'portable.pos.use'),false) then raise exception 'POS access required' using errcode='42501';end if;
 select * into v from public.customer_visits where id=p_visit and salon_id=p_salon and day_reset_at is null;
 if v.id is null or v.appointment_id is null or not public.customer_visit_has_arrived(v) or v.status not in ('waiting','in_service','checkout') or v.ticket_id is not null then raise exception 'This appointment check-in is no longer available.';end if;
 return jsonb_build_object('ticket',public.service_relay_payload(v.id),'appointmentAssignments',public.appointment_visit_assignment_json(v.id),
  'revision',coalesce((select revision from public.appointment_visit_assignment_state where visit_id=v.id),0),
  'staff',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.display_name,'serviceIds',coalesce((select jsonb_agg(a.service_id order by a.service_id) from public.staff_service_assignments a
   where a.staff_id=s.id and a.salon_id=p_salon and a.is_active and (a.effective_start_date is null or a.effective_start_date<=day) and (a.effective_end_date is null or a.effective_end_date>=day)),'[]'::jsonb)) order by s.display_name,s.id)
   from public.staff s where s.salon_id=p_salon and s.is_active and s.pos_enabled),'[]'::jsonb));
end $$;

create function public.reassign_appointment_visit_staff(p_salon uuid,p_visit uuid,p_staff uuid,p_expected integer,p_booking_line uuid default null,p_key uuid default null,p_signature text default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v public.customer_visits;a record;current_revision integer;changed integer:=0;day date:=public.get_salon_business_date(p_salon);
begin
 -- Reuse the exact desk authority and availability checks used by the read.
 perform public.get_appointment_visit_assignment(p_salon,p_visit,p_key,p_signature);
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||p_salon::text,0));
 select * into v from public.customer_visits where id=p_visit and salon_id=p_salon for update;
 if v.ticket_id is not null or v.status not in ('waiting','in_service','checkout') or not public.customer_visit_has_arrived(v) then raise exception 'This appointment check-in changed. Refresh Waiting.';end if;
 insert into public.appointment_visit_assignment_state(visit_id) values(v.id) on conflict do nothing;
 select revision into current_revision from public.appointment_visit_assignment_state where visit_id=v.id for update;
 if p_expected is null or p_expected<>current_revision then raise exception 'Staff assignment changed. Refresh before choosing staff.';end if;
 if not exists(select 1 from public.staff where id=p_staff and salon_id=p_salon and is_active and pos_enabled) then raise exception 'Staff is not available.';end if;
 for a in select * from public.appointment_visit_assignments(v.id) where p_booking_line is null or booking_line_id=p_booking_line
 loop
  if exists(select 1 from public.service_relay_offers o where o.visit_id=v.id and (o.status='working' or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id))
   and (o.booking_line_id=a.booking_line_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.booking_line_id=a.booking_line_id)
    or (o.booking_line_id is null and o.staff_id=a.staff_id and (o.requested_service_id=a.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=a.service_id and l.booking_line_id is null))))) then
   raise exception 'This service already has work or a price. Finish or correct that work in its ticket before changing staff.';
  end if;
  if not exists(select 1 from public.staff_service_assignments s where s.salon_id=p_salon and s.staff_id=p_staff and s.service_id=a.service_id and s.is_active
   and (s.effective_start_date is null or s.effective_start_date<=day) and (s.effective_end_date is null or s.effective_end_date>=day)) then raise exception 'This service is not enabled for the selected staff member.';end if;
  insert into public.appointment_visit_staff_overrides(visit_id,booking_line_id,staff_id,revision,changed_by)
   values(v.id,a.booking_line_id,p_staff,current_revision+1,public.current_public_user_id())
   on conflict(visit_id,booking_line_id) do update set staff_id=excluded.staff_id,revision=excluded.revision,changed_at=statement_timestamp(),changed_by=excluded.changed_by,source='manual';
  update public.service_relay_offers set status='expired' where visit_id=v.id and status='offered'
   and (booking_line_id=a.booking_line_id or (booking_line_id is null and requested_service_id=a.service_id));
  changed:=changed+1;
 end loop;
 if changed=0 then raise exception 'This booked service is no longer available.';end if;
 update public.appointment_visit_assignment_state set revision=current_revision+1 where visit_id=v.id;
 update public.service_relay_tickets set revision=revision+1 where visit_id=v.id;
 perform public.pos_dispatch_service_relay(p_salon);
 return public.get_appointment_visit_assignment(p_salon,p_visit,p_key,p_signature);
end $$;
revoke all on function public.get_appointment_visit_assignment(uuid,uuid,uuid,text),public.reassign_appointment_visit_staff(uuid,uuid,uuid,integer,uuid,uuid,text) from public;
grant execute on function public.get_appointment_visit_assignment(uuid,uuid,uuid,text),public.reassign_appointment_visit_staff(uuid,uuid,uuid,integer,uuid,uuid,text) to anon,authenticated;

-- Old unaccepted scheduled-only offers are invalidated once, without deleting
-- rows, changing real attendance, completing work or touching payments.
update public.service_relay_offers o set status='expired' from public.customer_visits v
where v.id=o.visit_id and o.status='offered' and not public.customer_visit_has_arrived(v);

-- Per-service prefills must not put every booked line on the booking header's
-- staff. Ambiguous repeated services expose no arbitrary staff selection.
do $requested_services$
declare d text;anchor text:='''sortOrder'', visit_services.sort_order';
begin
 d:=pg_get_functiondef('public.customer_visit_requested_services_json(uuid)'::regprocedure);
 if strpos(d,anchor)=0 then raise exception 'Review requested-service staff projection';end if;
 d:=replace(d,anchor,anchor||', ''assignedStaffId'',(select case when count(distinct a.staff_id)=1 and count(*)=count(a.staff_id) then min(a.staff_id::text)::uuid end from public.appointment_visit_assignments(visits.id) a where a.service_id=services.id), ''assignedStaffName'',(select case when count(distinct a.staff_id)=1 and count(*)=count(a.staff_id) then min(a.staff_name) end from public.appointment_visit_assignments(visits.id) a where a.service_id=services.id)');
 execute d;
 d:=pg_get_functiondef('public.customer_visit_queue_rows_before_due(uuid,integer)'::regprocedure);
 anchor:='coalesce(requested.requested_services, ''[]''::jsonb) as requested_services';
 if strpos(d,anchor)=0 then raise exception 'Review canonical queue requested-service projection';end if;
 execute replace(d,anchor,'public.customer_visit_requested_services_json(visits.id) as requested_services');
end $requested_services$;

-- Staff can add a new service they are enabled to perform. A service already
-- booked to another staff member cannot be claimed through a save payload.
create function public.assert_appointment_visit_staff(p_salon uuid,p_visit uuid,p_staff uuid,p_service uuid default null) returns void
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v public.customer_visits;
begin
 select * into v from public.customer_visits where id=p_visit and salon_id=p_salon;
 if v.id is null or not public.customer_visit_has_arrived(v) or v.day_reset_at is not null then raise exception 'This customer has not checked in or this visit is no longer available.';end if;
 if v.appointment_id is null then return;end if;
 if not exists(select 1 from public.appointment_visit_assignments(v.id) a where a.staff_id=p_staff or a.staff_id is null) then
  raise exception 'This appointment is assigned to another staff member. Ask the front desk to change staff.';end if;
 if p_service is null then
  if not exists(select 1 from public.appointment_visit_assignments(v.id) a where a.staff_id=p_staff or a.staff_id is null) then
   raise exception 'This appointment is assigned to another staff member. Ask the front desk to change staff.';end if;
 elsif exists(select 1 from public.appointment_visit_assignments(v.id) a where a.service_id=p_service)
  and not exists(select 1 from public.appointment_visit_assignments(v.id) a where a.service_id=p_service and a.staff_id=p_staff) then
  raise exception 'This booked service is assigned to another staff member. Ask the front desk to change staff.';
 end if;
end $$;
revoke all on function public.assert_appointment_visit_staff(uuid,uuid,uuid,uuid) from public,anon,authenticated;

do $staff_entry_guards$
declare d text;signature text;anchor text;
begin
 foreach signature in array array['public.staff_scan_connect(uuid,uuid)','public.service_relay_claim(uuid,text)','public.service_relay_respond(uuid,uuid,boolean)'] loop
  d:=pg_get_functiondef(signature::regprocedure);
  if signature='public.staff_scan_connect(uuid,uuid)' then
   anchor:=' if coalesce((select staff_check_in_enabled';
   if strpos(d,anchor)=0 then raise exception 'Review Scan assignment validation';end if;
   d:=replace(d,anchor,' perform public.assert_appointment_visit_staff(p_salon,p_visit,actor);'||chr(10)||anchor);
  elsif signature='public.service_relay_claim(uuid,text)' then
   anchor:=' if exists(select 1 from service_relay_offers where visit_id=t.visit_id and staff_id=actor and status=''working'')';
   if strpos(d,anchor)=0 then raise exception 'Review claim assignment validation';end if;
   d:=replace(d,anchor,' perform public.assert_appointment_visit_staff(p_salon,t.visit_id,actor);'||chr(10)||anchor);
  else
   anchor:=' if o.status=(case when p_accept';
   if strpos(d,anchor)=0 then raise exception 'Review offer response assignment validation';end if;
   d:=replace(d,anchor,' perform public.assert_appointment_visit_staff(p_salon,t.visit_id,actor,o.requested_service_id);'||chr(10)||anchor);
  end if;
  execute d;
 end loop;
 foreach signature in array array['public.staff_scan_save(uuid,uuid,jsonb,boolean,integer)','public.service_relay_save(uuid,uuid,jsonb,boolean,integer)'] loop
  d:=pg_get_functiondef(signature::regprocedure);
  anchor:=' for line in select value from jsonb_array_elements(p_lines) loop';
  if strpos(d,anchor)=0 then raise exception 'Review staff save service assignment boundary: %',signature;end if;
  d:=replace(d,anchor,anchor||chr(10)||'  perform public.assert_appointment_visit_staff(p_salon,t.visit_id,actor,(line->>''serviceId'')::uuid);');
  if signature='public.staff_scan_save(uuid,uuid,jsonb,boolean,integer)' then
   anchor:=' return service_relay_payload(t.visit_id);';
   d:=replace(d,anchor,' if exists(select 1 from public.customer_visits v where v.id=t.visit_id and v.appointment_id is not null) and p_done and exists(select 1 from public.appointment_visit_next_assignment(t.visit_id)) and not exists(select 1 from public.service_relay_offers active_offer where active_offer.visit_id=t.visit_id and active_offer.status in (''offered'',''working'')) then'||chr(10)||
    '  update public.service_relay_tickets set status=''waiting'' where visit_id=t.visit_id;update public.customer_visits set status=''waiting'' where id=t.visit_id;perform public.pos_dispatch_service_relay(p_salon);end if;'||chr(10)||anchor);
  end if;
  execute d;
 end loop;
end $staff_entry_guards$;

-- POS already permits explicit correction of priced lines. Preserve that
-- workflow while recording its selected staff as the visit's manual binding.
-- This private wrapper runs under the same salon lock and rolls back together
-- with the installed validation/save when any line is invalid.
do $desk_pending_offers$
declare d text;anchor text;
begin
 d:=pg_get_functiondef('public.staff_scan_desk_save(uuid,uuid,integer,jsonb,uuid,text)'::regprocedure);
 anchor:='update service_relay_offers set status=''expired'' where visit_id=p_visit and status=''offered'';';
 if strpos(d,anchor)=0 then raise exception 'Review desk pending-service ownership';end if;
 execute replace(d,anchor,'update service_relay_offers pending set status=''expired'' where visit_id=p_visit and status=''offered'' and (not exists(select 1 from public.customer_visits v where v.id=p_visit and v.appointment_id is not null) or exists(select 1 from jsonb_array_elements(p_lines) x where x->>''serviceId''=pending.requested_service_id::text));');
end $desk_pending_offers$;
alter function public.staff_scan_desk_save(uuid,uuid,integer,jsonb,uuid,text) rename to staff_scan_desk_save_before_appointment_assignment;
revoke all on function public.staff_scan_desk_save_before_appointment_assignment(uuid,uuid,integer,jsonb,uuid,text) from public,anon,authenticated,service_role;
create function public.staff_scan_desk_save(p_salon uuid,p_visit uuid,p_expected integer,p_lines jsonb,p_key uuid default null,p_signature text default null) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v public.customer_visits;a record;selected uuid;selection_count integer;line_count integer;rev integer;did_change boolean:=false;
begin
 if not coalesce(public.user_has_salon_permission(p_salon,array['tickets.manage']),false)
 and not coalesce(public.pos_portable_access_salon_id(p_key,p_signature)=p_salon and public.pos_portable_access_has_capability(p_key,p_signature,'portable.pos.use'),false) then raise exception 'Not authorized';end if;
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||p_salon::text,0));
 select * into v from public.customer_visits where id=p_visit and salon_id=p_salon for update;
 if v.id is null or not public.customer_visit_has_arrived(v) then raise exception 'This customer has not checked in.';end if;
 if v.appointment_id is not null and p_lines is not null and jsonb_typeof(p_lines)='array' then
  insert into public.appointment_visit_assignment_state(visit_id) values(v.id) on conflict do nothing;
  select revision into rev from public.appointment_visit_assignment_state where visit_id=v.id for update;
  for a in select * from public.appointment_visit_assignments(v.id) loop
   selected:=null;
   select count(distinct x->>'staffId'),min(x->>'staffId')::uuid into selection_count,selected from jsonb_array_elements(p_lines) x
    where x->>'bookingLineId'=a.booking_line_id::text;
   if selection_count=0 then
    select count(*) into line_count from public.appointment_visit_assignments(v.id) z where z.service_id=a.service_id;
    select count(distinct x->>'staffId'),min(x->>'staffId')::uuid into selection_count,selected from jsonb_array_elements(p_lines) x where x->>'serviceId'=a.service_id::text;
    if line_count>1 then
     if selection_count>0 and not exists(select 1 from jsonb_array_elements(p_lines) x where x->>'serviceId'=a.service_id::text and x->>'staffId'=a.staff_id::text) then
      raise exception 'This service has multiple booked staff. Use Change staff for its specific booked line before saving.';
     end if;
     selected:=a.staff_id;selection_count:=case when selection_count=0 then 0 else 1 end;
    end if;
   end if;
   if selection_count>1 then raise exception 'Choose one staff member for this booked service.';end if;
   if selected is not null and selected is distinct from a.staff_id then
    if not exists(select 1 from public.staff s join public.staff_service_assignments x on x.staff_id=s.id and x.salon_id=s.salon_id
     where s.id=selected and s.salon_id=p_salon and s.is_active and s.pos_enabled and x.service_id=a.service_id and x.is_active
     and (x.effective_start_date is null or x.effective_start_date<=public.get_salon_business_date(p_salon)) and (x.effective_end_date is null or x.effective_end_date>=public.get_salon_business_date(p_salon))) then raise exception 'This service is not enabled for the selected staff member.';end if;
    insert into public.appointment_visit_staff_overrides(visit_id,booking_line_id,staff_id,revision,changed_by) values(v.id,a.booking_line_id,selected,rev+1,public.current_public_user_id())
     on conflict(visit_id,booking_line_id) do update set staff_id=excluded.staff_id,revision=excluded.revision,changed_at=statement_timestamp(),changed_by=excluded.changed_by,source='manual';
    update public.service_relay_offers set status='expired' where visit_id=v.id and status='offered' and (booking_line_id=a.booking_line_id or (booking_line_id is null and requested_service_id=a.service_id));
    did_change:=true;
   end if;
  end loop;
  if did_change then update public.appointment_visit_assignment_state set revision=rev+1 where visit_id=v.id;end if;
 end if;
 perform public.staff_scan_desk_save_before_appointment_assignment(p_salon,p_visit,p_expected,p_lines,p_key,p_signature);
 if v.appointment_id is not null and exists(select 1 from public.appointment_visit_next_assignment(v.id))
  and not exists(select 1 from public.service_relay_offers o where o.visit_id=v.id and o.status in ('offered','working')) then
  update public.service_relay_tickets set status='waiting' where visit_id=v.id;
  update public.customer_visits set status='waiting' where id=v.id;
  perform public.pos_dispatch_service_relay(p_salon);
 end if;
end $$;
revoke all on function public.staff_scan_desk_save(uuid,uuid,integer,jsonb,uuid,text) from public;
grant execute on function public.staff_scan_desk_save(uuid,uuid,integer,jsonb,uuid,text) to anon,authenticated;

-- Preserve the day-reset wrapper's filter and its established authorization,
-- while giving all clients the same stable priority order and hiding old due
-- admissions from the shared workspace as well as Waiting.
do $workspace_order$
declare d text;anchor text;
begin
 d:=pg_get_functiondef('public.service_relay_workspace(uuid,boolean,uuid,text)'::regprocedure);
 anchor:='jsonb_agg(j.value) from jsonb_array_elements(original->''tickets'') j(value)';
 if strpos(d,anchor)=0 then raise exception 'Review shared workspace day-reset wrapper';end if;
 d:=replace(d,anchor,'jsonb_agg(j.value order by (v.appointment_id is null),v.checked_in_at,t.queue_number) from jsonb_array_elements(original->''tickets'') j(value)');
 anchor:='where (t.created_at at time zone';
 if strpos(d,anchor)=0 then raise exception 'Review shared workspace visit filter';end if;
 d:=replace(d,anchor,'join public.customer_visits v on v.id=t.visit_id and public.customer_visit_has_arrived(v) and v.day_reset_at is null '||anchor);
 execute d;
end $workspace_order$;

notify pgrst,'reload schema';
commit;
