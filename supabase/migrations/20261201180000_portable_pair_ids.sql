-- One credential pair: one Portable POS environment and one Customer environment.
-- All existing business rows and durable operation identities are retained.
begin;
alter table public.pos_portable_access_keys add column pair_mode boolean not null default false,
  add column pair_deleted_at timestamptz;
alter table public.pos_portable_access_keys alter column pair_mode set default true;

create table public.portable_pair_login_limits(identifier_hash text primary key,
  attempts integer not null, window_started_at timestamptz not null);
alter table public.portable_pair_login_limits enable row level security;
revoke all on public.portable_pair_login_limits from public,anon,authenticated;
grant all on public.portable_pair_login_limits to service_role;
create table public.portable_pair_credential_receipts(request_id uuid primary key,
  key_id uuid not null references public.pos_portable_access_keys(id),
  connection_id uuid references public.portable_customer_connections(id) on delete set null,
  credential_hash text not null, passcode_digest text not null,
  expires_at timestamptz not null default(now()+interval '24 hours'));
alter table public.portable_pair_credential_receipts enable row level security;
revoke all on public.portable_pair_credential_receipts from public,anon,authenticated;
grant all on public.portable_pair_credential_receipts to service_role;

create function public.revoke_portable_pair_authority(p_key uuid) returns void
language plpgsql security definer set search_path=public as $$begin
  -- Always follow key -> enrollment -> workstations -> Customer ordering.
  perform 1 from pos_portable_access_keys where id=p_key for update;
  update portable_device_enrollments set revoked_at=now() where key_id=p_key;
  perform 1 from portable_workstations where key_id=p_key order by id for update;
  delete from portable_pair_credential_receipts where key_id=p_key;
  delete from portable_pair_receipts r using portable_workstations w where r.workstation_id=w.id and w.key_id=p_key;
  delete from portable_customer_connections c using portable_workstations w where c.workstation_id=w.id and w.key_id=p_key;
  update portable_workstations set writer_hash=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),
    customer_hash=null,lease_until=null,heartbeat_at=null,code_hash=null,code_expires_at=null,code_replace_connection=null,
    generation=generation+1,event_sequence=0,latest_envelope=null,customer_selection=null,
    topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','')
    where key_id=p_key;
end;$$;
revoke all on function public.revoke_portable_pair_authority(uuid) from public,anon,authenticated,service_role;

create function public.guard_portable_pair_key() returns trigger language plpgsql security definer set search_path=public as $$begin
  if TG_OP='INSERT' then
    if new.pair_mode and coalesce(current_setting('reylumi.pair_management',true),'')<>'1' then
      raise exception 'Refresh Pair settings to create an ID and four-digit passcode.' using errcode='42501';
    end if;
    return new;
  end if;
  if old.pair_deleted_at is not null then
    if new.pair_deleted_at is distinct from old.pair_deleted_at or new.is_active or new.access_id is distinct from old.access_id
      or new.salon_id is distinct from old.salon_id or not new.pair_mode then
      raise exception 'This pair ID was deleted and cannot be reused.' using errcode='42501';
    end if;
  end if;
  if old.pair_mode and (not new.pair_mode or new.access_id is distinct from old.access_id or new.salon_id is distinct from old.salon_id) then
    raise exception 'A pair ID cannot be moved or renamed.' using errcode='42501';
  end if;
  if new.passcode_digest is distinct from old.passcode_digest or new.passcode_salt is distinct from old.passcode_salt then
    if coalesce(current_setting('reylumi.pair_management',true),'')<>'1' then
      raise exception 'Refresh Pair settings to change the four-digit passcode and sign out the pair.' using errcode='42501';
    end if;
    new.pair_mode:=true;
    perform revoke_portable_pair_authority(old.id);
  elsif (old.is_active and not new.is_active) or new.pair_deleted_at is distinct from old.pair_deleted_at then
    perform revoke_portable_pair_authority(old.id);
  end if;
  return new;
end;$$;
revoke all on function public.guard_portable_pair_key() from public,anon,authenticated,service_role;
create trigger guard_portable_pair_key before insert or update on public.pos_portable_access_keys
  for each row execute function public.guard_portable_pair_key();
-- Restrict direct Owner DELETE without breaking service-role account-erasure cascades.
create policy portable_pair_no_direct_delete on public.pos_portable_access_keys as restrictive
  for delete to authenticated using (not pair_mode and pair_deleted_at is null);

