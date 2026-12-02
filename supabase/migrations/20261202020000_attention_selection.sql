begin;
-- Owner acknowledgments only. No ticket, payment, payroll, booking or queue writes.
create table public.owner_attention_selection_snapshots (
 id uuid primary key default gen_random_uuid(), salon_id uuid not null references public.locations(id),
 user_id uuid not null references public.users(id), request_id uuid not null,
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '30 minutes',
 unique(salon_id,user_id,request_id)
);
create table public.owner_attention_selection_items (
 snapshot_id uuid not null references public.owner_attention_selection_snapshots(id) on delete cascade,
 item_key text not null, revision text not null, record jsonb not null,
 primary key(snapshot_id,item_key)
);
create table public.owner_attention_operations (
 id uuid primary key default gen_random_uuid(),salon_id uuid not null references public.locations(id),
 user_id uuid not null references public.users(id),request_id uuid not null,request_digest text not null,
 kind text not null check(kind in ('financial','waiting')),created_at timestamptz not null default now(),undone_at timestamptz,
 unique(salon_id,user_id,request_id)
);
create table public.owner_attention_acknowledgments (
 salon_id uuid not null references public.locations(id),user_id uuid not null references public.users(id),
 item_key text not null,revision text not null,operation_id uuid not null references public.owner_attention_operations(id),
 primary key(salon_id,user_id,item_key,revision)
);
create table public.owner_attention_operation_items (
 operation_id uuid not null references public.owner_attention_operations(id),item_key text not null,
 revision text not null,record jsonb not null,primary key(operation_id,item_key)
);
create table public.owner_waiting_reminder_acknowledgments (
 salon_id uuid not null references public.locations(id),user_id uuid not null references public.users(id),
 visit_id uuid not null references public.customer_visits(id),revision text not null,
 operation_id uuid not null references public.owner_attention_operations(id),
 primary key(salon_id,user_id,visit_id,revision)
);
alter table public.owner_attention_selection_snapshots enable row level security;
alter table public.owner_attention_selection_items enable row level security;
alter table public.owner_attention_operations enable row level security;
alter table public.owner_attention_acknowledgments enable row level security;
alter table public.owner_attention_operation_items enable row level security;
alter table public.owner_waiting_reminder_acknowledgments enable row level security;
revoke all on public.owner_attention_selection_snapshots,public.owner_attention_selection_items,
 public.owner_attention_operations,public.owner_attention_acknowledgments,public.owner_attention_operation_items,
 public.owner_waiting_reminder_acknowledgments from public,anon,authenticated;
create index owner_attention_operations_history on public.owner_attention_operations(salon_id,user_id,created_at desc,id desc);

create function public.owner_attention_selection_candidates(p_salon uuid)
returns table(item_key text,kind text,business_date date,occurred_at timestamptz,label text,detail text,target_href text,facts jsonb,revision text)
language sql stable security definer set search_path=pg_catalog,public as $$
 with enriched as (
  select a.item_key,a.kind,a.business_date,a.occurred_at,a.label,a.detail,a.target_href,
   a.facts || case when e.id is not null then public.owner_attention_event_context(e.id) ||
    jsonb_build_object('eventId',e.id,'actor',e.actor_name,'note',e.note,'eventAction',e.event_action) else '{}'::jsonb end as facts
  from public.owner_attention_candidates(p_salon) a
  left join public.financial_input_events e on e.salon_id=p_salon and e.id::text=a.facts->>'eventId'
  where a.kind in ('ticket_change','discount','closing','gift_sale','gift_use','reward')
 ) select e.*,md5(to_jsonb(e)::text) from enriched e;
$$;
revoke all on function public.owner_attention_selection_candidates(uuid) from public,anon,authenticated;

