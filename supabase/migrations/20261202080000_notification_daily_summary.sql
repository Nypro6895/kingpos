begin;
-- These tables are delivery metadata. Source financial rows and reconciliation
-- formulas are never written or duplicated by the notification pipeline.
create table public.notification_daily_checkpoints (
 salon_id uuid not null references public.locations(id),business_date date not null,
 fingerprint text not null,updated_at timestamptz not null default now(),
 primary key(salon_id,business_date)
);
create table public.notification_daily_pending_dates (
 salon_id uuid not null references public.locations(id),business_date date not null,
 available_at timestamptz not null,queued_at timestamptz not null default now(),
 primary key(salon_id,business_date)
);
create index notification_daily_pending_due on public.notification_daily_pending_dates(available_at,salon_id,business_date);
alter table public.notification_daily_checkpoints enable row level security;
alter table public.notification_daily_pending_dates enable row level security;
revoke all on public.notification_daily_checkpoints,public.notification_daily_pending_dates from public,anon,authenticated;
grant all on public.notification_daily_checkpoints,public.notification_daily_pending_dates to service_role;

create function public.notification_daily_difference_facts(p_salon uuid,p_date date) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('expectedService',r->'expectedService','actualService',r->'actualService','serviceDifference',r->'serviceDifference')
 from (select public.daily_input_reconciliation_values(p_salon,p_date) as r) canonical;
$$;
revoke all on function public.notification_daily_difference_facts(uuid,date) from public,anon,authenticated;

create function public.notification_queue_daily_date(p_salon uuid,p_date date) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_salon is null or p_date is null then return;end if;
 insert into public.notification_daily_pending_dates(salon_id,business_date,available_at)
 values(p_salon,p_date,greatest(now(),(p_date+1)::timestamp at time zone public.get_salon_business_timezone(p_salon)))
 on conflict(salon_id,business_date) do update set queued_at=now(),available_at=least(notification_daily_pending_dates.available_at,excluded.available_at);
end;$$;
revoke all on function public.notification_queue_daily_date(uuid,date) from public,anon,authenticated;

create function public.notification_daily_source_changed() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; day date;
begin
 if tg_table_name='pos_daily_closings' then
  salon:=case when tg_op='DELETE' then old.salon_id else new.salon_id end;
  day:=case when tg_op='DELETE' then old.report_date else new.report_date end;
  if tg_op='UPDATE' and (old.salon_id is distinct from new.salon_id or old.report_date is distinct from new.report_date) then
   perform public.notification_queue_daily_date(old.salon_id,old.report_date);
  end if;
 else
  salon:=new.salon_id;day:=new.business_date;
 end if;
 perform public.notification_queue_daily_date(salon,day);
 return null;
exception when others then
 raise warning 'Daily notification metadata unavailable, SQLSTATE %',SQLSTATE;return null;
end;$$;
revoke all on function public.notification_daily_source_changed() from public,anon,authenticated;
create trigger notification_daily_report_changed after insert or update or delete on public.pos_daily_closings for each row execute function public.notification_daily_source_changed();
create trigger notification_daily_financial_event after insert on public.financial_input_events for each row execute function public.notification_daily_source_changed();

-- Establish a quiet baseline before enabling delivery. Existing past imbalances
-- remain in Owner Attention; installing push never emits a historic backlog.
insert into public.notification_daily_checkpoints(salon_id,business_date,fingerprint)
select c.salon_id,c.report_date,md5(public.notification_daily_difference_facts(c.salon_id,c.report_date)::text)
from public.pos_daily_closings c where c.live_report_entered_at is not null and c.report_date<public.get_salon_business_date(c.salon_id)
on conflict do nothing;
-- A report entered today becomes eligible only after its business day completes.
insert into public.notification_daily_pending_dates(salon_id,business_date,available_at)
select c.salon_id,c.report_date,greatest(now(),(c.report_date+1)::timestamp at time zone public.get_salon_business_timezone(c.salon_id))
from public.pos_daily_closings c where c.live_report_entered_at is not null and c.report_date>=public.get_salon_business_date(c.salon_id)
on conflict do nothing;

create function public.notification_daily_difference_relevant(n public.app_notifications) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare day date; facts jsonb; fingerprint text; item text;
begin
 if n.notification_type<>'daily_report_difference' then return true;end if;
 if n.salon_id is null or n.recipient_kind<>'owner_manager' or split_part(n.event_key,':',1)<>'daily-report-difference'
 or split_part(n.event_key,':',2)<>n.salon_id::text or split_part(n.event_key,':',5)<>n.recipient_user_id::text
 or split_part(n.event_key,':',3)!~'^\d{4}-\d{2}-\d{2}$' or split_part(n.event_key,':',4)!~'^[0-9a-f]{32}$' then return false;end if;
 day:=split_part(n.event_key,':',3)::date;
 if day>=public.get_salon_business_date(n.salon_id)
 or not coalesce(public.lifecycle_user_is_salon_owner(n.salon_id,n.recipient_user_id,false),false)
 or not exists(select 1 from public.pos_daily_closings c where c.salon_id=n.salon_id and c.report_date=day and c.live_report_entered_at is not null) then return false;end if;
 facts:=public.notification_daily_difference_facts(n.salon_id,day);fingerprint:=md5(facts::text);
 if coalesce((facts->>'serviceDifference')::numeric,0)=0 or fingerprint<>split_part(n.event_key,':',4) then return false;end if;
 item:='closing:'||day::text||':'||fingerprint;
 return not exists(select 1 from public.owner_attention_ignored i where i.salon_id=n.salon_id and i.user_id=n.recipient_user_id and i.item_key=item)
 and not exists(select 1 from public.owner_attention_acknowledgments a where a.salon_id=n.salon_id and a.user_id=n.recipient_user_id and a.item_key=item);
