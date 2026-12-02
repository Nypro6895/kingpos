-- Owner manages ID sessions, independent of platform or permanent hardware.
-- Keep the prior migrations/history, technical draft origins and business rows.
begin;
alter table public.portable_workstations add column authority_retired_at timestamptz;
alter table public.portable_pair_security add column lock_cycle uuid not null default gen_random_uuid();
-- One draft may have both an active writer and a different proven mapped origin.
-- Existing callers already scope aliases by token hash + ID + origin.
alter table public.portable_retired_draft_tokens drop constraint portable_retired_draft_tokens_pkey;
alter table public.portable_retired_draft_tokens add primary key(token_hash,key_id,device_id);
create table public.portable_id_management_receipts(
 request_id uuid primary key, owner_id uuid not null,
 salon_id uuid not null references public.locations(id) on delete cascade,
 key_id uuid references public.pos_portable_access_keys(id) on delete cascade,
 action text not null check(action in ('create','signout','passcode','delete')),
 request_salt text not null, input_hmac text not null, outcome jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
alter table public.portable_id_management_receipts enable row level security;
revoke all on public.portable_id_management_receipts from public,anon,authenticated;
grant all on public.portable_id_management_receipts to service_role;

-- Direct JWT table writes from stale Owner forms must not bypass request UUIDs.
-- This trigger is intentionally SECURITY INVOKER: trusted erasure/cascade and
-- private lockout routines retain their existing database-owner execution.
create function public.guard_portable_id_owner_mutation() returns trigger language plpgsql set search_path=public as $$begin
 if current_user in ('authenticated','anon') and coalesce(current_setting('reylumi.pair_management',true),'')<>'1' then
  if TG_OP='INSERT' or new.is_active is distinct from old.is_active or new.passcode_digest is distinct from old.passcode_digest
   or new.passcode_salt is distinct from old.passcode_salt or new.pair_mode is distinct from old.pair_mode
   or new.pair_deleted_at is distinct from old.pair_deleted_at or new.access_id is distinct from old.access_id
   or new.salon_id is distinct from old.salon_id then
   raise exception 'Update the Owner app to manage ID sessions safely.' using errcode='42501';end if;
 end if;
 return new;
end;$$;
revoke all on function public.guard_portable_id_owner_mutation() from public,anon,authenticated,service_role;
create trigger guard_portable_id_owner_mutation before insert or update on public.pos_portable_access_keys
 for each row execute function public.guard_portable_id_owner_mutation();
drop policy portable_pair_no_direct_delete on public.pos_portable_access_keys;
create policy portable_pair_no_direct_delete on public.pos_portable_access_keys as restrictive for delete to authenticated using(false);

-- Rotating only the shared PIN digest cannot revoke a legacy signature while
-- retaining its PIN. A revoked enrollment fence closes the static fallback;
-- the next explicit valid sign-in may establish a fresh session anywhere.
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
 delete from portable_pair_credential_receipts where key_id=p_key;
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
revoke all on function public.revoke_portable_pair_authority(uuid) from public,anon,authenticated,service_role;

create function public.prepare_portable_id_binding(p_key uuid) returns jsonb
language plpgsql security definer set search_path=public as $$declare chosen uuid; total integer; retired integer;begin
 perform 1 from portable_device_enrollments where key_id=p_key for update;
 perform 1 from portable_workstations where key_id=p_key order by id for update;
 select w.id into chosen from portable_device_counter_choices c join portable_workstations w on w.id=c.workstation_id
  and w.key_id=p_key and w.authority_retired_at is null where c.key_id=p_key;
 select count(*) into total from portable_workstations where key_id=p_key and authority_retired_at is null;
 if chosen is null and total=1 then select id into chosen from portable_workstations where key_id=p_key and authority_retired_at is null;end if;
 if chosen is null then
  delete from portable_device_counter_choices where key_id=p_key;
  update portable_workstations set authority_retired_at=now() where key_id=p_key and authority_retired_at is null;
 else
  insert into portable_device_counter_choices(key_id,workstation_id) values(p_key,chosen) on conflict(key_id) do update set workstation_id=excluded.workstation_id;
  update portable_workstations set authority_retired_at=now() where key_id=p_key and id<>chosen and authority_retired_at is null;
 end if;
 get diagnostics retired=row_count;
 return jsonb_build_object('cleanBindingStarted',chosen is null and total>0,'retiredCounterCount',retired,'primaryCounterId',chosen);
end;$$;
revoke all on function public.prepare_portable_id_binding(uuid) from public,anon,authenticated,service_role;

-- A new Owner-approved PIN starts a new lock cycle. Successful normal login
-- retains the prior strike policy; it is not expanded into a lifetime reset.
create or replace function public.notify_portable_pair_lock(p_key uuid,p_round integer) returns void
language plpgsql security definer set search_path=public as $$begin
 insert into app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 select l.account_id,k.salon_id,m.user_id,'owner_manager',
  case when p_round=1 then 'security_portable_pair_temporary_lock' else 'security_portable_pair_permanent_lock' end,
  case when p_round=1 then 'POS ID locked for 15 minutes' else 'POS ID permanently locked' end,
  'ID '||k.access_id||case when p_round=1 then ': five incorrect passcodes. New sign-ins are locked for 15 minutes. A second five-failure round permanently locks this ID.' else ': a second five-failure round. Both sessions were signed out. Delete this ID and create a new one.' end,
  '/pos/settings#portable-access','security_portable_pair_lock:'||k.id::text||':'||s.lock_cycle::text||':'||p_round::text||':'||m.user_id::text
 from pos_portable_access_keys k join portable_pair_security s on s.key_id=k.id join locations l on l.id=k.salon_id
 join account_memberships m on m.account_id=l.account_id and m.status='active'
 join roles r on r.id=m.role_id and r.code='OWNER' where k.id=p_key
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
end;$$;
revoke all on function public.notify_portable_pair_lock(uuid,integer) from public,anon,authenticated,service_role;

create or replace function public.portable_pair_summary(p_salon uuid) returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('pairs',coalesce(jsonb_agg(jsonb_build_object(
  'id',k.id,'accessId',k.access_id,'pairMode',k.pair_mode,'isActive',k.is_active,
  'legacyCounterCount',(select count(*) from portable_workstations where key_id=k.id and authority_retired_at is null),
  'retiredCounterCount',(select count(*) from portable_workstations where key_id=k.id and authority_retired_at is not null),
  'lockRounds',coalesce((select lock_rounds from portable_pair_security where key_id=k.id),0),
  'failedAttempts',coalesce((select failed_attempts from portable_pair_security where key_id=k.id),0),
  'lockedUntil',(select case when locked_until>now() then locked_until else null end from portable_pair_security where key_id=k.id),
  'permanentlyLocked',exists(select 1 from portable_pair_security where key_id=k.id and permanently_locked_at is not null),
  'pos',(select jsonb_build_object('label',e.label,'lastSeenAt',e.last_seen_at) from portable_device_enrollments e
    where e.key_id=k.id and e.revoked_at is null and e.passcode_digest=k.passcode_digest and k.is_active),
  'customer',(select jsonb_build_object('label',c.label,'lastSeenAt',c.last_seen_at) from portable_customer_connections c
    join portable_workstations w on w.id=c.workstation_id where w.key_id=k.id and w.authority_retired_at is null order by c.id limit 1),
  'legacyCustomerCount',(select count(*) from portable_customer_connections c join portable_workstations w on w.id=c.workstation_id where w.key_id=k.id)
 ) order by lower(k.access_id)),'[]'::jsonb)) from pos_portable_access_keys k where k.salon_id=p_salon and k.pair_deleted_at is null
$$;
revoke all on function public.portable_pair_summary(uuid) from public,anon,authenticated,service_role;

create function public.manage_portable_id(p_action text,p_salon uuid,p_key uuid default null,p_access_id text default null,p_passcode text default null,p_request uuid default null)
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
  return portable_pair_summary(p_salon)||receipt.outcome||jsonb_build_object('replayed',true);
 end if;
 if p_action in ('create','passcode') and coalesce(p_passcode,'')!~'^[0-9]{4}$' then
  return jsonb_build_object('error','Passcode must be exactly four digits.','status',400);end if;
 if p_action='create' then
  if access_query!~'^[a-z0-9._-]{3,48}$' then return jsonb_build_object('error','ID must use 3–48 letters, numbers, dots, dashes or underscores.','status',400);end if;
  perform pg_advisory_xact_lock(hashtextextended('portable-pair-id:'||access_query,0));
  if exists(select 1 from pos_portable_access_keys where lower(btrim(access_id))=access_query) then return jsonb_build_object('error','This ID is already in use. Choose another ID.','status',409);end if;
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
revoke all on function public.manage_portable_id(text,uuid,uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.manage_portable_id(text,uuid,uuid,text,text,uuid) to authenticated;

-- Old bundles may read, but cannot repeat a non-idempotent mutation without UUID.
create or replace function public.manage_portable_pair(p_action text,p_salon uuid,p_key uuid default null,p_access_id text default null,p_passcode text default null)
returns jsonb language plpgsql security definer set search_path=public as $$begin
 if p_salon is null or not user_has_salon_permission(p_salon,array['salon_settings.manage']) then raise exception 'Owner ID management permission required.' using errcode='42501';end if;
 if p_action='list' then return portable_pair_summary(p_salon);end if;
 return jsonb_build_object('error','Update the Owner app to manage ID sessions safely.','status',426);
end;$$;
revoke all on function public.manage_portable_pair(text,uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.manage_portable_pair(text,uuid,uuid,text,text) to authenticated;
create or replace function public.manage_portable_device(p_action text,p_key uuid,p_label text default null,p_connection uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$declare salon uuid;begin
 select salon_id into salon from pos_portable_access_keys where id=p_key;
 if salon is null or not user_has_salon_permission(salon,array['salon_settings.manage']) then raise exception 'Owner ID management permission required.' using errcode='42501';end if;
 if p_action='read' then return manage_portable_device_before_pair_ids(p_action,p_key,p_label,p_connection);end if;
 return jsonb_build_object('error','Update the Owner app to manage ID sessions safely.','status',426);
end;$$;
revoke all on function public.manage_portable_device(text,uuid,text,uuid) from public,anon,service_role;
grant execute on function public.manage_portable_device(text,uuid,text,uuid) to authenticated;
revoke all on function public.manage_browser_portable_pairs(text,uuid,uuid) from public,anon,authenticated,service_role;
-- Retain historical scope/receipt tables privately; they no longer grant policy.
revoke all on function public.manage_portable_pair_before_browser(text,uuid,uuid,text,text) from public,anon,authenticated,service_role;
revoke all on function public.portable_pair_summary_before_browser(uuid) from public,anon,authenticated,service_role;

create or replace function public.enroll_pos_portable_device(p_access_id text,p_passcode text,p_device uuid,p_secret text,p_label text,p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path=public as $$begin
 -- Bypass only the retired platform-policy wrapper, not credential/session checks.
 return enroll_pos_portable_device_before_browser(p_access_id,p_passcode,p_device,p_secret,p_label,p_user_agent);
end;$$;
revoke all on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) from public;
grant execute on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) to anon,authenticated;

alter function public.portable_workstation_command(text,jsonb,jsonb) rename to portable_workstation_command_before_id_sessions;
revoke all on function public.portable_workstation_command_before_id_sessions(text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.portable_workstation_command(p_action text,p_actor jsonb,p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$declare result jsonb; key uuid; station uuid; w portable_workstations%rowtype; old_token text; old_draft uuid;begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role' is distinct from 'service_role' then raise exception 'Server authority required.' using errcode='42501';end if;
 if p_actor->>'role'='staff' then
  key:=nullif(p_actor->>'keyId','')::uuid;
  perform 1 from pos_portable_access_keys where id=key for key share;
  if p_action='create' then perform pg_advisory_xact_lock(hashtextextended('portable-workstation:'||key::text,0));end if;
  if p_action='create' and exists(select 1 from portable_workstations where key_id=key and authority_retired_at is not null)
   and not exists(select 1 from portable_workstations where key_id=key and authority_retired_at is null) then
   if not exists(select 1 from portable_device_enrollments e join pos_portable_access_keys k on k.id=e.key_id
    where e.key_id=key and k.is_active and k.pair_deleted_at is null and e.revoked_at is null and e.passcode_digest=k.passcode_digest
     and e.device_id=nullif(p_actor->>'deviceId','')::uuid and e.generation=nullif(p_actor->>'enrollmentGeneration','')::uuid) then
    return jsonb_build_object('error','Sign in with this ID before opening its POS.','status',401);end if;
   -- Base create preserves an unused original draft, or creates a clean draft if
   -- an archived station already owns it. It never picks an ambiguous old cart.
   select id,token into old_draft,old_token from pos_live_drafts where token=p_input->>'draftToken' and salon_id=(p_actor->>'salonId')::uuid;
   result:=portable_workstation_command_before_devices('create',p_actor,p_input);
   if result ? 'error' then return result;end if;
   select * into w from portable_workstations where id=(result->>'id')::uuid;
   insert into portable_device_counter_choices(key_id,workstation_id) values(key,w.id) on conflict(key_id) do update set workstation_id=excluded.workstation_id;
   if old_draft=w.draft_id and old_token is not null then
    insert into portable_retired_draft_tokens(token_hash,draft_id,key_id,device_id,retired_token)
     values(encode(extensions.digest(old_token,'sha256'),'hex'),w.draft_id,key,w.writer_device,old_token) on conflict do nothing;
   end if;
   return to_jsonb(w)||jsonb_build_object('can_interact',true,'connections','[]'::jsonb);
  end if;
  station:=nullif(coalesce(p_input->>'workstationId',p_actor->>'workstationId'),'')::uuid;
 elsif p_actor->>'role'='customer' then station:=nullif(p_actor->>'workstationId','')::uuid;
 end if;
 if station is not null and exists(select 1 from portable_workstations where id=station and authority_retired_at is not null) then
  return jsonb_build_object('error','This old POS binding was disconnected by the Owner. Sign in again.','status',401);end if;
 result:=portable_workstation_command_before_id_sessions(p_action,p_actor,p_input);
 if p_action='list' and p_actor->>'role'='staff' and jsonb_typeof(result)='array' then
  select coalesce(jsonb_agg(x.value),'[]'::jsonb) into result from jsonb_array_elements(result) x(value)
   join portable_workstations s on s.id=(x.value->>'id')::uuid and s.authority_retired_at is null;
 end if;
 return result;
end;$$;
revoke all on function public.portable_workstation_command(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.portable_workstation_command(text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
