begin;
alter table public.pos_tickets add column day_reset_at timestamptz check(day_reset_at is null or status='cancelled');
alter table public.customer_visits add column day_reset_at timestamptz check(day_reset_at is null or status='cancelled');
alter table public.bookings add column day_reset_at timestamptz check(day_reset_at is null or status='cancelled');
create or replace function public.capture_staff_ticket_edit() returns trigger
language plpgsql security definer set search_path=public as $$
declare
  b jsonb := to_jsonb(old); a jsonb := case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new) end;
  before_data jsonb; after_data jsonb; keys text[]; sid uuid; tid uuid; day date; actor uuid;
  owner_staff uuid; zone text;
begin
  if tg_table_name='pos_tickets' and a->>'day_reset_at' is not null and b->>'status'='open' then return null;end if;
  if tg_table_name='pos_ticket_items' then
    keys:=array['service_name_snapshot','quantity','unit_price','line_total','is_removed','assigned_staff_id'];
    tid:=(b->>'pos_ticket_id')::uuid;
  elsif tg_table_name='pos_ticket_staff_earnings' then
    keys:=array['service_total','tip_amount','total_earning','big_turn_count','small_turn_count','work_date'];
    tid:=(b->>'ticket_id')::uuid;
  else
    keys:=array['status','customer_id','opened_at','closed_at']; tid:=(b->>'id')::uuid;
  end if;
  select coalesce(jsonb_object_agg(key,value),'{}') into before_data from jsonb_each(b) where key=any(keys);
  select coalesce(jsonb_object_agg(key,value),'{}') into after_data from jsonb_each(a) where key=any(keys);
  if before_data=after_data then return null; end if;
  sid:=(b->>'salon_id')::uuid;
  -- Parent deletion cascades must not be blocked by a new audit record.
  if not exists(select 1 from public.locations where id=sid)
    or not exists(select 1 from public.pos_tickets where id=tid and salon_id=sid) then return null; end if;
  zone:=public.get_salon_business_timezone(sid);
  actor:=public.current_public_user_id();
  for owner_staff in
    select distinct v from (
      select (b->>'assigned_staff_id')::uuid as v where tg_table_name='pos_ticket_items'
      union select (a->>'assigned_staff_id')::uuid where tg_table_name='pos_ticket_items'
      union select (b->>'staff_id')::uuid where tg_table_name='pos_ticket_staff_earnings'
      union select (a->>'staff_id')::uuid where tg_table_name='pos_ticket_staff_earnings'
      union select i.assigned_staff_id from public.pos_ticket_items i where tg_table_name='pos_tickets' and i.pos_ticket_id=tid and i.salon_id=sid
      union select e.staff_id from public.pos_ticket_staff_earnings e where tg_table_name='pos_tickets' and e.ticket_id=tid and e.salon_id=sid
    ) x where v is not null
  loop
    if not exists(select 1 from public.staff where id=owner_staff and salon_id=sid) then continue; end if;
    day:=coalesce((b->>'work_date')::date,
      (select min(e.work_date) from public.pos_ticket_staff_earnings e where e.ticket_id=tid and e.staff_id=owner_staff and e.salon_id=sid),
      (coalesce(b->>'created_at',b->>'opened_at')::timestamptz at time zone zone)::date);
    insert into public.staff_ticket_edit_history(salon_id,staff_id,ticket_id,work_date,source,actor_id,actor_name,before_values,after_values)
      values(sid,owner_staff,tid,day,tg_table_name,actor,(select display_name from public.users where id=actor),before_data,after_data);
  end loop;
  return null;
end $$;

alter table public.pos_live_drafts add column draft_business_date date;
create function public.mark_live_draft_business_date() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare today date:=(clock_timestamp() at time zone public.get_salon_business_timezone(new.salon_id))::date; previous date;
begin
 if new.customer is null and new.staff_lines='[]'::jsonb then new.draft_business_date:=null;return new;end if;
 if tg_op='UPDATE' then
  previous:=coalesce(old.draft_business_date,(old.updated_at at time zone public.get_salon_business_timezone(old.salon_id))::date);
  if old.status='draft' and (old.customer is not null or old.staff_lines<>'[]'::jsonb) and previous<today and new.status='draft' then
   raise exception 'A new day has started. Open a new ticket.' using errcode='22023';
  end if;
  if old.status='draft' and (old.customer is not null or old.staff_lines<>'[]'::jsonb) then new.draft_business_date:=previous;return new;end if;
 end if;
 new.draft_business_date:=today;return new;
