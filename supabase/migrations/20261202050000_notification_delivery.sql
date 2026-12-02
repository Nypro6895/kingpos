begin;

-- Devices belong to a person, never the selected business account/workspace.
create table public.notification_devices (
 id uuid primary key default gen_random_uuid(), installation_id uuid not null unique,
 recipient_user_id uuid not null references public.users(id) on delete cascade,
 login_session_id uuid not null references public.account_login_sessions(id) on delete cascade,
 auth_session_id uuid not null,
 token text not null check(length(token) between 32 and 512 and length(token)%2=0 and token ~ '^[0-9a-f]+$'), environment text not null check(environment in ('development','production')),
 authorization_status text not null check(authorization_status in ('authorized','provisional')), generation bigint not null default 1,
 app_version text not null default '', revoked_at timestamptz, updated_at timestamptz not null default now()
);
alter table public.notification_devices enable row level security;
revoke all on public.notification_devices from public,anon,authenticated;
grant all on public.notification_devices to service_role;
create index notification_devices_recipient_idx on public.notification_devices(recipient_user_id) where revoked_at is null;

create function public.notification_register_device(p_user uuid,p_login_session uuid,p_auth_session uuid,p_installation uuid,p_token text,p_environment text,p_authorization text,p_version text default '') returns boolean
language plpgsql security definer set search_path=public as $$
declare actor uuid:=p_user;
begin
 if actor is null or not exists(select 1 from account_login_sessions l join users u on u.id=l.user_id join auth.sessions s on s.id=p_auth_session and s.user_id=u.auth_user_id where l.id=p_login_session and l.user_id=actor and l.revoked_at is null and (s.not_after is null or s.not_after>now())) then raise exception 'Not authorized' using errcode='42501'; end if;
 if length(p_token) not between 32 and 512 or length(p_token)%2<>0 or p_token !~ '^[0-9a-f]+$' or p_environment not in ('development','production') or p_authorization not in ('authorized','provisional') or length(p_version)>60 then raise exception 'Invalid device'; end if;
 perform pg_advisory_xact_lock(hashtext(p_installation::text));
 update notification_devices set revoked_at=now(),generation=generation+1,updated_at=now() where token=p_token and environment=p_environment and installation_id<>p_installation and revoked_at is null;
 insert into notification_devices(installation_id,recipient_user_id,login_session_id,auth_session_id,token,environment,authorization_status,app_version)
 values(p_installation,actor,p_login_session,p_auth_session,p_token,p_environment,p_authorization,p_version)
 on conflict(installation_id) do update set recipient_user_id=actor,login_session_id=p_login_session,auth_session_id=p_auth_session,token=p_token,environment=p_environment,authorization_status=p_authorization,app_version=p_version,revoked_at=null,updated_at=now(),
 generation=case when notification_devices.recipient_user_id<>actor or notification_devices.login_session_id<>p_login_session or notification_devices.auth_session_id<>p_auth_session or notification_devices.token<>p_token or notification_devices.environment<>p_environment or notification_devices.revoked_at is not null then notification_devices.generation+1 else notification_devices.generation end;
 return true;
end $$;
create function public.notification_remove_device(p_installation uuid) returns boolean
language plpgsql security definer set search_path=public as $$
begin
 if current_public_user_id() is null then raise exception 'Not authorized' using errcode='42501'; end if;
 update notification_devices set revoked_at=now(),generation=generation+1,updated_at=now() where installation_id=p_installation and recipient_user_id=current_public_user_id() and revoked_at is null;
 return true;
end $$;
revoke all on function public.notification_register_device(uuid,uuid,uuid,uuid,text,text,text,text),public.notification_remove_device(uuid) from public,anon,authenticated;
grant execute on function public.notification_register_device(uuid,uuid,uuid,uuid,text,text,text,text) to service_role;
grant execute on function public.notification_remove_device(uuid) to authenticated;
create function public.notification_device_session_active(d public.notification_devices) returns boolean
language sql stable security definer set search_path=public as $$
 select d.revoked_at is null and exists(select 1 from account_login_sessions l join users u on u.id=l.user_id join auth.sessions s on s.id=d.auth_session_id and s.user_id=u.auth_user_id where l.id=d.login_session_id and l.user_id=d.recipient_user_id and l.revoked_at is null and (s.not_after is null or s.not_after>now()));
$$;

