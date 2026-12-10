begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Public appointment values only. Private notes remain in the denied revision
-- archive and never enter a notification or its worker's relevance predicate.
create function public.booking_edit_notice_snapshot(p_snapshot jsonb) returns jsonb
language sql immutable set search_path=pg_catalog,public as $$
 select jsonb_build_object('booking',jsonb_build_object(
  'customerId',p_snapshot->'booking'->'customer_id','customerUserId',p_snapshot->'booking'->'customer_user_id',
  'status',p_snapshot->'booking'->'status','confirmation',p_snapshot->'booking'->'confirmation_status',
  'startAt',p_snapshot->'booking'->'start_at','endAt',p_snapshot->'booking'->'end_at'),
  'customerNote',coalesce(p_snapshot->'booking'->>'public_notes',p_snapshot->'booking'->>'notes'),
  'lines',coalesce((select jsonb_agg(jsonb_build_object(
   'id',l->'id','parentId',l->'parent_booking_line_id','type',l->'line_type','serviceId',l->'service_id',
   'name',l->'service_name_snapshot','staffId',l->'assigned_staff_id','unitPrice',l->'unit_price',
   'quantity',l->'quantity','total',l->'line_total','duration',l->'duration_minutes','buffer',l->'cleanup_buffer_minutes',
   'startAt',l->'scheduled_start_at','endAt',l->'scheduled_end_at','note',l->'service_note')
   order by (l->>'display_order')::integer,l->>'id')
   from jsonb_array_elements(coalesce(p_snapshot->'lines','[]')) l
   where coalesce(l->>'line_status','scheduled') not in ('cancelled','no_show')),'[]'));
$$;
revoke all on function public.booking_edit_notice_snapshot(jsonb) from public,anon,authenticated,service_role;

