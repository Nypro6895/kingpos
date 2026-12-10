-- A link code is a credential on one canonical Staff invitation, never a URL token.
begin;

alter table public.staff_salon_connection_requests
  add column connection_method text not null default 'legacy'
    check (connection_method in ('legacy', 'link_code')),
  add constraint staff_link_code_request_shape check (
    connection_method <> 'link_code' or (direction = 'salon_invite' and token_hash is null)
  );

create unique index staff_link_code_one_pending
  on public.staff_salon_connection_requests(staff_id)
  where connection_method = 'link_code' and status = 'pending';

create table public.staff_link_code_secrets (
  request_id uuid primary key references public.staff_salon_connection_requests(id) on delete cascade,
  encrypted_code bytea,
  code_hash bytea not null,
  previous_hashes bytea[] not null default '{}',
  failed_attempts smallint not null default 0,
  blocked_until timestamptz,
  verified_by uuid references public.users(id) on delete cascade
);
alter table public.staff_link_code_secrets enable row level security;
revoke all on public.staff_link_code_secrets from public, anon, authenticated, service_role;

-- Vault keeps the reversible encryption key outside the request/code tables.
do $$
begin
  if not exists(select 1 from vault.secrets where name = 'staff-link-code-key-v1') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
      'staff-link-code-key-v1', 'Staff connection code encryption and keyed fingerprints');
  end if;
end
$$;

create function public.staff_link_code_key()
returns text language sql stable security definer set search_path=pg_catalog,public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'staff-link-code-key-v1';
$$;

create function public.staff_link_code_email(p_email text)
returns text language sql immutable strict set search_path=pg_catalog,public as $$
  select case when length(btrim(p_email)) <= 254 and btrim(p_email) ~ '^[^@[:space:]]+@[^@[:space:]]+$'
    then lower(btrim(p_email)) end;
$$;

create function public.staff_link_code_phone(p_phone text)
returns text language sql immutable strict set search_path=pg_catalog,public as $$
  select case when length(btrim(p_phone)) <= 32 and btrim(p_phone) ~ '^\+?[0-9(). -]+$'
    then public.normalize_customer_claim_phone(p_phone) end;
$$;

create index staff_link_code_unlinked_email on public.staff (public.staff_link_code_email(email))
  where is_active and account_user_id is null and user_id is null;
create index staff_link_code_unlinked_phone on public.staff (public.staff_link_code_phone(phone))
  where is_active and account_user_id is null and user_id is null;

-- Match only current Auth-confirmed email or the current verified account phone.
create function public.staff_link_code_verified_contacts(p_user_id uuid)
returns table(email text, phone text)
language sql stable security definer set search_path=pg_catalog,public as $$
  select
    case when a.email_confirmed_at is not null and public.staff_link_code_email(a.email) =
      public.staff_link_code_email(u.email) then public.staff_link_code_email(u.email) end,
    case when public.staff_connection_invite_phone_status(u.id, u.phone) = 'phone_verified'
      or (a.phone_confirmed_at is not null and public.normalize_customer_claim_phone(a.phone) =
          public.staff_link_code_phone(u.phone)) then public.staff_link_code_phone(u.phone) end
  from public.users u join auth.users a on a.id = u.auth_user_id
  where u.id = p_user_id and u.status = 'active';
$$;

create function public.staff_link_code_matching_accounts(p_email text, p_phone text)
returns uuid[] language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce(array_agg(u.id order by u.id), '{}'::uuid[])
  from public.users u cross join lateral public.staff_link_code_verified_contacts(u.id) verified
  where u.status = 'active'
    and ((p_email is not null and public.staff_link_code_email(u.email) = p_email and verified.email = p_email)
      or (p_phone is not null and public.staff_link_code_phone(u.phone) = p_phone and verified.phone = p_phone));
$$;

