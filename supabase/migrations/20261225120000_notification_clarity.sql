begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- A worker has no current viewer. Recheck the same consent activations, role,
-- subscription and membership term used by salon_language_offers/state. Never
-- read the sender's locale, impersonate a user or create language invitations.
create or replace function public.notification_uses_vi(n public.app_notifications)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select n.recipient_kind in ('owner_manager','staff') and exists (
  select 1 from public.salon_language_choices c
  join public.locations l on l.id=c.salon_id and l.status='active'
  join public.vietnamese_plugin_subscriptions s on s.salon_id=c.salon_id and s.installed
  where c.user_id=n.recipient_user_id and c.salon_id=n.salon_id and c.language='vi'
   and (case when n.recipient_kind='owner_manager' then public.lifecycle_user_is_salon_owner(c.salon_id,c.user_id,false)
     else s.staff_enabled and exists(select 1 from public.staff st where st.salon_id=c.salon_id and st.account_user_id=c.user_id and st.is_active) end)
   and greatest(s.trial_ends_at,s.paid_until,public.reylumi_membership_plugin_until(c.salon_id,'vietnamese-language'))>now()
   and c.activation in (
    public.reylumi_membership_language_activation(c.salon_id,s.language_activation,greatest(s.trial_ends_at,s.paid_until)),
    public.reylumi_membership_language_activation(c.salon_id,s.staff_language_activation,greatest(s.trial_ends_at,s.paid_until)))
 );
$$;
revoke all on function public.notification_uses_vi(public.app_notifications) from public,anon,authenticated,service_role;

-- Called only after the caller has established recipient and effective role.
-- Never copy arbitrary producer prose (including historic names, other staff
-- services, amounts or notes) into the authorized projection.
create or replace function public.notification_booking_copy(n public.app_notifications, p_device boolean)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 b public.bookings%rowtype;
 vi boolean:=public.notification_uses_vi(n);
 mode text:=case when p_device then public.notification_preview_mode(n.recipient_user_id) else 'detail' end;
 own_work boolean:=n.recipient_kind='staff';
 personal boolean:=n.recipient_kind='customer';
 terminal boolean; actionable boolean:=false; pending boolean; show_amount boolean:=false;
 salon text; client text; start_time timestamptz; stamp text; zone text;
 team text[]; tech text; staff_count int; unassigned boolean; missing boolean; line_count integer;
 service_list text; first_service text; service_count int; total numeric; price text;
 heading text; details text; summary text; state_label text; previous_time timestamptz; old_stamp text;
 changes record; event text; edit_kind text; short_service text; has_lines boolean; recipient_zone text; zone_label text;