exception when invalid_datetime_format or datetime_field_overflow then return false;
end;$$;
revoke all on function public.notification_daily_difference_relevant(public.app_notifications) from public,anon,authenticated;
grant execute on function public.notification_daily_difference_relevant(public.app_notifications) to service_role;

create function public.notification_enqueue_daily_changes(p_limit integer default 100) returns integer
language plpgsql security definer set search_path=pg_catalog,public as $$
declare queued record; facts jsonb; fingerprint text; previous_fingerprint text; difference numeric; owner uuid; amount integer; total integer:=0; salon_name text; key text;
begin
 if p_limit not between 1 and 100 then raise exception 'Invalid daily notification batch' using errcode='22023';end if;
 for queued in select q.* from public.notification_daily_pending_dates q where q.available_at<=now()
  order by q.available_at,q.salon_id,q.business_date for update skip locked limit p_limit loop
  if queued.business_date>=public.get_salon_business_date(queued.salon_id) then
   update public.notification_daily_pending_dates set available_at=now()+interval '15 minutes' where salon_id=queued.salon_id and business_date=queued.business_date;
   continue;
  end if;
  if not exists(select 1 from public.pos_daily_closings c where c.salon_id=queued.salon_id and c.report_date=queued.business_date and c.live_report_entered_at is not null) then
   delete from public.notification_daily_pending_dates where salon_id=queued.salon_id and business_date=queued.business_date;continue;
  end if;
  facts:=public.notification_daily_difference_facts(queued.salon_id,queued.business_date);fingerprint:=md5(facts::text);
  select c.fingerprint into previous_fingerprint from public.notification_daily_checkpoints c where c.salon_id=queued.salon_id and c.business_date=queued.business_date;
  insert into public.notification_daily_checkpoints(salon_id,business_date,fingerprint) values(queued.salon_id,queued.business_date,fingerprint)
  on conflict(salon_id,business_date) do update set fingerprint=excluded.fingerprint,updated_at=now();
  difference:=coalesce((facts->>'serviceDifference')::numeric,0);
  if previous_fingerprint is distinct from fingerprint and difference<>0 then
   select name into salon_name from public.locations where id=queued.salon_id;
   for owner in select o.user_id from public.financial_input_ticket_owners(queued.salon_id) o where public.lifecycle_user_is_salon_owner(queued.salon_id,o.user_id,false) loop
    key:='closing:'||queued.business_date::text||':'||fingerprint;
    if exists(select 1 from public.owner_attention_ignored i where i.salon_id=queued.salon_id and i.user_id=owner and i.item_key=key)
    or exists(select 1 from public.owner_attention_acknowledgments a where a.salon_id=queued.salon_id and a.user_id=owner and a.item_key=key) then continue;end if;
    insert into public.app_notifications(salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
    values(queued.salon_id,owner,'owner_manager','daily_report_difference',
     coalesce(salon_name,'Salon')||' · '||queued.business_date::text||case when difference<0 then ' · Short ' else ' · Over ' end||public.financial_notice_money(to_jsonb(abs(difference))),
     'Collected '||public.financial_notice_money(facts->'actualService')||' · Expected '||public.financial_notice_money(facts->'expectedService'),
     '/reports?date='||queued.business_date::text||'#daily-closing',
     'daily-report-difference:'||queued.salon_id::text||':'||queued.business_date::text||':'||fingerprint||':'||owner::text)
    on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
    get diagnostics amount=row_count;total:=total+amount;
   end loop;
  end if;
  delete from public.notification_daily_pending_dates where salon_id=queued.salon_id and business_date=queued.business_date;
 end loop;
 return total;
end;$$;
revoke all on function public.notification_enqueue_daily_changes(integer) from public,anon,authenticated;
grant execute on function public.notification_enqueue_daily_changes(integer) to service_role;
insert into public.notification_type_catalog(notification_type,source_type,device_default) values('daily_report_difference','daily_report_difference',true) on conflict(notification_type) do update set device_default=true;
-- The shared predicate is also used by feed, open-target, and service-role
-- delivery. Extend it after coverage (600), retaining every earlier guard.
do $daily_access$
declare definition text; anchor text:='not public.forum_notification_blocked(n)';
begin
 definition:=pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure);
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1
 or position('notification_daily_difference_relevant' in definition)>0 then
  raise exception 'Review recipient access preimage before daily notification migration';end if;
 execute replace(definition,anchor,anchor||' and (n.notification_type<>''daily_report_difference'' or public.notification_daily_difference_relevant(n))');
end $daily_access$;
notify pgrst,'reload schema';
commit;
