begin;

-- A contact number is a search key, not evidence that historical people are
-- identical. Keep existing customer/account IDs, appointments and ledgers.
create or replace function public.canonical_customer_for_phone(p_salon uuid,p_phone text,p_owner uuid default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare matches uuid[]; phone_value text:=public.normalize_customer_claim_phone(p_phone);
begin
 if phone_value is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon::text,0));
 select array_agg(c.id order by c.created_at,c.id) into matches from public.customers c
 where c.location_id=p_salon and c.status='active'
 and case when p_owner is null then public.normalize_customer_claim_phone(c.phone)=phone_value
          else c.customer_user_id=p_owner end;
 if cardinality(matches)=1 then return matches[1]; end if;
 return null;
end $$;

-- Keep the installed report/name/app-approval wrapper; replace only its private
-- selection core. A terminal selection never links an account or merges people.
create or replace function public.resolve_display_customer_identity_before_identity_report(p_salon uuid,p_name text,p_phone text,p_choice uuid default null,p_new boolean default false)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare matches uuid[]; named uuid[]; choices jsonb; selected uuid;
 phone_value text:=public.normalize_customer_claim_phone(p_phone); name_value text:=public.customer_name_key(p_name);
begin
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon::text,0));
 if phone_value is null then return jsonb_build_object('ok',false,'code','invalid_phone','message','Enter a full phone number.'); end if;
 select array_agg(c.id order by c.created_at,c.id) into matches from public.customers c
 where c.location_id=p_salon and c.status='active' and public.normalize_customer_claim_phone(c.phone)=phone_value;
 if p_choice is not null then
  if not coalesce(p_choice=any(matches),false) then
   return jsonb_build_object('ok',false,'code','identity_choice_expired','message','Please enter your phone again.');
  end if;
  return jsonb_build_object('ok',true,'customerId',p_choice);
 end if;
 if p_new then
  if length(name_value)<2 then return jsonb_build_object('ok',false,'code','profile_required','message','What is your name?'); end if;
  return jsonb_build_object('ok',true,'customerId',null);
 end if;
 if name_value<>'' then
  select array_agg(c.id) into named from public.customers c where c.id=any(matches) and public.customer_name_key(c.name)=name_value;
  if cardinality(named)=1 then selected:=named[1]; end if;
 -- Even one old profile can belong to a different holder. Give a guest the
 -- same explicit new-person choice before associating a visit with that row.
 elsif cardinality(matches)=1 and exists(select 1 from public.customers c
  join public.users u on u.id=c.customer_user_id join auth.users a on a.id=u.auth_user_id
  where c.id=matches[1] and u.status='active' and a.phone_confirmed_at is not null
   and public.normalize_customer_claim_phone(a.phone)=phone_value
   and public.account_phone_contact_safe(phone_value,u.id)) then selected:=matches[1];
 end if;
 if selected is not null then return jsonb_build_object('ok',true,'customerId',selected); end if;
 if coalesce(cardinality(matches),0)>20 then
  return jsonb_build_object('ok',false,'code','identity_ambiguous','message','Please ask the front desk to confirm your profile.');
 end if;
 select jsonb_agg(jsonb_build_object('id',c.id,'label',public.customer_visit_first_name(c.name),
  'phoneHint','••• '||right(regexp_replace(c.phone,'\D','','g'),4),'reason','Separate customer profile') order by c.created_at,c.id)
 into choices from public.customers c where c.id=any(matches);
 if choices is not null then return jsonb_build_object('ok',false,'code','identity_choice_required',
  'message','Choose your profile or continue as a new customer.','candidates',choices); end if;
 if length(name_value)<2 then return jsonb_build_object('ok',false,'code','profile_required','message','What is your name?'); end if;
 return jsonb_build_object('ok',true,'customerId',null);
end $$;