create function public.staff_link_code_contact_is_unique(p_salon_id uuid,p_staff_id uuid,p_email text,p_phone text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select not exists (
    select 1 from public.staff s where s.salon_id = p_salon_id and s.id <> p_staff_id and s.is_active
      and ((p_email is not null and public.staff_link_code_email(s.email) = p_email)
        or (p_phone is not null and public.staff_link_code_phone(s.phone) = p_phone))
  );
$$;

create function public.staff_link_code_require_owner(p_salon_id uuid)
returns uuid language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare actor uuid := public.current_public_user_id();
begin
  if not coalesce(public.user_has_salon_permission(p_salon_id, array['staff.manage']),false)
    or not exists(select 1 from public.users u where u.id=actor and u.status='active')
    or not exists (
      select 1 from public.locations l where l.id=p_salon_id and l.status='active' and (
        exists(select 1 from public.account_memberships m join public.roles r on r.id=m.role_id
          where m.account_id=l.account_id and m.user_id=actor and m.status='active' and upper(r.code)='OWNER')
        or exists(select 1 from public.salon_memberships m join public.roles r on r.id=m.role_id
          where m.salon_id=l.id and m.user_id=actor and m.status='active' and upper(r.code)='OWNER')
      )
    ) then
      raise exception 'Only an owner of this salon can manage staff link codes.' using errcode='42501';
  end if;
  return actor;
end
$$;

-- The original permissive manager policy still applies to legacy records.
-- Access to link-code mutations goes through the scoped RPCs.
drop policy if exists staff_connection_request_manager_write on public.staff_salon_connection_requests;
create policy staff_connection_request_manager_write on public.staff_salon_connection_requests
for all to authenticated
using (connection_method='legacy' and public.user_can_manage_salon(salon_id)
  and exists(select 1 from public.users u where u.id=public.current_public_user_id() and u.status='active'))
with check (connection_method='legacy' and public.user_can_manage_salon(salon_id)
  and exists(select 1 from public.users u where u.id=public.current_public_user_id() and u.status='active'));

create function public.staff_link_code_request_guard()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_op='UPDATE' then
    if old.connection_method is distinct from new.connection_method then
      raise exception 'The staff connection method cannot be changed.';
    end if;
    if old.connection_method='link_code' and old.status='pending' and new.status='accepted'
      and not exists(select 1 from public.staff_link_code_secrets k where k.request_id=old.id
        and k.verified_by=public.current_public_user_id() and k.verified_by=new.account_user_id)
    then
      raise exception 'Enter the six-digit link code in My Place to accept this invitation.';
    end if;
    if old.status='pending' and old.staff_id is not distinct from new.staff_id
      and old.salon_id=new.salon_id and (old.expires_at is null or old.expires_at>now()) then
      return new;
    end if;
  end if;
  if new.direction='staff_application' and new.status='pending' and new.account_user_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || new.salon_id::text, 0));
    if exists (
      select 1 from public.staff_salon_connection_requests other where other.salon_id=new.salon_id
        and other.connection_method='link_code' and other.status='pending' and other.expires_at>now()
        and (other.account_user_id=new.account_user_id or (other.account_user_id is null
          and public.staff_link_code_matching_accounts(other.target_email_normalized,other.target_phone_e164)=array[new.account_user_id]))
    ) then raise exception 'A pending connection request already exists for this salon.'; end if;
  end if;
  if new.direction='salon_invite' and new.status='pending' and new.staff_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || new.salon_id::text, 0));
    if exists(select 1 from public.staff_salon_connection_requests other where other.salon_id=new.salon_id
      and other.staff_id=new.staff_id and other.id<>new.id and other.status='pending'
      and (other.expires_at is null or other.expires_at>now())
      and (new.connection_method='link_code' or other.connection_method='link_code')) then
      raise exception 'This staff profile already has a pending invitation.';
    end if;
  end if;
  return new;
end
$$;

create trigger staff_link_code_request_guard
before insert or update on public.staff_salon_connection_requests
for each row execute function public.staff_link_code_request_guard();

create function public.staff_link_code_clear_terminal()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.connection_method='link_code' and (new.status<>'pending' or new.staff_id is null) then
    update public.staff_link_code_secrets set encrypted_code=null,verified_by=null where request_id=new.id;
  end if;
  return new;
end
$$;

create trigger staff_link_code_clear_terminal after update on public.staff_salon_connection_requests
for each row execute function public.staff_link_code_clear_terminal();