create table public.notification_summaries (
 id uuid primary key default gen_random_uuid(),recipient_user_id uuid not null references public.users(id) on delete cascade,
 quiet_window_end timestamptz not null,event_ids uuid[] not null,created_at timestamptz not null default now(),
 unique(recipient_user_id,quiet_window_end)
);
alter table public.notification_summaries enable row level security;
revoke all on public.notification_summaries from public,anon,authenticated;
grant select on public.notification_summaries to authenticated;
grant all on public.notification_summaries to service_role;
create policy notification_summary_self on public.notification_summaries for select to authenticated using(recipient_user_id=current_public_user_id());

create table public.notification_delivery_outbox (
 id uuid primary key default gen_random_uuid(),recipient_user_id uuid not null references public.users(id) on delete cascade,
 device_id uuid not null references public.notification_devices(id) on delete cascade,device_generation bigint not null,
 notification_id uuid references public.app_notifications(id) on delete cascade,summary_id uuid references public.notification_summaries(id) on delete cascade,
 state text not null default 'pending' check(state in ('pending','deferred','sending','accepted','retry','failed','unknown','skipped','summarized')),
 quiet_window_end timestamptz,expires_at timestamptz not null,available_at timestamptz not null default now(),attempts integer not null default 0,
 claim_id uuid,claimed_at timestamptz,reason text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check((notification_id is null)<>(summary_id is null)),unique(device_id,device_generation,notification_id),unique(device_id,device_generation,summary_id)
);
alter table public.notification_delivery_outbox enable row level security;
revoke all on public.notification_delivery_outbox from public,anon,authenticated;
grant all on public.notification_delivery_outbox to service_role;
create index notification_delivery_due_idx on public.notification_delivery_outbox(available_at,created_at) where state in ('pending','retry','deferred');

-- Optional post-commit pg_net wakeup for short-lived assignments. Deployment
-- sets this through a secure service-role connection; migrations contain no key.
create table public.notification_worker_configuration (
 singleton boolean primary key default true check(singleton),
 endpoint text not null check(endpoint='https://reylumi.com/api/internal/notification-delivery'),
 bearer_secret text not null check(length(bearer_secret)>=32)
);
alter table public.notification_worker_configuration enable row level security;
revoke all on public.notification_worker_configuration from public,anon,authenticated;
grant all on public.notification_worker_configuration to service_role;
create function public.notification_wake_worker() returns void language plpgsql security definer set search_path=public as $$
declare configuration notification_worker_configuration;
begin
 select * into configuration from notification_worker_configuration where singleton;
 if not found or to_regnamespace('net') is null then return; end if;
 -- pg_net performs the request after the enclosing transaction commits.
 execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 15000)'
 using configuration.endpoint,jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||configuration.bearer_secret);
exception when others then raise warning 'Notification wakeup unavailable, SQLSTATE %',SQLSTATE;
end $$;

create function public.notification_quiet_until(p_user uuid,p_at timestamptz default now()) returns timestamptz
language plpgsql stable security definer set search_path=public as $$
declare settings notification_delivery_settings; local_at timestamp; finish date;
begin
 select * into settings from notification_delivery_settings where user_id=p_user;
 if not found or not settings.quiet_enabled or settings.quiet_start=settings.quiet_end then return null; end if;
 if not exists(select 1 from pg_timezone_names where name=settings.time_zone) then return null; end if;
 local_at:=p_at at time zone settings.time_zone; finish:=local_at::date;
 if settings.quiet_start<settings.quiet_end then
  if local_at::time<settings.quiet_start or local_at::time>=settings.quiet_end then return null; end if;
 else
  if local_at::time>=settings.quiet_start then finish:=finish+1;
  elsif local_at::time>=settings.quiet_end then return null; end if;
 end if;
 return (finish+settings.quiet_end) at time zone settings.time_zone;
end $$;

