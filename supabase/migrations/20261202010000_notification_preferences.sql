begin;

create table public.notification_delivery_settings (
 user_id uuid primary key references public.users(id) on delete cascade,
 in_app_enabled boolean not null default true,
 device_enabled boolean not null default true,
 quiet_enabled boolean not null default false,
 quiet_start time not null default '22:00',
 quiet_end time not null default '07:00',
 time_zone text not null default 'America/Chicago',
 morning_summary boolean not null default true,
 sensitive_preview boolean not null default false,
 updated_at timestamptz not null default now()
);
create table public.notification_type_preferences (
 user_id uuid not null references public.users(id) on delete cascade,
 notification_type text not null check(length(notification_type) between 1 and 100),
 channel text not null check(channel in ('in_app','device')),
 salon_id uuid references public.locations(id) on delete cascade,
 enabled boolean not null,
 updated_at timestamptz not null default now()
);
create unique index notification_type_preferences_person on public.notification_type_preferences(user_id,notification_type,channel) where salon_id is null;
create unique index notification_type_preferences_salon on public.notification_type_preferences(user_id,notification_type,channel,salon_id) where salon_id is not null;
alter table public.notification_delivery_settings enable row level security;
alter table public.notification_type_preferences enable row level security;
revoke all on public.notification_delivery_settings,public.notification_type_preferences from public,anon,authenticated;
grant select on public.notification_delivery_settings,public.notification_type_preferences to authenticated;
grant all on public.notification_delivery_settings,public.notification_type_preferences to service_role;
create policy notification_settings_self on public.notification_delivery_settings for select to authenticated using(user_id=public.current_public_user_id());
create policy notification_types_self on public.notification_type_preferences for select to authenticated using(user_id=public.current_public_user_id());
-- Preserve a prior security opt-out independently on both new channels.
insert into public.notification_type_preferences(user_id,notification_type,channel,enabled)
select p.user_id,'login_alert',c,false from public.account_security_preferences p cross join unnest(array['in_app','device']) c where not p.login_alerts_enabled;

create table public.notification_type_catalog (
 notification_type text primary key,
 source_type text not null,
 device_default boolean not null default false
);
revoke all on public.notification_type_catalog from public,anon,authenticated;
grant select on public.notification_type_catalog to service_role;
insert into public.notification_type_catalog(notification_type,source_type,device_default)
select kind,split_part(kind,'.',1),kind=any(array[
 'public_booking_created','booking_change','booking_reminder','service_ready','service_relay_offer',
 'financial_input_updated.staff','payroll_updated','payroll_adjusted','review_information','login_alert'
]) from unnest(array[
 'public_booking_created','booking_change','booking_reminder','salon_check_in','service_ready','service_relay_offer',
 'payment_receipt','ticket_recorded','financial_input_updated.staff','financial_input_updated.owner_manager',
 'payroll_updated','payroll_adjusted','payroll_settings_configured','owner_transfer_invite',
 'beauty_salon_publication_request','post_comment_created','forum_reply','followed_post_digest',
 'visit_experience_reply','visit_experience_issue','support_reply','support_case','review_receipt','review_decision',
 'review_information','admin_message','login_alert','support_account_secured','support_account_status_updated',
 'campaign_credits','campaign_pause_reminder'
]) kind;

create function public.notification_channel_enabled(p_user uuid,p_type text,p_channel text,p_salon uuid default null)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare result boolean; source text:=split_part(p_type,'.',1); delivery_channel text:=case when p_channel='push' then 'device' else p_channel end;
begin
 if p_user is null or p_type is null or delivery_channel is null or delivery_channel not in ('in_app','device') then return false; end if;
 if exists(select 1 from public.notification_delivery_settings s where s.user_id=p_user and
   case when delivery_channel='device' then not s.device_enabled else not s.in_app_enabled end) then return false; end if;
 select p.enabled into result from public.notification_type_preferences p where p.user_id=p_user and p.channel=delivery_channel
   and p.notification_type in(p_type,source) and (p.salon_id is null or p.salon_id=p_salon)
   order by (p.salon_id is not null) desc,(p.notification_type=p_type) desc limit 1;
 if found then return result;end if;
 -- Preserve explicit older category OFF for BOTH channels until a specific
 -- choice replaces it. An old ON does not opt a person into every device alert.
 select p.enabled into result from public.notification_preferences p where p.user_id=p_user and p.category=public.notification_category(source);
 if found and not result then return false;end if;
 if source='login_alert' and exists(select 1 from public.account_security_preferences p where p.user_id=p_user and not p.login_alerts_enabled) then return false;end if;
 if delivery_channel='in_app' then return true;end if;
 select c.device_default into result from public.notification_type_catalog c where c.notification_type=p_type;
 return coalesce(result,false);