create function public.portable_pair_summary(p_salon uuid) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('pairs',coalesce(jsonb_agg(jsonb_build_object(
    'id',k.id,'accessId',k.access_id,'pairMode',k.pair_mode,'isActive',k.is_active,
    'pos',(select jsonb_build_object('label',e.label,'lastSeenAt',e.last_seen_at) from portable_device_enrollments e
      where e.key_id=k.id and e.revoked_at is null and e.passcode_digest=k.passcode_digest and k.is_active),
    'customer',(select jsonb_build_object('label',c.label,'lastSeenAt',c.last_seen_at) from portable_customer_connections c
      join portable_workstations w on w.id=c.workstation_id where w.key_id=k.id order by c.id limit 1),
    'legacyCustomerCount',(select count(*) from portable_customer_connections c join portable_workstations w on w.id=c.workstation_id where w.key_id=k.id)
  ) order by lower(k.access_id)),'[]'::jsonb)) from pos_portable_access_keys k where k.salon_id=p_salon and k.pair_deleted_at is null
$$;
revoke all on function public.portable_pair_summary(uuid) from public,anon,authenticated,service_role;

create function public.manage_portable_pair(p_action text,p_salon uuid,p_key uuid default null,p_access_id text default null,p_passcode text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; salt text; access_query text;begin
  if p_salon is null or not user_has_salon_permission(p_salon,array['salon_settings.manage']) then
    raise exception 'Owner pair management permission required.' using errcode='42501';end if;
  if p_action='list' then return portable_pair_summary(p_salon);end if;
  if p_action not in ('create','passcode','delete') then return jsonb_build_object('error','Unknown pair action.','status',400);end if;
  if p_action in ('create','passcode') and coalesce(p_passcode,'')!~'^[0-9]{4}$' then
    return jsonb_build_object('error','Passcode must be exactly four digits.','status',400);end if;
  if p_action='create' then
    access_query:=lower(btrim(coalesce(p_access_id,'')));
    if access_query!~'^[a-z0-9._-]{3,48}$' then return jsonb_build_object('error','ID must use 3–48 letters, numbers, dots, dashes or underscores.','status',400);end if;
    perform pg_advisory_xact_lock(hashtextextended('portable-pair-id:'||access_query,0));
    if exists(select 1 from pos_portable_access_keys where lower(btrim(access_id))=access_query) then
      return jsonb_build_object('error','This ID is already in use. Choose another ID.','status',409);end if;
    salt:=encode(extensions.gen_random_bytes(16),'hex');
    perform set_config('reylumi.pair_management','1',true);
    insert into pos_portable_access_keys(salon_id,access_id,label,passcode_salt,passcode_digest,capabilities,created_by,is_active,pair_mode)
      values(p_salon,btrim(p_access_id),btrim(p_access_id),salt,
        encode(extensions.digest(access_query||':'||p_passcode||':'||salt,'sha256'),'hex'),
        array['portable.pos.use','portable.today.view','portable.checkin.use','portable.book.view','portable.book.create','portable.book.cancel','portable.report.view'],public.current_public_user_id(),true,true);
    perform set_config('reylumi.pair_management','0',true);
  else
    select * into k from pos_portable_access_keys where id=p_key and salon_id=p_salon and pair_deleted_at is null for update;
    if k.id is null then return jsonb_build_object('error','Pair ID not found.','status',404);end if;
    if p_action='passcode' then
      if (select count(*) from portable_workstations where key_id=k.id)>1 and not exists(select 1 from portable_device_counter_choices where key_id=k.id) then
        return jsonb_build_object('error','This legacy ID has several counters. Create a new pair ID and keep the saved work on its original counters.','status',409);end if;
      salt:=encode(extensions.gen_random_bytes(16),'hex');
      perform set_config('reylumi.pair_management','1',true);
      update pos_portable_access_keys set passcode_salt=salt,
        passcode_digest=encode(extensions.digest(lower(btrim(k.access_id))||':'||p_passcode||':'||salt,'sha256'),'hex'),pair_mode=true,is_active=true where id=k.id;
      perform set_config('reylumi.pair_management','0',true);
    else
      -- Owner confirms that unsynced local work will no longer be recoverable.
      -- The key trigger revokes both roles without deleting transaction history.
      update pos_portable_access_keys set pair_mode=true,is_active=false,pair_deleted_at=now() where id=k.id;
    end if;
  end if;
  return portable_pair_summary(p_salon);
end;$$;
revoke all on function public.manage_portable_pair(text,uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.manage_portable_pair(text,uuid,uuid,text,text) to authenticated;

-- Five failures per ID / 15 minutes across both login roles, not per browser.
create function public.check_portable_pair_credentials(p_access_id text,p_passcode text,p_network text default null,p_pair_only boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare q text:=lower(btrim(coalesce(p_access_id,''))); identifier text; identifiers text[];
  k pos_portable_access_keys%rowtype; limit_count integer;begin
  identifiers:=array[encode(extensions.digest('pair-id:'||q,'sha256'),'hex')];
  if p_network is not null then
    if p_network!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid login request.','status',400);end if;
    identifiers:=identifiers||p_network;
  end if;
  -- Consistent order across concurrent POS and Customer guesses.
  foreach identifier in array (select array_agg(x order by x) from unnest(identifiers) x) loop
    perform pg_advisory_xact_lock(hashtextextended('portable-pair-auth:'||identifier,0));
  end loop;
  -- Fence PIN validation against an Owner reset before any later enrollment.
  select * into k from pos_portable_access_keys where lower(btrim(access_id))=q for update;
  if not p_pair_only and k.id is not null and not k.pair_mode and k.pair_deleted_at is null then return jsonb_build_object('legacy',true,'key_id',k.id);end if;
  foreach identifier in array identifiers loop
    limit_count:=case when identifier=identifiers[1] then 5 else 20 end;
    if exists(select 1 from portable_pair_login_limits where identifier_hash=identifier and attempts>=limit_count and window_started_at>now()-interval '15 minutes') then
      return jsonb_build_object('error','Too many attempts. Wait 15 minutes before trying again.','status',429);end if;
  end loop;
  if k.id is null or not k.is_active or k.pair_deleted_at is not null or coalesce(p_passcode,'')!~'^[0-9]{4}$'
    or k.passcode_digest is distinct from encode(extensions.digest(q||':'||p_passcode||':'||k.passcode_salt,'sha256'),'hex') then
    foreach identifier in array identifiers loop
      insert into portable_pair_login_limits values(identifier,1,now()) on conflict(identifier_hash) do update set
        attempts=case when portable_pair_login_limits.window_started_at<=now()-interval '15 minutes' then 1 else portable_pair_login_limits.attempts+1 end,
        window_started_at=case when portable_pair_login_limits.window_started_at<=now()-interval '15 minutes' then now() else portable_pair_login_limits.window_started_at end;
    end loop;
    return jsonb_build_object('error','ID or passcode is incorrect.','status',401);
  end if;
  return jsonb_build_object('key_id',k.id)||case when not k.pair_mode then jsonb_build_object('legacy',true) else '{}'::jsonb end;
end;$$;
revoke all on function public.check_portable_pair_credentials(text,text,text,boolean) from public,anon,authenticated,service_role;

alter function public.enroll_pos_portable_device(text,text,uuid,text,text,text) rename to enroll_pos_portable_device_before_pair_ids;
revoke all on function public.enroll_pos_portable_device_before_pair_ids(text,text,uuid,text,text,text) from public,anon,authenticated,service_role;
create function public.enroll_pos_portable_device(p_access_id text,p_passcode text,p_device uuid,p_secret text,p_label text,p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path=public as $$declare checked jsonb;begin
  checked:=check_portable_pair_credentials(p_access_id,p_passcode);
  if checked ? 'error' then return checked;end if;
  return enroll_pos_portable_device_before_pair_ids(p_access_id,p_passcode,p_device,p_secret,coalesce(nullif(btrim(p_label),''),'POS'),p_user_agent);
end;$$;
revoke all on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) from public;
grant execute on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) to anon,authenticated;

-- Static credentials cannot enroll a modern pair without a registered POS.
create or replace function public.sign_in_pos_portable_access(p_access_id text,p_passcode text,p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path=public as $$declare legacy jsonb;begin
  if exists(select 1 from pos_portable_access_keys where lower(btrim(access_id))=lower(btrim(coalesce(p_access_id,''))) and (pair_mode or pair_deleted_at is not null)) then return null;end if;
  if exists(select 1 from portable_connection_policy where mode='prepare') then
    legacy:=sign_in_pos_portable_access_before_enrollment(p_access_id,p_passcode,p_user_agent);
    if legacy is null or not exists(select 1 from portable_device_enrollments where key_id=(legacy->>'key_id')::uuid) then return legacy;end if;
  end if;
  raise exception 'Update Reylumi Portable before signing in. Saved work has not been deleted.' using errcode='42501';
end;$$;
create or replace function public.pos_portable_access_salon_id(p_key_id uuid,p_session_signature text)
returns uuid language sql stable security definer set search_path=public as $$
 select k.salon_id from pos_portable_access_keys k left join portable_device_enrollments e on e.key_id=k.id
 where k.id=p_key_id and k.is_active and k.pair_deleted_at is null and (
  (e.revoked_at is null and e.passcode_digest=k.passcode_digest and e.signature_hash=encode(extensions.digest(p_session_signature,'sha256'),'hex'))
  or (not k.pair_mode and e.key_id is null and exists(select 1 from portable_connection_policy where mode='prepare') and p_session_signature=pos_portable_access_signature(k.id,k.passcode_digest))) limit 1
$$;

create function public.guard_portable_pair_customer() returns trigger language plpgsql security definer set search_path=public as $$
declare key uuid;begin
  select k.id into key from portable_workstations w join pos_portable_access_keys k on k.id=w.key_id where w.id=new.workstation_id and k.pair_mode;
  if key is not null then
    perform 1 from pos_portable_access_keys where id=key for update;
    if exists(select 1 from portable_customer_connections c join portable_workstations w on w.id=c.workstation_id where w.key_id=key and c.id is distinct from new.id) then
      raise exception 'This pair already has a Customer screen. Change its passcode to sign out the pair.' using errcode='23505';end if;
  end if;
  return new;
end;$$;
revoke all on function public.guard_portable_pair_customer() from public,anon,authenticated,service_role;
create trigger guard_portable_pair_customer before insert or update of workstation_id on public.portable_customer_connections
  for each row execute function public.guard_portable_pair_customer();

create function public.enroll_portable_pair_customer(p_access_id text,p_passcode text,p_request uuid,p_secret text,p_network text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; w portable_workstations%rowtype; c portable_customer_connections%rowtype;
  receipt portable_pair_credential_receipts%rowtype; checked jsonb; secret_hash text; chosen uuid;begin
  if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role' is distinct from 'service_role' then
    raise exception 'Server authority required.' using errcode='42501';end if;
  if p_request is null or coalesce(p_secret,'')!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid login request.','status',400);end if;
  perform pg_advisory_xact_lock(hashtextextended('portable-pair-request:'||p_request::text,0));
  secret_hash:=encode(extensions.digest(p_secret,'sha256'),'hex');
  -- A lost successful response can be retried with its strong secret, but only
  -- after validating the current PIN/digest. Reset/deletion cannot resurrect it.
  select * into k from pos_portable_access_keys where lower(btrim(access_id))=lower(btrim(coalesce(p_access_id,'')));
  select * into receipt from portable_pair_credential_receipts where request_id=p_request;
  if receipt.request_id is not null then
    if receipt.key_id is distinct from k.id or receipt.credential_hash<>secret_hash or receipt.expires_at<=now()
      or k.pair_deleted_at is not null or not k.is_active or coalesce(p_passcode,'')!~'^[0-9]{4}$'
      or receipt.passcode_digest is distinct from k.passcode_digest
      or k.passcode_digest is distinct from encode(extensions.digest(lower(btrim(k.access_id))||':'||p_passcode||':'||k.passcode_salt,'sha256'),'hex') then
      return jsonb_build_object('error','This pairing request is no longer valid.','status',401);end if;
  else
    checked:=check_portable_pair_credentials(p_access_id,p_passcode,p_network,true);
    if checked ? 'error' then return checked;end if;
    if checked ? 'legacy' then return jsonb_build_object('error','Ask the owner to change this ID to a four-digit pair passcode first.','status',409);end if;
  end if;
  select * into k from pos_portable_access_keys where id=coalesce(receipt.key_id,(checked->>'key_id')::uuid) for update;
  if k.id is null or not k.is_active or k.pair_deleted_at is not null or not k.pair_mode
    or coalesce(p_passcode,'')!~'^[0-9]{4}$'
    or k.passcode_digest is distinct from encode(extensions.digest(lower(btrim(k.access_id))||':'||p_passcode||':'||k.passcode_salt,'sha256'),'hex') then
    return jsonb_build_object('error','ID or passcode is incorrect.','status',401);end if;
  if not exists(select 1 from portable_device_enrollments e where e.key_id=k.id and e.revoked_at is null and e.passcode_digest=k.passcode_digest) then
    return jsonb_build_object('error','Sign in on the POS first, then connect the Customer screen with the same ID and passcode.','status',409);end if;
  perform 1 from portable_device_enrollments where key_id=k.id for update;
  select workstation_id into chosen from portable_device_counter_choices where key_id=k.id;
  if chosen is null and (select count(*) from portable_workstations where key_id=k.id)<>1 then
    return jsonb_build_object('error','Open this ID on its POS before connecting the Customer screen.','status',409);end if;
  select * into w from portable_workstations where key_id=k.id and (chosen is null or id=chosen) order by id limit 1 for update;
  if w.id is null then return jsonb_build_object('error','Open this ID on its POS before connecting the Customer screen.','status',409);end if;
  if receipt.request_id is not null then
    select * into c from portable_customer_connections where id=receipt.connection_id and workstation_id=w.id;
    if c.id is null then return jsonb_build_object('error','This Customer screen was disconnected. Sign in again.','status',401);end if;
  else
    select x.* into c from portable_customer_connections x join portable_workstations s on s.id=x.workstation_id where s.key_id=k.id order by x.id limit 1;
    if c.id is not null and (c.credential_hash<>secret_hash or c.workstation_id<>w.id) then
      return jsonb_build_object('error','This pair already has a Customer screen. Ask the owner to change its passcode to sign out both devices.','status',409);end if;
    if c.id is null then
      insert into portable_customer_connections(workstation_id,credential_hash,label) values(w.id,secret_hash,'Customer') returning * into c;
    end if;
    insert into portable_pair_credential_receipts(request_id,key_id,connection_id,credential_hash,passcode_digest)
      values(p_request,k.id,c.id,secret_hash,k.passcode_digest);
  end if;
  update portable_workstations set customer_hash=c.credential_hash,code_hash=null,code_expires_at=null,code_replace_connection=null where id=w.id returning * into w;
  return to_jsonb(w)||jsonb_build_object('connection_id',c.id,'can_interact',true,'connections','[]'::jsonb);
end;$$;
revoke all on function public.enroll_portable_pair_customer(text,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.enroll_portable_pair_customer(text,text,uuid,text,text) to service_role;

alter function public.manage_portable_device(text,uuid,text,uuid) rename to manage_portable_device_before_pair_ids;
revoke all on function public.manage_portable_device_before_pair_ids(text,uuid,text,uuid) from public,anon,authenticated,service_role;
create function public.manage_portable_device(p_action text,p_key uuid,p_label text default null,p_connection uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$begin
  if p_action<>'read' and exists(select 1 from pos_portable_access_keys where id=p_key and pair_mode) then
    raise exception 'Use Pair settings to change the passcode or delete this pair.' using errcode='42501';end if;
  return manage_portable_device_before_pair_ids(p_action,p_key,p_label,p_connection);
end;$$;
revoke all on function public.manage_portable_device(text,uuid,text,uuid) from public,anon,service_role;
grant execute on function public.manage_portable_device(text,uuid,text,uuid) to authenticated;

alter function public.portable_workstation_command(text,jsonb,jsonb) rename to portable_workstation_command_before_pair_ids;
revoke all on function public.portable_workstation_command_before_pair_ids(text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.portable_workstation_command(p_action text,p_actor jsonb,p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$declare key uuid; paired boolean;begin
  if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role' is distinct from 'service_role' then raise exception 'Server authority required.' using errcode='42501';end if;
  if p_actor->>'role'='staff' then key:=nullif(p_actor->>'keyId','')::uuid;
  elsif p_actor->>'role'='customer' then select key_id into key from portable_workstations where id=nullif(p_actor->>'workstationId','')::uuid;
  elsif p_actor->>'role'='pair' then
    select w.key_id into key from portable_workstations w where w.code_hash=p_input->>'codeHash'
      or w.id=(select workstation_id from portable_pair_receipts where request_id=nullif(p_input->>'requestId','')::uuid) limit 1;
  end if;
  select pair_mode into paired from pos_portable_access_keys where id=key;
  if paired then
    if p_actor->>'role'='pair' or (p_actor->>'role'='staff' and p_action in ('code','removeCustomer','controlCustomer')) then
      return jsonb_build_object('error','Use this pair ID and its four-digit passcode on the Customer screen. Manage disconnection in Pair settings.','status',426);end if;
    if p_actor->>'role'='staff' and not exists(select 1 from portable_device_enrollments e where e.key_id=key and e.revoked_at is null and e.device_id=nullif(p_actor->>'deviceId','')::uuid and e.generation=nullif(p_actor->>'enrollmentGeneration','')::uuid) then
      return jsonb_build_object('error','Register this POS before using the pair.','status',401);end if;
    if p_actor->>'role'='customer' and p_action not in ('current','claimWindow','releaseWindow','unpair') and nullif(p_actor->>'windowId','') is null then
      return jsonb_build_object('error','Update this Customer screen before using the pair.','status',426);end if;
  end if;
  return portable_workstation_command_before_pair_ids(p_action,p_actor,p_input);
end;$$;
revoke all on function public.portable_workstation_command(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.portable_workstation_command(text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