create function public.notification_delivery_relevant(n public.app_notifications) returns boolean
language plpgsql stable security definer set search_path=public as $$
begin
 if n.read_at is not null or n.created_at<now()-interval '24 hours' or not notification_recipient_can_access(n)
 or not notification_channel_enabled(n.recipient_user_id,notification_effective_preference_type(n),'device',n.salon_id) then return false; end if;
 if n.notification_type='service_relay_offer' then
  return exists(select 1 from service_relay_offers o join staff s on s.id=o.staff_id left join users u on u.auth_user_id=s.user_id where 'service-relay:'||o.id::text=n.event_key and o.status='offered' and o.expires_at>now() and s.is_active and coalesce(s.account_user_id,u.id)=n.recipient_user_id);
 end if;
 if n.booking_id is not null and n.notification_type not in ('payment_receipt','salon_check_in') then
  if not exists(select 1 from bookings b where b.id=n.booking_id) then return false; end if;
  if n.notification_type='booking_reminder' and not exists(select 1 from bookings b where b.id=n.booking_id and b.start_at>now() and b.status in ('scheduled','confirmed') and b.confirmation_status='confirmed') then return false; end if;
  if n.notification_type='public_booking_created' and n.recipient_kind in ('owner_manager','staff') and not exists(select 1 from bookings b where b.id=n.booking_id and b.start_at>now() and b.status in ('pending','scheduled') and b.confirmation_status is distinct from 'confirmed') then return false; end if;
  if exists(select 1 from app_notifications newer where newer.recipient_user_id=n.recipient_user_id and newer.booking_id=n.booking_id and newer.created_at>n.created_at and newer.notification_type like '%booking%' and newer.notification_type<>'booking_reminder') then return false; end if;
 end if;
 return true;
end $$;

create function public.queue_notification_device_delivery() returns trigger
language plpgsql security definer set search_path=public as $$
declare quiet_until timestamptz; expires timestamptz:=new.created_at+interval '24 hours';
begin
 -- Financial event/staff links finish later in the same transaction. Capture
 -- metadata now, then resolve the effective own-staff reason after commit.
 if (new.notification_type not like 'financial_input_%' and not notification_channel_enabled(new.recipient_user_id,notification_effective_preference_type(new),'device',new.salon_id)) or new.read_at is not null then return new; end if;
 quiet_until:=notification_quiet_until(new.recipient_user_id,new.created_at);
 if new.notification_type='service_relay_offer' then select least(expires,o.expires_at) into expires from service_relay_offers o where 'service-relay:'||o.id::text=new.event_key; end if;
 if new.notification_type='booking_reminder' then select least(expires,b.start_at) into expires from bookings b where b.id=new.booking_id; end if;
 if expires is null or expires<=now() then return new; end if;
 insert into notification_delivery_outbox(recipient_user_id,device_id,device_generation,notification_id,state,quiet_window_end,expires_at)
 select new.recipient_user_id,d.id,d.generation,new.id,case when quiet_until is null then 'pending' else 'deferred' end,quiet_until,expires from notification_devices d where d.recipient_user_id=new.recipient_user_id and notification_device_session_active(d)
 on conflict do nothing;
 perform notification_wake_worker();
 return new;
exception when others then
 -- An ancillary notification cannot roll back checkout, booking or payroll.
 raise warning 'Device notification queue unavailable, SQLSTATE %',SQLSTATE; return new;
end $$;