end;$$;
revoke all on function public.mark_live_draft_business_date() from public,anon,authenticated;
create trigger aa_live_draft_business_date before insert or update on public.pos_live_drafts for each row execute function public.mark_live_draft_business_date();

-- Expire only work without a submitted receipt. No payments, gift/reward
-- ledgers, submitted offline operations or staff earnings are deleted.
create function public.reset_unsubmitted_business_days(p_limit integer default 200) returns integer
language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; stamp timestamptz:=clock_timestamp(); today date; done integer:=0;
begin
 for salon in select distinct salon_id from (
  select salon_id from public.customer_visits where status in ('waiting','in_service','checkout') and (checked_in_at at time zone public.get_salon_business_timezone(salon_id))::date<(stamp at time zone public.get_salon_business_timezone(salon_id))::date
  union select salon_id from public.service_relay_tickets where pos_ticket_id is null and status not in ('completed','cancelled') and (created_at at time zone public.get_salon_business_timezone(salon_id))::date<(stamp at time zone public.get_salon_business_timezone(salon_id))::date
  union select salon_id from public.bookings where status in ('pending','confirmed','scheduled','checked_in','in_service') and (start_at at time zone public.get_salon_business_timezone(salon_id))::date<(stamp at time zone public.get_salon_business_timezone(salon_id))::date
  union select t.salon_id from public.pos_tickets t where not exists(select 1 from public.pos_payments p where p.ticket_id=t.id) and not exists(select 1 from public.gift_card_ledger l where l.ticket_id=t.id) and not exists(select 1 from public.pos_ticket_staff_earnings e where e.ticket_id=t.id) and status='open' and (opened_at at time zone public.get_salon_business_timezone(salon_id))::date<(stamp at time zone public.get_salon_business_timezone(salon_id))::date
  union select salon_id from public.pos_live_drafts where status='draft' and (customer is not null or staff_lines<>'[]'::jsonb) and coalesce(draft_business_date,(updated_at at time zone public.get_salon_business_timezone(salon_id))::date)<(stamp at time zone public.get_salon_business_timezone(salon_id))::date
 ) active order by salon_id limit greatest(1,least(p_limit,1000)) loop
  today:=(stamp at time zone public.get_salon_business_timezone(salon))::date;
  perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
  update public.service_relay_offers o set status='expired' from public.service_relay_tickets t
   where o.visit_id=t.visit_id and t.salon_id=salon and t.pos_ticket_id is null and t.status not in ('completed','cancelled')
   and (t.created_at at time zone public.get_salon_business_timezone(salon))::date<today and o.status in ('offered','working','done');
  update public.service_relay_tickets t set status='cancelled',revision=revision+1
   where t.salon_id=salon and t.pos_ticket_id is null and t.status not in ('completed','cancelled')
   and (t.created_at at time zone public.get_salon_business_timezone(salon))::date<today
   and not exists(select 1 from public.customer_visits v join public.pos_tickets p on p.id=v.ticket_id where v.id=t.visit_id and p.status='closed');
  update public.customer_visits v set status='cancelled',day_reset_at=stamp,cancelled_at=stamp,cancelled_reason='Day ended before submission.'
   where v.salon_id=salon and v.status in ('waiting','in_service','checkout')
   and (v.checked_in_at at time zone public.get_salon_business_timezone(salon))::date<today
   and not exists(select 1 from public.pos_tickets p where p.id=v.ticket_id and p.status='closed');
  update public.bookings b set status='cancelled',day_reset_at=stamp,cancelled_at=stamp,cancellation_reason='Day ended before submission.'
   where b.salon_id=salon and not exists(select 1 from public.pos_tickets p where p.id=b.pos_ticket_id and p.status='closed') and b.status in ('pending','confirmed','scheduled','checked_in','in_service')
   and (b.start_at at time zone public.get_salon_business_timezone(salon))::date<today
   and not exists(select 1 from public.customer_visits v join public.pos_tickets p on p.id=v.ticket_id where v.appointment_id=b.id and p.status='closed');
  update public.pos_tickets t set status='cancelled',day_reset_at=stamp
   where t.salon_id=salon and t.status='open' and (t.opened_at at time zone public.get_salon_business_timezone(salon))::date<today
   and not exists(select 1 from public.pos_payments p where p.ticket_id=t.id)
   and not exists(select 1 from public.gift_card_ledger l where l.ticket_id=t.id)
   and not exists(select 1 from public.pos_ticket_staff_earnings e where e.ticket_id=t.id);
  update public.pos_live_drafts d set customer=null,staff_lines='[]'::jsonb,selected_staff_id=null,tip=0,subtotal=0,total=0,discount=0,tax=0,total_before_tip=0,receipt='{}'::jsonb,version=version+1,customer_version=customer_version+1,updated_at=stamp
   where d.salon_id=salon and d.status='draft' and coalesce(d.draft_business_date,(d.updated_at at time zone public.get_salon_business_timezone(salon))::date)<today;
  done:=done+1;
 end loop;
 return done;