create function public.staff_link_code_view(p_salon_id uuid,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare response jsonb;
begin
  perform public.staff_link_code_require_owner(p_salon_id);
  select jsonb_build_object('requestId',r.id,'code',extensions.pgp_sym_decrypt(k.encrypted_code, public.staff_link_code_key()),
    'expiresAt',r.expires_at) into response
  from public.staff_salon_connection_requests r join public.staff_link_code_secrets k on k.request_id=r.id
    join public.staff s on s.id=r.staff_id and s.salon_id=r.salon_id
  where r.id=p_request_id and r.salon_id=p_salon_id and r.connection_method='link_code'
    and r.status='pending' and r.expires_at>now() and k.encrypted_code is not null
    and s.is_active and s.account_user_id is null and s.user_id is null
    and r.target_email_normalized is not distinct from public.staff_link_code_email(s.email)
    and r.target_phone_e164 is not distinct from public.staff_link_code_phone(s.phone)
    and public.staff_link_code_contact_is_unique(r.salon_id,s.id,r.target_email_normalized,r.target_phone_e164);
  if response is null then raise exception 'This link code is no longer available. Create a new code in Staff.'; end if;
  return response;
end
$$;

create function public.staff_link_code_issue(p_salon_id uuid,p_staff_id uuid,p_rotate boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  actor uuid := public.staff_link_code_require_owner(p_salon_id);
  request_row public.staff_salon_connection_requests%rowtype;
  staff_row public.staff%rowtype;
  stored public.staff_link_code_secrets%rowtype;
  target_email text;
  target_phone text;
  matched_accounts uuid[];
  target_account uuid;
  expiration timestamptz := now() + interval '48 hours';
  encryption_key text;
  code text;
  fingerprint bytea;
  entropy bytea;
  sample integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || p_salon_id::text, 0));
  select * into request_row from public.staff_salon_connection_requests r
  where r.salon_id=p_salon_id and r.staff_id=p_staff_id and r.connection_method='link_code'
    and r.status in ('pending','expired')
  order by (r.status='pending') desc, r.created_at desc limit 1 for update;
  select * into staff_row from public.staff s where s.id=p_staff_id and s.salon_id=p_salon_id for update;
  if staff_row.id is null or not staff_row.is_active or staff_row.account_user_id is not null or staff_row.user_id is not null
  then raise exception 'Choose an active, unlinked staff profile in this salon.'; end if;

  target_email := public.staff_link_code_email(staff_row.email);
  target_phone := public.staff_link_code_phone(staff_row.phone);
  if target_email is null and target_phone is null then
    raise exception 'Add a valid email or phone to this staff profile before creating a link code.';
  end if;
  if not public.staff_link_code_contact_is_unique(p_salon_id,p_staff_id,target_email,target_phone) then
    raise exception 'More than one staff profile uses this contact. Correct the contact information in Staff first.';
  end if;
  matched_accounts := public.staff_link_code_matching_accounts(target_email,target_phone);
  if cardinality(matched_accounts)>1 then
    raise exception 'This email and phone match different accounts. Correct the contact information in Staff first.';
  end if;
  target_account := matched_accounts[1];
  if target_account is not null and exists(select 1 from public.staff s join public.users u on u.id=target_account
    where s.salon_id=p_salon_id and s.is_active
      and (s.account_user_id=u.id or s.user_id=u.auth_user_id)) then
    raise exception 'This account is already linked to an active staff profile in this salon.';
  end if;

  if exists(select 1 from public.staff_salon_connection_requests r where r.salon_id=p_salon_id
    and r.id is distinct from request_row.id and r.status='pending' and (r.expires_at is null or r.expires_at>now())
    and (r.staff_id=p_staff_id or (target_account is not null and r.account_user_id=target_account)
      or (target_email is not null and r.target_email_normalized=target_email)
      or (target_phone is not null and r.target_phone_e164=target_phone))) then
    raise exception 'A pending staff connection already exists. Review it in Staff first.';
  end if;

  if request_row.id is not null and (
    request_row.target_email_normalized is distinct from target_email
    or request_row.target_phone_e164 is distinct from target_phone
    or (request_row.account_user_id is not null and request_row.account_user_id is distinct from target_account)
  ) then
    update public.staff_salon_connection_requests set status='revoked',revoked_at=now() where id=request_row.id;
    request_row.id := null;
  end if;

  if request_row.id is not null and (request_row.status='expired' or request_row.expires_at<=now()) then
    update public.staff_salon_connection_requests set status='expired' where id=request_row.id;
    request_row.id := null;
  end if;
  select * into stored from public.staff_link_code_secrets k where k.request_id=request_row.id for update;
  if not coalesce(p_rotate,false) and request_row.status='pending' and request_row.expires_at>now() and stored.encrypted_code is not null then
    return public.staff_link_code_view(p_salon_id,request_row.id);
  end if;

  if request_row.id is null then
    insert into public.staff_salon_connection_requests
      (salon_id,staff_id,account_user_id,direction,status,initiated_by_user_id,target_email_normalized,target_phone_e164,expires_at,connection_method)
      values(p_salon_id,p_staff_id,target_account,'salon_invite','pending',actor,target_email,target_phone,expiration,'link_code')
      returning * into request_row;
  else
    update public.staff_salon_connection_requests set status='pending',expires_at=expiration where id=request_row.id
      returning * into request_row;
  end if;

  encryption_key := public.staff_link_code_key();
  if encryption_key is null then raise exception 'Staff link codes are temporarily unavailable.'; end if;
  -- Reject the excess from the 24-bit range, so all six-digit values have equal probability.
  for attempt in 1..32 loop
    entropy := extensions.gen_random_bytes(3);
    sample := get_byte(entropy,0)*65536 + get_byte(entropy,1)*256 + get_byte(entropy,2);
    if sample>=16000000 then continue; end if;
    code := lpad((sample % 1000000)::text,6,'0');
    fingerprint := extensions.hmac(code,encryption_key,'sha256');
    if exists (
      select 1 from public.staff_link_code_secrets prior
      join public.staff_salon_connection_requests old_request on old_request.id=prior.request_id
      where old_request.staff_id=p_staff_id and
        (fingerprint=prior.code_hash or fingerprint=any(prior.previous_hashes))
    ) then continue; end if;
    insert into public.staff_link_code_secrets(request_id,encrypted_code,code_hash)
    values(request_row.id,extensions.pgp_sym_encrypt(code,encryption_key,'cipher-algo=aes256'),fingerprint)
    on conflict(request_id) do update set
      encrypted_code=excluded.encrypted_code, code_hash=excluded.code_hash,
      previous_hashes=staff_link_code_secrets.previous_hashes || staff_link_code_secrets.code_hash,
      failed_attempts=0, blocked_until=null, verified_by=null;
    return jsonb_build_object('requestId',request_row.id,'code',code,'expiresAt',request_row.expires_at);
  end loop;
  raise exception 'A new staff link code could not be created. Try again.';