-- Concrete templates share canonical, currently authorized booking data. No
-- contact number, gift secret or authentication token is used in a preview.
create function public.notification_delivery_content(n public.app_notifications) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare content_title text; content_body text; salon_name text; booking public.bookings; customer_name text; staff_name text; services text; price numeric; show_sensitive boolean; business_day date; financial_kind text;
begin
 n:=notification_recipient_record(n);
 content_title:=n.title; content_body:=coalesce(n.body,'');
 select name into salon_name from locations where id=n.salon_id;
 select sensitive_preview into show_sensitive from notification_delivery_settings where user_id=n.recipient_user_id;
 if not coalesce(show_sensitive,false) and (n.notification_type ~ '(payroll|financial|gift)' or n.notification_type='daily_report_difference') then
  content_title:=case when n.notification_type='daily_report_difference' then case when n.title ilike '%short%' then 'Daily report short' when n.title ilike '%over%' then 'Daily report over' else 'Daily report difference' end when n.notification_type like '%payroll%' then 'Payroll updated' when n.notification_type like '%financial%' then 'Ticket amounts updated' else 'Gift card updated' end;
  if n.notification_type like 'financial_input_%' then
   select e.business_date,e.kind into business_day,financial_kind from financial_input_events e where e.id::text=split_part(n.event_key,':',2) and e.salon_id=n.salon_id;
   if found then content_title:=case financial_kind when 'ticket' then 'Ticket amount corrected' when 'staff_day' then 'Daily income updated' when 'daily_report' then 'Daily report updated' else 'Payroll settings updated' end||' · '||business_day::text; end if;
  elsif n.notification_type='daily_report_difference' and split_part(n.event_key,':',3) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then content_title:=content_title||' · '||split_part(n.event_key,':',3);
  elsif n.notification_type='payroll_updated' and n.href like '%payPeriodStart=%' then content_title:=content_title||' · '||coalesce(substring(n.href from 'payPeriodStart=([0-9]{4}-[0-9]{2}-[0-9]{2})'),'');
  end if;
  content_body:='Open Reylumi to review this update.';
 elsif n.notification_type like 'security_%' or n.notification_type='login_alert' then
  -- Preserve the specific safe event title, never echo new email/phone values.
  content_body:='Review this change in your security settings.';
 elsif n.notification_type='service_relay_offer' then
  select s.display_name,c.name,sv.name,sv.base_price into staff_name,customer_name,services,price
  from service_relay_offers o join staff s on s.id=o.staff_id join customer_visits v on v.id=o.visit_id left join customers c on c.id=v.customer_id left join services sv on sv.id=o.requested_service_id where 'service-relay:'||o.id::text=n.event_key;
  content_title:=concat_ws(' · ',nullif(staff_name,''),'Your next customer',nullif(customer_name,''));
  content_body:=concat_ws(' · ',nullif(services,''),case when price is not null then '$'||to_char(price,'FM999999990.00') end,'Accept or decline the current offer.');
 elsif n.booking_id is not null and n.notification_type not in ('payment_receipt','salon_check_in') then
  select * into booking from bookings where id=n.booking_id;
  if found then
   select name into customer_name from customers where id=booking.customer_id;
   select display_name into staff_name from staff where id=booking.staff_id;
   select string_agg(service_name_snapshot,', ' order by display_order),sum(line_total) into services,price from booking_lines where booking_id=booking.id;
   if n.recipient_kind in ('owner_manager','staff') and customer_name is not null then content_title:=content_title||' · '||customer_name; end if;
   content_body:=concat_ws(' · ',nullif(services,''),nullif(staff_name,''),to_char(booking.start_at at time zone booking.salon_timezone_snapshot,'HH12:MI AM Mon DD'),case when price is not null then '$'||to_char(price,'FM999999990.00') end,nullif(n.body,''));
  end if;
 end if;
 if salon_name is not null then content_title:=content_title||' · '||salon_name; end if;
 return jsonb_build_object('title',left(content_title,160),'body',left(content_body,500));
end $$;
create trigger notification_device_delivery after insert on public.app_notifications for each row execute function public.queue_notification_device_delivery();

create function public.notification_digest_items(p_id uuid) returns uuid[]
language plpgsql stable security definer set search_path=public as $$
declare actor uuid:=current_public_user_id(); result uuid[];
begin
 if actor is null then raise exception 'Not authorized' using errcode='42501'; end if;
 select coalesce(array_agg(n.id order by n.created_at desc,n.id desc),'{}') into result from notification_summaries s join app_notifications n on n.id=any(s.event_ids) where s.id=p_id and s.recipient_user_id=actor and n.recipient_user_id=actor and notification_delivery_relevant(n);
 return coalesce(result,'{}');
end $$;

create function public.notification_delivery_claim_current(p_id uuid,p_claim uuid) returns boolean
language sql stable security definer set search_path=public as $$
 select exists(select 1 from notification_delivery_outbox q join notification_devices d on d.id=q.device_id
 where q.id=p_id and q.claim_id=p_claim and q.state='sending' and q.expires_at>now() and d.recipient_user_id=q.recipient_user_id and d.generation=q.device_generation and notification_device_session_active(d) and notification_quiet_until(q.recipient_user_id) is null
 and ((q.notification_id is not null and exists(select 1 from app_notifications n where n.id=q.notification_id and notification_delivery_relevant(n))) or
 (q.summary_id is not null and exists(select 1 from notification_summaries s join app_notifications n on n.id=any(s.event_ids) where s.id=q.summary_id and n.notification_type !~ '(like|share|follow|promotion|advert)' and notification_delivery_relevant(n)))));
$$;