begin
 if mode='private' then
  return jsonb_build_object('title','Reylumi','body',case when vi then 'Bạn có thông báo mới.' else 'You have a new notification.' end);
 end if;
 select public.notification_preview_label(l.name,case when p_device then 25 else 80 end) into salon
 from public.locations l where l.id=n.salon_id;
 select * into b from public.bookings where id=n.booking_id and salon_id=n.salon_id;
 if not found or (personal and b.customer_user_id is distinct from n.recipient_user_id)
  or (own_work and n.event_key like 'booking-edit:%:staff-removed') then
  -- Staff removed by an edit retain the old date, never the revised appointment.
  old_stamp:=case when n.event_key like 'booking-edit:%:staff-removed' and own_work
    then substring(n.href from '[?&]date=([0-9]{4}-[0-9]{2}-[0-9]{2})(?:&|$)') end;
  return jsonb_build_object('title',case when old_stamp is not null
    then case when vi then 'Đã chuyển lịch khỏi bạn' else 'Booking reassigned' end
    else case when vi then 'Lịch hẹn đã cập nhật' else 'Appointment updated' end end,
   'body',concat_ws(' · ',salon,old_stamp),'booking_actionable',false,'appointment_summary',null);
 end if;
 terminal:=b.status in ('cancelled','no_show');
 pending:=b.status in ('pending','scheduled') and b.confirmation_status is distinct from 'confirmed'
   or own_work and b.status='confirmed' and b.confirmation_status='requested';
 zone:=coalesce(nullif(b.salon_timezone_snapshot,''),'America/Chicago');
 select time_zone into recipient_zone from public.notification_delivery_settings where user_id=n.recipient_user_id;
 if not personal and mode='detail' then
  select public.notification_preview_label(c.name,case when p_device then 24 else 90 end)
  into client from public.customers c where c.id=b.customer_id and c.location_id=b.salon_id;
 end if;
 -- Only a wholly cancelled appointment may refer to its previous assignment.
 -- Do not resurrect a removed line from a partially changed appointment.
 select exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.salon_id=b.salon_id) into has_lines;
 with scoped as materialized (
  select l.id,l.display_order,l.assigned_staff_id,l.line_total,l.line_type,
   coalesce(l.scheduled_start_at,b.start_at) as starts,
   public.notification_preview_label(l.service_name_snapshot,case when p_device then 28 else 100 end) as label,
   case when not personal or (s.public_profile_visible and public.salon_profile_public_salon_exists(s.salon_id))
    then public.notification_preview_label(s.display_name,case when p_device then 18 else 60 end) end as professional
  from public.booking_lines l left join public.staff s on s.id=l.assigned_staff_id and s.salon_id=l.salon_id and s.is_active
  where l.booking_id=b.id and l.salon_id=b.salon_id
   and (l.line_status not in ('cancelled','no_show','skipped') or (terminal and l.line_status=b.status))
   and (not own_work or (s.id is not null and public.financial_input_staff_recipient(l.salon_id,s.id)=n.recipient_user_id))
 ), people as (
  select distinct on (assigned_staff_id) assigned_staff_id,professional,starts,display_order,id
  from scoped where assigned_staff_id is not null order by assigned_staff_id,starts,display_order,id
 )
 select count(*),min(starts),sum(line_total),
   (select array_agg(professional order by starts,display_order,id) from people where professional is not null),
   bool_or(assigned_staff_id is null and line_type<>'add_on'),
   bool_or(assigned_staff_id is not null and professional is null),
   (array_agg(label order by (line_type='add_on'),starts,display_order,id) filter (where label is not null))[1],
   count(*) filter (where line_type<>'add_on'),
   string_agg(case when line_type='add_on' then '+ '||label else label end,', ' order by display_order,id)
 into line_count,start_time,total,team,unassigned,missing,first_service,service_count,service_list from scoped;
 if not has_lines and b.staff_id is not null then
  select array[public.notification_preview_label(s.display_name,case when p_device then 18 else 60 end)] into team
  from public.staff s where s.id=b.staff_id and s.salon_id=b.salon_id and s.is_active
   and (not personal or (s.public_profile_visible and public.salon_profile_public_salon_exists(s.salon_id)))
   and (not own_work or public.financial_input_staff_recipient(b.salon_id,s.id)=n.recipient_user_id);
  team:=array_remove(team,null);
 end if;
 staff_count:=coalesce(cardinality(team),0);
 if own_work and line_count=0 and staff_count=0 then
  return jsonb_build_object('title',case when vi then 'Lịch làm việc đã đổi' else 'Your schedule changed' end,
   'body',coalesce(salon,'Reylumi'),'booking_actionable',false,'appointment_summary',null);
 end if;
 if staff_count>0 then
  tech:=case when p_device and staff_count>2 then team[1]||' + '||(staff_count-1)::text||case when vi then ' thợ' else ' more' end
   when p_device and staff_count=2 then array_to_string(team,case when vi then ' và ' else ' & ' end)
   else (case when vi then 'Thợ ' else 'Tech ' end)||array_to_string(team,', ') end;
 elsif not personal and not own_work and not terminal then
  tech:=case when unassigned and not coalesce(missing,false) then case when vi then 'Chưa có thợ' else 'Unassigned' end
   else case when vi then 'Xem phân công' else 'Check assignment' end end;
 end if;
 if not own_work then start_time:=b.start_at; end if;
 start_time:=coalesce(start_time,b.start_at);
 -- Render the offset for this appointment (including DST), never the worker's
 -- session zone. No extra suffix for a recipient in the same local zone.
 if recipient_zone is not null and recipient_zone<>zone then
  zone_label:=to_char(abs(extract(epoch from ((start_time at time zone zone)-(start_time at time zone 'UTC')))) * interval '1 second','HH24:MI');
  zone_label:=' UTC'||case when (start_time at time zone zone)<(start_time at time zone 'UTC') then '-' else '+' end||zone_label;
 end if;
 stamp:=to_char(start_time at time zone zone,case when vi then 'HH24:MI, DD/MM' else 'Mon DD, FMHH12:MI AM' end)||coalesce(zone_label,'');
 if not p_device and not personal and pending and b.start_at>statement_timestamp() and b.pos_ticket_id is null then
  actionable:=case when own_work then line_count>0 and (b.status='pending' or b.confirmation_status='requested')
    and exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.salon_id=b.salon_id
     and l.line_status not in ('cancelled','skipped','no_show') and l.assigned_staff_id=public.current_user_staff_id_for_salon(b.salon_id))
   else coalesce(public.user_has_salon_permission(b.salon_id,array['booking.manage']::text[]),false) end;
 end if;
 if not terminal then
  if p_device then
   select s.sensitive_preview into show_amount from public.notification_delivery_settings s where s.user_id=n.recipient_user_id;
  else show_amount:=true; end if;
  if show_amount and total is not null then price:=public.financial_notice_money(to_jsonb(total));end if;
 end if;
 -- Never infer a changed time or professional from free-form text. Only compare
 -- a verified current edit with the same customer, and never another staff slot.
 if n.event_key like 'booking-edit:%:customer' and personal and not terminal then
  select public.booking_edit_notice_snapshot(r.before_snapshot) as prior,
         public.booking_edit_notice_snapshot(r.after_snapshot) as latest into changes
  from public.booking_edit_revisions r where r.booking_id=b.id and r.salon_id=b.salon_id
   and r.id::text=split_part(n.event_key,':',2) and r.applied_at is not null
   and r.before_snapshot#>>'{booking,customer_id}'=b.customer_id::text
   and r.before_snapshot#>>'{booking,customer_user_id}'=n.recipient_user_id::text
   and public.booking_edit_notice_revision_current(r.id);
  if found then
   previous_time:=(changes.prior#>>'{booking,startAt}')::timestamptz;
   if previous_time is distinct from b.start_at and previous_time is not null then
    old_stamp:=to_char(previous_time at time zone zone,'Mon DD, FMHH12:MI AM');
    edit_kind:='rescheduled';
   elsif jsonb_path_query_array(changes.prior,'$.lines[*].serviceId') is distinct from
         jsonb_path_query_array(changes.latest,'$.lines[*].serviceId') then
    edit_kind:='services';
   elsif jsonb_path_query_array(changes.prior,'$.lines[*].staffId') is distinct from
         jsonb_path_query_array(changes.latest,'$.lines[*].staffId') then
    edit_kind:='reassigned';
   elsif changes.prior-'customerNote'=changes.latest-'customerNote'
     and changes.prior->'customerNote' is distinct from changes.latest->'customerNote' then
    edit_kind:='note';
   end if;
  end if;
 end if;
 event:=case
  when b.status='cancelled' then 'cancelled'
  when b.status='no_show' then 'no_show'
  when b.status='completed' then 'completed'
  when b.status='in_service' then 'started'
  when b.status='checked_in' then 'arrived'
  when n.notification_type='booking_reminder' then 'reminder'
  when n.notification_type='public_booking_created' and pending then 'request'
  when n.notification_type='public_booking_created' or n.title='Appointment confirmed' then 'confirmed'
  when edit_kind is not null then edit_kind
  else 'updated' end;
 heading:=case event
  when 'request' then case when own_work then case when vi then 'Lịch mới cho bạn' else 'New booking for you' end
    else case when vi then 'Lịch mới' else 'New booking' end end
  when 'confirmed' then case when vi then 'Lịch đã xác nhận' else 'Booking confirmed' end
  when 'reminder' then case when vi then 'Nhắc lịch' else 'Booking reminder' end
  when 'cancelled' then case when vi then 'Đã hủy lịch' else 'Booking cancelled' end
  when 'no_show' then case when vi then 'Khách không đến' else 'Appointment marked no-show' end
  when 'completed' then case when vi then 'Lịch đã hoàn tất' else 'Appointment completed' end
  when 'started' then case when vi then 'Đang phục vụ' else 'Service started' end
  when 'arrived' then case when vi then 'Khách đã đến' else 'Checked in' end
  when 'rescheduled' then case when vi then 'Đã đổi giờ hẹn' else 'Booking rescheduled' end
  when 'note' then case when vi then 'Ghi chú lịch đã đổi' else 'Booking note updated' end
  when 'reassigned' then case when vi then 'Đã đổi thợ' else 'Professional changed' end
  when 'services' then case when vi then 'Đã đổi dịch vụ' else 'Services changed' end
  else case when vi then 'Lịch đã cập nhật' else 'Booking updated' end end;
 state_label:=case
  when n.event_key like 'staff-rebook:%' and b.status='cancelled' then
   case when personal then 'Choose another time' when vi then 'Khách cần chọn giờ khác' else 'A new time is needed' end
  when old_stamp is not null then 'Previously '||old_stamp
  when pending then case when vi then 'Chờ duyệt' else 'Pending' end end;
 if not terminal and not own_work and not personal and staff_count>0 then
  state_label:=nullif(concat_ws(' · ',state_label,case
   when unassigned then case when vi then 'Còn dịch vụ chưa xếp thợ' else 'Partly assigned' end
   when missing then case when vi then 'Kiểm tra thợ còn lại' else 'Check remaining assignments' end
   when b.auto_assigned then case when vi then 'Xếp tự động' else 'Auto-assigned' end end),'');
 end if;
 if p_device then
  if n.recipient_kind='owner_manager' then heading:=concat_ws(' · ',heading,tech);end if;
  if personal and event='reminder' then heading:=concat_ws(' · ',heading,stamp);end if;
  short_service:=case when mode='detail' and not terminal then case when service_count>1 then service_count::text||
    case when vi then ' dịch vụ' else ' services' end else first_service end end;
  details:=concat_ws(' · ',case when personal then salon when client is not null then case when vi then 'Khách '||client else client end end,
   case when not personal or event<>'reminder' then stamp end,case when mode='compact' then state_label end);
  summary:=concat_ws(' · ',case when personal and mode='detail' then tech end,
   case when not personal and (mode='compact' or own_work or
    exists(select 1 from public.account_memberships m join public.locations l on l.account_id=m.account_id
      where m.user_id=n.recipient_user_id and m.status='active' and l.status='active' and l.id<>b.salon_id)
    or exists(select 1 from public.salon_memberships m where m.user_id=n.recipient_user_id and m.status='active' and m.salon_id<>b.salon_id))
    then salon end,short_service,case when mode='detail' then state_label end,price);
  return jsonb_build_object('title',heading,'body',concat_ws(E'\n',nullif(details,''),nullif(summary,'')));
 end if;
 details:=concat_ws(' · ',case when personal then salon else client end,stamp,state_label);
 summary:=concat_ws(' · ',case when not own_work then tech end,service_list,case when not personal then salon end,price);
 return jsonb_build_object('title',heading,'body',details,'appointment_summary',nullif(summary,''),
  'booking_updated_at',b.updated_at,'booking_actionable',coalesce(actionable,false));
end;$$;
revoke all on function public.notification_booking_copy(public.app_notifications,boolean) from public,anon,authenticated,service_role;

-- Preserve the in-app row shape, recipient-scoped cursor and exact unread count.
-- Apply the more expensive presentation projection only to the bounded page.
create or replace function public.notification_feed(p_kind text default 'customer',p_salon uuid default null,p_account uuid default null,p_unread boolean default false,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 10)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); items jsonb; unread_count integer;
begin
 if actor is null then raise exception 'Not authorized'; end if;
 if p_kind not in ('customer','staff','owner_manager') or p_limit is null or p_limit not between 1 and 51 or ((p_before is null)<>(p_before_id is null)) then raise exception 'Invalid query'; end if;
 select count(*) into unread_count from public.app_notifications n where n.recipient_user_id=actor and n.read_at is null and
 public.notification_visible_to_actor(n) and public.notification_channel_enabled(actor,public.notification_effective_preference_type(n),'in_app',n.salon_id);
 with page as materialized (
  select n.* from public.app_notifications n where n.recipient_user_id=actor
   and public.notification_visible_to_actor(n) and public.notification_channel_enabled(actor,public.notification_effective_preference_type(n),'in_app',n.salon_id)
   and (not p_unread or n.read_at is null) and (p_before is null or (n.created_at,n.id)<(p_before,p_before_id))
  order by n.created_at desc,n.id desc limit p_limit
 ), projected as materialized (
  select public.notification_recipient_record(p::public.app_notifications) as r,
   case when p.notification_type in ('public_booking_created','booking_change','booking_reminder')
    then public.notification_booking_copy(p::public.app_notifications,false) end as copy from page p
 )
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',(r).id,'event_key',(r).event_key,'salon_id',(r).salon_id,'recipient_kind',(r).recipient_kind,'notification_type',(r).notification_type,
  'booking_id',(r).booking_id,'title',coalesce(copy->>'title',(r).title),'body',case when copy is not null then copy->>'body' else (r).body end,
  'href',(r).href,'read_at',(r).read_at,'created_at',(r).created_at,'booking_updated_at',copy->'booking_updated_at',
  'booking_actionable',coalesce((copy->>'booking_actionable')::boolean,false),'appointment_summary',copy->>'appointment_summary')
  order by (r).created_at desc,(r).id desc),'[]'::jsonb) into items from projected;
 return jsonb_build_object('items',items,'unreadCount',unread_count);
