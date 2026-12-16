begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- An operational counter stream, not a copy of any person's private inbox.
-- Store only identities/type/time; current permitted booking summaries are read on demand.
create table public.portable_counter_booking_events (
 id uuid primary key default gen_random_uuid(),
 salon_id uuid not null references public.locations(id) on delete cascade,
 booking_id uuid not null references public.bookings(id) on delete cascade,
 transaction_id bigint not null,
 kind text not null check(kind in ('created','changed','confirmed','cancelled')),
 created_at timestamptz not null default statement_timestamp(),
 unique(booking_id,transaction_id)
);
create index portable_counter_events_salon_time on public.portable_counter_booking_events(salon_id,created_at desc,id desc);
create table public.portable_counter_event_views (
 key_id uuid not null references public.pos_portable_access_keys(id) on delete cascade,
 event_id uuid not null references public.portable_counter_booking_events(id) on delete cascade,
 viewed_at timestamptz not null default statement_timestamp(),
 primary key(key_id,event_id)
);
alter table public.portable_counter_booking_events enable row level security;
alter table public.portable_counter_event_views enable row level security;
revoke all on public.portable_counter_booking_events,public.portable_counter_event_views from public,anon,authenticated,service_role;

create function public.record_portable_counter_booking_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b public.bookings%rowtype; bid uuid; event_kind text; before_value jsonb; after_value jsonb;
begin
 if tg_table_name='bookings' then
  bid:=new.id;
  if tg_op='UPDATE' and (new.status,new.confirmation_status,new.start_at,new.end_at,new.customer_id,new.staff_id)
    is not distinct from (old.status,old.confirmation_status,old.start_at,old.end_at,old.customer_id,old.staff_id) then return new;end if;
 else
  bid:=coalesce((to_jsonb(new)->>'booking_id')::uuid,(to_jsonb(old)->>'booking_id')::uuid);
  if tg_op='UPDATE' then
   before_value:=to_jsonb(old)-array['updated_at','internal_notes','notes','service_note'];
   after_value:=to_jsonb(new)-array['updated_at','internal_notes','notes','service_note'];
   if before_value is not distinct from after_value then return new;end if;
  end if;
 end if;
 select * into b from public.bookings where id=bid;
 if b.id is null or b.day_reset_at is not null or b.pos_ticket_id is not null
  or b.status not in ('pending','scheduled','confirmed','cancelled') then return coalesce(new,old);end if;
 event_kind:=case when b.status='cancelled' then 'cancelled'
  when tg_table_name='bookings' and tg_op='INSERT' then 'created'
  when tg_table_name='bookings' and tg_op='UPDATE' and b.confirmation_status='confirmed'
   and to_jsonb(old)->>'confirmation_status' is distinct from 'confirmed' then 'confirmed' else 'changed' end;
 insert into public.portable_counter_booking_events(salon_id,booking_id,transaction_id,kind)
 values(b.salon_id,b.id,txid_current(),event_kind)
 on conflict(booking_id,transaction_id) do update set kind=case
  when excluded.kind='cancelled' then 'cancelled'
  when portable_counter_booking_events.kind in ('created','confirmed','cancelled') then portable_counter_booking_events.kind
  else excluded.kind end;
 return coalesce(new,old);
end;$$;
revoke all on function public.record_portable_counter_booking_event() from public,anon,authenticated,service_role;
create trigger portable_counter_booking_event after insert or update on public.bookings
 for each row execute function public.record_portable_counter_booking_event();
create trigger portable_counter_booking_line_event after insert or update or delete on public.booking_lines
 for each row execute function public.record_portable_counter_booking_event();