create function public.booking_edit_notice_revision_current(p_revision uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
 select exists(select 1 from public.booking_edit_revisions r join public.bookings b on b.id=r.booking_id and b.salon_id=r.salon_id
  where r.id=p_revision and r.applied_at is not null and public.booking_edit_notice_snapshot(r.after_snapshot)
   =public.booking_edit_notice_snapshot(jsonb_build_object('booking',to_jsonb(b),'lines',coalesce((
    select jsonb_agg(to_jsonb(l) order by l.display_order,l.id) from public.booking_lines l where l.booking_id=b.id and l.salon_id=b.salon_id),'[]'))));
$$;
revoke all on function public.booking_edit_notice_revision_current(uuid) from public,anon,authenticated,service_role;

create function public.booking_edit_message_is_current(p_event text,p_booking uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare parts text[];
begin
 parts:=regexp_match(p_event,'^edit:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):customer:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$','i');
 if parts is null then return false;end if;
 return exists(select 1 from public.booking_edit_revisions r join public.bookings b on b.id=r.booking_id and b.salon_id=r.salon_id
  where r.id=parts[1]::uuid and b.id=p_booking and b.customer_id=parts[2]::uuid
   and b.status in ('pending','scheduled','confirmed') and public.booking_edit_notice_revision_current(r.id));
end;$$;
revoke all on function public.booking_edit_message_is_current(text,uuid) from public,anon,authenticated,service_role;

-- Only the new atomic editor suppresses the legacy header-only event. A caller
-- cannot forge this marker: it is a row in a denied table in the same transaction.
do $enqueue$
declare definition text; anchor text; spacing text[];
begin
 definition:=pg_get_functiondef('public.enqueue_booking_message()'::regprocedure);
 if position('-- booking-edit-private-transaction' in definition)=0 then
  -- Earlier deposit migrations can prepend their own guard before TG_OP.
  -- Insert at the unique body BEGIN and preserve that existing guard verbatim.
  spacing:=regexp_match(definition,'begin([[:space:]]+)');
  if spacing is null then raise exception 'Review the booking message enqueue baseline';end if;
  anchor:='begin'||spacing[1];
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review the booking message enqueue baseline';end if;
  definition:=replace(definition,anchor,E'begin\n -- booking-edit-private-transaction\n if exists(select 1 from public.booking_edit_revisions r where r.booking_id=new.id and r.salon_id=new.salon_id and r.transaction_id=txid_current() and r.actor_user_id=public.current_public_user_id() and r.applied_at is null) then return new;end if;\n'||spacing[1]);
  execute definition;
 end if;
end;$enqueue$;

create function public.enqueue_booking_edit_revision() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 b public.bookings%rowtype; customer public.customers%rowtype; settings public.booking_settings%rowtype;
 before_public jsonb; after_public jsonb; material boolean; salon_name text; customer_name text; timezone text;
 summary text; customer_summary text; staff_summary text; local_date text; staff_user uuid; earliest timestamptz;
 staff_amount numeric; amount numeric; v_channel text; recipient text; event text; account uuid;
begin
 if old.applied_at is not null or new.applied_at is null or new.transaction_id<>txid_current() then return new;end if;
 before_public:=public.booking_edit_notice_snapshot(new.before_snapshot);after_public:=public.booking_edit_notice_snapshot(new.after_snapshot);
 if before_public is not distinct from after_public then return new;end if;
 material:=(before_public-'customerNote') is distinct from (after_public-'customerNote');
 select * into b from public.bookings where id=new.booking_id and salon_id=new.salon_id;
 if b.id is null or not public.booking_edit_notice_revision_current(new.id) then raise exception 'The saved appointment update is not current';end if;
 select * into customer from public.customers c where c.id=b.customer_id and c.location_id=b.salon_id;
 select * into settings from public.booking_settings where salon_id=b.salon_id;
 select l.account_id,coalesce(nullif(s.business_name,''),l.name,'the salon') into account,salon_name
  from public.locations l left join public.salon_settings s on s.salon_id=l.id where l.id=b.salon_id;
 timezone:=coalesce(nullif(b.salon_timezone_snapshot,''),settings.timezone_iana,public.get_salon_business_timezone(b.salon_id));
 customer_name:=coalesce(nullif(btrim(customer.name),''),'A customer');
 select string_agg(l.service_name_snapshot,', ' order by l.display_order,l.id),sum(l.line_total)
  into summary,amount from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show');
 customer_summary:=coalesce(summary,'Appointment')||' · '||to_char(b.start_at at time zone timezone,'Mon DD, HH12:MI AM')
  ||case when amount is null then '' else ' · $'||to_char(amount,'FM999999990.00') end;
 if b.customer_user_id is not null then
  insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)
  values(account,b.salon_id,b.customer_user_id,'customer','booking_change',b.id,
   case when material then 'Your appointment was updated' else 'Your appointment note was updated' end,
   customer_summary,'/my-bookings/'||b.id::text,'booking-edit:'||new.id::text||':customer')
  on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 end if;
 for staff_user in
  select distinct public.financial_input_staff_recipient(b.salon_id,s.id) from public.staff s
  where s.salon_id=b.salon_id and s.is_active and s.id in (
   select nullif(l->>'assigned_staff_id','')::uuid from jsonb_array_elements(coalesce(new.before_snapshot->'lines','[]')) l
    where coalesce(l->>'line_status','scheduled') not in ('cancelled','no_show')
   union select l.assigned_staff_id from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show'))
 loop
  if staff_user is null or staff_user=b.customer_user_id then continue;end if;
  select string_agg(l.service_name_snapshot,', ' order by l.display_order,l.id),min(coalesce(l.scheduled_start_at,b.start_at)),sum(l.line_total)
   into summary,earliest,staff_amount from public.booking_lines l
   where l.booking_id=b.id and l.line_status not in ('cancelled','no_show')
    and public.financial_input_staff_recipient(l.salon_id,l.assigned_staff_id)=staff_user;
  if earliest is not null then
   local_date:=to_char(earliest at time zone timezone,'YYYY-MM-DD');
   staff_summary:=coalesce(summary,'Appointment')||' · '||to_char(earliest at time zone timezone,'Mon DD, HH12:MI AM')
    ||case when staff_amount is null then '' else ' · $'||to_char(staff_amount,'FM999999990.00') end;
   insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)
   values(account,b.salon_id,staff_user,'staff','booking_change',b.id,customer_name||'''s appointment was updated',staff_summary,
    '/staff/appointments?date='||local_date,'booking-edit:'||new.id::text||':staff')
   on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
  else
   -- A former professional receives only their own old slot. No current
   -- customer identity, new professional or other service price is disclosed.
   select min(nullif(l->>'scheduled_start_at','')::timestamptz) into earliest
    from jsonb_array_elements(coalesce(new.before_snapshot->'lines','[]')) l
    where coalesce(l->>'line_status','scheduled') not in ('cancelled','no_show')
     and public.financial_input_staff_recipient(b.salon_id,nullif(l->>'assigned_staff_id','')::uuid)=staff_user;
   local_date:=to_char(coalesce(earliest,(new.before_snapshot->'booking'->>'start_at')::timestamptz) at time zone timezone,'YYYY-MM-DD');
   insert into public.app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)
   values(account,b.salon_id,staff_user,'staff','booking_change',null,'An appointment left your schedule',
    'Your appointment on '||local_date||' was reassigned.','/staff/appointments?date='||local_date,
    'booking-edit:'||new.id::text||':staff-removed')
   on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
  end if;
 end loop;
 if material then
  event:='edit:'||new.id::text||':customer:'||b.customer_id::text;
  foreach v_channel in array array['email','sms'] loop
   if v_channel='email' and not coalesce(settings.confirmation_email_enabled,true) then continue;end if;
   if v_channel='sms' and not public.booksms_allows(b.salon_id,false) then continue;end if;
   recipient:=case when v_channel='email' then customer.email else customer.phone end;
   if nullif(btrim(recipient),'') is null then continue;end if;
   insert into public.booking_message_outbox(salon_id,booking_id,channel,event_key,recipient,message)
   values(b.salon_id,b.id,v_channel,event,recipient,salon_name||': Your appointment was updated. '||customer_summary||'.')
   on conflict(booking_id,channel,event_key) do nothing;
  end loop;
 end if;
 return new;
end;$$;
revoke all on function public.enqueue_booking_edit_revision() from public,anon,authenticated,service_role;
create trigger enqueue_booking_edit_revision after update of applied_at on public.booking_edit_revisions
 for each row when(old.applied_at is null and new.applied_at is not null) execute function public.enqueue_booking_edit_revision();

-- Keep all existing reminder, BookSMS consent, provider, recipient, age and
-- interrupted-send rules. Only recognize the additional exact revision event.
do $claim$
declare definition text; alias text; expression text; anchor text;
begin
 definition:=pg_get_functiondef('public.claim_booking_messages(integer,boolean,boolean)'::regprocedure);
 if position('-- booking-edit-revision-current-guard' in definition)=0 then
  foreach alias in array array['m','q'] loop
   expression:=alias||'.event_key=b.status||'':''||b.confirmation_status||'':''||extract(epoch from b.start_at)::text';
   anchor:='('||expression||' or '||expression||'||'':customer:''||b.customer_id::text)';
   if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review the booking message claim baseline for %',alias;end if;
   definition:=replace(definition,anchor,'('||anchor||' or public.booking_edit_message_is_current('||alias||'.event_key,b.id))');
  end loop;
  definition:=replace(definition,E'begin\n',E'begin\n -- booking-edit-revision-current-guard\n');
  execute definition;
 end if;
end;$claim$;

do $delivery$
declare definition text; anchor text:=E' return true;';
begin
 definition:=pg_get_functiondef('public.notification_delivery_relevant(public.app_notifications)'::regprocedure);
 if position('-- booking-edit-current-delivery' in definition)=0 then
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then raise exception 'Review appointment delivery relevance baseline';end if;
  definition:=replace(definition,anchor,E' -- booking-edit-current-delivery\n if n.event_key like ''booking-edit:%'' then\n  if split_part(n.event_key,'':'',2)!~*''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' then return false;end if;\n  if not public.booking_edit_notice_revision_current(split_part(n.event_key,'':'',2)::uuid) then return false;end if;\n end if;\n return true;');
  execute definition;
 end if;
end;$delivery$;

notify pgrst,'reload schema';
commit;