end;$$;

create or replace function public.notification_preview(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); result jsonb; n public.app_notifications;
begin
 if actor is null then return null;end if;
 result:=public.notification_open_target_with_booking_access(p_id);
 if result is null or result->>'recipient_user_id' is distinct from actor::text then return null;end if;
 if result->>'notification_type' in ('public_booking_created','booking_change','booking_reminder') then
  n:=jsonb_populate_record(null::public.app_notifications,result);
  if n.booking_id is not null and not exists(select 1 from public.bookings where id=n.booking_id and salon_id=n.salon_id) then return null;end if;
  result:=result||public.notification_booking_copy(n,false);
 end if;
 return result;
end;$$;

-- Same response envelope and worker-only execution grants. Formatting does
-- not grant read access, mutate the source title or acknowledge a notification.
create or replace function public.notification_delivery_content(n public.app_notifications) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare content jsonb; mode text; amounts boolean;
begin
 n:=public.notification_recipient_record(n);
 if n.notification_type in ('public_booking_created','booking_change','booking_reminder') then
  content:=public.notification_booking_copy(n,true);
 else
  mode:=public.notification_preview_mode(n.recipient_user_id);
  select sensitive_preview into amounts from public.notification_delivery_settings where user_id=n.recipient_user_id;
  content:=public.notification_event_copy(n,public.notification_uses_vi(n),mode,mode<>'private' and coalesce(amounts,false));
 end if;
 return jsonb_build_object('title',left(coalesce(nullif(content->>'title',''),'Reylumi'),160),'body',left(coalesce(content->>'body',''),500));