-- OTP confirms present contact possession only. In particular, never enumerate
-- old unclaimed names or claim a shared/recycled number's receipts afterwards.
create or replace function public.claim_customers_for_verified_phone_internal(p_user_id uuid,p_normalized_phone text,p_claim_method text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not exists(select 1 from public.customer_verified_phones v join public.users u on u.id=v.user_id
  where v.user_id=p_user_id and v.normalized_phone=public.normalize_customer_claim_phone(p_normalized_phone) and u.status='active') then
  return jsonb_build_object('ok',false,'code','unverified_phone');
 end if;
 return jsonb_build_object('ok',true,'linkedCount',0,'selectionRequired',false);
end $$;

create or replace function public.auto_link_customer_to_verified_phone() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin return new; end $$;

-- Enforce the same ownership boundary for every explicit claim and older
-- installed adapter, including CRM rows whose booking already has an owner.
create function public.guard_customer_historical_account_link() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.customer_user_id is null then return new; end if;
 if tg_op='UPDATE' and new.customer_user_id is not distinct from old.customer_user_id then return new; end if;
 if exists(select 1 from public.bookings b where b.customer_id=new.id and b.customer_user_id is not null and b.customer_user_id<>new.customer_user_id)
  or exists(select 1 from public.customer_account_claims a where a.customer_id=new.id and a.customer_user_id is not null and a.customer_user_id<>new.customer_user_id) then
  raise exception 'This customer history belongs to another account.' using errcode='42501';
 end if;
 return new;
end $$;
create trigger guard_customer_historical_account_link before insert or update of customer_user_id on public.customers
 for each row execute function public.guard_customer_historical_account_link();
revoke all on function public.guard_customer_historical_account_link() from public,anon,authenticated;

create or replace function public.sync_customer_account_phone() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 -- Retire old phone proof, without rewriting the independently saved salon
 -- contacts or deriving new account/customer/history ownership.
 if public.normalize_customer_claim_phone(new.phone) is distinct from public.normalize_customer_claim_phone(old.phone) then
  delete from public.customer_verified_phones proof where proof.user_id=new.id
   and proof.normalized_phone=public.normalize_customer_claim_phone(old.phone)
   and proof.normalized_phone is distinct from public.normalize_customer_claim_phone(new.phone)
   and not exists(select 1 from auth.users a join public.users u on u.auth_user_id=a.id where u.id=new.id
    and a.phone_confirmed_at is not null and public.normalize_customer_claim_phone(a.phone)=proof.normalized_phone);
 end if;
 return new;
end $$;

create or replace function public.get_my_phone_history_profiles(p_phone text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); phone_value text:=public.normalize_customer_claim_phone(p_phone);
begin
 if actor is null or not exists(select 1 from public.customer_verified_phones v join public.users u on u.id=v.user_id
  where v.user_id=actor and v.normalized_phone=phone_value and u.status='active') then
  return jsonb_build_object('ok',false,'code','unverified_phone');
 end if;
 return jsonb_build_object('ok',true,'profiles',coalesce((select jsonb_agg(jsonb_build_object(
  'id',c.id,'name',c.name,'salonName',l.name,'linked',true) order by l.name,c.name,c.id)
  from public.customers c join public.locations l on l.id=c.location_id
  where c.customer_user_id=actor and public.normalize_customer_claim_phone(c.phone)=phone_value),'[]'::jsonb));
end $$;

create or replace function public.claim_selected_phone_history(p_phone text,p_customer_ids uuid[]) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); ids uuid[];
begin
 if actor is null then return jsonb_build_object('ok',false,'code','sign_in_required'); end if;
 if not exists(select 1 from public.customer_verified_phones v join public.users u on u.id=v.user_id
  where v.user_id=actor and v.normalized_phone=public.normalize_customer_claim_phone(p_phone) and u.status='active') then
  return jsonb_build_object('ok',false,'code','unverified_phone');
 end if;
 select array_agg(distinct x) into ids from unnest(p_customer_ids) x;
 if coalesce(cardinality(ids),0)=0 or cardinality(ids)>200 then return jsonb_build_object('ok',false,'code','invalid_selection'); end if;
 if (select count(*) from public.customers c where c.id=any(ids) and c.customer_user_id=actor
  and public.normalize_customer_claim_phone(c.phone)=public.normalize_customer_claim_phone(p_phone))<>cardinality(ids) then
  return jsonb_build_object('ok',false,'code','customer_unavailable');
 end if;
 return jsonb_build_object('ok',true,'linkedCount',0);