-- Existing future requests remain actionable immediately after installation.
-- Historical event history starts at installation; no synthetic account messages are imported.
create function public.get_pos_portable_counter_attention(p_key_id uuid,p_session_signature text,
 p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare salon uuid; result jsonb;
begin
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view') then
  raise exception 'Not authorized' using errcode='42501';end if;
 if p_limit not between 1 and 30 or ((p_before is null)<>(p_before_id is null)) then raise exception 'Invalid attention query';end if;
 with requests as (
  select b.id,b.id as booking_id,null::uuid as event_id,'request'::text as kind,b.updated_at as at,true as actionable,false as viewed
  from public.bookings b where b.salon_id=salon and b.pos_ticket_id is null and b.day_reset_at is null
   and b.start_at>statement_timestamp() and b.status in ('pending','scheduled','confirmed')
   and (b.status='pending' or b.confirmation_status='requested')
 ), latest_events as (
  select distinct on(e.booking_id) e.* from public.portable_counter_booking_events e
  join public.bookings b on b.id=e.booking_id and b.salon_id=e.salon_id
  where e.salon_id=salon and e.created_at>statement_timestamp()-interval '14 days'
   and b.day_reset_at is null and b.pos_ticket_id is null and b.start_at>statement_timestamp()-interval '24 hours'
   and not exists(select 1 from requests r where r.booking_id=e.booking_id)
  order by e.booking_id,e.created_at desc,e.id desc
 ), entries as (
  select * from requests union all
  select e.id,e.booking_id,e.id,e.kind,e.created_at,false,v.event_id is not null
   from latest_events e left join public.portable_counter_event_views v on v.key_id=p_key_id and v.event_id=e.id
 ), page as (
  select * from entries where p_before is null or (at,id)<(p_before,p_before_id)
   order by at desc,id desc limit p_limit+1
 ), visible as (select * from page order by at desc,id desc limit p_limit),
 rows as (
  select x.at,x.id,jsonb_build_object('id',x.id,'eventId',x.event_id,'bookingId',x.booking_id,'kind',x.kind,'at',x.at,
   'startAt',b.start_at,'updatedAt',b.updated_at,'customerName',coalesce(nullif(btrim(c.name),''),'Walk-in customer'),
   'serviceNames',coalesce((select jsonb_agg(l.service_name_snapshot order by l.display_order,l.id) from public.booking_lines l
    where l.booking_id=b.id and l.salon_id=salon and (x.kind='cancelled' or l.line_status not in ('cancelled','skipped'))),'[]'::jsonb),
   'staffNames',coalesce((select jsonb_agg(s.display_name order by s.display_name) from public.staff s where s.salon_id=salon and
    (s.id=b.staff_id or exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.salon_id=salon and l.assigned_staff_id=s.id and l.line_status not in ('cancelled','skipped')))),'[]'::jsonb),
   'actionable',x.actionable,'viewed',x.viewed) as value
  from visible x join public.bookings b on b.id=x.booking_id and b.salon_id=salon
   left join public.customers c on c.id=b.customer_id and c.location_id=salon
 ) select jsonb_build_object('items',coalesce((select jsonb_agg(value order by at desc,id desc) from rows),'[]'::jsonb),
  'attentionCount',(select count(*) from entries where actionable or not viewed),
  'requestCount',(select count(*) from requests),'unreadCount',(select count(*) from entries where not actionable and not viewed),
  'cursor',case when (select count(*) from page)>p_limit then (select jsonb_build_object('at',at,'id',id) from visible order by at,id limit 1) else null end)
 into result;
 return result;
end;$$;
revoke all on function public.get_pos_portable_counter_attention(uuid,text,timestamptz,uuid,integer) from public;
grant execute on function public.get_pos_portable_counter_attention(uuid,text,timestamptz,uuid,integer) to anon,authenticated;

create function public.view_pos_portable_counter_events(p_key_id uuid,p_session_signature text,p_ids uuid[])
returns integer language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid; amount integer;
begin
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view') then
  raise exception 'Not authorized' using errcode='42501';end if;
 if coalesce(cardinality(p_ids),0)>30 then raise exception 'Too many events';end if;
 insert into public.portable_counter_event_views(key_id,event_id)
 select p_key_id,e.id from public.portable_counter_booking_events e join public.bookings b on b.id=e.booking_id and b.salon_id=salon
 where e.salon_id=salon and e.id=any(p_ids) and e.created_at>statement_timestamp()-interval '14 days'
  and b.day_reset_at is null and b.start_at>statement_timestamp()-interval '24 hours'
 on conflict do nothing;
 get diagnostics amount=row_count;return amount;
end;$$;
revoke all on function public.view_pos_portable_counter_events(uuid,text,uuid[]) from public;
grant execute on function public.view_pos_portable_counter_events(uuid,text,uuid[]) to anon,authenticated;
notify pgrst,'reload schema';
commit;
