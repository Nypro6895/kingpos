begin;

create table public.booking_edit_revisions (
 id uuid primary key default gen_random_uuid(),
 booking_id uuid not null references public.bookings(id),
 salon_id uuid not null references public.locations(id),
 actor_user_id uuid not null references public.users(id),
 request_id uuid not null,
 payload_hash text not null,
 transaction_id bigint not null,
 applied_at timestamptz,
 before_snapshot jsonb not null,
 after_snapshot jsonb,
 result jsonb,
 created_at timestamptz not null default now(),
 unique(booking_id,request_id)
);
alter table public.booking_edit_revisions enable row level security;
revoke all on public.booking_edit_revisions from public,anon,authenticated,service_role;

create function public.booking_edit_blocked_reason(p_booking uuid) returns text
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare b public.bookings%rowtype;
begin
 select * into b from public.bookings where id=p_booking;
 if b.id is null or public.current_public_user_id() is null or not coalesce(public.user_has_salon_permission(b.salon_id,array['booking.manage']),false) then raise exception 'Not authorized';end if;
 if not public.salon_is_operational(b.salon_id) then return 'This salon is not active.';end if;
 if b.status not in ('pending','scheduled','confirmed') then return 'Manage this appointment from its current service or ticket.';end if;
 if b.pos_ticket_id is not null or exists(select 1 from public.pos_tickets t where t.source_booking_id=b.id)
  or exists(select 1 from public.pos_ticket_items i where i.source_booking_id=b.id)
  or exists(select 1 from public.customer_visits v where v.appointment_id=b.id) then return 'This appointment has reached the front desk. Manage it there.';end if;
 if exists(select 1 from public.booking_lines l where l.booking_id=b.id and (l.line_status in ('in_service','in_progress','completed') or l.started_at is not null or l.completed_at is not null)) then return 'A service has already started. Manage it from the front desk.';end if;
 return null;
end;$$;
revoke all on function public.booking_edit_blocked_reason(uuid) from public,anon,authenticated;

create function public.get_booking_edit_context(p_booking uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare b public.bookings%rowtype; settings public.booking_settings%rowtype; blocked text; result jsonb;
begin
 blocked:=public.booking_edit_blocked_reason(p_booking);
 select * into b from public.bookings where id=p_booking;
 select * into settings from public.booking_settings where salon_id=b.salon_id;
 result:=jsonb_build_object('booking',jsonb_build_object('id',b.id,'salonId',b.salon_id,'expectedUpdatedAt',b.updated_at,
  'startAt',b.start_at,'endAt',b.end_at,'timeZone',coalesce(b.salon_timezone_snapshot,settings.timezone_iana,public.get_salon_business_timezone(b.salon_id)),
  'status',b.status,'confirmationStatus',b.confirmation_status,'publicNotes',coalesce(b.public_notes,b.notes),'internalNotes',b.internal_notes,'ticketId',b.pos_ticket_id,
  'visitId',(select v.id from public.customer_visits v where v.appointment_id=b.id order by v.checked_in_at desc limit 1)),
  'editable',blocked is null,'blockedReason',blocked,'overrideAllowed',blocked is null,'anyProfessionalEnabled',coalesce(settings.any_professional_enabled,false),
  'lines',coalesce((select jsonb_agg(jsonb_build_object('key',l.id,'lineId',l.id,'serviceId',l.service_id,'parentKey',l.parent_booking_line_id,
   'lineType',l.line_type,'name',l.service_name_snapshot,'category',l.service_category_snapshot,'description',l.service_description_snapshot,
   'staffId',l.assigned_staff_id,'unitPrice',l.unit_price,'quantity',l.quantity,'lineTotal',l.line_total,'durationMinutes',l.duration_minutes,
   'cleanupBufferMinutes',l.cleanup_buffer_minutes,'startAt',l.scheduled_start_at,'endAt',l.scheduled_end_at,
   'serviceNote',l.service_note,'internalStaffNote',l.internal_staff_note,'retained',true) order by l.display_order,l.id)
   from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show')),'[]'),
  'services',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'category',s.category,'description',s.description,
   'basePrice',s.base_price,'durationMinutes',s.duration_minutes,'addOnGroup',s.booking_add_on_group,'parentServiceId',s.booking_parent_service_id) order by s.name,s.id)
   from public.services s where s.salon_id=b.salon_id and s.is_active and s.deleted_at is null),'[]'),
  'staff',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.display_name) order by s.display_name,s.id)
   from public.staff s where s.salon_id=b.salon_id and s.is_active),'[]'),
  'assignments',coalesce((select jsonb_agg(jsonb_build_object('serviceId',a.service_id,'staffId',a.staff_id,'customPrice',a.custom_price,
   'customDurationMinutes',a.custom_duration_minutes,'effectiveStartDate',a.effective_start_date,'effectiveEndDate',a.effective_end_date) order by a.service_id,a.staff_id)
   from public.staff_service_assignments a where a.salon_id=b.salon_id and a.is_active),'[]'),
  'addOnLinks',coalesce((select jsonb_agg(jsonb_build_object('parentServiceId',l.parent_service_id,'addOnServiceId',l.add_on_service_id,'displayOrder',l.display_order) order by l.parent_service_id,l.display_order,l.add_on_service_id)
   from public.service_add_on_links l where l.salon_id=b.salon_id and l.is_active),'[]'));
 return result;