end $$;

-- A separately issued, expiring salon claim token proves one customer record.
-- It never verifies the phone, takes other rows, or overrides another account's
-- booking/claim evidence hidden behind an unlinked CRM row.
create or replace function public.claim_customer_from_token(p_token text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); t public.customer_claim_tokens; c public.customers; was_linked boolean;
begin
 if actor is null or not exists(select 1 from public.users where id=actor and status='active') then
  return jsonb_build_object('ok',false,'code','sign_in_required'); end if;
 select * into t from public.customer_claim_tokens where token_hash=public.customer_claim_token_hash(p_token) for update;
 if t.id is null or t.revoked_at is not null then return jsonb_build_object('ok',false,'code','invalid_token'); end if;
 if t.used_at is not null then return jsonb_build_object('ok',false,'code','token_used'); end if;
 if t.expires_at<=now() then return jsonb_build_object('ok',false,'code','expired_token'); end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||t.salon_id::text,0));
 select * into c from public.customers where id=t.customer_id and location_id=t.salon_id for update;
 if c.id is null or (c.customer_user_id is not null and c.customer_user_id<>actor)
  or exists(select 1 from public.bookings b where b.customer_id=c.id and b.customer_user_id is not null and b.customer_user_id<>actor)
  or exists(select 1 from public.customer_account_claims a where a.customer_id=c.id and a.customer_user_id is not null and a.customer_user_id<>actor) then
  return jsonb_build_object('ok',false,'code','customer_unavailable');
 end if;
 was_linked:=c.customer_user_id=actor;
 update public.customers set customer_user_id=actor,customer_account_claimed_at=coalesce(customer_account_claimed_at,now()),
  customer_account_claim_method=coalesce(customer_account_claim_method,'qr'),
  customer_account_claim_metadata=coalesce(customer_account_claim_metadata,'{}')||jsonb_build_object('token_id',t.id),updated_at=now()
 where id=c.id and customer_user_id is null;
 insert into public.customer_account_claims(salon_id,customer_id,customer_user_id,claim_method,proof_type,claim_status,metadata)
 values(c.location_id,c.id,actor,'qr','customer_claim_token',case when was_linked then 'idempotent' else 'linked' end,jsonb_build_object('token_id',t.id))
 on conflict(customer_id,customer_user_id,claim_method) do nothing;
 update public.customer_claim_tokens set used_at=now(),claimed_by_user_id=actor where id=t.id;
 return jsonb_build_object('ok',true,'idempotent',coalesce(was_linked,false),'linkedCount',case when was_linked then 0 else 1 end);
end $$;

-- QR login is already an account proof. Preserve the existing scoped QR,
-- catalog, request replay, visit, appointment and report wrappers, while
-- removing only the branch that claimed old CRM rows from phone/name matches.
do $qr$
declare definition text; start_at integer; end_at integer; marker text:=' if customer.id is null then';
begin
 definition:=replace(pg_get_functiondef('public.personal_qr_checkin_before_visit_report(uuid,uuid[],uuid)'::regprocedure),chr(13),'');
 start_at:=position(marker||chr(10)||'  select v.normalized_phone' in definition);
 end_at:=position(marker||chr(10)||'  insert into customers' in definition);
 if start_at=0 or end_at<=start_at then raise exception 'Review installed QR history resolution before applying phone safety'; end if;
 execute substring(definition for start_at-1)||substring(definition from end_at);
end $qr$;