end;$$;

-- Count only events still eligible for this account. Never concatenate names
-- or free-text titles from the previous evening. A mixed-language digest uses
-- the personal (English) language rather than borrowing another salon's choice.
create or replace function public.notification_summary_copy(p_id uuid,p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare total integer; requests integer; reports integer; others integer; vi boolean; mode text; summary text;
begin
 select count(*),count(*) filter(where x.notification_type='public_booking_created' and x.recipient_kind in ('owner_manager','staff')),
  count(*) filter(where x.notification_type='daily_report_difference'),bool_and(public.notification_uses_vi(x))
 into total,requests,reports,vi
 from public.notification_summaries s join public.app_notifications x on x.id=any(s.event_ids) and x.recipient_user_id=s.recipient_user_id
 where s.id=p_id and s.recipient_user_id=p_actor and x.notification_type !~ '(like|share|follow|promotion|advert)'
  and public.notification_delivery_relevant(x)
  and exists(select 1 from public.notification_delivery_settings d where d.user_id=p_actor and d.morning_summary);
 if total=0 then return null;end if;
 mode:=public.notification_preview_mode(p_actor);
 if mode='private' then return jsonb_build_object('title','Reylumi','body',case when vi then 'Bạn có thông báo mới.' else 'You have a new notification.' end);end if;
 others:=total-requests-reports;
 summary:=concat_ws(E'\n',
  case when requests>0 then requests::text||case when vi then ' lịch chờ duyệt' when requests=1 then ' pending booking' else ' pending bookings' end end,
  case when reports>0 then reports::text||case when vi then ' báo cáo cần đối chiếu' when reports=1 then ' report to review' else ' reports to review' end end,
  case when others>0 then others::text||case when vi then ' cập nhật' when others=1 then ' update' else ' updates' end end);
 return jsonb_build_object('title',case when vi then 'Sau giờ yên lặng' else 'After quiet hours' end,'body',summary);
end;$$;
revoke all on function public.notification_summary_copy(uuid,uuid) from public,anon,authenticated,service_role;

-- Patch only the copy. Preserve the installed claim consent guard, generation
-- fence, session verification, expiry, deduplication and all queue transitions.
do $patch$
declare definition text; first_pos int; last_pos int; anchor text; replacement text;
begin
 definition:=replace(pg_get_functiondef('public.prepare_notification_delivery(uuid,uuid)'::regprocedure),E'\r\n',E'\n');
 first_pos:=strpos(definition,'  select count(*)::integer,string_agg(notification_delivery_content(x)');
 last_pos:=strpos(definition,' end if;'||chr(10)||' result:=jsonb_build_object(');
 if first_pos=0 or last_pos<=first_pos or strpos(definition,'notification_delivery_claim_current(p_id,p_claim)')=0
 then raise exception 'Unexpected final push preparation. Review delivery preimage.';end if;
 definition:=overlay(definition placing E'  content:=public.notification_summary_copy(q.summary_id,q.recipient_user_id);\n  if content is null then return null;end if;\n' from first_pos for last_pos-first_pos);
 execute definition;

 definition:=pg_get_functiondef('public.claim_notification_deliveries(integer,text)'::regprocedure);
 first_pos:=strpos(definition,' case when q.summary_id is not null then ''Reylumi · Updates after quiet hours''');
 last_pos:=strpos(definition,' (select count(*)::integer from app_notifications a where a.recipient_user_id=q.recipient_user_id');
 if first_pos=0 or last_pos<=first_pos or strpos(definition,'summary_settings.morning_summary')=0
 then raise exception 'Unexpected claim copy. Review summary consent.';end if;
 definition:=overlay(definition placing $fields$ content.copy->>'title',content.copy->>'body',
$fields$ from first_pos for last_pos-first_pos);
 anchor:='left join notification_delivery_settings settings on settings.user_id=q.recipient_user_id;';
 if strpos(definition,anchor)=0 then raise exception 'Missing claim source';end if;
 execute replace(definition,anchor,$join$left join notification_delivery_settings settings on settings.user_id=q.recipient_user_id
 cross join lateral (select case when q.summary_id is not null then public.notification_summary_copy(q.summary_id,q.recipient_user_id)
  else public.notification_delivery_content(n) end as copy offset 0) content;$join$);

 -- In-app summaries use the same readable booking projection as the full list.
 definition:=pg_get_functiondef('public.notification_digest_feed(uuid)'::regprocedure);
 anchor:='public.notification_open_target(item.id)';
 if strpos(definition,anchor)=0 then raise exception 'Unexpected digest reader';end if;
 execute replace(definition,anchor,'public.notification_preview(item.id)');

 -- Keep the exact original routing logic. The focus line follows the same
 -- active-assignment rule as the message when only part of a booking changed.
 definition:=pg_get_functiondef('reylumi_notification_private.open_target_before_exact_destinations(uuid)'::regprocedure);
 anchor:='and public.financial_input_staff_recipient(s.salon_id,s.id)=n.recipient_user_id';
 if strpos(definition,anchor)=0 then raise exception 'Unexpected staff focus reader';end if;
 execute replace(definition,anchor,anchor||' and (bl.line_status not in (''cancelled'',''no_show'',''skipped'') or (b.status in (''cancelled'',''no_show'') and bl.line_status=b.status))');

 -- Portable already returns serviceNames and staffNames. Keep its separate
 -- authentication, device capability and offline contracts completely intact.
 definition:=pg_get_functiondef('public.get_pos_portable_counter_attention(uuid,text,timestamptz,uuid,integer)'::regprocedure);
 anchor:='(s.id=b.staff_id or exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.salon_id=salon and l.assigned_staff_id=s.id and l.line_status not in (''cancelled'',''skipped'')))';
 if strpos(definition,anchor)=0 then raise exception 'Unexpected POS appointment summary';end if;
 replacement:=$pos$s.is_active and ((s.id=b.staff_id and not exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.salon_id=salon))
   or exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.salon_id=salon and l.assigned_staff_id=s.id
    and (l.line_status not in ('cancelled','no_show','skipped') or (x.kind='cancelled' and l.line_status='cancelled'))))$pos$;
 definition:=replace(definition,anchor,replacement);
 execute replace(definition,'(x.kind=''cancelled'' or l.line_status not in (''cancelled'',''skipped''))',
   '(l.line_status not in (''cancelled'',''no_show'',''skipped'') or (x.kind=''cancelled'' and l.line_status=''cancelled''))');
end;$patch$;

notify pgrst,'reload schema';
commit;
