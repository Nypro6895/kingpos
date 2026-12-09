-- Deleted Portable login names may be reused; identity UUIDs and history never are.
-- Full history rows remain unchanged. Only non-deleted names stay globally reserved.
begin;
create unique index pos_portable_access_keys_undeleted_access_id_uidx
 on public.pos_portable_access_keys(lower(btrim(access_id))) where pair_deleted_at is null;
drop index public.pos_portable_access_keys_access_id_uidx;

create or replace function public.manage_portable_id(p_action text,p_salon uuid,p_key uuid default null,p_access_id text default null,p_passcode text default null,p_request uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; receipt portable_id_management_receipts%rowtype; payload text;
 access_query text; salt text; nonce text; affected uuid; outcome jsonb:='{}';begin
 if p_salon is null or public.current_public_user_id() is null or not user_has_salon_permission(p_salon,array['salon_settings.manage']) then
  raise exception 'Owner ID management permission required.' using errcode='42501';end if;
 if p_action='list' then return portable_pair_summary(p_salon);end if;
 if p_action is null or p_action not in ('create','signout','passcode','delete') or p_request is null then
  return jsonb_build_object('error','Choose an ID action and request ID.','status',400);end if;
 access_query:=lower(btrim(coalesce(p_access_id,'')));
 payload:=jsonb_build_object('action',p_action,'salon',p_salon,'key',p_key,
  'id',case when p_action='create' then access_query else null end,
  'pin',case when p_action in ('create','passcode') then p_passcode else null end)::text;
 perform pg_advisory_xact_lock(hashtextextended('portable-id-management:'||p_request::text,0));
 select * into receipt from portable_id_management_receipts where request_id=p_request;
 if receipt.request_id is not null then
  if receipt.owner_id<>public.current_public_user_id() or receipt.salon_id<>p_salon or receipt.action<>p_action
   or receipt.input_hmac is distinct from encode(extensions.hmac(payload,receipt.request_salt,'sha256'),'hex') then
   return jsonb_build_object('error','This request belongs to another management action.','status',409);end if;
  -- A retired create request must not be mistaken for a replacement identity.
  if p_action='create' and exists(select 1 from pos_portable_access_keys where id=receipt.key_id and pair_deleted_at is not null) then
   return jsonb_build_object('error','That ID was deleted. Close this form and create it again.','status',409);end if;
  return portable_pair_summary(p_salon)||receipt.outcome||jsonb_build_object('replayed',true);
 end if;
 if p_action in ('create','passcode') and coalesce(p_passcode,'')!~'^[0-9]{4}$' then
  return jsonb_build_object('error','Passcode must be exactly four digits.','status',400);end if;
 if p_action='create' then
  if access_query!~'^[a-z0-9._-]{3,48}$' then return jsonb_build_object('error','ID must use 3–48 letters, numbers, dots, dashes or underscores.','status',400);end if;
  perform pg_advisory_xact_lock(hashtextextended('portable-pair-id:'||access_query,0));
  if exists(select 1 from pos_portable_access_keys where lower(btrim(access_id))=access_query and pair_deleted_at is null) then return jsonb_build_object('error','This ID is already in use. Choose another ID.','status',409);end if;
  salt:=encode(extensions.gen_random_bytes(16),'hex');
  perform set_config('reylumi.pair_management','1',true);
  insert into pos_portable_access_keys(salon_id,access_id,label,passcode_salt,passcode_digest,capabilities,created_by,is_active,pair_mode)
   values(p_salon,btrim(p_access_id),btrim(p_access_id),salt,encode(extensions.digest(access_query||':'||p_passcode||':'||salt,'sha256'),'hex'),
    array['portable.pos.use','portable.today.view','portable.checkin.use','portable.book.view','portable.book.create','portable.book.cancel','portable.report.view'],public.current_public_user_id(),true,true)
   returning id into affected;
  perform set_config('reylumi.pair_management','0',true);
 else
  select * into k from pos_portable_access_keys where id=p_key and salon_id=p_salon and pair_deleted_at is null for update;
  if k.id is null then return jsonb_build_object('error','ID not found.','status',404);end if;
  affected:=k.id;
  if p_action='passcode' then
   if exists(select 1 from portable_pair_security where key_id=k.id and permanently_locked_at is not null) then
    return jsonb_build_object('error','This ID is permanently locked. Delete it and create a new ID.','status',423);end if;
   if k.passcode_digest=encode(extensions.digest(lower(btrim(k.access_id))||':'||p_passcode||':'||k.passcode_salt,'sha256'),'hex') then
    return jsonb_build_object('error','Choose a different passcode. The new passcode must differ from the current passcode.','status',409);end if;
   if not k.pair_mode then outcome:=prepare_portable_id_binding(k.id);end if;
   salt:=encode(extensions.gen_random_bytes(16),'hex');
   perform set_config('reylumi.pair_management','1',true);
   update pos_portable_access_keys set passcode_salt=salt,
    passcode_digest=encode(extensions.digest(lower(btrim(k.access_id))||':'||p_passcode||':'||salt,'sha256'),'hex'),pair_mode=true,is_active=true where id=k.id;
   perform set_config('reylumi.pair_management','0',true);
   -- Only an Owner-approved different PIN resets the temporary strike cycle.
   insert into portable_pair_security(key_id) values(k.id) on conflict(key_id) do nothing;
   update portable_pair_security set failed_attempts=0,lock_rounds=0,locked_until=null,last_failure_at=null,lock_cycle=gen_random_uuid() where key_id=k.id;
  elsif p_action='signout' then
   if not k.pair_mode then outcome:=prepare_portable_id_binding(k.id);end if;
   perform revoke_portable_pair_authority(k.id);
  else
   -- Explicit Owner confirmation permits deletion even with offline pending work.
   update pos_portable_access_keys set pair_mode=true,is_active=false,pair_deleted_at=now() where id=k.id;
  end if;
 end if;
 nonce:=encode(extensions.gen_random_bytes(32),'hex');
 insert into portable_id_management_receipts(request_id,owner_id,salon_id,key_id,action,request_salt,input_hmac,outcome)
  values(p_request,public.current_public_user_id(),p_salon,affected,p_action,nonce,encode(extensions.hmac(payload,nonce,'sha256'),'hex'),outcome);
 return portable_pair_summary(p_salon)||outcome||jsonb_build_object('replayed',false);
end;$$;


create or replace function public.check_portable_pair_credentials(p_access_id text,p_passcode text,p_network text default null,p_pair_only boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare q text:=lower(btrim(coalesce(p_access_id,''))); identifier text; identifiers text[];
 k pos_portable_access_keys%rowtype; s portable_pair_security%rowtype; budget integer; bad boolean;begin
 identifiers:=array[encode(extensions.digest('pair-id:'||q,'sha256'),'hex')];
 if p_network is not null then
  if p_network!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid login request.','status',400);end if;
  identifiers:=identifiers||p_network;
 end if;
 foreach identifier in array (select array_agg(x order by x) from unnest(identifiers) x) loop
  perform pg_advisory_xact_lock(hashtextextended('portable-pair-auth:'||identifier,0));
 end loop;
 select * into k from pos_portable_access_keys where lower(btrim(access_id))=q and pair_deleted_at is null for update;
 if k.id is not null then
  select * into s from portable_pair_security where key_id=k.id;
  if s.permanently_locked_at is not null then return jsonb_build_object('error','This ID is permanently locked. Ask the owner to delete it and create a new ID.','status',423);end if;
  if s.locked_until>now() then return jsonb_build_object('error','This ID is locked for 15 minutes after five incorrect passcodes. Try again after '||to_char(s.locked_until at time zone 'UTC','YYYY-MM-DD HH24:MI:SS')||' UTC.','status',429,'lockedUntil',s.locked_until);end if;
 end if;
 if not p_pair_only and k.id is not null and not k.pair_mode and k.pair_deleted_at is null then return jsonb_build_object('legacy',true,'key_id',k.id);end if;
 -- Network protection is temporary only; a shared network never receives a permanent strike.
 foreach identifier in array identifiers loop
  if identifier=identifiers[1] and k.id is not null then continue;end if;
  budget:=case when identifier=identifiers[1] then 5 else 20 end;
  if exists(select 1 from portable_pair_login_limits where identifier_hash=identifier and attempts>=budget and window_started_at>now()-interval '15 minutes') then
   return jsonb_build_object('error','Too many attempts. Wait 15 minutes before trying again.','status',429);end if;
 end loop;
 bad:=k.id is null or not k.is_active or k.pair_deleted_at is not null or coalesce(p_passcode,'')!~'^[0-9]{4}$'
  or k.passcode_digest is distinct from encode(extensions.digest(q||':'||p_passcode||':'||k.passcode_salt,'sha256'),'hex');
 if bad then
  foreach identifier in array identifiers loop
   if identifier=identifiers[1] and k.id is not null then continue;end if;
   insert into portable_pair_login_limits values(identifier,1,now()) on conflict(identifier_hash) do update set
    attempts=case when portable_pair_login_limits.window_started_at<=now()-interval '15 minutes' then 1 else portable_pair_login_limits.attempts+1 end,
    window_started_at=case when portable_pair_login_limits.window_started_at<=now()-interval '15 minutes' then now() else portable_pair_login_limits.window_started_at end;
  end loop;
  if k.id is not null and k.is_active and k.pair_deleted_at is null then
   insert into portable_pair_security(key_id) values(k.id) on conflict do nothing;
   update portable_pair_security set failed_attempts=failed_attempts+1,last_failure_at=now(),locked_until=null where key_id=k.id returning * into s;
   if s.failed_attempts=5 then
    if s.lock_rounds=0 then
     update portable_pair_security set failed_attempts=0,lock_rounds=1,locked_until=now()+interval '15 minutes' where key_id=k.id returning * into s;
     perform notify_portable_pair_lock(k.id,1);
     return jsonb_build_object('error','Five incorrect passcodes. This ID is locked for 15 minutes. The owner has been notified.','status',429,'lockedUntil',s.locked_until);
    else
     update portable_pair_security set lock_rounds=2,permanently_locked_at=now(),locked_until=null where key_id=k.id;
     -- Existing sessions and strong receipt retries cannot survive a permanent lock.
     update pos_portable_access_keys set is_active=false where id=k.id;
     perform notify_portable_pair_lock(k.id,2);
     return jsonb_build_object('error','This ID is permanently locked after a second five-failure round. The owner must delete it and create a new ID.','status',423);
    end if;
   end if;
  end if;
  return jsonb_build_object('error','ID or passcode is incorrect.','status',401);
 end if;
 -- A correct login resets only a partial failure run, never a previous lockout strike.
 update portable_pair_security set failed_attempts=0,locked_until=null where key_id=k.id;
 return jsonb_build_object('key_id',k.id)||case when not k.pair_mode then jsonb_build_object('legacy',true) else '{}'::jsonb end;
end;$$;


create or replace function public.enroll_portable_pair_customer(p_access_id text,p_passcode text,p_request uuid,p_secret text,p_network text default null)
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
  select * into k from pos_portable_access_keys where lower(btrim(access_id))=lower(btrim(coalesce(p_access_id,''))) and pair_deleted_at is null;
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


create or replace function public.revoke_portable_pair_authority(p_key uuid) returns void
language plpgsql security definer set search_path=public as $$declare k pos_portable_access_keys%rowtype; d record; origin uuid;begin
 select * into k from pos_portable_access_keys where id=p_key for update;
 if k.id is null then return;end if;
 insert into portable_device_enrollments(key_id,device_id,secret_hash,signature_hash,label,passcode_digest,generation,revoked_at)
 values(k.id,gen_random_uuid(),encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),
  encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'POS',k.passcode_digest,gen_random_uuid(),now())
 on conflict(key_id) do update set revoked_at=now(),generation=gen_random_uuid(),
  signature_hash=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
 perform 1 from portable_workstations where key_id=p_key order by id for update;
 -- Keep request identities as revoked fences; grant deletion sets connection_id NULL.
 -- Reusing the login name must not rebind an old request to a new key UUID.
 delete from portable_pair_receipts r using portable_workstations w where r.workstation_id=w.id and w.key_id=p_key;
 delete from portable_customer_connections c using portable_workstations w where c.workstation_id=w.id and w.key_id=p_key;
 -- Retire only drafts proven to belong to this ID, by station or unique mapping.
 -- Aliases stay private and original-origin scoped; they do not make old URLs valid.
 perform 1 from pos_live_drafts where id in (
  select draft_id from portable_workstations where key_id=p_key union select draft_id from pos_workspace_drafts where key_id=p_key
 ) order by id for update;
 for d in select p.id,p.token,array_agg(distinct owned.device_id) as origins from pos_live_drafts p join (
   select draft_id,writer_device as device_id from portable_workstations where key_id=p_key
   union select draft_id,device_id from pos_workspace_drafts where key_id=p_key
  ) owned on owned.draft_id=p.id group by p.id,p.token order by p.id loop
  foreach origin in array d.origins loop
   insert into portable_retired_draft_tokens(token_hash,draft_id,key_id,device_id,retired_token)
    values(encode(extensions.digest(d.token,'sha256'),'hex'),d.id,p_key,origin,d.token) on conflict do nothing;
  end loop;
  update pos_live_drafts set token=replace(gen_random_uuid()::text,'-','') where id=d.id;
 end loop;
 update portable_workstations set writer_hash=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),
  customer_hash=null,lease_until=null,heartbeat_at=null,code_hash=null,code_expires_at=null,code_replace_connection=null,
  generation=generation+1,event_sequence=0,latest_envelope=null,customer_selection=null,
  topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') where key_id=p_key;
end;$$;


-- Preserve existing RPC/trigger ACLs: CREATE OR REPLACE keeps their grants.
notify pgrst,'reload schema';
commit;