-- A new booking may reuse an established account's own identity, or an exact
-- unclaimed name/contact for an operator/guest, but never claim that person's
-- old account/history. Explicit selected-customer flows remain unchanged.
create or replace function public.create_booking_customer_identity(p_salon uuid,p_name text,p_phone text,p_email text,p_user uuid,p_actor uuid,p_source text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare selected public.customers; ids uuid[]; ignored uuid;
begin
 if current_user in ('anon','authenticated','service_role') then ignored:=public.booking_phone_customer(p_salon,p_phone,p_user); end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon::text,0));
 select array_agg(c.id order by c.created_at,c.id) into ids from public.customers c
 where c.location_id=p_salon and c.status='active'
 and public.normalize_customer_claim_phone(p_phone) is not null
 and public.normalize_customer_claim_phone(c.phone)=public.normalize_customer_claim_phone(p_phone)
 and public.customer_name_key(c.name)=public.customer_name_key(p_name)
 and ((p_user is not null and c.customer_user_id=p_user) or (p_user is null and c.customer_user_id is null))
 and not exists(select 1 from public.bookings b where b.customer_id=c.id and b.customer_user_id is not null and b.customer_user_id is distinct from p_user)
 and not exists(select 1 from public.customer_account_claims a where a.customer_id=c.id and a.customer_user_id is not null and a.customer_user_id is distinct from p_user);
 if cardinality(ids)>1 then raise exception 'Several customer profiles match. Select the correct profile.'; end if;
 if cardinality(ids)=1 then
  select * into selected from public.customers where id=ids[1];
  return jsonb_build_object('customer',to_jsonb(selected),'created',false);
 end if;
 if public.customer_is_walk_in_input(p_name,p_phone,p_email,p_user) then
  raise exception 'Enter customer information. An unnamed sale uses Walk-in Customer.'; end if;
 insert into public.customers(location_id,name,phone,email,customer_user_id,source,status,created_by_user_id,updated_by_user_id)
 values(p_salon,p_name,public.normalize_customer_claim_phone(p_phone),nullif(lower(btrim(p_email)),''),p_user,p_source,'active',p_actor,p_actor)
 returning * into selected;
 return jsonb_build_object('customer',to_jsonb(selected),'created',true);
end $$;

