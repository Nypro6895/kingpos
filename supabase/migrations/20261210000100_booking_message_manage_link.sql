-- One stable private link for public and staff-created appointments. Only the
-- existing service-role message worker can resolve it; contacts are rechecked
-- after claiming an outbox row so reassigned appointments do not leak a link.
create function public.rotate_booking_manage_link_on_customer_change()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare prior_customer public.customers; next_customer public.customers; prior_phone text; next_phone text; prior_email text; next_email text;
begin
  if new.customer_id is not distinct from old.customer_id then return new; end if;
  select * into prior_customer from public.customers where id=old.customer_id and location_id=old.salon_id;
  select * into next_customer from public.customers where id=new.customer_id and location_id=new.salon_id;
  if prior_customer.id is not null and next_customer.id is not null then
    -- Record consolidation can change the CRM ID without changing its person.
    if prior_customer.customer_user_id is not null and prior_customer.customer_user_id=next_customer.customer_user_id then return new; end if;
    prior_phone:=public.normalize_customer_claim_phone(prior_customer.phone);
    next_phone:=public.normalize_customer_claim_phone(next_customer.phone);
    prior_email:=nullif(lower(btrim(prior_customer.email)),'');
    next_email:=nullif(lower(btrim(next_customer.email)),'');
    if (prior_customer.customer_user_id is null or next_customer.customer_user_id is null or prior_customer.customer_user_id=next_customer.customer_user_id)
      and prior_phone is not null and prior_phone=next_phone and prior_email is not null and prior_email=next_email then return new; end if;
  end if;
  -- An earlier recipient must not retain a capability to a different person's
  -- appointment. This changes no account, customer or history ownership.
  new.customer_cancellation_token_hash:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  return new;
end $$;
revoke all on function public.rotate_booking_manage_link_on_customer_change() from public,anon,authenticated,service_role;
create trigger rotate_booking_manage_link_on_customer_change before update of customer_id on public.bookings
for each row execute function public.rotate_booking_manage_link_on_customer_change();

create function public.booking_message_manage_path(p_message_id uuid)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare m public.booking_message_outbox; b public.bookings; c public.customers; token text; current_event text; current_reminder text;
begin
  select * into m from public.booking_message_outbox where id=p_message_id;
  if not found or m.state<>'sending' then return null; end if;
  select * into b from public.bookings where id=m.booking_id and salon_id=m.salon_id for update;
  if not found then return null; end if;
  -- Revalidate after the claim: an in-flight update can become obsolete while
  -- another worker is sending its earlier rows. Keep legacy and customer-bound
  -- keys compatible with claim_booking_messages, including cancellation notices.
  if m.created_at<=now()-interval '24 hours' or (b.start_at<=now() and b.status<>'cancelled') then return null; end if;
  current_event:=b.status||':'||b.confirmation_status||':'||extract(epoch from b.start_at)::text;
  current_reminder:='reminder:'||extract(epoch from b.start_at)::text;
  if coalesce(m.event_key in (current_event,current_event||':customer:'||b.customer_id::text),false) then
    null;
  elsif coalesce(m.event_key in (current_reminder,current_reminder||':customer:'||b.customer_id::text),false)
    and b.status in ('confirmed','scheduled') and b.confirmation_status='confirmed' then
    null;
  else return null;
  end if;
  select * into c from public.customers where id=b.customer_id and location_id=b.salon_id;
  if not found then return null; end if;
  if m.channel='email' then
    if nullif(lower(btrim(c.email)),'') is null or nullif(lower(btrim(c.email)),'') is distinct from nullif(lower(btrim(m.recipient)),'') then return null; end if;
  elsif m.channel='sms' then
    if public.normalize_customer_claim_phone(c.phone) is null or
       public.normalize_customer_claim_phone(c.phone) is distinct from public.normalize_customer_claim_phone(m.recipient) then return null; end if;
  else return null;
  end if;
  token:=b.customer_cancellation_token_hash;
  if token is null or token !~ '^[a-f0-9]{64}$' then
    token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
    update public.bookings set customer_cancellation_token_hash=token where id=b.id;
  end if;
  return '/booking/manage/'||token;
end $$;
revoke all on function public.booking_message_manage_path(uuid) from public,anon,authenticated;
grant execute on function public.booking_message_manage_path(uuid) to service_role;
notify pgrst,'reload schema';
