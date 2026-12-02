begin;
-- Person-wide access is independent of the role currently on screen.
create or replace function public.notification_effective_preference_type(n public.app_notifications) returns text
language sql stable security definer set search_path=pg_catalog,public as $$
 select case when n.notification_type='financial_input_updated' then
  n.notification_type||'.'||case when n.recipient_kind='staff' or exists(
   select 1 from public.financial_input_event_staff es join public.staff s on s.id=es.staff_id and s.salon_id=n.salon_id and s.is_active
   where es.event_id::text=split_part(n.event_key,':',2) and public.financial_input_staff_recipient(s.salon_id,s.id)=n.recipient_user_id
  ) then 'staff' else 'owner_manager' end else n.notification_type end;
$$;
revoke all on function public.notification_effective_preference_type(public.app_notifications) from public,anon,authenticated;
grant execute on function public.notification_effective_preference_type(public.app_notifications) to service_role;

-- One person may have both Owner audit and own-Staff income reasons. Expose
-- only the own-Staff snapshot when that is the destination, including after
-- ownership is revoked. Stored Owner audit text is never reused for that view.
create function public.notification_recipient_record(n public.app_notifications) returns public.app_notifications
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare own public.financial_input_event_staff%rowtype; ev public.financial_input_events%rowtype; summary text;
begin
 if n.notification_type='financial_input_updated' and public.notification_effective_preference_type(n)='financial_input_updated.staff' then
  select * into ev from public.financial_input_events e where e.id::text=split_part(n.event_key,':',2) and e.salon_id=n.salon_id;
  select es.* into own from public.financial_input_event_staff es join public.staff s on s.id=es.staff_id and s.salon_id=n.salon_id and s.is_active
   where es.event_id=ev.id and public.financial_input_staff_recipient(s.salon_id,s.id)=n.recipient_user_id limit 1;
  if found then
   summary:=public.financial_input_notice_summary(ev.kind,own.before_values,own.after_values,true,coalesce(own.event_action,'updated'));
   n.recipient_kind:='staff';
   n.body:='Business date '||ev.business_date::text||'. '||coalesce(nullif(summary,''),'Your recorded amounts changed.');
   n.href:='/staff/my-work?inputEvent='||ev.id::text||case when ev.kind='ticket' then '&eventDate=' else '&tab=payroll&payPeriodStart=' end||ev.business_date::text||'#input-history';
  end if;
 end if;
 return n;
end;$$;
revoke all on function public.notification_recipient_record(public.app_notifications) from public,anon,authenticated;
grant execute on function public.notification_recipient_record(public.app_notifications) to service_role;

create or replace function public.notification_recipient_can_access(n public.app_notifications) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.users u where u.id=n.recipient_user_id and u.status in ('active','pending_deletion'))
 and not public.financial_notice_suppressed(n)
 and not public.forum_notification_blocked(n)
 and case
 when n.notification_type='owner_transfer_invite' or n.salon_id is null or n.recipient_kind='customer' then true
 when n.recipient_kind='owner_manager' and n.notification_type='financial_input_updated' and public.notification_effective_preference_type(n)='financial_input_updated.staff' then true
 when n.recipient_kind='owner_manager' then exists(
  select 1 from public.salon_memberships m join public.roles r on r.id=m.role_id
  where m.salon_id=n.salon_id and m.user_id=n.recipient_user_id and m.status='active'
  and (upper(r.code)='OWNER' or exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where rp.role_id=r.id and p.code=case when n.booking_id is not null then 'booking.view' when n.notification_type in ('financial_input_updated','ticket_recorded') then 'tickets.view' when n.notification_type like 'payroll%' then 'payroll.view' else 'salon.manage' end))
 ) or exists(
  select 1 from public.locations l join public.account_memberships m on m.account_id=l.account_id join public.roles r on r.id=m.role_id
  where l.id=n.salon_id and m.user_id=n.recipient_user_id and m.status='active'
  and (upper(r.code)='OWNER' or exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where rp.role_id=r.id and p.code=case when n.booking_id is not null then 'booking.view' when n.notification_type in ('financial_input_updated','ticket_recorded') then 'tickets.view' when n.notification_type like 'payroll%' then 'payroll.view' else 'salon.manage' end))
 )
 when n.recipient_kind='staff' then exists(
  select 1 from public.staff s where s.salon_id=n.salon_id and s.is_active
  and public.financial_input_staff_recipient(s.salon_id,s.id)=n.recipient_user_id
  and (n.notification_type<>'financial_input_updated' or exists(select 1 from public.financial_input_event_staff es where es.staff_id=s.id and es.event_id::text=split_part(n.event_key,':',2)))
  and (n.booking_id is null or exists(select 1 from public.bookings b where b.id=n.booking_id and b.salon_id=n.salon_id
   and (b.staff_id=s.id or exists(select 1 from public.booking_lines bl where bl.booking_id=b.id and bl.assigned_staff_id=s.id))))
 ) else false end;