end
$$;

-- A current verified account may discover only unique, unlinked matches per salon.
create function public.staff_link_code_candidates()
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  with actor as (
    select u.id, u.auth_user_id, verified.email, verified.phone from public.users u
    cross join lateral public.staff_link_code_verified_contacts(u.id) verified
    where u.id=public.current_public_user_id()
  ), matches as (
    select s.*,a.id as viewer_id,l.name as salon_name,
      public.staff_link_code_email(s.email) as target_email, public.staff_link_code_phone(s.phone) as target_phone,
      count(*) over(partition by s.salon_id) as matches_in_salon
    from actor a join public.staff s on (a.email is not null and public.staff_link_code_email(s.email)=a.email)
      or (a.phone is not null and public.staff_link_code_phone(s.phone)=a.phone)
    join public.locations l on l.id=s.salon_id and l.status='active'
    where s.is_active and s.account_user_id is null and s.user_id is null
      and not exists(select 1 from public.staff linked where linked.salon_id=s.salon_id and linked.is_active
        and (linked.account_user_id=a.id or linked.user_id=a.auth_user_id))
  )
  select coalesce(jsonb_agg(jsonb_build_object('staffId',s.id,'salonId',s.salon_id,
    'salonName',coalesce(nullif(btrim(settings.business_name),''),s.salon_name),
    'staffName',s.display_name,'requestId',r.id) order by s.salon_id,s.id),'[]'::jsonb)
  from matches s
  left join public.salon_settings settings on settings.salon_id=s.salon_id
  left join lateral (
    select request.id from public.staff_salon_connection_requests request
    join public.staff_link_code_secrets k on k.request_id=request.id
    where request.salon_id=s.salon_id and request.staff_id=s.id and request.connection_method='link_code'
      and request.status='pending' and request.expires_at>now() and k.encrypted_code is not null
      and (request.account_user_id is null or request.account_user_id=s.viewer_id)
      and request.target_email_normalized is not distinct from s.target_email
      and request.target_phone_e164 is not distinct from s.target_phone
    limit 1
  ) r on true
  where s.matches_in_salon=1
    and public.staff_link_code_contact_is_unique(s.salon_id,s.id,s.target_email,s.target_phone)
    and public.staff_link_code_matching_accounts(s.target_email,s.target_phone)=array[s.viewer_id]
    and (r.id is not null or not exists (
      select 1 from public.staff_salon_connection_requests legacy where legacy.salon_id=s.salon_id
        and legacy.connection_method='legacy' and legacy.status='pending'
        and (legacy.expires_at is null or legacy.expires_at>now())
        and (legacy.staff_id=s.id or legacy.account_user_id=s.viewer_id)
    ));
$$;