end;$$;
revoke all on function public.get_booking_edit_context(uuid) from public,anon;
grant execute on function public.get_booking_edit_context(uuid) to authenticated;

create function public.booking_edit_build_plan(p_booking uuid,p_expected timestamptz,p_draft jsonb) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare
 b public.bookings%rowtype; settings public.booking_settings%rowtype; old public.booking_lines%rowtype; service public.services%rowtype;
 assignment public.staff_service_assignments%rowtype; item jsonb; planned jsonb; parent jsonb; previous jsonb; candidate record;
 lines jsonb:='[]'; conflicts jsonb:='[]'; warnings jsonb:='[]'; result jsonb; changed jsonb;
 key_id uuid; saved_id uuid; v_service_id uuid; v_staff_id uuid; parent_key uuid; parent_id uuid;
 starts timestamptz; ends timestamptz; cursor_at timestamptz; old_previous_end timestamptz; gap interval; span interval;
 new_start timestamptz; new_end timestamptz; trailing_gap interval; duration integer; buffer integer; minimum integer; unit_price numeric; quantity numeric; amount numeric;
 ordinal integer:=0; retained boolean; unchanged boolean; zero_addon boolean; structure_unchanged boolean; is_addon boolean; reason text; blocked text;
 ids uuid[]:='{}'; keys uuid[]:='{}'; removed boolean; time_changed boolean:=false; staff_changed boolean:=false; service_changed boolean:=false;
