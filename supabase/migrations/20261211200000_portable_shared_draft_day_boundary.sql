begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Recovery evidence is private and is never included in the shared-draft DTO.
alter table public.pos_portable_shared_drafts add column day_reset_at timestamptz,
 add column day_reset_snapshot jsonb;
create table public.pos_portable_shared_replay_context (
 transaction_id bigint not null, key_id uuid not null, operation_id uuid not null,
 salon_id uuid not null, shared_draft_id uuid, visit_id uuid, booking_id uuid, payload_hash text not null,
 occurred_at timestamptz not null, work_date date not null,restored_visit_id uuid,
 primary key(transaction_id,key_id,operation_id)
);
alter table public.pos_portable_shared_replay_context enable row level security;
revoke all on public.pos_portable_shared_replay_context from public,anon,authenticated,service_role;

-- Only the reset wrapper may establish this transaction-local authority. The
-- evidence records the actual reset result, so later legitimate edits cannot
-- be mistaken for an untouched maintenance cancellation.
create table public.pos_portable_day_reset_context(transaction_id bigint primary key);
create table public.pos_portable_day_reset_evidence(
 entity_kind text not null check(entity_kind in ('bookings','customer_visits','service_relay_tickets','service_relay_offers')),
 entity_id uuid not null,salon_id uuid not null,before_data jsonb not null,
 after_hash text not null,captured_at timestamptz not null default clock_timestamp(),
 primary key(entity_kind,entity_id)
);
alter table public.pos_portable_day_reset_context enable row level security;
alter table public.pos_portable_day_reset_evidence enable row level security;
revoke all on public.pos_portable_day_reset_context,public.pos_portable_day_reset_evidence from public,anon,authenticated,service_role;
create function public.capture_portable_day_reset_evidence() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare before_row jsonb:=to_jsonb(old);after_row jsonb:=to_jsonb(new);entity uuid;salon uuid;
begin
 if not exists(select 1 from public.pos_portable_day_reset_context where transaction_id=txid_current()) then return null;end if;
 if tg_table_name in ('bookings','customer_visits') then
  if old.day_reset_at is not null or new.day_reset_at is null or new.status<>'cancelled' then return null;end if;
 elsif tg_table_name='service_relay_tickets' then
  if new.status<>'cancelled' or old.status in ('completed','cancelled') then return null;end if;
 else
  if new.status<>'expired' or old.status not in ('offered','working','done') then return null;end if;
 end if;
 entity:=case when tg_table_name='service_relay_tickets' then (before_row->>'visit_id')::uuid else (before_row->>'id')::uuid end;
 salon:=(before_row->>'salon_id')::uuid;
 if salon is null then select v.salon_id into salon from public.customer_visits v where v.id=(before_row->>'visit_id')::uuid;end if;
 insert into public.pos_portable_day_reset_evidence(entity_kind,entity_id,salon_id,before_data,after_hash)
  values(tg_table_name,entity,salon,jsonb_strip_nulls(jsonb_build_object('status',before_row->'status',
   'customer_id',before_row->'customer_id','updated_at',before_row->'updated_at','visit_id',before_row->'visit_id')),md5(after_row::text)) on conflict do nothing;
 return null;
end;$$;
revoke all on function public.capture_portable_day_reset_evidence() from public,anon,authenticated,service_role;
create trigger zz_portable_day_reset_evidence after update on public.bookings for each row execute function public.capture_portable_day_reset_evidence();
create trigger zz_portable_day_reset_evidence after update on public.customer_visits for each row execute function public.capture_portable_day_reset_evidence();
create trigger zz_portable_day_reset_evidence after update on public.service_relay_tickets for each row execute function public.capture_portable_day_reset_evidence();
create trigger zz_portable_day_reset_evidence after update on public.service_relay_offers for each row execute function public.capture_portable_day_reset_evidence();
create function public.erase_portable_day_reset_evidence() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare entity uuid;
begin
 entity:=case when tg_table_name='service_relay_tickets' then (to_jsonb(old)->>'visit_id')::uuid else (to_jsonb(old)->>'id')::uuid end;
 delete from public.pos_portable_day_reset_evidence where entity_kind=tg_table_name and entity_id=entity;
 return null;
