-- Explicit recovery sends only to contact already saved on an upcoming booking.
-- It never returns a booking, customer, link or match count to the requester.
create table public.booking_link_recovery_requests (
 id uuid primary key, contact_key text not null, requested_by uuid references public.users(id) on delete set null,
 created_at timestamptz not null default now()
);
create index booking_link_recovery_contact_time on public.booking_link_recovery_requests(contact_key,created_at);
create table public.booking_link_recovery_targets (
 request_id uuid not null references public.booking_link_recovery_requests(id) on delete cascade,
 booking_id uuid not null references public.bookings(id) on delete cascade,
 customer_id uuid not null, -- snapshot only: CRM consolidation may remove the old row
 salon_id uuid not null references public.locations(id) on delete cascade,
 channel text not null check(channel in ('email','sms')), recipient text not null,
 state text not null default 'pending' check(state in ('pending','dispatched','skipped')),
 outbox_id uuid references public.booking_message_outbox(id) on delete set null, sent_start_at timestamptz,
 primary key(request_id,booking_id)
);
alter table public.booking_link_recovery_requests enable row level security;
alter table public.booking_link_recovery_targets enable row level security;
revoke all on public.booking_link_recovery_requests,public.booking_link_recovery_targets from public,anon,authenticated;

create function public.request_booking_manage_links(p_channel text,p_contact text,p_request uuid,p_booking uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare contact text; v_contact_key text;
begin
 if p_request is null or p_channel not in ('email','sms') then raise exception 'Invalid request'; end if;
 contact:=case when p_channel='email' then nullif(lower(btrim(p_contact)),'') else public.normalize_customer_claim_phone(p_contact) end;
 if contact is null or length(contact)>320 or
   (p_channel='email' and contact !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') or
   (p_channel='sms' and contact !~ '^\+[1-9][0-9]{9,14}$') then raise exception 'Enter a valid email or phone number'; end if;
 v_contact_key:=encode(sha256(convert_to(p_channel||':'||contact,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('booking-link-request:'||p_request::text,0));
 if exists(select 1 from booking_link_recovery_requests r where r.id=p_request) then return '{"ok":true}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('booking-link-contact:'||v_contact_key,0));
 -- Match and no-match requests follow the same cooldown and response.
 if exists(select 1 from booking_link_recovery_requests r where r.contact_key=v_contact_key and r.created_at>now()-interval '5 minutes')
   or (select count(*) from booking_link_recovery_requests r where r.contact_key=v_contact_key and r.created_at>now()-interval '24 hours')>=3 then return '{"ok":true}'::jsonb; end if;
 insert into booking_link_recovery_requests(id,contact_key) values(p_request,v_contact_key);
 insert into booking_link_recovery_targets(request_id,booking_id,customer_id,salon_id,channel,recipient)
 select p_request,b.id,c.id,b.salon_id,p_channel,case when p_channel='email' then c.email else c.phone end
 from bookings b join customers c on c.id=b.customer_id and c.location_id=b.salon_id
 left join booking_settings s on s.salon_id=b.salon_id
 where (p_booking is null or b.id=p_booking) and b.start_at>now() and b.status in ('pending','scheduled','confirmed')
 and case when p_channel='email' then nullif(lower(btrim(c.email)),'')=contact else normalize_customer_claim_phone(c.phone)=contact end
 and case when p_channel='email' then coalesce(s.confirmation_email_enabled,true) else booksms_allows(b.salon_id,false) end
 order by b.start_at,b.id limit 5;
 return '{"ok":true}'::jsonb;
end $$;
revoke all on function public.request_booking_manage_links(text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.request_booking_manage_links(text,text,uuid,uuid) to service_role;

create function public.request_salon_booking_manage_link(p_booking uuid,p_channel text,p_request uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare b public.bookings; c public.customers; result jsonb;
begin
 select * into b from bookings where id=p_booking;
 if not found or public.current_public_user_id() is null or not exists(select 1 from users u where u.id=public.current_public_user_id() and u.status='active') or not coalesce(public.user_has_salon_permission(b.salon_id,array['booking.manage']),false) then raise exception 'Not authorized'; end if;
 if b.start_at<=now() or b.status not in ('pending','scheduled','confirmed') then return '{"ok":false,"code":"appointment_changed"}'::jsonb; end if;
 if (p_channel='email' and not coalesce((select confirmation_email_enabled from booking_settings where salon_id=b.salon_id),true))
   or (p_channel='sms' and not booksms_allows(b.salon_id,false)) then return '{"ok":false,"code":"messaging_disabled"}'::jsonb; end if;
 select * into c from customers where id=b.customer_id and location_id=b.salon_id;
 result:=request_booking_manage_links(p_channel,case when p_channel='email' then c.email else c.phone end,p_request,b.id);
 update booking_link_recovery_requests set requested_by=public.current_public_user_id() where id=p_request and requested_by is null
   and exists(select 1 from booking_link_recovery_targets t where t.request_id=p_request and t.booking_id=b.id);
 if exists(select 1 from booking_link_recovery_targets t where t.request_id=p_request and t.booking_id=b.id
   and (t.customer_id<>b.customer_id or case when t.channel='email' then nullif(lower(btrim(t.recipient)),'') is distinct from nullif(lower(btrim(c.email)),'') else normalize_customer_claim_phone(t.recipient) is distinct from normalize_customer_claim_phone(c.phone) end)) then
   return '{"ok":false,"code":"appointment_changed"}'::jsonb;
 end if;
 if not exists(select 1 from booking_link_recovery_targets t where t.request_id=p_request and t.booking_id=b.id and t.state in ('pending','dispatched')) then
   return '{"ok":false,"code":"cooldown"}'::jsonb;
 end if;
 return result;
end $$;
revoke all on function public.request_salon_booking_manage_link(uuid,text,uuid) from public,anon;
grant execute on function public.request_salon_booking_manage_link(uuid,text,uuid) to authenticated;

-- Separate claim keeps the installed reminder/confirmation worker untouched.
-- Recovery targets enter the existing outbox atomically already locked sending.
create function public.claim_booking_link_recovery_messages(p_limit integer default 20,p_email_ready boolean default true,p_sms_ready boolean default true)
returns setof public.booking_message_outbox language plpgsql security definer set search_path=public,pg_temp as $$
declare target record; sent public.booking_message_outbox;
begin
 update booking_link_recovery_targets t set state='skipped'
 from booking_link_recovery_requests r,bookings b,customers c
 where t.request_id=r.id and t.booking_id=b.id and c.id=b.customer_id and c.location_id=b.salon_id and t.state='pending'
 and (r.created_at<=now()-interval '24 hours' or b.start_at<=now() or b.status not in ('pending','scheduled','confirmed')
 or b.customer_id<>t.customer_id or case when t.channel='email' then nullif(lower(btrim(c.email)),'') is distinct from nullif(lower(btrim(t.recipient)),'') else normalize_customer_claim_phone(c.phone) is distinct from normalize_customer_claim_phone(t.recipient) end);
 for target in
  select t.*,r.created_at,l.name,b.start_at,b.salon_timezone_snapshot from booking_link_recovery_targets t
  join booking_link_recovery_requests r on r.id=t.request_id join bookings b on b.id=t.booking_id
  join locations l on l.id=t.salon_id left join booking_settings s on s.salon_id=t.salon_id
  where t.state='pending' and r.created_at>now()-interval '24 hours'
  and case when t.channel='email' then p_email_ready and coalesce(s.confirmation_email_enabled,true) else p_sms_ready and booksms_allows(t.salon_id,false) end
  order by r.created_at,t.booking_id for update of t skip locked limit least(greatest(p_limit,1),20)
 loop
  insert into booking_message_outbox(salon_id,booking_id,channel,event_key,recipient,message,state,attempts)
  values(target.salon_id,target.booking_id,target.channel,'recovery:'||target.request_id::text,target.recipient,
    target.name||': Your appointment on '||to_char(target.start_at at time zone target.salon_timezone_snapshot,'Mon DD, YYYY HH12:MI AM')||' ('||target.salon_timezone_snapshot||'). Your requested booking link is below.','sending',1)
  on conflict(booking_id,channel,event_key) do nothing returning * into sent;
  if sent.id is not null then
   update booking_link_recovery_targets set state='dispatched',outbox_id=sent.id,sent_start_at=target.start_at where request_id=target.request_id and booking_id=target.booking_id;
   return next sent;
  end if;
 end loop;
end $$;
revoke all on function public.claim_booking_link_recovery_messages(integer,boolean,boolean) from public,anon,authenticated;
grant execute on function public.claim_booking_link_recovery_messages(integer,boolean,boolean) to service_role;

alter function public.booking_message_manage_path(uuid) rename to booking_message_manage_path_before_recovery;
revoke all on function public.booking_message_manage_path_before_recovery(uuid) from public,anon,authenticated,service_role;
create function public.booking_message_manage_path(p_message_id uuid)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare m public.booking_message_outbox; b public.bookings; c public.customers; token text;
begin
 select * into m from booking_message_outbox where id=p_message_id;
 if m.event_key not like 'recovery:%' then return booking_message_manage_path_before_recovery(p_message_id); end if;
 if m.state<>'sending' or m.created_at<=now()-interval '24 hours' then return null; end if;
 select * into b from bookings where id=m.booking_id and salon_id=m.salon_id for update;
 if not found or b.start_at<=now() or b.status not in ('pending','scheduled','confirmed') then return null; end if;
 if not exists(select 1 from booking_link_recovery_targets t join booking_link_recovery_requests r on r.id=t.request_id
   where t.outbox_id=m.id and t.booking_id=b.id and t.customer_id=b.customer_id and t.salon_id=b.salon_id
   and t.sent_start_at=b.start_at and t.channel=m.channel and t.recipient=m.recipient and t.state='dispatched' and 'recovery:'||r.id::text=m.event_key and r.created_at>now()-interval '24 hours') then return null; end if;
 select * into c from customers where id=b.customer_id and location_id=b.salon_id;
 if not found then return null; end if;
 if m.channel='email' then
  if nullif(lower(btrim(c.email)),'') is null or nullif(lower(btrim(c.email)),'') is distinct from nullif(lower(btrim(m.recipient)),'') then return null; end if;
 elsif m.channel='sms' then
  if normalize_customer_claim_phone(c.phone) is null or normalize_customer_claim_phone(c.phone) is distinct from normalize_customer_claim_phone(m.recipient) then return null; end if;
 else return null; end if;
 token:=b.customer_cancellation_token_hash;
 if token is null or token !~ '^[a-f0-9]{64}$' then
  token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update bookings set customer_cancellation_token_hash=token where id=b.id;
 end if;
 return '/booking/manage/'||token;
end $$;
revoke all on function public.booking_message_manage_path(uuid) from public,anon,authenticated;
grant execute on function public.booking_message_manage_path(uuid) to service_role;
notify pgrst,'reload schema';