create function public.staff_link_code_accept(p_staff_id uuid,p_code text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  actor uuid := public.current_public_user_id();
  salon uuid;
  request_row public.staff_salon_connection_requests%rowtype;
  staff_row public.staff%rowtype;
  stored public.staff_link_code_secrets%rowtype;
  rejected jsonb := jsonb_build_object('ok',false,'reason','invalid','message','This code does not match an active staff invitation. Check the code and your verified contact.');
  result jsonb;
begin
  if actor is null or p_staff_id is null
    or not exists(select 1 from public.users u where u.id=actor and u.status='active') then return rejected; end if;
  select s.salon_id into salon from public.staff s join public.locations l on l.id=s.salon_id
    where s.id=p_staff_id and s.is_active and l.status='active';
  if salon is null then return rejected; end if;

  perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || salon::text, 0));
  -- A lost success response can be retried by the still-linked recipient.
  -- The credential remains consumed; this branch only returns the existing result.
  select r.* into request_row from public.staff_salon_connection_requests r
    join public.staff s on s.id=r.staff_id and s.salon_id=r.salon_id
    where r.salon_id=salon and r.staff_id=p_staff_id and r.connection_method='link_code'
      and r.status='accepted' and r.account_user_id=actor and s.account_user_id=actor and s.is_active
    order by r.accepted_at desc limit 1;
  if request_row.id is not null then
    return jsonb_build_object('ok',true,'request_id',request_row.id,'salon_id',salon,'staff_id',p_staff_id,'message','Staff account linked.');
  end if;
  select * into request_row from public.staff_salon_connection_requests r
    where r.salon_id=salon and r.staff_id=p_staff_id and r.connection_method='link_code'
      and r.status in ('pending','expired') order by (r.status='pending') desc,r.created_at desc limit 1 for update;
  if request_row.id is null or (request_row.account_user_id is not null and request_row.account_user_id<>actor) then return rejected; end if;
  select * into staff_row from public.staff s where s.id=p_staff_id and s.salon_id=salon and s.is_active
    and s.account_user_id is null and s.user_id is null for update;
  if staff_row.id is null
    or request_row.target_email_normalized is distinct from public.staff_link_code_email(staff_row.email)
    or request_row.target_phone_e164 is distinct from public.staff_link_code_phone(staff_row.phone)
    or not public.staff_link_code_contact_is_unique(salon,p_staff_id,request_row.target_email_normalized,request_row.target_phone_e164)
    or public.staff_link_code_matching_accounts(request_row.target_email_normalized,request_row.target_phone_e164)<>array[actor]
    or exists(select 1 from public.staff s join public.users u on u.id=actor where s.salon_id=salon and s.is_active
      and (s.account_user_id=actor or s.user_id=u.auth_user_id))
  then return rejected; end if;

  if request_row.status='expired' or request_row.expires_at<=now() then
    return jsonb_build_object('ok',false,'reason','expired','message','This link code has expired. Ask the salon for a new link code.');
  end if;
  select * into stored from public.staff_link_code_secrets k where k.request_id=request_row.id for update;
  if stored.encrypted_code is null then return rejected; end if;
  if stored.failed_attempts>=10 then
    return jsonb_build_object('ok',false,'reason','locked','message','Too many attempts. Ask the salon for a new link code.');
  end if;
  if stored.blocked_until>now() then
    return jsonb_build_object('ok',false,'reason','locked','message','Too many attempts. Wait 15 minutes before trying again.');
  end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or
     extensions.hmac(p_code,public.staff_link_code_key(),'sha256') is distinct from stored.code_hash then
    update public.staff_link_code_secrets set failed_attempts=stored.failed_attempts+1,
      blocked_until=case when stored.failed_attempts+1=5 then now()+interval '15 minutes' else null end
    where request_id=request_row.id;
    -- A normal response commits the failed attempt; raising here would undo it.
    return rejected;
  end if;

  update public.staff_link_code_secrets set verified_by=actor where request_id=request_row.id;
  result := public.apply_staff_connection_invite_decision(request_row.id,null,'accepted');
  return jsonb_build_object('ok',true,'request_id',result->'request_id','salon_id',result->'salon_id','staff_id',result->'staff_id','message','Staff account linked.');
end
$$;

revoke all on function public.staff_link_code_key(), public.staff_link_code_email(text), public.staff_link_code_phone(text),
  public.staff_link_code_verified_contacts(uuid), public.staff_link_code_matching_accounts(text,text),
  public.staff_link_code_contact_is_unique(uuid,uuid,text,text), public.staff_link_code_require_owner(uuid),
  public.staff_link_code_request_guard(), public.staff_link_code_clear_terminal()
  from public, anon, authenticated, service_role;
revoke all on function public.staff_link_code_view(uuid,uuid),public.staff_link_code_issue(uuid,uuid,boolean),
  public.staff_link_code_candidates(),public.staff_link_code_accept(uuid,text) from public,anon,authenticated;
grant execute on function public.staff_link_code_view(uuid,uuid),public.staff_link_code_issue(uuid,uuid,boolean),
  public.staff_link_code_candidates(),public.staff_link_code_accept(uuid,text) to authenticated;


grant execute on function public.staff_link_code_email(text),public.staff_link_code_phone(text) to authenticated, service_role;