end;$$;
revoke all on function public.erase_portable_day_reset_evidence() from public,anon,authenticated,service_role;
create trigger zz_erase_portable_day_reset_evidence after delete on public.bookings for each row execute function public.erase_portable_day_reset_evidence();
create trigger zz_erase_portable_day_reset_evidence after delete on public.customer_visits for each row execute function public.erase_portable_day_reset_evidence();
create trigger zz_erase_portable_day_reset_evidence after delete on public.service_relay_tickets for each row execute function public.erase_portable_day_reset_evidence();
create trigger zz_erase_portable_day_reset_evidence after delete on public.service_relay_offers for each row execute function public.erase_portable_day_reset_evidence();

create function public.pos_portable_shared_draft_day_current(p_row public.pos_portable_shared_drafts) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select p_row.day_reset_at is null and (p_row.created_at at time zone public.get_salon_business_timezone(p_row.salon_id))::date=public.get_salon_business_date(p_row.salon_id)
$$;
create function public.pos_portable_shared_replay_for_draft(p_draft uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.pos_portable_shared_replay_context c where c.transaction_id=txid_current() and c.shared_draft_id=p_draft)
$$;
create function public.pos_portable_shared_replay_for_visit(p_salon uuid,p_visit uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.pos_portable_shared_replay_context c
  where c.transaction_id=txid_current() and c.salon_id=p_salon and c.visit_id=p_visit)
$$;
create function public.pos_portable_shared_replay_for_booking(p_booking uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.pos_portable_shared_replay_context c
  where c.transaction_id=txid_current() and c.booking_id=p_booking)
$$;
revoke all on function public.pos_portable_shared_draft_day_current(public.pos_portable_shared_drafts),
 public.pos_portable_shared_replay_for_draft(uuid),public.pos_portable_shared_replay_for_visit(uuid,uuid),
 public.pos_portable_shared_replay_for_booking(uuid) from public,anon,authenticated,service_role;

create function public.guard_portable_shared_draft_day() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare reset_owner name;
begin
 select pg_get_userbyid(proowner) into reset_owner from pg_proc where oid='public.reset_unsubmitted_business_days(integer)'::regprocedure;
 if tg_op='UPDATE' and (new.day_reset_at,new.day_reset_snapshot) is distinct from (old.day_reset_at,old.day_reset_snapshot)
  and current_user<>reset_owner then raise exception 'Day-reset metadata is private' using errcode='42501';end if;
 if tg_op='INSERT' and (new.day_reset_at is not null or new.day_reset_snapshot is not null) and current_user<>reset_owner then
  raise exception 'Day-reset metadata is private' using errcode='42501';end if;
 if tg_op='UPDATE' and new.state in ('active','saved') and not public.pos_portable_shared_draft_day_current(old)
  and not public.pos_portable_shared_replay_for_draft(old.id) then
  raise exception 'This unfinished ticket ended with the previous day. Start a new ticket.';
 end if;
 return new;
end;$$;
revoke all on function public.guard_portable_shared_draft_day() from public,anon,authenticated,service_role;
create trigger aa_portable_shared_draft_day before insert or update on public.pos_portable_shared_drafts
 for each row execute function public.guard_portable_shared_draft_day();

-- Preserve the installed permissions, booking visibility and row serializer.
do $read$ declare definition text;anchor text:='d.salon_id=salon and d.state in (''active'',''saved'')';begin
 definition:=pg_get_functiondef('public.get_pos_portable_shared_drafts(uuid,text)'::regprocedure);
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review shared-draft list boundary';end if;
 execute replace(definition,anchor,anchor||' and public.pos_portable_shared_draft_day_current(d)');
end;$read$;