$$;
revoke all on function public.notification_recipient_can_access(public.app_notifications) from public,anon,authenticated;
grant execute on function public.notification_recipient_can_access(public.app_notifications) to service_role;

create or replace function public.notification_visible_to_actor(n public.app_notifications) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select n.recipient_user_id=public.current_public_user_id() and public.notification_recipient_can_access(n);
$$;
revoke all on function public.notification_visible_to_actor(public.app_notifications) from public,anon;
grant execute on function public.notification_visible_to_actor(public.app_notifications) to authenticated;

create or replace function public.notification_feed(p_kind text default 'customer',p_salon uuid default null,p_account uuid default null,p_unread boolean default false,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=current_public_user_id(); items jsonb; unread_count integer;
begin
 if actor is null then raise exception 'Not authorized'; end if;
 if p_kind not in ('customer','staff','owner_manager') or p_limit not between 1 and 51 or ((p_before is null)<>(p_before_id is null)) then raise exception 'Invalid query'; end if;
 select count(*) into unread_count from app_notifications n where n.recipient_user_id=actor and n.read_at is null and
 public.notification_visible_to_actor(n) and public.notification_channel_enabled(actor,public.notification_effective_preference_type(n),'in_app',n.salon_id);
 select coalesce(jsonb_agg(to_jsonb(rows) order by rows.created_at desc,rows.id desc),'[]') into items from (
 select n.id,n.event_key,n.salon_id,(safe.record).recipient_kind,n.notification_type,n.booking_id,(safe.record).title,(safe.record).body,(safe.record).href,n.read_at,n.created_at,b.updated_at as booking_updated_at,
 (n.recipient_kind in ('owner_manager','staff') and b.status in ('pending','scheduled') and b.confirmation_status is distinct from 'confirmed') as booking_actionable,
 case when b.id is not null then 'Appointment ' || to_char(b.start_at at time zone b.salon_timezone_snapshot,'HH12:MI AM Mon DD') || ' - ' || coalesce((select string_agg(bl.service_name_snapshot,', ' order by bl.display_order) from booking_lines bl where bl.booking_id=b.id),'Service') || ' - Customer ' || coalesce(c.name,'Customer') end as appointment_summary
 from app_notifications n cross join lateral(select public.notification_recipient_record(n) as record) safe left join bookings b on b.id=n.booking_id left join customers c on c.id=b.customer_id where n.recipient_user_id=actor and
 public.notification_visible_to_actor(n) and public.notification_channel_enabled(actor,public.notification_effective_preference_type(n),'in_app',n.salon_id)
 and (not p_unread or n.read_at is null) and (p_before is null or (n.created_at,n.id)<(p_before,p_before_id))
 order by n.created_at desc,n.id desc limit p_limit) rows;
 return jsonb_build_object('items',items,'unreadCount',unread_count);
end;$$;
revoke all on function public.notification_feed(text,uuid,uuid,boolean,timestamptz,uuid,integer) from public,anon;
grant execute on function public.notification_feed(text,uuid,uuid,boolean,timestamptz,uuid,integer) to authenticated;


-- Idempotent exact acknowledgements include an already-read authorized ID, so
-- another device reading first cannot strand a local badge. No blanket update.
create or replace function public.mark_visible_notifications(p_ids uuid[]) returns uuid[]
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); accepted uuid[];
begin
 if actor is null then raise exception 'Not authorized' using errcode='42501';end if;
 if coalesce(cardinality(p_ids),0)>50 then raise exception 'Too many notifications';end if;
 select coalesce(array_agg(n.id),'{}'::uuid[]) into accepted from public.app_notifications n
 where n.id=any(p_ids) and n.recipient_user_id=actor and public.notification_visible_to_actor(n);
 update public.app_notifications set read_at=coalesce(read_at,now()) where id=any(accepted) and recipient_user_id=actor;
 return accepted;
end;$$;
revoke all on function public.mark_visible_notifications(uuid[]) from public,anon;
grant execute on function public.mark_visible_notifications(uuid[]) to authenticated;

-- Financial self-actions are already known to their actor. Keep the immutable
-- notice, mark only that inbox copy read, and leave Attention acknowledgment
-- untouched. Security, reminders and actual customer calls are excluded.
create function public.notification_financial_self_read() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if new.notification_type in ('financial_input_updated','ticket_recorded','payroll_updated','payroll_adjusted','payroll_settings_configured') then
  if exists(select 1 from public.financial_input_events e where e.id::text=split_part(new.event_key,':',2) and e.salon_id=new.salon_id and e.actor_id=new.recipient_user_id)
   or (new.event_key like 'period-input:%' and exists(select 1 from public.payroll_live_change_history h where h.id::text=split_part(new.event_key,':',2) and h.salon_id=new.salon_id and h.actor_id=new.recipient_user_id)) then
   new.read_at:=coalesce(new.read_at,now());
  end if;
 end if;
 return new;