create or replace function public.apply_staff_connection_invite_decision(
  p_request_id uuid default null,
  p_token_hash text default null,
  p_decision text default 'accepted'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := public.current_public_user_id();
  current_user_row public.users%rowtype;
  identity_status text;
  target_salon uuid;
  request_row public.staff_salon_connection_requests%rowtype;
  staff_row public.staff%rowtype;
begin
  if current_user_id is null then
    raise exception 'You must be logged in to respond to this invitation.';
  end if;

  select *
  into current_user_row
  from public.users
  where id = current_user_id
    and status = 'active';

  if current_user_row.id is null then
    raise exception 'Your account is not active.';
  end if;

  select r.salon_id into target_salon from public.staff_salon_connection_requests r
  where r.direction='salon_invite' and ((p_request_id is not null and r.id=p_request_id)
    or (p_request_id is null and r.token_hash=p_token_hash));
  if target_salon is not null then
    perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || target_salon::text,0));
  end if;

  select *
  into request_row
  from public.staff_salon_connection_requests
  where direction = 'salon_invite'
    and (
      (p_request_id is not null and id = p_request_id)
      or (p_request_id is null and token_hash = p_token_hash)
    )
  for update;

  if request_row.id is null then
    raise exception 'Invitation was not found.';
  end if;

  if p_token_hash is not null and request_row.token_hash is distinct from p_token_hash then
    raise exception 'Invitation link is no longer valid.';
  end if;

  if request_row.status <> 'pending' then
    raise exception 'This invitation is no longer pending.';
  end if;

  if request_row.expires_at is not null and request_row.expires_at <= now() then
    update public.staff_salon_connection_requests
    set status = 'expired',
        updated_at = now()
    where id = request_row.id;
    raise exception 'This invitation has expired.';
  end if;

  -- Link codes enter this existing canonical acceptance only after consuming the credential.
  if request_row.connection_method = 'link_code' then
    if p_decision = 'accepted' and exists (
      select 1 from public.staff_link_code_secrets k where k.request_id=request_row.id
        and k.verified_by=current_user_id
    ) then
      identity_status := 'matched';
    elsif p_decision = 'declined'
      and (request_row.account_user_id is null or request_row.account_user_id=current_user_id)
      and public.staff_link_code_matching_accounts(request_row.target_email_normalized,request_row.target_phone_e164)=array[current_user_id]
      and exists (
        select 1 from public.staff s where s.id=request_row.staff_id and s.salon_id=request_row.salon_id
          and s.is_active and s.account_user_id is null and s.user_id is null
          and public.staff_link_code_email(s.email) is not distinct from request_row.target_email_normalized
          and public.staff_link_code_phone(s.phone) is not distinct from request_row.target_phone_e164
      ) then
      identity_status := 'matched';
    else
      raise exception 'Enter the six-digit link code in My Place to accept this invitation.';
    end if;
  else
    identity_status := public.staff_connection_invite_identity_status(
      request_row.account_user_id,
      request_row.target_email_normalized,
      request_row.target_phone_e164
    );
  end if;

  if identity_status <> 'matched' then
    case identity_status
      when 'different_account' then
        raise exception 'This invitation belongs to a different account.';
      when 'email_mismatch' then
        raise exception 'This invitation requires an account with the invited email.';
      when 'missing_account_phone' then
        raise exception 'Add and verify the invited phone in Account Settings before accepting this invitation.';
      when 'phone_mismatch' then
        raise exception 'This invitation was sent to a different phone number.';
      when 'phone_unverified' then
        raise exception 'Verify the invited phone in Account Settings before accepting this invitation.';
      when 'invalid_invite_phone' then
        raise exception 'This invitation has an invalid phone target. Ask the salon to resend it.';
      else
        raise exception 'This invitation belongs to a different account.';
    end case;
  end if;

  if p_decision = 'declined' then
    update public.staff_salon_connection_requests
    set account_user_id = coalesce(account_user_id, current_user_id),
        declined_at = now(),
        status = 'declined',
        token_hash = null,
        updated_at = now()
    where id = request_row.id
    returning * into request_row;

    return jsonb_build_object(
      'request_id', request_row.id,
      'status', request_row.status,
      'salon_id', request_row.salon_id,
      'staff_id', request_row.staff_id
    );
  end if;

  if p_decision <> 'accepted' then
    raise exception 'Invitation decision must be accepted or declined.';
  end if;

  select *
  into staff_row
  from public.staff
  where id = request_row.staff_id
    and salon_id = request_row.salon_id
  for update;

  if staff_row.id is null or staff_row.is_active is not true then
    raise exception 'Staff profile was not found.';
  end if;

  if staff_row.account_user_id is not null and staff_row.account_user_id <> current_user_id then
    raise exception 'This staff profile is already connected to another account.';
  end if;

  if exists (
    select 1
    from public.staff existing_staff
    where existing_staff.salon_id = request_row.salon_id
      and existing_staff.account_user_id = current_user_id
      and existing_staff.is_active = true
      and existing_staff.id <> staff_row.id
  ) then
    raise exception 'Your account is already connected to an active staff profile in this salon.';
  end if;

  update public.staff
  set account_user_id = current_user_id,
      updated_at = now()
  where id = staff_row.id
  returning * into staff_row;

  update public.staff_salon_connection_requests
  set accepted_at = now(),
      account_user_id = current_user_id,
      status = 'accepted',
      token_hash = null,
      updated_at = now()
  where id = request_row.id
  returning * into request_row;

  update public.staff_salon_connection_requests
  set cancelled_at = now(),
      status = 'cancelled',
      token_hash = null,
      updated_at = now()
  where id <> request_row.id
    and salon_id = request_row.salon_id
    and status = 'pending'
    and (
      staff_id = request_row.staff_id
      or account_user_id = current_user_id
      or (
        request_row.target_email_normalized is not null
        and target_email_normalized = request_row.target_email_normalized
      )
      or (
        request_row.target_phone_e164 is not null
        and public.normalize_customer_claim_phone(target_phone_e164) =
          public.normalize_customer_claim_phone(request_row.target_phone_e164)
      )
    );

  return jsonb_build_object(
    'request_id', request_row.id,
    'status', request_row.status,
    'salon_id', request_row.salon_id,
    'staff_id', staff_row.id
  );