end;$$;
revoke all on function public.reset_unsubmitted_business_days(integer) from public,anon,authenticated;
grant execute on function public.reset_unsubmitted_business_days(integer) to service_role;

-- Reject old work immediately, including the gap before the scheduled reset.
-- New backdated receipts from already-submitted durable offline operations
-- remain governed by their existing idempotent replay/recovery contract.
create function public.guard_unsubmitted_day() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare day date; salon uuid:=old.salon_id;
begin
 if tg_table_name='service_relay_tickets' then
  day:=(old.created_at at time zone public.get_salon_business_timezone(salon))::date;
  if old.pos_ticket_id is not null or old.status='completed' or new.status='cancelled' then return new;end if;
 elsif tg_table_name='pos_tickets' then
  day:=(old.opened_at at time zone public.get_salon_business_timezone(salon))::date;
  if old.status<>'open' or new.status<>'closed' then return new;end if;
 else return new;
 end if;
 if day<(clock_timestamp() at time zone public.get_salon_business_timezone(salon))::date then raise exception 'This unfinished ticket ended with the previous day. Start a new ticket.' using errcode='22023';end if;
 return new;
end;$$;
revoke all on function public.guard_unsubmitted_day() from public,anon,authenticated;
create trigger aa_unsubmitted_day before update on public.service_relay_tickets for each row execute function public.guard_unsubmitted_day();
create trigger aa_unsubmitted_day before update on public.pos_tickets for each row execute function public.guard_unsubmitted_day();

alter function public.service_relay_workspace(uuid,boolean,uuid,text) rename to service_relay_workspace_before_day_reset;
revoke all on function public.service_relay_workspace_before_day_reset(uuid,boolean,uuid,text) from public,anon,authenticated,service_role;
create function public.service_relay_workspace(p_salon uuid,p_desk boolean default false,p_key uuid default null,p_signature text default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare original jsonb;
begin
 original:=public.service_relay_workspace_before_day_reset(p_salon,p_desk,p_key,p_signature);
 return original||jsonb_build_object('tickets',coalesce((select jsonb_agg(j.value) from jsonb_array_elements(original->'tickets') j(value)
  join public.service_relay_tickets t on t.visit_id=(j.value->>'visitId')::uuid and t.salon_id=p_salon
  where (t.created_at at time zone public.get_salon_business_timezone(p_salon))::date=public.get_salon_business_date(p_salon)),'[]'::jsonb));
end;$$;
revoke all on function public.service_relay_workspace(uuid,boolean,uuid,text) from public;
grant execute on function public.service_relay_workspace(uuid,boolean,uuid,text) to anon,authenticated;

-- Keep Portable verification counts aligned with the Owner report after reset.
alter function public.get_pos_portable_report_data(uuid,text,date) rename to get_pos_portable_report_before_day_reset;
revoke all on function public.get_pos_portable_report_before_day_reset(uuid,text,date) from public,anon,authenticated,service_role;
create function public.get_pos_portable_report_data(p_key_id uuid,p_session_signature text,p_report_date date default current_date) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare original jsonb; salon uuid; zone text; tickets integer; submitted integer;
begin
 original:=public.get_pos_portable_report_before_day_reset(p_key_id,p_session_signature,p_report_date);
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);zone:=public.get_salon_business_timezone(salon);
 select count(*),count(*) filter(where status='closed') into tickets,submitted from public.pos_tickets where salon_id=salon and day_reset_at is null and (opened_at at time zone zone)::date=p_report_date;
 return original||jsonb_build_object('totals',coalesce(original->'totals','{}'::jsonb)||jsonb_build_object('ticketCount',tickets,'finalizedTicketCount',submitted));
end;$$;
revoke all on function public.get_pos_portable_report_data(uuid,text,date) from public;
grant execute on function public.get_pos_portable_report_data(uuid,text,date) to anon,authenticated;

do $$begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  -- Install inactive atomically. A coordinator activates this exact job only
  -- after the final notification guards and combined release are verified.
  perform cron.alter_job(cron.schedule('reylumi-unsubmitted-day-reset','* * * * *','select public.reset_unsubmitted_business_days(200);'),active:=false);
 end if;
end;$$;
notify pgrst,'reload schema';
commit;