-- An explicit owner review/merge stays available; background cleanup must not
-- merge family members or recycled numbers, including when a visit closes.
create or replace function public.consolidate_customer_identities(p_salon uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.user_has_salon_permission(p_salon,array['customers.manage']) then
  raise exception 'Customer management access required' using errcode='42501'; end if;
 return 0;
end $$;

create or replace function public.create_salon_customer_identity(p_salon uuid,p_input jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare target uuid; ids uuid[]; phone_value text:=public.normalize_customer_claim_phone(p_input->>'phone');
begin
 if not public.user_has_salon_permission(p_salon,array['customers.manage']) then
  raise exception 'Customer management access required' using errcode='42501'; end if;
 if nullif(btrim(p_input->>'name'),'') is null then raise exception 'Customer name is required'; end if;
 if nullif(btrim(p_input->>'phone'),'') is not null and phone_value is null then raise exception 'Enter a full phone number or leave phone blank'; end if;
 if public.customer_is_walk_in_input(p_input->>'name',p_input->>'phone',p_input->>'email') then
  raise exception 'Enter customer information. An unnamed sale uses Walk-in Customer.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||p_salon::text,0));
 target:=nullif(p_input->>'existing_customer_id','')::uuid;
 if target is not null then
  target:=coalesce((select target_id from public.customer_merged_ids where source_id=target and salon_id=p_salon),target);
  if not exists(select 1 from public.customers where id=target and location_id=p_salon) then raise exception 'Customer selection changed'; end if;
 else
  select array_agg(c.id) into ids from public.customers c where c.location_id=p_salon and c.status='active'
   and phone_value is not null and public.normalize_customer_claim_phone(c.phone)=phone_value
   and public.customer_name_key(c.name)=public.customer_name_key(p_input->>'name');
  if cardinality(ids)>1 then raise exception 'Several customer profiles match. Select the correct profile.'; end if;
  if cardinality(ids)=1 then target:=ids[1]; end if;
 end if;
 if target is not null then
  update public.customers set status='active',notes=concat_ws(E'\n\n',notes,nullif(p_input->>'notes','')),
   staff_notes=concat_ws(E'\n\n',staff_notes,nullif(p_input->>'staff_notes','')),
   internal_notes=concat_ws(E'\n\n',internal_notes,nullif(p_input->>'internal_notes','')),
   updated_by_user_id=public.current_public_user_id() where id=target;
  return target;
 end if;
 insert into public.customers(location_id,name,phone,email,notes,staff_notes,internal_notes,source,status,created_by_user_id,updated_by_user_id)
 values(p_salon,btrim(p_input->>'name'),phone_value,nullif(lower(btrim(p_input->>'email')),''),nullif(p_input->>'notes',''),
  nullif(p_input->>'staff_notes',''),nullif(p_input->>'internal_notes',''),'manual','active',public.current_public_user_id(),public.current_public_user_id()) returning id into target;
 return target;
end $$;

-- The paired local-receipt adapter carries the same explicit CRM selection as
-- standalone check-in, including its report gate and retry identity.
create function public.resolve_pos_live_draft_customer_identity(p_token text,p_phone text,p_name text default null,p_choice uuid default null,p_new boolean default false,p_request_id text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare draft public.pos_live_drafts; c public.customers; result jsonb; selection jsonb;
 request_key text:='contact:'||p_request_id; previous public.customer_identity_checkin_requests;
 payload jsonb:=jsonb_build_array(p_phone,p_name,p_choice,p_new);
begin
 select * into draft from public.pos_live_drafts where token=btrim(coalesce(p_token,'')) and status='draft';
 if draft.id is null then return jsonb_build_object('ok',false,'code','not_ready','message','Customer screen is not ready.'); end if;
 if p_request_id is not null and length(p_request_id)>200 then raise exception 'Invalid request'; end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-identity:'||draft.salon_id::text,0));
 select * into draft from public.pos_live_drafts where id=draft.id and status='draft' for update;
 if draft.id is null then return jsonb_build_object('ok',false,'code','not_ready','message','Customer screen is not ready.'); end if;
 if p_request_id is not null then
  select * into previous from public.customer_identity_checkin_requests where display_token=p_token and request_id=request_key;
  if previous.display_token is not null then
   if previous.input is distinct from payload then return jsonb_build_object('ok',false,'code','request_changed','message','Start again after changing your details.'); end if;
   return previous.result;
  end if;
 end if;
 selection:=public.resolve_display_customer_identity(draft.salon_id,p_name,p_phone,p_choice,p_new);
 if selection->>'ok' is distinct from 'true' then return selection; end if;
 select * into c from public.customers where id=nullif(selection->>'customerId','')::uuid and location_id=draft.salon_id;
 if c.id is null then
  insert into public.customers(location_id,name,phone,status,source)
   values(draft.salon_id,btrim(p_name),public.normalize_customer_claim_phone(p_phone),'active','pos') returning * into c;
 end if;
 selection:=jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone);
 update public.pos_live_drafts set customer=selection,customer_version=customer_version+1,version=version+1
  where id=draft.id and customer is distinct from selection;
 result:=jsonb_build_object('ok',true,'customer',selection);
 if p_request_id is not null then insert into public.customer_identity_checkin_requests(display_token,request_id,input,result)
  values(p_token,request_key,payload,result); end if;
 return result;
end $$;
revoke all on function public.resolve_pos_live_draft_customer_identity(text,text,text,uuid,boolean,text) from public;
grant execute on function public.resolve_pos_live_draft_customer_identity(text,text,text,uuid,boolean,text) to anon,authenticated;

revoke all on function public.canonical_customer_for_phone(uuid,text,uuid),
 public.resolve_display_customer_identity_before_identity_report(uuid,text,text,uuid,boolean),
 public.claim_customers_for_verified_phone_internal(uuid,text,text),public.auto_link_customer_to_verified_phone(),public.sync_customer_account_phone()
 from public,anon,authenticated;
revoke all on function public.claim_customers_for_verified_phone_before_selection(uuid,text,text),
 public.merge_customer_records_phone_internal(uuid,uuid,uuid[],text) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