begin
 blocked:=public.booking_edit_blocked_reason(p_booking);
 if blocked is not null then raise exception '%',blocked;end if;
 select * into b from public.bookings where id=p_booking;
 if p_expected is null or b.updated_at is distinct from p_expected then raise exception 'This appointment changed on another screen. Review the latest appointment before saving.';end if;
 if jsonb_typeof(p_draft) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_draft) k where k not in ('startAt','lines','publicNotes','internalNotes','overrideReason'))
  or jsonb_typeof(p_draft->'lines') is distinct from 'array' or jsonb_array_length(p_draft->'lines') not between 1 and 40 then raise exception 'Choose between 1 and 40 appointment services.';end if;
 foreach reason in array array['publicNotes','internalNotes','overrideReason'] loop
  if p_draft ? reason and (jsonb_typeof(p_draft->reason) not in ('string','null') or length(p_draft->>reason)>2000) then raise exception 'Notes must be no longer than 2000 characters.';end if;
 end loop;
 reason:=nullif(btrim(p_draft->>'overrideReason'),'');
 select * into settings from public.booking_settings where salon_id=b.salon_id;
 new_start:=b.start_at;
 if p_draft ? 'startAt' then
  if jsonb_typeof(p_draft->'startAt') is distinct from 'string' then raise exception 'Choose a valid appointment start time.';end if;
  new_start:=(p_draft->>'startAt')::timestamptz;
 end if;
 if new_start is null or not isfinite(new_start) or b.start_at is null then raise exception 'Choose a valid appointment start time.';end if;
 structure_unchanged:=(select jsonb_agg(l.id order by l.display_order,l.id) from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show'))
  is not distinct from (select jsonb_agg(nullif(x->>'lineId','')::uuid order by n) from jsonb_array_elements(p_draft->'lines') with ordinality q(x,n));
 cursor_at:=new_start;
 for item in select value from jsonb_array_elements(p_draft->'lines') loop
  if jsonb_typeof(item) is distinct from 'object' or exists(select 1 from jsonb_object_keys(item) k where k not in ('key','lineId','serviceId','staffId','parentKey')) then raise exception 'Choose valid appointment services.';end if;
  key_id:=(item->>'key')::uuid; saved_id:=nullif(item->>'lineId','')::uuid; v_service_id:=nullif(item->>'serviceId','')::uuid; parent_key:=nullif(item->>'parentKey','')::uuid;
  if key_id is null or key_id=any(keys) or (saved_id is not null and saved_id=any(ids)) then raise exception 'Each appointment service must be selected once.';end if;
  keys:=array_append(keys,key_id); if saved_id is not null then ids:=array_append(ids,saved_id);end if;
  old:=null; retained:=saved_id is not null;
  if retained then
   select * into old from public.booking_lines l where l.id=saved_id and l.booking_id=b.id and l.salon_id=b.salon_id and l.line_status not in ('cancelled','no_show');
   if old.id is null or old.service_id is distinct from v_service_id then raise exception 'Appointment services changed. Review this appointment.';end if;
  elsif v_service_id is null or exists(select 1 from public.booking_lines l where l.id=key_id) then raise exception 'Choose a valid new appointment service.';
  end if;
  select * into service from public.services s where s.id=v_service_id and s.salon_id=b.salon_id;
  if not retained and (service.id is null or not service.is_active or service.deleted_at is not null) then raise exception 'Choose a current salon service.';end if;
  is_addon:=parent_key is not null;
  if retained and (old.line_type='add_on') is distinct from is_addon then raise exception 'Keep add-ons attached to a main service.';end if;
  if not retained and ((service.booking_add_on_group is not null or service.booking_parent_service_id is not null or coalesce(btrim(service.category),'') ~* '^add[[:space:]-]?ons?$') is distinct from is_addon) then raise exception 'Add-ons must be attached to a main service.';end if;
  parent:=null; parent_id:=null;
  if is_addon then
   select value into parent from jsonb_array_elements(lines) where value->>'key'=parent_key::text and value->>'lineType'='service';
   if parent is null then raise exception 'Select the main service before its add-ons.';end if;
   parent_id:=(parent->>'id')::uuid;
   if (not retained or old.parent_booking_line_id is distinct from parent_id) and not exists(select 1 from public.service_add_on_links l where l.salon_id=b.salon_id and l.parent_service_id=(parent->>'serviceId')::uuid and l.add_on_service_id=v_service_id and l.is_active) then raise exception 'This add-on is not available for the selected service.';end if;
   if exists(select 1 from jsonb_array_elements(lines) x where x->>'parentKey'=parent_key::text and (x->>'serviceId'=v_service_id::text or (service.booking_add_on_group='one' and x->>'addOnGroup'='one'))) then raise exception 'Choose at most one add-on from the single-choice group; duplicate extras are not allowed.';end if;
  end if;
  v_staff_id:=nullif(item->>'staffId','')::uuid;
  if is_addon then
   if v_staff_id is not null and v_staff_id is distinct from (parent->>'staffId')::uuid then raise exception 'An add-on uses the same professional as its main service.';end if;
   v_staff_id:=(parent->>'staffId')::uuid;
  end if;
  gap:=interval '0';
  if retained and old.scheduled_start_at is not null then
   select max(l.scheduled_end_at) into old_previous_end from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show') and (l.display_order,l.id)<(old.display_order,old.id);
   gap:=greatest(interval '0',old.scheduled_start_at-coalesce(old_previous_end,b.start_at));
  end if;
  starts:=cursor_at+gap;
  if structure_unchanged and retained and old.scheduled_start_at is not null then
   starts:=old.scheduled_start_at+(new_start-b.start_at);
   if old_previous_end is not null and old.scheduled_start_at>=old_previous_end then starts:=greatest(starts,cursor_at+gap);end if;
  end if;
  if retained then
   duration:=old.duration_minutes; buffer:=old.cleanup_buffer_minutes; unit_price:=old.unit_price; quantity:=old.quantity; amount:=old.line_total;
   span:=case when old.scheduled_start_at is not null and old.scheduled_end_at>old.scheduled_start_at then old.scheduled_end_at-old.scheduled_start_at else make_interval(mins=>greatest(0,old.duration_minutes)+greatest(0,old.cleanup_buffer_minutes)) end;
  else
   duration:=service.duration_minutes; buffer:=coalesce(settings.default_cleanup_buffer_minutes,0); unit_price:=service.base_price; quantity:=1;
   span:=make_interval(mins=>greatest(0,duration)+greatest(0,buffer)); amount:=unit_price;
  end if;
  if v_staff_id is null then
   if not coalesce(settings.any_professional_enabled,false) then
    conflicts:=conflicts||jsonb_build_array(jsonb_build_object('key',key_id,'code','professional_required','message','Choose a professional.'));
   else
    warnings:=warnings||jsonb_build_array(jsonb_build_object('key',key_id,'code','unassigned','message','Choose a professional to check their availability.'));
   end if;
  end if;
  select * into assignment from public.staff_service_assignments a where a.salon_id=b.salon_id and a.service_id=v_service_id and a.staff_id=v_staff_id and a.is_active;
  if not retained then
   duration:=coalesce(assignment.custom_duration_minutes,service.duration_minutes);unit_price:=coalesce(assignment.custom_price,service.base_price);amount:=unit_price;
   span:=make_interval(mins=>greatest(0,duration)+greatest(0,buffer));
  elsif v_staff_id is distinct from old.assigned_staff_id then
   minimum:=coalesce(assignment.custom_duration_minutes,service.duration_minutes,old.duration_minutes);
   duration:=greatest(old.duration_minutes,minimum);
  end if;
  if retained and v_staff_id is not null and (v_staff_id is distinct from old.assigned_staff_id or starts is distinct from old.scheduled_start_at) then
   minimum:=coalesce(assignment.custom_duration_minutes,service.duration_minutes,old.duration_minutes)+coalesce(settings.default_cleanup_buffer_minutes,0);
   span:=greatest(span,make_interval(mins=>greatest(0,minimum)));
  end if;
  ends:=starts+span;
  zero_addon:=is_addon and duration=0 and buffer=0 and coalesce(settings.default_cleanup_buffer_minutes,0)=0
   and coalesce(assignment.custom_duration_minutes,service.duration_minutes)=0 and service.is_active and assignment.is_active
   and (assignment.effective_start_date is null or assignment.effective_start_date<=(starts at time zone coalesce(settings.timezone_iana,public.get_salon_business_timezone(b.salon_id)))::date)
   and (assignment.effective_end_date is null or assignment.effective_end_date>=(starts at time zone coalesce(settings.timezone_iana,public.get_salon_business_timezone(b.salon_id)))::date);
  if zero_addon and not retained then starts:=(parent->>'endAt')::timestamptz;ends:=starts;end if;
  zero_addon:=coalesce(zero_addon and starts=ends and v_staff_id is not null and v_staff_id is not distinct from (parent->>'staffId')::uuid
   and starts>=(parent->>'startAt')::timestamptz and starts<=(parent->>'endAt')::timestamptz
   and exists(select 1 from public.services ps join public.staff_service_assignments pa on pa.service_id=ps.id and pa.salon_id=b.salon_id and pa.staff_id=v_staff_id and pa.is_active
    join public.staff st on st.id=v_staff_id and st.salon_id=b.salon_id and st.is_active
    where ps.id=(parent->>'serviceId')::uuid and ps.salon_id=b.salon_id and ps.is_active
     and (pa.effective_start_date is null or pa.effective_start_date<=((parent->>'startAt')::timestamptz at time zone coalesce(settings.timezone_iana,public.get_salon_business_timezone(b.salon_id)))::date)
     and (pa.effective_end_date is null or pa.effective_end_date>=((parent->>'startAt')::timestamptz at time zone coalesce(settings.timezone_iana,public.get_salon_business_timezone(b.salon_id)))::date)),false);
  if retained and old.scheduled_start_at is null and old.scheduled_end_at is null then starts:=null;ends:=null;end if;
  unchanged:=retained and v_staff_id is not distinct from old.assigned_staff_id and starts is not distinct from old.scheduled_start_at and ends is not distinct from old.scheduled_end_at;
  if not unchanged and not zero_addon and v_staff_id is not null then
   if v_service_id is null or v_staff_id is null or starts is null or ends is null or not public.booking_staff_available_for_change(b.salon_id,v_staff_id,v_service_id,starts,ends,null,reason is not null,b.id) then
    conflicts:=conflicts||jsonb_build_array(jsonb_build_object('key',key_id,'code','unavailable','message','Check this professional’s services, working hours, breaks and appointments.'));
   end if;
  end if;
  if reason is null and v_staff_id is not null and exists(select 1 from jsonb_array_elements(lines) x where x->>'staffId'=v_staff_id::text and (x->>'startAt')::timestamptz<ends and (x->>'endAt')::timestamptz>starts) then
   conflicts:=conflicts||jsonb_build_array(jsonb_build_object('key',key_id,'code','plan_overlap','message','These services overlap for the same professional.'));
  end if;
  planned:=jsonb_build_object('key',key_id,'id',coalesce(saved_id,key_id),'lineId',saved_id,'serviceId',v_service_id,'parentKey',parent_key,'parentId',parent_id,'lineType',case when retained then old.line_type when is_addon then 'add_on' else 'service' end,
   'name',case when retained then old.service_name_snapshot else service.name end,'category',case when retained then old.service_category_snapshot else service.category end,
   'description',case when retained then old.service_description_snapshot else service.description end,'addOnGroup',service.booking_add_on_group,
   'staffId',v_staff_id,'unitPrice',unit_price,'quantity',quantity,'lineTotal',amount,'durationMinutes',duration,'cleanupBufferMinutes',buffer,
   'startAt',starts,'endAt',ends,'serviceNote',old.service_note,'internalStaffNote',old.internal_staff_note,'retained',retained,'displayOrder',ordinal,'scheduleChanged',not unchanged,'availability',case when v_staff_id is null then 'unassigned' else 'checked' end);
  lines:=lines||jsonb_build_array(planned);ordinal:=ordinal+1;
  if ends is not null then cursor_at:=greatest(cursor_at,ends);end if;
  time_changed:=time_changed or (retained and (starts is distinct from old.scheduled_start_at or ends is distinct from old.scheduled_end_at));
  staff_changed:=staff_changed or (retained and v_staff_id is distinct from old.assigned_staff_id);
  service_changed:=service_changed or not retained or (retained and (parent_id is distinct from old.parent_booking_line_id or old.display_order is distinct from ordinal-1));
 end loop;
 if not exists(select 1 from jsonb_array_elements(lines) x where x->>'lineType'<>'add_on') then raise exception 'Keep at least one main service.';end if;
 removed:=exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show') and not(l.id=any(ids)));
 if exists(select 1 from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show') and not(l.id=any(ids)) and
  exists(select 1 from public.pos_ticket_items i where i.source_booking_line_id=l.id)) then raise exception 'A saved service is linked to a ticket and cannot be removed here.';end if;
 select greatest(interval '0',b.end_at-max(l.scheduled_end_at)) into trailing_gap from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show');
 new_end:=greatest(cursor_at+coalesce(trailing_gap,interval '0'),new_start+interval '1 minute');
 if not removed and not service_changed and not time_changed and new_start is not distinct from b.start_at then new_end:=b.end_at;end if;
 if new_start is distinct from b.start_at then
  perform public.assert_booking_time_policy(new_start,new_end,coalesce(settings.timezone_iana,public.get_salon_business_timezone(b.salon_id)),coalesce(settings.same_day_booking_enabled,false),coalesce(settings.minimum_lead_time_minutes,120),coalesce(settings.maximum_advance_window_days,60),statement_timestamp());
 end if;
 changed:=jsonb_build_object('services',service_changed or removed,'time',time_changed or new_start is distinct from b.start_at or new_end is distinct from b.end_at,
  'staff',staff_changed or (select coalesce(array_agg(distinct (x->>'staffId')::uuid order by (x->>'staffId')::uuid) filter(where x->>'staffId' is not null),'{}'::uuid[]) from jsonb_array_elements(lines) x)
   is distinct from (select coalesce(array_agg(distinct l.assigned_staff_id order by l.assigned_staff_id) filter(where l.assigned_staff_id is not null),'{}'::uuid[]) from public.booking_lines l where l.booking_id=b.id and l.line_status not in ('cancelled','no_show')),
  'publicNotes',p_draft ? 'publicNotes' and nullif(btrim(p_draft->>'publicNotes'),'') is distinct from coalesce(b.public_notes,b.notes),
  'internalNotes',p_draft ? 'internalNotes' and nullif(btrim(p_draft->>'internalNotes'),'') is distinct from b.internal_notes);
 result:=jsonb_build_object('bookingId',b.id,'expectedUpdatedAt',b.updated_at,'startAt',new_start,'endAt',new_end,'lines',lines,
  'total',(select coalesce(sum((x->>'lineTotal')::numeric),0) from jsonb_array_elements(lines) x),'available',jsonb_array_length(conflicts)=0,'conflicts',conflicts,'warnings',warnings,'changed',changed);
 return result||jsonb_build_object('planHash',encode(sha256(convert_to((result||jsonb_build_object('draft',p_draft))::text,'UTF8')),'hex'));
end;$$;
revoke all on function public.booking_edit_build_plan(uuid,timestamptz,jsonb) from public,anon,authenticated;

create function public.preview_booking_edit(p_booking uuid,p_expected timestamptz,p_draft jsonb) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$select public.booking_edit_build_plan(p_booking,p_expected,p_draft)$$;
revoke all on function public.preview_booking_edit(uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.preview_booking_edit(uuid,timestamptz,jsonb) to authenticated;

create function public.booking_edit_staff_candidates(p_booking uuid,p_expected timestamptz,p_draft jsonb,p_line_key uuid,p_query text default '') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare b public.bookings%rowtype; item jsonb; candidate record; draft jsonb; plan jsonb; line jsonb; own_conflicts jsonb; candidates jsonb:='[]'; blocked text; has_more boolean:=false;
begin
 blocked:=public.booking_edit_blocked_reason(p_booking);if blocked is not null then raise exception '%',blocked;end if;
 select * into b from public.bookings where id=p_booking;
 if p_expected is null or b.updated_at is distinct from p_expected then raise exception 'This appointment changed on another screen. Review the latest appointment before saving.';end if;
 if length(p_query)>100 then raise exception 'Search with no more than 100 characters.';end if;
 select value into item from jsonb_array_elements(p_draft->'lines') where value->>'key'=p_line_key::text;
 if item is null or nullif(item->>'parentKey','') is not null then raise exception 'Choose a main service to select its professional.';end if;
 for candidate in select s.id from public.staff s join public.staff_service_assignments a on a.staff_id=s.id and a.salon_id=b.salon_id and a.is_active
  where s.salon_id=b.salon_id and s.is_active and a.service_id=(item->>'serviceId')::uuid
   and position(coalesce(public.normalize_search_text(p_query),'') in coalesce(public.normalize_search_text(s.display_name),''))>0 order by s.display_name,s.id limit 81 loop
  if jsonb_array_length(candidates)=80 then has_more:=true;exit;end if;
  draft:=jsonb_set(p_draft,'{lines}',(select jsonb_agg(case when x->>'key'=p_line_key::text or x->>'parentKey'=p_line_key::text then x||jsonb_build_object('staffId',candidate.id) else x end order by n) from jsonb_array_elements(p_draft->'lines') with ordinality q(x,n)));
  plan:=public.booking_edit_build_plan(p_booking,p_expected,draft);
  select value into line from jsonb_array_elements(plan->'lines') where value->>'key'=p_line_key::text;
  select coalesce(jsonb_agg(c),'[]') into own_conflicts from jsonb_array_elements(plan->'conflicts') c where c->>'key'=p_line_key::text or c->>'key' in(select x->>'key' from jsonb_array_elements(draft->'lines') x where x->>'parentKey'=p_line_key::text);
  if nullif(btrim(p_draft->>'overrideReason'),'') is null and exists(
   select 1 from jsonb_array_elements(plan->'lines') x cross join jsonb_array_elements(plan->'lines') y
   where (x->>'key'=p_line_key::text or x->>'parentKey'=p_line_key::text) and x->>'key'<>y->>'key' and x->>'staffId'=y->>'staffId'
    and (x->>'startAt')::timestamptz<(y->>'endAt')::timestamptz and (x->>'endAt')::timestamptz>(y->>'startAt')::timestamptz
  ) then own_conflicts:=own_conflicts||jsonb_build_array(jsonb_build_object('key',p_line_key,'code','plan_overlap','message','These services overlap for the same professional.'));end if;
  candidates:=candidates||jsonb_build_array(jsonb_build_object('staffId',candidate.id,'available',plan->'available',
   'selectable',jsonb_array_length(own_conflicts)=0,'ownConflicts',own_conflicts,
   'startAt',line->'startAt','endAt',line->'endAt','durationMinutes',line->'durationMinutes','lineTotal',line->'lineTotal','conflicts',plan->'conflicts'));
 end loop;
 return jsonb_build_object('key',p_line_key,'candidates',candidates,'hasMore',has_more,'alternativeTimes','[]'::jsonb);
end;$$;
revoke all on function public.booking_edit_staff_candidates(uuid,timestamptz,jsonb,uuid,text) from public,anon;
grant execute on function public.booking_edit_staff_candidates(uuid,timestamptz,jsonb,uuid,text) to authenticated;

create function public.save_booking_edit(p_booking uuid,p_expected timestamptz,p_request uuid,p_plan_hash text,p_draft jsonb) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,public set timezone='UTC' as $$
declare b public.bookings%rowtype; actor uuid:=public.current_public_user_id(); blocked text; plan jsonb; revision public.booking_edit_revisions%rowtype;
 request_hash text; before_state jsonb; after_state jsonb; item jsonb; old_line public.booking_lines%rowtype; old_staff uuid[]; new_staff uuid[];
 retained_ids uuid[]; changing_ids uuid[]; new_version timestamptz; saved_result jsonb; override_reason text;
begin
 select * into b from public.bookings where id=p_booking;
 if b.id is null or actor is null or not coalesce(public.user_has_salon_permission(b.salon_id,array['booking.manage']),false) then raise exception 'Not authorized';end if;
 if not public.salon_is_operational(b.salon_id) then raise exception 'This salon is not active.';end if;
 if p_request is null or p_plan_hash is null or length(p_plan_hash)<>64 then raise exception 'Review these changes before saving.';end if;
 perform pg_advisory_xact_lock(hashtextextended('booking-schedule:'||b.salon_id::text,0));
 select * into b from public.bookings where id=p_booking for update;
 perform l.id from public.booking_lines l where l.booking_id=b.id order by l.id for update;
 if b.id is null or actor is null or public.current_public_user_id() is distinct from actor
  or not coalesce(public.user_has_salon_permission(b.salon_id,array['booking.manage']),false) then raise exception 'Not authorized';end if;
 if not public.salon_is_operational(b.salon_id) then raise exception 'This salon is not active.';end if;
 request_hash:=encode(sha256(convert_to(jsonb_build_object('expected',p_expected,'hash',p_plan_hash,'draft',p_draft)::text,'UTF8')),'hex');
 select * into revision from public.booking_edit_revisions where booking_id=b.id and request_id=p_request;
 if revision.id is not null then
  if revision.actor_user_id is distinct from actor or revision.payload_hash is distinct from request_hash or revision.applied_at is null then raise exception 'This save request has changed. Review the appointment before saving.';end if;
  select jsonb_build_object('booking',to_jsonb(b),'lines',coalesce(jsonb_agg(to_jsonb(l) order by l.display_order,l.id),'[]')) into after_state from public.booking_lines l where l.booking_id=b.id;
  return revision.result||jsonb_build_object('replayed',true,'superseded',b.updated_at is distinct from (revision.result->>'updatedAt')::timestamptz or after_state is distinct from revision.after_snapshot,'currentUpdatedAt',b.updated_at);
 end if;
 blocked:=public.booking_edit_blocked_reason(p_booking);if blocked is not null then raise exception '%',blocked;end if;
 -- Hold the catalog snapshots used by both the plan and insert-time guards.
 perform 1 from public.booking_settings where salon_id=b.salon_id for share;
 perform s.id from public.services s where s.salon_id=b.salon_id and s.id in(select nullif(x->>'serviceId','')::uuid from jsonb_array_elements(p_draft->'lines') x) order by s.id for share;
 perform s.id from public.staff s where s.salon_id=b.salon_id order by s.id for share;
 perform a.staff_id from public.staff_service_assignments a where a.salon_id=b.salon_id and a.service_id in(select nullif(x->>'serviceId','')::uuid from jsonb_array_elements(p_draft->'lines') x) order by a.staff_id,a.service_id for share;
 perform l.id from public.service_add_on_links l where l.salon_id=b.salon_id and l.add_on_service_id in(select nullif(x->>'serviceId','')::uuid from jsonb_array_elements(p_draft->'lines') x) order by l.id for share;
 plan:=public.booking_edit_build_plan(p_booking,p_expected,p_draft);
 if plan->>'planHash' is distinct from p_plan_hash then raise exception 'The appointment or its services changed. Review the latest changes before saving.';end if;
 if (plan->>'available')::boolean is not true then raise exception 'These services do not fit at this time. Choose an available time or professional.';end if;
 select jsonb_build_object('booking',to_jsonb(b),'lines',coalesce(jsonb_agg(to_jsonb(l) order by l.display_order,l.id),'[]')),
  coalesce(array_agg(distinct l.assigned_staff_id order by l.assigned_staff_id) filter(where l.assigned_staff_id is not null and l.line_status not in ('cancelled','no_show')),'{}'::uuid[])
  into before_state,old_staff from public.booking_lines l where l.booking_id=b.id;
 before_state:=before_state||jsonb_build_object('inspirations',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.booking_inspirations i where i.booking_id=b.id),'[]'));
 insert into public.booking_edit_revisions(booking_id,salon_id,actor_user_id,request_id,payload_hash,transaction_id,before_snapshot)
  values(b.id,b.salon_id,actor,p_request,request_hash,txid_current(),before_state) returning * into revision;
 select coalesce(array_agg((x->>'lineId')::uuid) filter(where x->>'lineId' is not null),'{}'::uuid[]),
  coalesce(array_agg((x->>'lineId')::uuid) filter(where x->>'lineId' is not null and (x->>'scheduleChanged')::boolean),'{}'::uuid[])
  into retained_ids,changing_ids from jsonb_array_elements(plan->'lines') x;
 override_reason:=nullif(btrim(p_draft->>'overrideReason'),'');
 -- Only changing lines release their old reservations. Triggers stay enabled.
 update public.booking_lines set line_status='cancelled' where booking_id=b.id and line_status not in ('cancelled','no_show') and (id=any(changing_ids) or not(id=any(retained_ids)));
 -- New parents exist before retained add-ons are reattached.
 for item in select value from jsonb_array_elements(plan->'lines') where (value->>'retained')::boolean is false order by (value->>'displayOrder')::integer loop
  insert into public.booking_lines(id,salon_id,booking_id,parent_booking_line_id,line_type,service_id,service_name_snapshot,service_category_snapshot,service_description_snapshot,
   assigned_staff_id,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,scheduled_start_at,scheduled_end_at,display_order,overbooking_override_reason,overbooking_override_by_user_id,overbooking_override_at)
  values((item->>'id')::uuid,b.salon_id,b.id,(item->>'parentId')::uuid,item->>'lineType',(item->>'serviceId')::uuid,item->>'name',item->>'category',item->>'description',
   (item->>'staffId')::uuid,(item->>'unitPrice')::numeric,(item->>'quantity')::numeric,(item->>'lineTotal')::numeric,(item->>'durationMinutes')::integer,(item->>'cleanupBufferMinutes')::integer,
   (item->>'startAt')::timestamptz,(item->>'endAt')::timestamptz,(item->>'displayOrder')::integer,override_reason,case when override_reason is not null then actor end,case when override_reason is not null then now() end);
 end loop;
 update public.booking_lines l set assigned_staff_id=(p.x->>'staffId')::uuid,parent_booking_line_id=(p.x->>'parentId')::uuid,
  duration_minutes=(p.x->>'durationMinutes')::integer,scheduled_start_at=(p.x->>'startAt')::timestamptz,scheduled_end_at=(p.x->>'endAt')::timestamptz,
  display_order=(p.x->>'displayOrder')::integer,line_status=p.old->>'line_status',
  overbooking_override_reason=case when (p.x->>'scheduleChanged')::boolean then override_reason else l.overbooking_override_reason end,
  overbooking_override_by_user_id=case when (p.x->>'scheduleChanged')::boolean then case when override_reason is not null then actor end else l.overbooking_override_by_user_id end,
  overbooking_override_at=case when (p.x->>'scheduleChanged')::boolean then case when override_reason is not null then now() end else l.overbooking_override_at end
 from (select x,old from jsonb_array_elements(plan->'lines') x join jsonb_array_elements(before_state->'lines') old on old->>'id'=x->>'lineId') p
 where l.id=(p.x->>'lineId')::uuid and l.booking_id=b.id and
  (l.assigned_staff_id,l.parent_booking_line_id,l.duration_minutes,l.scheduled_start_at,l.scheduled_end_at,l.display_order,l.line_status)
  is distinct from ((p.x->>'staffId')::uuid,(p.x->>'parentId')::uuid,(p.x->>'durationMinutes')::integer,(p.x->>'startAt')::timestamptz,(p.x->>'endAt')::timestamptz,(p.x->>'displayOrder')::integer,p.old->>'line_status');
 delete from public.booking_lines where booking_id=b.id and line_type='add_on' and not(id=any(retained_ids)) and id in(select (x->>'id')::uuid from jsonb_array_elements(before_state->'lines') x where x->>'line_status' not in ('cancelled','no_show'));
 delete from public.booking_lines where booking_id=b.id and not(id=any(retained_ids)) and id in(select (x->>'id')::uuid from jsonb_array_elements(before_state->'lines') x where x->>'line_status' not in ('cancelled','no_show'));
 if exists(select 1 from jsonb_array_elements(plan->'lines') x join public.booking_lines l on l.id=(x->>'id')::uuid
  where (l.assigned_staff_id,l.parent_booking_line_id,l.unit_price,l.quantity,l.line_total,l.duration_minutes,l.cleanup_buffer_minutes,l.scheduled_start_at,l.scheduled_end_at)
  is distinct from ((x->>'staffId')::uuid,(x->>'parentId')::uuid,(x->>'unitPrice')::numeric,(x->>'quantity')::numeric,(x->>'lineTotal')::numeric,(x->>'durationMinutes')::integer,(x->>'cleanupBufferMinutes')::integer,(x->>'startAt')::timestamptz,(x->>'endAt')::timestamptz)) then raise exception 'The service details changed. Review this appointment before saving.';end if;
 new_version:=clock_timestamp();
 update public.bookings set start_at=(plan->>'startAt')::timestamptz,end_at=(plan->>'endAt')::timestamptz,
  staff_id=(select (x->>'staffId')::uuid from jsonb_array_elements(plan->'lines') x where x->>'staffId' is not null order by (x->>'displayOrder')::integer limit 1),
  public_notes=case when p_draft ? 'publicNotes' then nullif(btrim(p_draft->>'publicNotes'),'') else public_notes end,
  notes=case when p_draft ? 'publicNotes' then null else notes end,
  internal_notes=case when p_draft ? 'internalNotes' then nullif(btrim(p_draft->>'internalNotes'),'') else internal_notes end,
  updated_by_user_id=actor,updated_at=new_version where id=b.id returning * into b;
 -- The canonical timestamp trigger may set now(); fence the returned actual version.
 select jsonb_build_object('booking',to_jsonb(b),'lines',coalesce(jsonb_agg(to_jsonb(l) order by l.display_order,l.id),'[]')),
  coalesce(array_agg(distinct l.assigned_staff_id order by l.assigned_staff_id) filter(where l.assigned_staff_id is not null and l.line_status not in ('cancelled','no_show')),'{}'::uuid[])
  into after_state,new_staff from public.booking_lines l where l.booking_id=b.id;
 saved_result:=jsonb_build_object('bookingId',b.id,'revisionId',revision.id,'updatedAt',b.updated_at,'changed',plan->'changed','oldStaffIds',old_staff,'newStaffIds',new_staff,'replayed',false,'superseded',false,'currentUpdatedAt',b.updated_at);
 saved_result:=saved_result||jsonb_build_object('committedPlan',plan||jsonb_build_object('expectedUpdatedAt',b.updated_at,
  'booking',jsonb_build_object('id',b.id,'salonId',b.salon_id,'startAt',b.start_at,'endAt',b.end_at,'expectedUpdatedAt',b.updated_at,'status',b.status,
   'confirmationStatus',b.confirmation_status,'publicNotes',coalesce(b.public_notes,b.notes),'internalNotes',b.internal_notes),
  'lines',(select jsonb_agg(x||jsonb_build_object('lineId',x->'id','retained',true) order by n) from jsonb_array_elements(plan->'lines') with ordinality q(x,n))));
 insert into public.booking_status_events(salon_id,booking_id,event_type,old_status,new_status,actor_user_id,actor_source,metadata)
  values(b.salon_id,b.id,'appointment_edited',b.status,b.status,actor,'manage',jsonb_build_object('revisionId',revision.id,'changed',plan->'changed'));
 update public.booking_edit_revisions r set after_snapshot=after_state,result=saved_result,applied_at=clock_timestamp() where r.id=revision.id;
 return saved_result;