end;
$$;

revoke all on function public.apply_staff_connection_invite_decision(uuid, text, text) from public, anon, authenticated, service_role;


create or replace function public.resend_staff_connection_invite(
  p_request_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  request_row public.staff_salon_connection_requests%rowtype;
  target_salon uuid;
begin
  select r.salon_id into target_salon from public.staff_salon_connection_requests r
    where r.id=p_request_id and r.direction='salon_invite' and r.connection_method='legacy';
  if target_salon is not null then
    perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || target_salon::text,0));
  end if;

  select *
  into request_row
  from public.staff_salon_connection_requests
  where id = p_request_id
    and direction = 'salon_invite'
    and connection_method = 'legacy'
  for update;

  if request_row.id is null then
    raise exception 'Invitation was not found.';
  end if;

  if not public.user_has_salon_permission(request_row.salon_id, array['staff.manage']::text[]) then
    raise exception 'Missing required permission: staff.manage';
  end if;

  if request_row.status not in ('pending', 'expired') then
    raise exception 'Only pending or expired invitations can be resent.';
  end if;

  if nullif(btrim(coalesce(p_token_hash, '')), '') is null then
    raise exception 'A new invite token hash is required.';
  end if;

  if p_expires_at is null or p_expires_at <= now() then
    raise exception 'Invitation expiration must be in the future.';
  end if;

  update public.staff_salon_connection_requests
  set accepted_at = null,
      cancelled_at = null,
      declined_at = null,
      expires_at = p_expires_at,
      revoked_at = null,
      status = 'pending',
      token_hash = p_token_hash,
      updated_at = now()
  where id = request_row.id
  returning * into request_row;

  return jsonb_build_object(
    'request_id', request_row.id,
    'status', request_row.status,
    'expires_at', request_row.expires_at
  );
end;
$$;


