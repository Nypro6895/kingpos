begin;
set local lock_timeout='5s';

-- Saved legacy values remain inert until this salon explicitly enables them.
alter table public.booking_settings add column online_booking_window_enabled boolean not null default false;
alter table public.booking_settings add constraint booking_settings_online_window_valid check (
 not online_booking_window_enabled or (
  minimum_lead_time_minutes between 0 and 10080 and maximum_advance_window_days between 1 and 730
  and minimum_lead_time_minutes < maximum_advance_window_days * 1440
 ));

-- Elapsed time, including across DST: one day always means 24 hours. Endpoints
-- are inclusive, but a start must always be strictly later than the request.
-- The shared row lock gives each write one coherent committed policy snapshot.
create function public.online_booking_window_error(p_salon uuid,p_start timestamptz,p_now timestamptz)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare settings public.booking_settings%rowtype;
begin
 if p_start is null or not isfinite(p_start) or p_start<=p_now then return 'invalid_time';end if;
 select * into settings from public.booking_settings where salon_id=p_salon for share;
 if not coalesce(settings.online_booking_window_enabled,false) then return null;end if;
 if p_start<p_now+settings.minimum_lead_time_minutes*interval '1 minute' then return 'lead_time';end if;
 if p_start>p_now+settings.maximum_advance_window_days*interval '24 hours' then return 'advance_window';end if;
 return null;
end $$;
revoke all on function public.online_booking_window_error(uuid,timestamptz,timestamptz) from public,anon,authenticated,service_role;

create function public.assert_online_booking_window(p_salon uuid,p_start timestamptz)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare error_code text;
begin
 error_code:=public.online_booking_window_error(p_salon,p_start,statement_timestamp());
 if error_code='invalid_time' then raise exception 'Choose a future appointment time. Past times cannot be booked.';end if;
 if error_code='lead_time' then raise exception 'Choose a later time within the salon online booking window.';end if;
 if error_code='advance_window' then raise exception 'Choose an earlier date within the salon online booking window.';end if;
end $$;
revoke all on function public.assert_online_booking_window(uuid,timestamptz) from public,anon,authenticated,service_role;

-- Preserve the complete installed identity/idempotency/availability core. Only
-- the verified deposit finalizer may use the predecessor for a prepared quote.
alter function public.create_public_booking_without_deposit(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)
 rename to create_public_booking_before_online_window;
revoke all on function public.create_public_booking_before_online_window(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)
 from public,anon,authenticated,service_role;
create function public.create_public_booking_without_deposit(
 p_salon_id uuid,p_customer_first_name text,p_customer_last_name text,p_customer_phone text,p_customer_email text,
 p_start_at timestamptz,p_end_at timestamptz,p_lines jsonb,p_public_notes text default null,p_source text default 'public_profile',
 p_source_reference_type text default null,p_source_reference_id uuid default null,p_idempotency_key text default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
 -- A completed retry uses the original core's ownership check and receipt.
 if p_idempotency_key is null or not exists(select 1 from public.bookings
  where salon_id=p_salon_id and idempotency_key=p_idempotency_key) then
  perform public.assert_online_booking_window(p_salon_id,p_start_at);
 end if;
 return public.create_public_booking_before_online_window(p_salon_id,p_customer_first_name,p_customer_last_name,p_customer_phone,p_customer_email,
  p_start_at,p_end_at,p_lines,p_public_notes,p_source,p_source_reference_type,p_source_reference_id,p_idempotency_key);
end $$;
revoke all on function public.create_public_booking_without_deposit(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)
 from public,anon,authenticated,service_role;
-- Recompile the unchanged public facade against the new private wrapper, also
-- invalidating any installed session's cached pre-rename function call plan.
do $public_facade$
begin
 execute pg_get_functiondef('public.create_public_booking(uuid,text,text,text,text,timestamptz,timestamptz,jsonb,text,text,text,uuid,text)'::regprocedure);
end $public_facade$;

-- This table is server-only. Validate before any provider checkout starts;
-- do not invalidate an immutable prepared order when its exact retry arrives.
-- Internal/manual deposits retain their existing policy and permissions.
create function public.enforce_public_deposit_online_window()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.manual_entry is null and not exists(select 1 from public.booking_deposit_orders
  where salon_id=new.salon_id and request_key=new.request_key) then
  perform public.assert_online_booking_window(new.salon_id,(new.args->>'p_start_at')::timestamptz);
 end if;
 return new;
end $$;
revoke all on function public.enforce_public_deposit_online_window() from public,anon,authenticated,service_role;
create trigger enforce_public_deposit_online_window before insert on public.booking_deposit_orders
 for each row execute function public.enforce_public_deposit_online_window();

-- A valid prepared checkout remains valid if the lead boundary passes or the
-- owner changes the policy while payment is in progress. The existing paid /
-- test-mode, availability, concurrency, immutable quote and refund guards stay.
do $finalizer$
declare definition text; anchor text:='public.create_public_booking_without_deposit(';
begin
 definition:=pg_get_functiondef('public.booking_deposit_finalize_before_manual_scope(uuid)'::regprocedure);
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
  raise exception 'Review prepared public deposit finalizer before online window integration';
 end if;
 execute replace(definition,anchor,'public.create_public_booking_before_online_window(');
end $finalizer$;

-- Gate only customer-originated moves, after the existing identity/token,
-- status and row-lock checks. No trigger is added to internal appointments.
do $reschedules$
declare signature text; definition text; anchor text; replacement text;
begin
 for signature in select unnest(array[
  'public.reschedule_customer_booking(uuid,timestamptz)',
  'public.reschedule_public_booking_by_manage_token(text,timestamptz)'
 ]) loop
  definition:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
  anchor:='  delta := p_start_at - booking_row.start_at;';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review customer reschedule online window integration: %',signature;
  end if;
  replacement:=$gate$  declare online_window_error text;
  begin
   online_window_error:=public.online_booking_window_error(booking_row.salon_id,p_start_at,statement_timestamp());
   if online_window_error is not null then return jsonb_build_object('ok',false,'code',online_window_error);end if;
  end;
$gate$||anchor;
  execute replace(definition,anchor,replacement);
 end loop;
end $reschedules$;

notify pgrst,'reload schema';
commit;