create function public.owner_financial_attention_v2(p_salon uuid,p_item text default null,p_page integer default 0,p_history boolean default false)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare uid uuid:=public.current_public_user_id(); result jsonb;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,uid,false),false) then raise exception 'Owner access required' using errcode='42501';end if;
 if p_page<0 or p_page>100000 then raise exception 'Invalid page' using errcode='22023';end if;
 with candidates as (
  select a.*,exists(select 1 from public.owner_attention_ignored i where i.salon_id=p_salon and i.user_id=uid and i.item_key=a.item_key)
   or exists(select 1 from public.owner_attention_acknowledgments i where i.salon_id=p_salon and i.user_id=uid and i.item_key=a.item_key and i.revision=a.revision) as ignored
  from public.owner_attention_selection_candidates(p_salon) a
 ), history as (
  select i.item_key,i.revision,i.record || jsonb_build_object('ignored',o.undone_at is null,'acknowledged_at',o.created_at,'restored_at',o.undone_at,'operation_id',o.id) as record,o.created_at
  from public.owner_attention_operation_items i join public.owner_attention_operations o on o.id=i.operation_id
  where o.salon_id=p_salon and o.user_id=uid and o.kind='financial'
 ), rows as (
  select a.item_key,a.occurred_at,to_jsonb(a) || case when a.kind='closing' then jsonb_build_object('difference',a.facts->'serviceDifference','collected',a.facts->'actualService','expected',a.facts->'expectedService') else '{}'::jsonb end as record
  from candidates a where not p_history and (p_item=a.item_key or (p_item is null and not a.ignored))
  union all
  select h.item_key,h.created_at,h.record from history h where p_history and (p_item is null or h.item_key=p_item)
  union all
  select a.item_key,a.occurred_at,to_jsonb(a) from candidates a where p_history and a.ignored
   and (p_item is null or a.item_key=p_item) and not exists(select 1 from history h where h.item_key=a.item_key and h.revision=a.revision)
 ), selected as (select * from rows order by occurred_at desc,item_key limit 50 offset p_page*50)
 select jsonb_build_object('salonId',p_salon,'today',public.get_salon_business_date(p_salon),'timezone',public.get_salon_business_timezone(p_salon),
  'mode',case when p_history then 'history' else 'active' end,'total',(select count(*) from rows),
  'items',coalesce((select jsonb_agg(record order by occurred_at desc,item_key) from selected),'[]'::jsonb)) into result;
 return result;
end;$$;
revoke all on function public.owner_financial_attention_v2(uuid,text,integer,boolean) from public,anon;
grant execute on function public.owner_financial_attention_v2(uuid,text,integer,boolean) to authenticated;
-- Older readers share the same acknowledgments; Waiting/payment-matching is no longer Attention.
create or replace function public.owner_financial_attention(p_salon uuid,p_item text default null,p_page integer default 0)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
 select public.owner_financial_attention_v2(p_salon,p_item,p_page,false);
$$;

create function public.owner_attention_create_selection(p_salon uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare uid uuid:=public.current_public_user_id(); sid uuid; cutoff timestamptz;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,uid,false),false) then raise exception 'Owner access required' using errcode='42501';end if;
 if p_request is null then raise exception 'Request required' using errcode='22023';end if;
 insert into public.owner_attention_selection_snapshots(salon_id,user_id,request_id) values(p_salon,uid,p_request)
 on conflict(salon_id,user_id,request_id) do nothing returning id,created_at into sid,cutoff;
 if sid is null then
  select id,created_at into sid,cutoff from public.owner_attention_selection_snapshots where salon_id=p_salon and user_id=uid and request_id=p_request and expires_at>now();
  if sid is null then raise exception 'Selection expired. Select again.' using errcode='40001';end if;
 else
  insert into public.owner_attention_selection_items(snapshot_id,item_key,revision,record)
  select sid,a.item_key,a.revision,to_jsonb(a) from public.owner_attention_selection_candidates(p_salon) a
  where not exists(select 1 from public.owner_attention_ignored i where i.salon_id=p_salon and i.user_id=uid and i.item_key=a.item_key)
   and not exists(select 1 from public.owner_attention_acknowledgments i where i.salon_id=p_salon and i.user_id=uid and i.item_key=a.item_key and i.revision=a.revision);
 end if;
 return jsonb_build_object('snapshotId',sid,'count',(select count(*) from public.owner_attention_selection_items where snapshot_id=sid),'cutoff',cutoff);