end;$$;
revoke all on function public.notification_financial_self_read() from public,anon,authenticated,service_role;
create trigger notification_financial_self_read before insert on public.app_notifications for each row execute function public.notification_financial_self_read();

-- Batch safe summary records; raw Owner audit rows are never exposed after a
-- role change. The digest ID is rechecked for this person by the later worker
-- migration's notification_digest_items function at execution time.
create function public.notification_digest_feed(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare ids uuid[]; items jsonb;
begin
 if public.current_public_user_id() is null then raise exception 'Not authorized';end if;
 ids:=public.notification_digest_items(p_id);
 select coalesce(jsonb_agg(checked.record order by checked.record->>'created_at' desc),'[]'::jsonb) into items
 from unnest(ids) item(id) cross join lateral(select public.notification_open_target(item.id) as record) checked where checked.record is not null;
 return jsonb_build_object('items',items,'unreadCount',jsonb_array_length(items),'cursor',null);
end;$$;
revoke all on function public.notification_digest_feed(uuid) from public,anon;
grant execute on function public.notification_digest_feed(uuid) to authenticated;

-- Return acknowledged IDs including rows already read on another device.
create or replace function public.mark_visible_notifications(p_ids uuid[]) returns uuid[]
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); marked uuid[];
begin
 if actor is null then raise exception 'Not authorized';end if;
 if coalesce(cardinality(p_ids),0)>50 then raise exception 'Too many notifications';end if;
 update public.app_notifications n set read_at=now() where n.id=any(p_ids) and n.read_at is null and public.notification_visible_to_actor(n);
 select coalesce(array_agg(n.id),'{}'::uuid[]) into marked from public.app_notifications n where n.id=any(p_ids) and public.notification_visible_to_actor(n);
 return marked;
end;$$;
revoke all on function public.mark_visible_notifications(uuid[]) from public,anon;
grant execute on function public.mark_visible_notifications(uuid[]) to authenticated;

-- The event itself, never a client supplied destination, owns the shortcut.
create function public.notification_open_target(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare n public.app_notifications%rowtype; e public.financial_input_events%rowtype; target text; preference text; booking_date text;
begin
 select * into n from public.app_notifications a where a.id=p_id and public.notification_visible_to_actor(a);
 if not found then return null;end if;
 n:=public.notification_recipient_record(n);
 target:=n.href; preference:=public.notification_effective_preference_type(n);
 if n.notification_type in ('financial_input_updated','ticket_recorded') then
  select * into e from public.financial_input_events f where f.id::text=split_part(n.event_key,':',2) and f.salon_id=n.salon_id;
  if found then
   if preference='financial_input_updated.staff' or n.recipient_kind='staff' then
    target:='/staff/my-work?inputEvent='||e.id::text||case when e.kind='ticket' then '&eventDate=' else '&tab=payroll&payPeriodStart=' end||e.business_date::text||'#input-history';
    n.recipient_kind:='staff';
   elsif e.kind='ticket' and e.source_id is not null then
    target:='/pos-tickets/'||e.source_id::text||'?inputEvent='||e.id::text;
   end if;
  end if;
 end if;
 select to_char(b.start_at at time zone b.salon_timezone_snapshot,'YYYY-MM-DD') into booking_date from public.bookings b where b.id=n.booking_id;
 if n.booking_id is not null and n.notification_type not in ('payment_receipt','salon_check_in') then
  if n.recipient_kind='customer' then target:='/my-bookings/'||n.booking_id::text;
  elsif n.recipient_kind='staff' then target:='/staff/appointments?bookingId='||n.booking_id::text||coalesce('&date='||booking_date,'')||'&view=day';
  else target:='/bookings?bookingId='||n.booking_id::text||coalesce('&date='||booking_date,'')||'&view=day';end if;
 end if;
 n.href:=target;
 return to_jsonb(n);
end;$$;
revoke all on function public.notification_open_target(uuid) from public,anon;
grant execute on function public.notification_open_target(uuid) to authenticated;
-- Raw row access cannot expose a historical Owner body's other-staff data
-- to someone whose only current reason is own-Staff income. Definer readers
-- above return the sanitized record after their recipient access check.
create function public.notification_raw_record_visible_to_actor(n public.app_notifications) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select public.notification_visible_to_actor(n) and (n.recipient_kind<>'owner_manager' or n.notification_type<>'financial_input_updated'
 or public.notification_effective_preference_type(n)<>'financial_input_updated.staff'
 or public.lifecycle_user_is_salon_owner(n.salon_id,n.recipient_user_id,false));
$$;
revoke all on function public.notification_raw_record_visible_to_actor(public.app_notifications) from public,anon;
grant execute on function public.notification_raw_record_visible_to_actor(public.app_notifications) to authenticated;
drop policy if exists notification_current_recipient_access on public.app_notifications;
create policy notification_current_recipient_access on public.app_notifications as restrictive for select to authenticated
 using(public.notification_raw_record_visible_to_actor(app_notifications));
notify pgrst,'reload schema';
commit;