-- The existing save can return an identical retry before issuing an UPDATE;
-- enforce the boundary there as well as on the table write path.
do $save$ declare definition text;anchor text:='if d.id is not null and d.state in (''completed'',''cancelled'') then';begin
 definition:=pg_get_functiondef('public.save_pos_portable_shared_draft(uuid,text,uuid,integer,jsonb,text,text,uuid,uuid)'::regprocedure);
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review shared-draft save boundary';end if;
 execute replace(definition,anchor,E'if d.id is not null and not public.pos_portable_shared_draft_day_current(d) then raise exception ''This unfinished ticket ended with the previous day. Start a new ticket.'';end if;\n '||anchor);
end;$save$;

-- Pure Gift collection uses its own transaction rather than the service receipt
-- writer. Keep completed delivery retries, and block new old-day collection
-- before the installed Gift implementation can issue a card or record money.
do $gift$ declare definition text;anchor text:='expected:=nullif(session.receipt->>''sharedDraftRevision'','''')::integer;';begin
 definition:=pg_get_functiondef('public.gift_card_pos(uuid,text,jsonb,uuid,text)'::regprocedure);
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review shared Gift day boundary';end if;
 execute replace(definition,anchor,E'if not public.pos_portable_shared_draft_day_current(draft) then raise exception ''This unfinished ticket ended with the previous day. Start a new ticket.'';end if;\n '||anchor);
end;$gift$;

-- Capture only the versions/statuses needed by an already submitted immutable
-- receipt. No user-editable path can read or restore this private evidence.
create function public.expire_portable_shared_drafts(p_limit integer default 200) returns integer
language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid;done integer:=0;stamp timestamptz:=clock_timestamp();
begin
 for salon in select distinct d.salon_id from public.pos_portable_shared_drafts d
  where d.state in ('active','saved') and not public.pos_portable_shared_draft_day_current(d)
   and public.salon_is_operational(d.salon_id)
   and not public.day_reset_ticket_has_financial_evidence(d.receipt_id)
   and not public.day_reset_visit_has_financial_evidence(d.visit_id)
   and not public.day_reset_booking_has_financial_evidence(d.booking_id)
  order by d.salon_id limit greatest(1,least(p_limit,1000))
 loop
  perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
  perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||salon::text,0));
  update public.pos_portable_shared_drafts d set state='cancelled',day_reset_at=stamp,revision=d.revision+1,updated_at=stamp,
   day_reset_snapshot=jsonb_build_object('revision',d.revision,
    'booking',(select jsonb_build_object('id',b.id,'customerId',b.customer_id,'status',b.status,'updatedAt',b.updated_at) from public.bookings b where b.id=d.booking_id and b.salon_id=d.salon_id),
    'visit',(select jsonb_build_object('id',v.id,'customerId',v.customer_id,'status',v.status) from public.customer_visits v where v.id=d.visit_id and v.salon_id=d.salon_id),
    'relay',(select jsonb_build_object('status',t.status,'revision',t.revision) from public.service_relay_tickets t where t.visit_id=d.visit_id and t.salon_id=d.salon_id),
    'offers',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'status',o.status)) from public.service_relay_offers o where o.visit_id=d.visit_id),'[]'::jsonb))
  where d.salon_id=salon and d.state in ('active','saved') and not public.pos_portable_shared_draft_day_current(d)
   and not public.day_reset_ticket_has_financial_evidence(d.receipt_id)
   and not public.day_reset_visit_has_financial_evidence(d.visit_id)
   and not public.day_reset_booking_has_financial_evidence(d.booking_id);
  done:=done+1;
 end loop;
 return done;
end;$$;
revoke all on function public.expire_portable_shared_drafts(integer) from public,anon,authenticated,service_role;
alter function public.reset_unsubmitted_business_days(integer) rename to reset_unsubmitted_business_days_before_shared_day;
revoke all on function public.reset_unsubmitted_business_days_before_shared_day(integer) from public,anon,authenticated,service_role;
create function public.reset_unsubmitted_business_days(p_limit integer default 200) returns integer
language plpgsql security definer set search_path=pg_catalog,public as $$
declare shared integer;legacy integer;begin
 insert into public.pos_portable_day_reset_context values(txid_current());
 shared:=public.expire_portable_shared_drafts(p_limit);
 legacy:=public.reset_unsubmitted_business_days_before_shared_day(p_limit);
 delete from public.pos_portable_day_reset_context where transaction_id=txid_current();
 return legacy+shared;
end;$$;
revoke all on function public.reset_unsubmitted_business_days(integer) from public,anon,authenticated;
grant execute on function public.reset_unsubmitted_business_days(integer) to service_role;

-- Existing authenticated replay still validates operation identity, the finite
-- client clock/future fence and all business rules. Durable recovery is unbounded
-- (202609280001); do not reintroduce the superseded 30-day cutoff. Only this
-- wrapper can create the
-- private context, and it is deleted before returning (or rolled back on error).
alter function public.replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb) rename to replay_pos_portable_operation_before_shared_day;
revoke all on function public.replay_pos_portable_operation_before_shared_day(uuid,text,uuid,text,timestamptz,jsonb) from public,anon,authenticated,service_role;
do $customer$ declare definition text;anchor text:='if jsonb_typeof(p_payload->''newCustomer'')=''object''';begin
 definition:=pg_get_functiondef('public.replay_pos_portable_operation_before_shared_day(uuid,text,uuid,text,timestamptz,jsonb)'::regprocedure);
 if position('receipt := (p_payload-''liveDraftToken'') || jsonb_build_object(''requestId'',p_operation_id);' in definition)=0 then raise exception 'Review installed canonical receipt operation identity';end if;
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review shared new-customer replay adapter';end if;
 execute replace(definition,anchor,anchor||' and nullif(p_payload->>''sharedDraftId'','''') is null');
end;$customer$;
create function public.replay_pos_portable_operation(p_key_id uuid,p_session_signature text,p_operation_id uuid,p_kind text,p_occurred_at timestamptz,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid;shared uuid;result jsonb;visit uuid;booking uuid;d public.pos_portable_shared_drafts;
begin
 shared:=case when p_kind='receipt' then nullif(p_payload->>'sharedDraftId','')::uuid end;
 if p_kind is distinct from 'receipt' then return public.replay_pos_portable_operation_before_shared_day(p_key_id,p_session_signature,p_operation_id,p_kind,p_occurred_at,p_payload);end if;
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized';end if;
 if p_operation_id is null or p_occurred_at is null or p_occurred_at>now()+interval '5 minutes' or not isfinite(p_occurred_at) then raise exception 'Invalid operation time';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_key_id::text||p_operation_id::text,0));
 visit:=nullif(p_payload->>'customerVisitId','')::uuid;booking:=nullif(p_payload->>'sourceBookingId','')::uuid;
 if shared is not null then
  select * into d from public.pos_portable_shared_drafts where id=shared and salon_id=salon;
  if d.id is null then raise exception 'Shared ticket not found in this salon';end if;
  visit:=coalesce(visit,d.visit_id);booking:=coalesce(booking,d.booking_id);
 end if;
 insert into public.pos_portable_shared_replay_context(transaction_id,key_id,operation_id,salon_id,shared_draft_id,visit_id,booking_id,payload_hash,occurred_at,work_date)
  values(txid_current(),p_key_id,p_operation_id,salon,shared,visit,booking,md5(((p_payload-'liveDraftToken')||jsonb_build_object('requestId',p_operation_id))::text),p_occurred_at,(p_occurred_at at time zone public.get_salon_business_timezone(salon))::date);
 result:=public.replay_pos_portable_operation_before_shared_day(p_key_id,p_session_signature,p_operation_id,p_kind,p_occurred_at,p_payload);
 delete from public.pos_portable_shared_replay_context where transaction_id=txid_current() and key_id=p_key_id and operation_id=p_operation_id;
 return result;
end;$$;
revoke all on function public.replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb) from public;
grant execute on function public.replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb) to anon,authenticated;

-- Reactivating an exact reset-only source is internal to receipt settlement.
-- User cancellation, ordinary edits and all unrelated activity keep their rules.
do $guards$ declare definition text;anchor text;begin
 definition:=pg_get_functiondef('public.enqueue_booking_message()'::regprocedure);
 anchor:=(regexp_match(definition,'(begin[[:space:]]+)','i'))[1];
 if anchor is null or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review booking message reset replay boundary';end if;
 execute replace(definition,anchor,anchor||E'if TG_OP=''UPDATE'' and old.day_reset_at is not null and public.pos_portable_shared_replay_for_booking(new.id) then return new;end if;\n');
 definition:=pg_get_functiondef('public.guard_unsubmitted_day()'::regprocedure);
 anchor:=(regexp_match(definition,'(begin[[:space:]]+)','i'))[1];
 if anchor is null or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review relay day replay boundary';end if;
 execute replace(definition,anchor,anchor||E'if TG_TABLE_NAME=''service_relay_tickets'' then if public.pos_portable_shared_replay_for_visit(old.salon_id,old.visit_id) then return new;end if;end if;\n');
 definition:=pg_get_functiondef('public.consolidate_phone_after_visit()'::regprocedure);
 anchor:=(regexp_match(definition,'(begin[[:space:]]+)','i'))[1];
 if anchor is null or (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review reset-only identity replay boundary';end if;
 execute replace(definition,anchor,anchor||E'if TG_OP=''UPDATE'' and old.day_reset_at is not null and new.day_reset_at is null and public.pos_portable_shared_replay_for_visit(new.salon_id,new.id) then return new;end if;\n');
end;$guards$;

create function public.restore_portable_day_reset_sources(p_context public.pos_portable_shared_replay_context,p_receipt jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare receipt jsonb:=p_receipt;b public.bookings;v public.customer_visits;t public.service_relay_tickets;
 e public.pos_portable_day_reset_evidence;o public.service_relay_offers;before_row jsonb;restored_visit boolean:=false;
begin
 if p_context.transaction_id<>txid_current() or not exists(select 1 from public.pos_portable_shared_replay_context c
  where c.transaction_id=txid_current() and c.key_id=p_context.key_id and c.operation_id=p_context.operation_id
   and c.payload_hash=md5((p_receipt-'liveDraftToken')::text)) then raise exception 'Invalid pending receipt context';end if;
 if p_context.booking_id is not null then
  select * into b from public.bookings where id=p_context.booking_id and salon_id=p_context.salon_id for update;
  if b.day_reset_at is not null then
   select * into e from public.pos_portable_day_reset_evidence where entity_kind='bookings' and entity_id=b.id and salon_id=b.salon_id;
   before_row:=e.before_data;
   if e.entity_id is null or e.after_hash<>md5(to_jsonb(b)::text) or p_context.occurred_at>e.captured_at
    or before_row->>'customer_id' is distinct from p_receipt->>'customerId' or b.pos_ticket_id is not null
    or before_row->>'status' not in ('scheduled','confirmed','checked_in','in_service') then raise exception 'The reset appointment changed. Its pending receipt needs review.';end if;
   if nullif(p_receipt->>'sourceBookingUpdatedAt','') is not null and (p_receipt->>'sourceBookingUpdatedAt')::timestamptz is distinct from (before_row->>'updated_at')::timestamptz then raise exception 'The submitted appointment version changed';end if;
   update public.bookings set status=before_row->>'status',day_reset_at=null,cancelled_at=null,cancellation_reason=null where id=b.id returning * into b;
   if nullif(receipt->>'sourceBookingUpdatedAt','') is not null then receipt:=jsonb_set(receipt,'{sourceBookingUpdatedAt}',to_jsonb(b.updated_at));end if;
  end if;
 end if;
 if p_context.visit_id is not null then
  select * into v from public.customer_visits where id=p_context.visit_id and salon_id=p_context.salon_id for update;
  if v.day_reset_at is not null then
   select * into e from public.pos_portable_day_reset_evidence where entity_kind='customer_visits' and entity_id=v.id and salon_id=v.salon_id;
   before_row:=e.before_data;
   if e.entity_id is null or e.after_hash<>md5(to_jsonb(v)::text) or p_context.occurred_at>e.captured_at
    or before_row->>'customer_id' is distinct from p_receipt->>'customerId' or v.ticket_id is not null
    or before_row->>'status' not in ('waiting','in_service','checkout') then raise exception 'The reset arrival changed. Its pending receipt needs review.';end if;
   -- Checkout is an internal settlement phase and creates no new arrival.
   update public.customer_visits set status='checkout',day_reset_at=null,cancelled_at=null,cancelled_reason=null where id=v.id;
   restored_visit:=true;
  end if;
  if restored_visit then update public.pos_portable_shared_replay_context set restored_visit_id=p_context.visit_id
   where transaction_id=txid_current() and key_id=p_context.key_id and operation_id=p_context.operation_id;end if;
  select * into t from public.service_relay_tickets where visit_id=p_context.visit_id and salon_id=p_context.salon_id for update;
  select * into e from public.pos_portable_day_reset_evidence where entity_kind='service_relay_tickets' and entity_id=t.visit_id and salon_id=t.salon_id;
  if e.entity_id is not null then
   if t.status<>'cancelled' or t.pos_ticket_id is not null or e.after_hash<>md5(to_jsonb(t)::text) or p_context.occurred_at>e.captured_at then raise exception 'The reset service ticket changed. Its pending receipt needs review.';end if;
   update public.service_relay_tickets set status=e.before_data->>'status' where visit_id=t.visit_id and salon_id=t.salon_id;
   for e in select * from public.pos_portable_day_reset_evidence x where x.entity_kind='service_relay_offers' and x.salon_id=p_context.salon_id
    and x.before_data->>'visit_id'=p_context.visit_id::text
   loop
    select * into o from public.service_relay_offers where id=e.entity_id and visit_id=p_context.visit_id for update;
    if o.id is null or o.status<>'expired' or e.after_hash<>md5(to_jsonb(o)::text) then raise exception 'The reset service offer changed. Its pending receipt needs review.';end if;
    update public.service_relay_offers set status=e.before_data->>'status' where id=o.id;
   end loop;
  end if;
 end if;
 return receipt;
end;$$;
revoke all on function public.restore_portable_day_reset_sources(public.pos_portable_shared_replay_context,jsonb) from public,anon,authenticated,service_role;

-- The ordinary Phone Checkin guard correctly prevents a second checkout from
-- bypassing its held ticket. Only the exact arrival just restored from private
-- reset evidence may proceed through its already captured receipt. This does
-- not grant a general service-relay session/GUC bypass.
create function public.portable_day_reset_ticket_context(p_salon uuid,p_customer uuid,p_visit uuid) returns boolean
language sql volatile security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.pos_portable_shared_replay_context c
  join public.pos_portable_day_reset_evidence e on e.entity_kind='customer_visits' and e.entity_id=c.restored_visit_id and e.salon_id=c.salon_id
  where c.transaction_id=txid_current() and c.salon_id=p_salon and c.visit_id=p_visit and c.restored_visit_id=p_visit
   and e.before_data->>'customer_id'=p_customer::text)
$$;
revoke all on function public.portable_day_reset_ticket_context(uuid,uuid,uuid) from public,anon,authenticated,service_role;
do $held$ declare definition text;anchor text:='coalesce(current_setting(''reylumi.service_relay_visit'',true),'''')<>active_visit::text';begin
 definition:=pg_get_functiondef('public.guard_pos_service_relay_ticket()'::regprocedure);
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review original held-ticket receipt fence';end if;
 execute replace(definition,anchor,anchor||' and not public.portable_day_reset_ticket_context(new.salon_id,new.customer_id,active_visit)');
end;$held$;

alter function public.submit_pos_portable_receipt(uuid,text,jsonb,date) rename to submit_pos_portable_receipt_before_shared_day;
revoke all on function public.submit_pos_portable_receipt_before_shared_day(uuid,text,jsonb,date) from public,anon,authenticated,service_role;
create function public.submit_pos_portable_receipt(p_key_id uuid,p_session_signature text,p_receipt jsonb,p_work_date date default current_date) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare salon uuid;shared uuid;d public.pos_portable_shared_drafts;
 context public.pos_portable_shared_replay_context;receipt jsonb:=p_receipt;result jsonb;original_hash text;expected integer;snapshot jsonb;
begin
 shared:=nullif(p_receipt->>'sharedDraftId','')::uuid;
 salon:=public.pos_portable_access_salon_id(p_key_id,p_session_signature);
 if salon is null or not coalesce(public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.pos.use'),false) then raise exception 'Not authorized';end if;
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||salon::text,0));
 perform pg_advisory_xact_lock(hashtextextended('portable-shared-draft:'||salon::text,0));
 select * into context from public.pos_portable_shared_replay_context c where c.transaction_id=txid_current() and c.key_id=p_key_id
  and c.salon_id=salon and c.shared_draft_id is not distinct from shared and c.payload_hash=md5((p_receipt-'liveDraftToken')::text) and c.work_date=p_work_date;
 if shared is null then
  if nullif(p_receipt->>'sourceBookingId','') is not null and not coalesce(public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false) then raise exception 'Booking access required';end if;
  if context.operation_id is not null then receipt:=public.restore_portable_day_reset_sources(context,receipt);end if;
  result:=public.submit_pos_portable_receipt_before_shared_day(p_key_id,p_session_signature,receipt,p_work_date);
 else
 select * into d from public.pos_portable_shared_drafts where id=shared and salon_id=salon for update;
 if d.id is null then raise exception 'Shared ticket not found in this salon';end if;
 if d.booking_id is not null and (d.visit_id is null or nullif(d.payload#>>'{draft,sourceBookingId}','') is not null)
  and not coalesce(public.pos_portable_access_has_capability(p_key_id,p_session_signature,'portable.book.view'),false) then raise exception 'Booking access required';end if;
 if d.state='completed' then return public.submit_pos_portable_receipt_before_shared_day(p_key_id,p_session_signature,p_receipt,p_work_date);end if;
 if not public.pos_portable_shared_draft_day_current(d) then
  if context.operation_id is null or context.work_date<>(d.created_at at time zone public.get_salon_business_timezone(salon))::date then raise exception 'This unfinished ticket ended with the previous day. Start a new ticket.';end if;
  expected:=nullif(p_receipt->>'sharedDraftRevision','')::integer;
  if d.state='cancelled' then
   snapshot:=d.day_reset_snapshot;
   if d.day_reset_at is null or snapshot is null or expected is null or expected<>(snapshot->>'revision')::integer
    or d.revision<>expected+1 then raise exception 'This ticket was deleted or changed. Its pending receipt needs review.';end if;
   original_hash:=md5((p_receipt-'sharedDraftRevision'-'liveDraftToken')::text);
   receipt:=public.restore_portable_day_reset_sources(context,receipt);
   update public.pos_portable_shared_drafts set state='active' where id=d.id;
   receipt:=jsonb_set(receipt,'{sharedDraftRevision}',to_jsonb(d.revision));
  elsif d.state not in ('active','saved') or expected is null or expected<>d.revision then raise exception 'The submitted ticket changed';end if;
 end if;
 result:=public.submit_pos_portable_receipt_before_shared_day(p_key_id,p_session_signature,receipt,p_work_date);
 if original_hash is not null then update public.pos_portable_shared_drafts set submit_hash=original_hash where id=d.id and state='completed';end if;
 end if;
 -- The existing receipt core closes the arrival. Keep its exact reset-only
 -- relay linked to that same receipt, as the ordinary relay checkout does.
 if context.operation_id is not null and context.visit_id is not null and exists(select 1 from public.pos_portable_day_reset_evidence
  where entity_kind='service_relay_tickets' and entity_id=context.visit_id and salon_id=salon) then
  update public.service_relay_tickets t set status='completed',pos_ticket_id=(result->>'ticketId')::uuid,revision=revision+1
   where t.visit_id=context.visit_id and t.salon_id=salon and t.pos_ticket_id is null
    and exists(select 1 from public.customer_visits v where v.id=t.visit_id and v.salon_id=t.salon_id and v.status='completed' and v.ticket_id=(result->>'ticketId')::uuid);
 end if;
 return result;
end;$$;
revoke all on function public.submit_pos_portable_receipt(uuid,text,jsonb,date) from public;
grant execute on function public.submit_pos_portable_receipt(uuid,text,jsonb,date) to anon,authenticated;

notify pgrst,'reload schema';
commit;