end;$$;
revoke all on function public.owner_attention_create_selection(uuid,uuid) from public,anon;
grant execute on function public.owner_attention_create_selection(uuid,uuid) to authenticated;

create function public.owner_attention_ignore_selection(p_salon uuid,p_snapshot uuid,p_request uuid,p_all boolean default false,p_items jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare uid uuid:=public.current_public_user_id(); op public.owner_attention_operations; digest text; amount integer;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,uid,false),false) then raise exception 'Owner access required' using errcode='42501';end if;
 if p_request is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>500 or (not p_all and jsonb_array_length(p_items)=0) then raise exception 'Invalid selection' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('owner-attention:'||p_salon::text||':'||uid::text,0));
 digest:=md5(jsonb_build_array(p_snapshot,p_all,p_items)::text);
 select * into op from public.owner_attention_operations where salon_id=p_salon and user_id=uid and request_id=p_request;
 if found then
  if op.request_digest<>digest then raise exception 'Request changed' using errcode='22023';end if;
  return jsonb_build_object('operationId',op.id,'ignoredCount',(select count(*) from public.owner_attention_operation_items where operation_id=op.id),'undone',op.undone_at is not null);
 end if;
 if not exists(select 1 from public.owner_attention_selection_snapshots where id=p_snapshot and salon_id=p_salon and user_id=uid and expires_at>now()) then raise exception 'Selection expired. Select again.' using errcode='40001';end if;
 insert into public.owner_attention_operations(salon_id,user_id,request_id,request_digest,kind) values(p_salon,uid,p_request,digest,'financial') returning * into op;
 with requested as (
  select s.* from public.owner_attention_selection_items s where s.snapshot_id=p_snapshot and
   ((p_all and not exists(select 1 from jsonb_array_elements(p_items) x where x->>'key'=s.item_key))
    or (not p_all and exists(select 1 from jsonb_array_elements(p_items) x where x->>'key'=s.item_key and x->>'revision'=s.revision)))
 ), current as (
  select r.* from requested r join public.owner_attention_selection_candidates(p_salon) a on a.item_key=r.item_key and a.revision=r.revision
  where not exists(select 1 from public.owner_attention_ignored i where i.salon_id=p_salon and i.user_id=uid and i.item_key=r.item_key)
 ), saved as (
  insert into public.owner_attention_acknowledgments(salon_id,user_id,item_key,revision,operation_id)
  select p_salon,uid,c.item_key,c.revision,op.id from current c on conflict do nothing returning item_key,revision
 ) insert into public.owner_attention_operation_items(operation_id,item_key,revision,record)
 select op.id,s.item_key,s.revision,r.record from saved s join requested r using(item_key,revision);
 get diagnostics amount=row_count;
 return jsonb_build_object('operationId',op.id,'ignoredCount',amount);
end;$$;
revoke all on function public.owner_attention_ignore_selection(uuid,uuid,uuid,boolean,jsonb) from public,anon;
grant execute on function public.owner_attention_ignore_selection(uuid,uuid,uuid,boolean,jsonb) to authenticated;

