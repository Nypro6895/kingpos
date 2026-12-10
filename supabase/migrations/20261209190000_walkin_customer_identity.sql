begin;

-- Walk-in is a display value for an unidentified sale, not a reusable person.
-- Contact details or a linked account always identify a real customer, even
-- when the saved name happens to be one of the legacy placeholder labels.
create or replace function public.customer_is_walk_in_input(
  p_name text, p_phone text default null, p_email text default null, p_user uuid default null
) returns boolean language sql immutable parallel safe set search_path=public as $$
 select nullif(btrim(p_phone),'') is null and nullif(btrim(p_email),'') is null
 and p_user is null and (nullif(btrim(p_name),'') is null or public.customer_name_key(p_name) in
 ('anonymous','guest','guestcustomer','walkin','walkincustomer','walking','walkingcustomer'))
$$;

create or replace function public.customer_is_walking(c public.customers) returns boolean
language sql immutable parallel safe set search_path=public as $$
 select public.customer_is_walk_in_input(c.name,c.phone,c.email,c.customer_user_id)
$$;

-- Filter before API pagination: hundreds of historical placeholders must not
-- occupy the first page and hide the salon's named customers. Invoker security
-- retains the customer-table RLS and the recent search security hardening.
create or replace function public.get_salon_selectable_customers(p_salon_id uuid)
returns setof public.customers language sql stable security invoker set search_path=public as $$
 select c.* from public.customers c where c.location_id=p_salon_id and c.status='active'
 and not public.customer_is_walking(c) order by c.name,c.id
$$;
revoke all on function public.get_salon_selectable_customers(uuid) from public,anon;
grant execute on function public.get_salon_selectable_customers(uuid) to authenticated;

do $patch$
declare definition text; anchor text:='where customers.location_id = p_salon_id';
begin
 definition:=replace(pg_get_functiondef('public.search_salon_customers(uuid,text,integer,integer,text)'::regprocedure),chr(13),'');
 if position('customer_is_walking' in definition)=0 then
  if position(anchor in definition)=0 then raise exception 'Review customer search before applying Walk-in fix'; end if;
  execute replace(definition,anchor,anchor||chr(10)||'      and not public.customer_is_walking(customers)');
 end if;
end;
$patch$;

do $patch$
declare definition text; anchor text:='    and c.status = ''active''';
begin
 definition:=replace(pg_get_functiondef('public.find_pos_desk_customer_exact(uuid,text)'::regprocedure),chr(13),'');
 if position('customer_is_walking' in definition)=0 then
  if position(anchor in definition)=0 then raise exception 'Review exact customer lookup before applying Walk-in fix'; end if;
  execute replace(definition,anchor,anchor||chr(10)||'    and not public.customer_is_walking(c)');
 end if;
end;
$patch$;

-- Modify only customer resolution in the installed receipt implementations.
-- Their outer wrappers retain request replay, rewards, financial history,
-- booking linkage, permissions and payment handling. Historical rows stay put.
do $patch$
declare
 signature text; definition text; original text;
 lookup_anchor text := '  if customer_id_text is not null then';
 insert_anchor text := '  if customer_row.id is null then'||chr(10)||'    insert into public.customers (';