-- Rebuild immediately before I/O. A boolean alone cannot protect an earlier
-- digest/preview snapshot when one event is read or privacy settings change.
create function public.prepare_notification_delivery(p_id uuid,p_claim uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare q notification_delivery_outbox; d notification_devices; n app_notifications; content jsonb; digest_body text; digest_count integer; result jsonb;
begin
 if not notification_delivery_claim_current(p_id,p_claim) then return null; end if;
 select * into q from notification_delivery_outbox where id=p_id and claim_id=p_claim and state='sending';
 select * into d from notification_devices where id=q.device_id;
 if q.notification_id is not null then
  select * into n from app_notifications where id=q.notification_id;
  content:=notification_delivery_content(n);
 else
  select count(*)::integer,string_agg(notification_delivery_content(x)->>'title',E'\n' order by x.created_at desc) into digest_count,digest_body from notification_summaries s join app_notifications x on x.id=any(s.event_ids) where s.id=q.summary_id and x.notification_type !~ '(like|share|follow|promotion|advert)' and notification_delivery_relevant(x);
  if digest_body is null then return null; end if;
  content:=jsonb_build_object('title','Morning summary · '||digest_count::text||case when digest_count=1 then ' update' else ' updates' end,'body',left(digest_body,500));
 end if;
 result:=jsonb_build_object('id',q.id,'claim_id',q.claim_id,'token',d.token,'environment',d.environment,'expires_at',q.expires_at,'notification_id',q.notification_id,'summary_id',q.summary_id,'title',content->>'title','body',content->>'body','thread',coalesce('salon:'||n.salon_id::text,'account'),'badge',(select count(*)::integer from app_notifications a where a.recipient_user_id=q.recipient_user_id and a.read_at is null and notification_recipient_can_access(a) and notification_channel_enabled(a.recipient_user_id,notification_effective_preference_type(a),'in_app',a.salon_id)));
 return result;
end $$;

create function public.claim_notification_deliveries(p_limit integer default 20,p_environment text default 'production')
returns table(id uuid,claim_id uuid,token text,environment text,expires_at timestamptz,title text,body text,badge integer,thread text,notification_id uuid,summary_id uuid)
language plpgsql security definer set search_path=public as $$
begin
 if p_limit not between 1 and 50 or p_environment not in ('development','production') then raise exception 'Invalid claim'; end if;
 if to_regprocedure('public.notification_enqueue_daily_changes(integer)') is not null then perform public.notification_enqueue_daily_changes(100); end if;
 -- Lost provider outcomes stay unknown, never automatically replayed.
 update notification_delivery_outbox q set state='unknown',reason='claim-expired',updated_at=now() where q.state='sending' and q.claimed_at<now()-interval '10 minutes';
 update notification_delivery_outbox q set state='skipped',reason='no-longer-eligible',updated_at=now() where q.state in ('pending','retry','deferred') and (q.expires_at<=now() or not exists(select 1 from notification_devices d where d.id=q.device_id and d.generation=q.device_generation and d.recipient_user_id=q.recipient_user_id and notification_device_session_active(d)) or (q.notification_id is not null and not exists(select 1 from app_notifications n where n.id=q.notification_id and notification_delivery_relevant(n))));
 update notification_delivery_outbox q set state='deferred',quiet_window_end=notification_quiet_until(q.recipient_user_id),updated_at=now() where q.state in ('pending','retry') and q.notification_id is not null and notification_quiet_until(q.recipient_user_id) is not null;
 -- One logical summary/person/window, shared by every eligible device.
 insert into notification_summaries(recipient_user_id,quiet_window_end,event_ids)
 select q.recipient_user_id,q.quiet_window_end,array_agg(distinct q.notification_id) from notification_delivery_outbox q join app_notifications n on n.id=q.notification_id join notification_delivery_settings s on s.user_id=q.recipient_user_id
 where q.state='deferred' and q.quiet_window_end<=now() and s.morning_summary and notification_quiet_until(q.recipient_user_id) is null and n.notification_type !~ '(like|share|follow|promotion|advert)' and notification_delivery_relevant(n)
 group by q.recipient_user_id,q.quiet_window_end on conflict(recipient_user_id,quiet_window_end) do nothing;
 insert into notification_delivery_outbox(recipient_user_id,device_id,device_generation,summary_id,expires_at)
 select s.recipient_user_id,d.id,d.generation,s.id,least(s.quiet_window_end+interval '12 hours',s.created_at+interval '12 hours') from notification_summaries s join notification_devices d on d.recipient_user_id=s.recipient_user_id and notification_device_session_active(d)
 where exists(select 1 from notification_delivery_outbox q where q.recipient_user_id=s.recipient_user_id and q.quiet_window_end=s.quiet_window_end and q.state='deferred') on conflict do nothing;
 update notification_delivery_outbox q set state=case when exists(select 1 from notification_summaries s where s.recipient_user_id=q.recipient_user_id and s.quiet_window_end=q.quiet_window_end) then 'summarized' else 'skipped' end,reason='quiet-window-complete',updated_at=now() where q.state='deferred' and q.quiet_window_end<=now() and notification_quiet_until(q.recipient_user_id) is null;
 return query
 with chosen as (select q.id from notification_delivery_outbox q join notification_devices d on d.id=q.device_id where q.state in ('pending','retry') and q.available_at<=now() and q.expires_at>now() and d.environment=p_environment and notification_device_session_active(d) and d.generation=q.device_generation and d.recipient_user_id=q.recipient_user_id and notification_quiet_until(q.recipient_user_id) is null
 and (q.notification_id is not null or exists(select 1 from notification_summaries s join app_notifications n on n.id=any(s.event_ids) where s.id=q.summary_id and notification_delivery_relevant(n))) order by q.created_at,q.id for update of q skip locked limit p_limit),
 claimed as (update notification_delivery_outbox q set state='sending',claim_id=gen_random_uuid(),claimed_at=now(),attempts=q.attempts+1,updated_at=now() from chosen c where q.id=c.id returning q.*)
 select q.id,q.claim_id,d.token,d.environment,q.expires_at,
 case when q.summary_id is not null then 'Reylumi · Updates after quiet hours' else notification_delivery_content(n)->>'title' end,
 case when q.summary_id is not null then (select string_agg(notification_delivery_content(x)->>'title','; ' order by x.created_at desc) from notification_summaries s join app_notifications x on x.id=any(s.event_ids) where s.id=q.summary_id and notification_delivery_relevant(x)) else notification_delivery_content(n)->>'body' end,
 (select count(*)::integer from app_notifications a where a.recipient_user_id=q.recipient_user_id and a.read_at is null and notification_recipient_can_access(a) and notification_channel_enabled(a.recipient_user_id,notification_effective_preference_type(a),'in_app',a.salon_id)),
 coalesce('salon:'||n.salon_id::text,'account'),q.notification_id,q.summary_id
 from claimed q join notification_devices d on d.id=q.device_id left join app_notifications n on n.id=q.notification_id left join locations l on l.id=n.salon_id left join notification_delivery_settings settings on settings.user_id=q.recipient_user_id;
end $$;

create function public.finish_notification_delivery(p_id uuid,p_claim uuid,p_state text,p_reason text,p_revoke boolean default false) returns boolean
language plpgsql security definer set search_path=public as $$
declare delivery notification_delivery_outbox;
begin
 if p_state not in ('accepted','retry','failed','unknown') or length(p_reason)>100 then raise exception 'Invalid outcome'; end if;
 select * into delivery from notification_delivery_outbox where id=p_id and claim_id=p_claim and state='sending' for update;
 if not found then return false; end if;
 update notification_delivery_outbox set state=case when p_state='retry' and delivery.attempts>=5 then 'failed' else p_state end,reason=p_reason,available_at=now()+least(3600,30*power(2,delivery.attempts)::integer)*interval '1 second',updated_at=now() where id=p_id and claim_id=p_claim;
 if p_revoke then update notification_devices set revoked_at=now(),generation=generation+1,updated_at=now() where id=delivery.device_id and generation=delivery.device_generation; end if;
 return true;
end $$;

revoke all on function public.notification_quiet_until(uuid,timestamptz),public.notification_delivery_relevant(public.app_notifications),public.queue_notification_device_delivery(),public.notification_digest_items(uuid),public.notification_delivery_claim_current(uuid,uuid),public.claim_notification_deliveries(integer,text),public.finish_notification_delivery(uuid,uuid,text,text,boolean),public.notification_wake_worker(),public.notification_delivery_content(public.app_notifications),public.prepare_notification_delivery(uuid,uuid),public.notification_device_session_active(public.notification_devices) from public,anon,authenticated;
grant execute on function public.notification_digest_items(uuid) to authenticated;
grant execute on function public.notification_quiet_until(uuid,timestamptz),public.notification_delivery_relevant(public.app_notifications),public.notification_delivery_claim_current(uuid,uuid),public.claim_notification_deliveries(integer,text),public.finish_notification_delivery(uuid,uuid,text,text,boolean),public.notification_wake_worker(),public.notification_delivery_content(public.app_notifications),public.prepare_notification_delivery(uuid,uuid),public.notification_device_session_active(public.notification_devices) to service_role;
notify pgrst,'reload schema';
commit;