end $$;
revoke all on function public.notification_channel_enabled(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.notification_channel_enabled(uuid,text,text,uuid) to service_role;

-- Producer prechecks continue to work, including phone-only selections.
create or replace function public.notification_delivery_enabled(p_user uuid,p_type text,p_kind text) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select public.notification_channel_enabled(p_user,case when p_type='financial_input_updated' and p_kind in('staff','owner_manager') then p_type||'.'||p_kind else p_type end,'in_app',null)
 or public.notification_channel_enabled(p_user,case when p_type='financial_input_updated' and p_kind in('staff','owner_manager') then p_type||'.'||p_kind else p_type end,'device',null)
 -- This precheck has no salon parameter. Admit a possible specific override;
 -- the insert trigger below authorizes the actual salon before delivery.
 or exists(select 1 from public.notification_type_preferences p where p.user_id=p_user and p.enabled and p.salon_id is not null
   and p.notification_type in(p_type,case when p_type='financial_input_updated' and p_kind in('staff','owner_manager') then p_type||'.'||p_kind else p_type end)
   and public.notification_channel_enabled(p_user,p.notification_type,p.channel,p.salon_id));
$$;
revoke all on function public.notification_delivery_enabled(uuid,text,text) from public,anon,authenticated;

create or replace function public.filter_notification_preference() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare kind text:=case when new.notification_type='financial_input_updated' and new.recipient_kind in('staff','owner_manager')
 then new.notification_type||'.'||new.recipient_kind else new.notification_type end;
begin
 -- Keep mandatory service/security audit records even when both UI channels
 -- are muted; channel-specific readers/dispatchers control actual visibility.
 if new.notification_type in('support_case','support_reply','review_receipt','review_decision','review_information',
 'financial_input_updated','ticket_recorded','payroll_updated','payroll_adjusted','payroll_settings_configured')
 or public.notification_category(new.notification_type)='security' then return new;end if;
 if not public.notification_channel_enabled(new.recipient_user_id,kind,'in_app',new.salon_id)
 and not public.notification_channel_enabled(new.recipient_user_id,kind,'device',new.salon_id) then return null;end if;
 return new;
end $$;
revoke all on function public.filter_notification_preference() from public,anon,authenticated;

create function public.set_notification_delivery_settings(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); item record; result public.notification_delivery_settings;
begin
 if actor is null then raise exception 'Please sign in again' using errcode='42501';end if;
 if jsonb_typeof(p_settings) is distinct from 'object' or p_settings='{}'::jsonb then raise exception 'Invalid settings';end if;
 for item in select key,value from jsonb_each(p_settings) loop
  if item.key in('in_app_enabled','device_enabled','quiet_enabled','morning_summary','sensitive_preview') then
   if jsonb_typeof(item.value)<>'boolean' then raise exception 'Invalid switch';end if;
  elsif item.key in('quiet_start','quiet_end') then
   if jsonb_typeof(item.value)<>'string' or (item.value#>>'{}')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Invalid time';end if;
  elsif item.key='time_zone' then
   if jsonb_typeof(item.value)<>'string' or not exists(select 1 from pg_timezone_names where name=item.value#>>'{}') then raise exception 'Invalid time zone';end if;
  else raise exception 'Invalid setting';end if;
 end loop;
 insert into public.notification_delivery_settings(user_id) values(actor) on conflict do nothing;
 update public.notification_delivery_settings s set
 in_app_enabled=coalesce((p_settings->>'in_app_enabled')::boolean,s.in_app_enabled),
 device_enabled=coalesce((p_settings->>'device_enabled')::boolean,s.device_enabled),
 quiet_enabled=coalesce((p_settings->>'quiet_enabled')::boolean,s.quiet_enabled),
 quiet_start=coalesce((p_settings->>'quiet_start')::time,s.quiet_start),
 quiet_end=coalesce((p_settings->>'quiet_end')::time,s.quiet_end),
 time_zone=coalesce(p_settings->>'time_zone',s.time_zone),
 morning_summary=coalesce((p_settings->>'morning_summary')::boolean,s.morning_summary),
 sensitive_preview=coalesce((p_settings->>'sensitive_preview')::boolean,s.sensitive_preview),
 updated_at=now() where s.user_id=actor returning * into result;
 if result.quiet_enabled and result.quiet_start=result.quiet_end then raise exception 'Choose different start and end times';end if;
 return to_jsonb(result)-'user_id';
end $$;
revoke all on function public.set_notification_delivery_settings(jsonb) from public,anon;
grant execute on function public.set_notification_delivery_settings(jsonb) to authenticated;

create function public.set_notification_type_preference(p_type text,p_channel text,p_enabled boolean,p_salon uuid default null) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid:=public.current_public_user_id();
begin
 if actor is null then raise exception 'Please sign in again' using errcode='42501';end if;
 if p_channel is null or p_channel not in('in_app','device') or p_enabled is null or not exists(select 1 from public.notification_type_catalog where notification_type=p_type or source_type=p_type) then raise exception 'Invalid notification preference';end if;
 if p_salon is not null and not(
  exists(select 1 from public.app_notifications where recipient_user_id=actor and salon_id=p_salon)
  or exists(select 1 from public.staff where salon_id=p_salon and is_active and (account_user_id=actor or user_id=actor))
  or exists(select 1 from public.salon_memberships where salon_id=p_salon and user_id=actor and status='active')
  or exists(select 1 from public.account_memberships m join public.locations l on l.account_id=m.account_id where l.id=p_salon and m.user_id=actor and m.status='active')
 ) then raise exception 'This salon is not available' using errcode='42501';end if;
 if p_salon is null then
  insert into public.notification_type_preferences(user_id,notification_type,channel,enabled) values(actor,p_type,p_channel,p_enabled)
  on conflict(user_id,notification_type,channel) where salon_id is null do update set enabled=excluded.enabled,updated_at=now();
 else
  insert into public.notification_type_preferences(user_id,notification_type,channel,salon_id,enabled) values(actor,p_type,p_channel,p_salon,p_enabled)
  on conflict(user_id,notification_type,channel,salon_id) where salon_id is not null do update set enabled=excluded.enabled,updated_at=now();
 end if;
 if p_type='login_alert' then
  insert into public.account_security_preferences(user_id,login_alerts_enabled)
  values(actor,public.notification_channel_enabled(actor,'login_alert','in_app',null) or public.notification_channel_enabled(actor,'login_alert','device',null))
  on conflict(user_id) do update set login_alerts_enabled=excluded.login_alerts_enabled,updated_at=now();
 end if;
end $$;
revoke all on function public.set_notification_type_preference(text,text,boolean,uuid) from public,anon;
grant execute on function public.set_notification_type_preference(text,text,boolean,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