create or replace function public.list_my_staff_salon_connection_requests()
returns table (
  id uuid,
  salon_id uuid,
  staff_id uuid,
  direction text,
  status text,
  expires_at timestamptz,
  accepted_at timestamptz,
  declined_at timestamptz,
  cancelled_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  message text,
  requested_job_title text,
  salon_name text,
  address_line1 text,
  address_line2 text,
  city text,
  state text,
  postal_code text,
  country text,
  staff_display_name text,
  staff_job_title text,
  target_masked_email text,
  target_masked_phone text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := public.current_public_user_id();
  current_user_row public.users%rowtype;
begin
  if current_user_id is null then
    raise exception 'You must be logged in to view staff connections.';
  end if;

  select *
  into current_user_row
  from public.users
  where users.id = current_user_id;

  update public.staff_salon_connection_requests as connection_requests
  set status = 'expired',
      updated_at = now()
  where connection_requests.connection_method = 'legacy'
    and connection_requests.direction = 'salon_invite'
    and connection_requests.status = 'pending'
    and connection_requests.expires_at is not null
    and connection_requests.expires_at <= now()
    and (
      connection_requests.account_user_id = current_user_id
      or public.staff_connection_invite_identity_status(
        connection_requests.account_user_id,
        connection_requests.target_email_normalized,
        connection_requests.target_phone_e164
      ) in (
        'invalid_invite_phone',
        'matched',
        'missing_account_phone',
        'phone_mismatch',
        'phone_unverified'
      )
    );

  return query
  select
    requests.id,
    requests.salon_id,
    requests.staff_id,
    requests.direction,
    requests.status,
    requests.expires_at,
    requests.accepted_at,
    requests.declined_at,
    requests.cancelled_at,
    requests.revoked_at,
    requests.created_at,
    requests.updated_at,
    requests.message,
    requests.requested_job_title,
    coalesce(settings.business_name, salons.name),
    coalesce(settings.address_line1, salons.address_line1),
    coalesce(settings.address_line2, salons.address_line2),
    coalesce(settings.city, salons.city),
    coalesce(settings.state, salons.state),
    coalesce(settings.postal_code, salons.postal_code),
    coalesce(settings.country, salons.country),
    staff.display_name,
    staff.job_title,
    case when requests.target_email_normalized is null then null else left(requests.target_email_normalized, 1) || '***' end,
    case when requests.target_phone_e164 is null then null else '***' || right(requests.target_phone_e164, 4) end
  from public.staff_salon_connection_requests requests
  join public.locations salons on salons.id = requests.salon_id
  left join public.salon_settings settings on settings.salon_id = requests.salon_id
  left join public.staff on staff.id = requests.staff_id
  where requests.connection_method = 'legacy' and (
    requests.account_user_id = current_user_id or (
      requests.direction = 'salon_invite'
      and requests.account_user_id is null
      and public.staff_connection_invite_identity_status(
        requests.account_user_id,
        requests.target_email_normalized,
        requests.target_phone_e164
      ) in (
        'invalid_invite_phone',
        'matched',
        'missing_account_phone',
        'phone_mismatch',
        'phone_unverified'
      )
    )
  )
  order by requests.created_at desc;
end;
$$;

grant execute on function public.list_my_staff_salon_connection_requests() to authenticated;

-- Additive request-feed contract. Older clients only see actionable legacy requests.
create function public.list_my_staff_salon_connection_requests_v2()
returns table (
  id uuid,
  salon_id uuid,
  staff_id uuid,
  direction text,
  status text,
  expires_at timestamptz,
  accepted_at timestamptz,
  declined_at timestamptz,
  cancelled_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  message text,
  requested_job_title text,
  salon_name text,
  address_line1 text,
  address_line2 text,
  city text,
  state text,
  postal_code text,
  country text,
  staff_display_name text,
  staff_job_title text,
  target_masked_email text,
  target_masked_phone text,
  connection_method text
)
language sql security definer set search_path=pg_catalog,public as $$
  select * from (
    select legacy.*, 'legacy'::text as connection_method
    from public.list_my_staff_salon_connection_requests() legacy
    union all
    select r.id, r.salon_id, r.staff_id, r.direction,
      case when r.status='pending' and r.expires_at<=now() then 'expired' else r.status end,
      r.expires_at,r.accepted_at,r.declined_at,r.cancelled_at,r.revoked_at,r.created_at,r.updated_at,
      r.message,r.requested_job_title,coalesce(settings.business_name,l.name),
      coalesce(settings.address_line1,l.address_line1),coalesce(settings.address_line2,l.address_line2),
      coalesce(settings.city,l.city),coalesce(settings.state,l.state),coalesce(settings.postal_code,l.postal_code),
      coalesce(settings.country,l.country),staff.display_name,staff.job_title,
      null::text,null::text,r.connection_method
    from public.staff_salon_connection_requests r
    join public.locations l on l.id=r.salon_id
    left join public.salon_settings settings on settings.salon_id=l.id
    left join public.staff staff on staff.id=r.staff_id and staff.salon_id=r.salon_id
    where r.connection_method='link_code' and (
      (r.status not in ('pending','expired') and r.account_user_id=public.current_public_user_id())
      or (r.status in ('pending','expired') and l.status='active' and staff.is_active
        and staff.user_id is null and staff.account_user_id is null
        and (r.account_user_id is null or r.account_user_id=public.current_public_user_id())
        and public.staff_link_code_email(staff.email) is not distinct from r.target_email_normalized
        and public.staff_link_code_phone(staff.phone) is not distinct from r.target_phone_e164
        and public.staff_link_code_contact_is_unique(r.salon_id,r.staff_id,r.target_email_normalized,r.target_phone_e164)
        and public.staff_link_code_matching_accounts(r.target_email_normalized,r.target_phone_e164)=array[public.current_public_user_id()])
    )
  ) requests
  order by requests.created_at desc;
$$;
revoke all on function public.list_my_staff_salon_connection_requests_v2() from public,anon,authenticated;
grant execute on function public.list_my_staff_salon_connection_requests_v2() to authenticated;
-- Take the same salon lock before approving a legacy application. This preserves
-- its writer and return shape while preventing request/staff lock inversion.
do $review$
declare
  definition text := pg_get_functiondef('public.review_staff_salon_application(uuid,text,uuid,text,text,text,text)'::regprocedure);
  lookup text := $lookup$  select *
  into request_row
  from public.staff_salon_connection_requests
  where id = p_request_id
    and direction = 'staff_application'$lookup$;
begin
  if position(lookup in definition)=0 then
    raise exception 'Reviewing a staff application has changed; review lock ordering before installing link codes.';
  end if;
  execute replace(definition,lookup,$lock$
  perform pg_advisory_xact_lock(hashtextextended('personal-staff:' || r.salon_id::text,0))
  from public.staff_salon_connection_requests r where r.id=p_request_id and r.direction='staff_application';

$lock$ || lookup);
end
$review$;

notify pgrst,'reload schema';
commit;