end;$$;
revoke all on function public.save_booking_edit(uuid,timestamptz,uuid,text,jsonb) from public,anon;
grant execute on function public.save_booking_edit(uuid,timestamptz,uuid,text,jsonb) to authenticated;

-- A zero-time extra occupies no slot; its parent still holds the reservation.
do $patch$
declare definition text; anchor text:='  select coalesce(a.custom_duration_minutes,s.duration_minutes)+coalesce(bs.default_cleanup_buffer_minutes,0)'; addition text;
begin
 definition:=pg_get_functiondef('public.enforce_booking_line_schedule()'::regprocedure);
 if position('booking-zero-time-addon' in definition)>0 then return;end if;
 if position(anchor in definition)=0 then raise exception 'The canonical booking schedule guard changed.';end if;
 addition:=$body$  -- booking-zero-time-addon
  if new.line_type='add_on' and new.duration_minutes=0 and new.cleanup_buffer_minutes=0
    and new.scheduled_start_at is not null and new.scheduled_start_at=new.scheduled_end_at
    and exists(
     select 1 from public.booking_lines pl
     join public.services ps on ps.id=pl.service_id and ps.salon_id=new.salon_id and ps.is_active
     join public.services s on s.id=new.service_id and s.salon_id=new.salon_id and s.is_active
     join public.staff st on st.id=new.assigned_staff_id and st.salon_id=new.salon_id and st.is_active
     join public.staff_service_assignments a on a.service_id=s.id and a.staff_id=st.id and a.salon_id=new.salon_id and a.is_active
     join public.staff_service_assignments pa on pa.service_id=ps.id and pa.staff_id=st.id and pa.salon_id=new.salon_id and pa.is_active
     join public.service_add_on_links link on link.parent_service_id=ps.id and link.add_on_service_id=s.id and link.salon_id=new.salon_id and link.is_active
     left join public.booking_settings bs on bs.salon_id=new.salon_id
     where pl.id=new.parent_booking_line_id and pl.booking_id=new.booking_id and pl.salon_id=new.salon_id
      and pl.line_type='service' and pl.line_status not in ('cancelled','no_show') and pl.assigned_staff_id=new.assigned_staff_id
      and pl.scheduled_start_at<=new.scheduled_start_at and pl.scheduled_end_at>=new.scheduled_start_at and pl.scheduled_end_at>pl.scheduled_start_at
      and coalesce(a.custom_duration_minutes,s.duration_minutes)=0 and coalesce(bs.default_cleanup_buffer_minutes,0)=0
      and (a.effective_start_date is null or a.effective_start_date<=(new.scheduled_start_at at time zone coalesce(bs.timezone_iana,public.get_salon_business_timezone(new.salon_id)))::date)
      and (a.effective_end_date is null or a.effective_end_date>=(new.scheduled_start_at at time zone coalesce(bs.timezone_iana,public.get_salon_business_timezone(new.salon_id)))::date)
      and (pa.effective_start_date is null or pa.effective_start_date<=(pl.scheduled_start_at at time zone coalesce(bs.timezone_iana,public.get_salon_business_timezone(new.salon_id)))::date)
      and (pa.effective_end_date is null or pa.effective_end_date>=(pl.scheduled_start_at at time zone coalesce(bs.timezone_iana,public.get_salon_business_timezone(new.salon_id)))::date)
    ) then
    delete from public.booking_staff_reservations where line_id=new.id;
    return new;
  end if;
$body$;
 execute replace(definition,anchor,addition||anchor);
end;$patch$;

notify pgrst,'reload schema';
commit;