create function public.owner_attention_undo(p_salon uuid,p_operation uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare uid uuid:=public.current_public_user_id(); op public.owner_attention_operations; amount integer; waiting_amount integer;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,uid,false),false) then raise exception 'Owner access required' using errcode='42501';end if;
 select * into op from public.owner_attention_operations where id=p_operation and salon_id=p_salon and user_id=uid for update;
 if not found then raise exception 'Operation not found' using errcode='42501';end if;
 delete from public.owner_attention_acknowledgments where operation_id=op.id and salon_id=p_salon and user_id=uid;
 get diagnostics amount=row_count;
 delete from public.owner_waiting_reminder_acknowledgments where operation_id=op.id and salon_id=p_salon and user_id=uid;
 get diagnostics waiting_amount=row_count;
 update public.owner_attention_operations set undone_at=coalesce(undone_at,now()) where id=op.id;
 return jsonb_build_object('restoredCount',amount+waiting_amount);
end;$$;
revoke all on function public.owner_attention_undo(uuid,uuid) from public,anon;
grant execute on function public.owner_attention_undo(uuid,uuid) to authenticated;

create function public.owner_waiting_reminders(p_salon uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare uid uuid:=public.current_public_user_id(); result jsonb;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,uid,false),false) then raise exception 'Owner access required' using errcode='42501';end if;
 with waiting as (
  select v.id,md5(jsonb_build_array(v.id,v.checked_in_at,v.status,v.assigned_staff_id,v.ticket_id)::text) as revision
  from public.customer_visits v where v.salon_id=p_salon and v.status='waiting'
 ) select jsonb_build_object('viewerId',uid,'revisions',coalesce((select jsonb_object_agg(id,revision) from waiting),'{}'::jsonb),
  'ignored',coalesce((select jsonb_agg(w.id) from waiting w join public.owner_waiting_reminder_acknowledgments a on a.visit_id=w.id and a.revision=w.revision where a.salon_id=p_salon and a.user_id=uid),'[]'::jsonb),
  'operations',coalesce((select jsonb_object_agg(w.id,a.operation_id) from waiting w join public.owner_waiting_reminder_acknowledgments a on a.visit_id=w.id and a.revision=w.revision where a.salon_id=p_salon and a.user_id=uid),'{}'::jsonb)) into result;
 return result;
end;$$;
revoke all on function public.owner_waiting_reminders(uuid) from public,anon;
grant execute on function public.owner_waiting_reminders(uuid) to authenticated;

create function public.owner_waiting_ignore_reminder(p_salon uuid,p_visit uuid,p_revision text,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare uid uuid:=public.current_public_user_id(); op public.owner_attention_operations; digest text; current_revision text;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,uid,false),false) then raise exception 'Owner access required' using errcode='42501';end if;
 if p_request is null then raise exception 'Request required' using errcode='22023';end if;
 digest:=md5(jsonb_build_array(p_visit,p_revision)::text);
 select * into op from public.owner_attention_operations where salon_id=p_salon and user_id=uid and request_id=p_request;
 if found then
  if op.request_digest<>digest or op.kind<>'waiting' then raise exception 'Request changed' using errcode='22023';end if;
  return jsonb_build_object('operationId',op.id,'undone',op.undone_at is not null);
 end if;
 select md5(jsonb_build_array(v.id,v.checked_in_at,v.status,v.assigned_staff_id,v.ticket_id)::text) into current_revision
 from public.customer_visits v where v.id=p_visit and v.salon_id=p_salon and v.status='waiting' for share;
 if current_revision is null or current_revision is distinct from p_revision then raise exception 'Visit changed. Refresh before continuing.' using errcode='40001';end if;
 insert into public.owner_attention_operations(salon_id,user_id,request_id,request_digest,kind) values(p_salon,uid,p_request,digest,'waiting') returning * into op;
 insert into public.owner_waiting_reminder_acknowledgments(salon_id,user_id,visit_id,revision,operation_id) values(p_salon,uid,p_visit,p_revision,op.id) on conflict do nothing;
 return jsonb_build_object('operationId',op.id);
end;$$;
revoke all on function public.owner_waiting_ignore_reminder(uuid,uuid,text,uuid) from public,anon;
grant execute on function public.owner_waiting_ignore_reminder(uuid,uuid,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