begin
 foreach signature in array array[
  'public.submit_pos_portable_receipt_without_booking(uuid,text,jsonb,date)',
  'public.submit_owner_workspace_receipt_before_input_events(uuid,text,jsonb,date)'
 ] loop
  definition:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
  if position('customer_is_walk_in_input' in definition)>0 then continue; end if;
  if position(lookup_anchor in definition)=0 or position(insert_anchor in definition)=0
   or position('preferred_visit_id_text :=' in definition)=0 then
   raise exception 'Review installed customer resolution before applying Walk-in fix: %',signature;
  end if;
  definition:=replace(definition,lookup_anchor,$new$
  if public.customer_is_walk_in_input(customer_lookup) then
    customer_lookup := null;
  end if;

  if customer_id_text is not null then$new$);
  definition:=replace(definition,insert_anchor,$new$
  -- A cached picker may still send a historical anonymous profile. It is not
  -- a person to reuse. An explicit visit/appointment retains its own identity
  -- so checkout completes that exact historical journey without a merge.
  if customer_row.id is not null and public.customer_is_walking(customer_row)
    and preferred_visit_id_text is null
    and nullif(btrim(coalesce(p_receipt->>'sourceBookingId','')),'') is null
  then
    customer_row := null;
  end if;

  if customer_row.id is null
    and not public.customer_is_walk_in_input(customer_name,customer_lookup)
  then
    insert into public.customers ($new$);
  execute definition;
 end loop;
end;
$patch$;

-- Cached offline "new customer" objects containing only the Walk-in label
-- remain valid anonymous sales when replayed; no placeholder profile is made.
do $patch$
declare definition text; anchor text := 'if jsonb_typeof(p_payload->''newCustomer'')=''object'' then';
begin
 definition:=replace(pg_get_functiondef('public.replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb)'::regprocedure),chr(13),'');
 if position('customer_is_walk_in_input' in definition)=0 then
  if position(anchor in definition)=0 then raise exception 'Review offline customer replay before applying Walk-in fix'; end if;
  definition:=replace(definition,anchor,$new$if jsonb_typeof(p_payload->'newCustomer')='object'
      and not public.customer_is_walk_in_input(p_payload->'newCustomer'->>'name',
        p_payload->'newCustomer'->>'phone',p_payload->'newCustomer'->>'email') then$new$);
  execute definition;
 end if;
end;
$patch$;

-- Explicit customer creation must carry identifying information. These guards
-- apply immediately before a new row, preserving existing customer resolution
-- and authorization rather than replacing any caller's identity workflow.
do $patch$
declare definition text; signature text; guard text; anchor text;
begin
 foreach signature in array array[
  'public.create_pos_portable_customer(uuid,text,text,text,text)',
  'public.create_salon_customer_identity(uuid,jsonb)',
  'public.create_booking_customer_identity(uuid,text,text,text,uuid,uuid,text)',
  'public.create_pos_portable_appointment_v2(uuid,text,text,text,text,uuid,uuid,timestamptz,uuid)'
 ] loop
  definition:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
  if position('customer_is_walk_in_input' in definition)>0 then continue; end if;
  if signature like 'public.create_pos_portable_customer(%' then
   anchor:='  insert into public.customers (';
   guard:='public.customer_is_walk_in_input(p_name,p_phone,p_email)';
  elsif signature like 'public.create_salon_customer_identity(%' then
   anchor:=' insert into customers(location_id,name,phone,email,notes,staff_notes,internal_notes,source,status,created_by_user_id,updated_by_user_id)';
   guard:='public.customer_is_walk_in_input(p_input->>''name'',p_input->>''phone'',p_input->>''email'')';
  elsif signature like 'public.create_booking_customer_identity(%' then
   anchor:=' insert into customers(location_id,name,phone,email,customer_user_id,source,status,created_by_user_id,updated_by_user_id)';
   guard:='public.customer_is_walk_in_input(p_name,p_phone,p_email,p_user)';
  else
   anchor:='   insert into customers(location_id,name,phone,email,source)';
   guard:='public.customer_is_walk_in_input(p_customer_name,p_customer_phone,p_customer_email)';
  end if;
  if position(anchor in definition)=0 then raise exception 'Review explicit customer creation before applying Walk-in fix: %',signature; end if;
  definition:=replace(definition,anchor,' if '||guard||' then raise exception ''Enter customer information. An unnamed sale uses Walk-in Customer.''; end if;'||chr(10)||anchor);
  execute definition;
 end loop;
end;
$patch$;

notify pgrst,'reload schema';
commit;
