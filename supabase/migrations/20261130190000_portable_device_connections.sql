-- Connection authority only. Never delete carts, tickets or offline operations.
begin;
create table public.portable_device_enrollments (
 key_id uuid primary key references public.pos_portable_access_keys(id),
 device_id uuid not null, secret_hash text not null, signature_hash text not null, generation uuid not null default gen_random_uuid(),
 label text not null check(length(label) between 1 and 64),
 passcode_digest text not null, enrolled_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(), revoked_at timestamptz
);
alter table public.portable_device_enrollments enable row level security;
revoke all on public.portable_device_enrollments from public,anon,authenticated;
grant all on public.portable_device_enrollments to service_role;
create table public.portable_device_counter_choices(key_id uuid primary key references public.pos_portable_access_keys(id), workstation_id uuid not null references public.portable_workstations(id));
alter table public.portable_device_counter_choices enable row level security;
revoke all on public.portable_device_counter_choices from public,anon,authenticated;
grant all on public.portable_device_counter_choices to service_role;

alter function public.sign_in_pos_portable_access(text,text,text) rename to sign_in_pos_portable_access_before_enrollment;
revoke all on function public.sign_in_pos_portable_access_before_enrollment(text,text,text) from public,anon,authenticated;
create function public.sign_in_pos_portable_access(p_access_id text,p_passcode text,p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path=public as $$begin
 raise exception 'Open the updated Portable login to register this device.' using errcode='42501';
end;$$;
grant execute on function public.sign_in_pos_portable_access(text,text,text) to anon,authenticated;

create function public.enroll_pos_portable_device(p_access_id text,p_passcode text,p_device uuid,p_secret text,p_label text,p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; k public.pos_portable_access_keys%rowtype; e public.portable_device_enrollments%rowtype; bearer text; nonce uuid;
begin
 if p_device is null or length(coalesce(p_secret,''))<>64 or length(btrim(coalesce(p_label,''))) not between 1 and 64 then
   raise exception 'Enter a device name (1–64 characters).'; end if;
 result:=sign_in_pos_portable_access_before_enrollment(p_access_id,p_passcode,p_user_agent);
 if result is null then return null;end if;
 select * into k from pos_portable_access_keys where id=(result->>'key_id')::uuid for update;
 select * into e from portable_device_enrollments where key_id=k.id for update;
 if e.key_id is not null and e.revoked_at is null and (e.device_id<>p_device or e.secret_hash<>encode(extensions.digest(p_secret,'sha256'),'hex')) then
   return jsonb_build_object('error','This POS ID is registered to '||e.label||'. Ask the owner to release it before registering another device.');
 end if;
 -- Same browser may sign in again after Lock. Other environments cannot take over.
 nonce:=case when e.key_id is not null and e.revoked_at is null then e.generation else gen_random_uuid() end;
 bearer:=encode(extensions.hmac(p_device::text||':'||p_secret||':'||nonce::text,k.passcode_digest,'sha256'),'hex');
 insert into portable_device_enrollments(key_id,device_id,secret_hash,signature_hash,label,passcode_digest,generation)
 values(k.id,p_device,encode(extensions.digest(p_secret,'sha256'),'hex'),encode(extensions.digest(bearer,'sha256'),'hex'),btrim(p_label),k.passcode_digest,nonce)
 on conflict(key_id) do update set device_id=excluded.device_id,secret_hash=excluded.secret_hash,signature_hash=excluded.signature_hash,
 label=excluded.label,passcode_digest=excluded.passcode_digest,generation=excluded.generation,revoked_at=null,last_seen_at=now();
 return result||jsonb_build_object('signature',bearer,'device_label',btrim(p_label),'workstation_id',(select workstation_id from portable_device_counter_choices where key_id=k.id));
end;$$;
revoke all on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) from public;
grant execute on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) to anon,authenticated;

create or replace function public.pos_portable_access_salon_id(p_key_id uuid,p_session_signature text)
returns uuid language sql stable security definer set search_path=public as $$
 select k.salon_id from pos_portable_access_keys k join portable_device_enrollments e on e.key_id=k.id
 where k.id=p_key_id and k.is_active and e.revoked_at is null and e.passcode_digest=k.passcode_digest
 and e.signature_hash=encode(extensions.digest(p_session_signature,'sha256'),'hex') limit 1
$$;

create or replace function public.pos_portable_access_has_capability(p_key_id uuid,p_session_signature text,p_capability text)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from pos_portable_access_keys k where k.id=p_key_id and p_capability=any(k.capabilities)
 and pos_portable_access_salon_id(p_key_id,p_session_signature)=k.salon_id)
$$;

create function public.manage_portable_device(p_action text,p_key uuid,p_label text default null,p_connection uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare salon uuid; result jsonb;begin
 select salon_id into salon from pos_portable_access_keys where id=p_key;
 if salon is null or not user_has_salon_permission(salon,array['salon_settings.manage']) then raise exception 'Owner device management permission required' using errcode='42501';end if;
 perform 1 from pos_portable_access_keys where id=p_key for update;
 if p_action='release' then
   if p_connection is not null then
     if not exists(select 1 from portable_workstations where id=p_connection and key_id=p_key) then raise exception 'Choose a counter belonging to this POS ID';end if;
     insert into portable_device_counter_choices values(p_key,p_connection) on conflict(key_id) do update set workstation_id=excluded.workstation_id;
   elsif (select count(*) from portable_workstations where key_id=p_key)>1 then raise exception 'Choose the existing counter to connect before releasing this POS ID';end if;
   update portable_device_enrollments set revoked_at=now() where key_id=p_key;
   update portable_workstations set writer_hash=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),
     lease_until=null,heartbeat_at=null,code_hash=null,code_expires_at=null,generation=generation+1,event_sequence=0,latest_envelope=null,customer_selection=null,
     topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') where key_id=p_key;
 elsif p_action='rename' then
   if length(btrim(coalesce(p_label,''))) not between 1 and 64 then raise exception 'Enter a device name (1–64 characters).';end if;
   update portable_device_enrollments set label=btrim(p_label) where key_id=p_key;
 elsif p_action='removeCustomer' then
   delete from portable_customer_connections c using portable_workstations w where c.workstation_id=w.id and w.key_id=p_key and c.id=p_connection;
   update portable_workstations w set customer_hash=case when exists(select 1 from portable_customer_connections c where c.workstation_id=w.id and c.credential_hash=w.customer_hash) then customer_hash else null end,
     generation=generation+1,event_sequence=0,latest_envelope=null,customer_selection=null,
     topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') where w.key_id=p_key;
 elsif p_action<>'read' then raise exception 'Unknown device action';end if;
 select jsonb_build_object('device', (select jsonb_build_object('label',e.label,'lastSeenAt',e.last_seen_at,'revoked',e.revoked_at is not null) from portable_device_enrollments e where e.key_id=p_key),
 'counters',coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'label',w.label)) from portable_workstations w where w.key_id=p_key),'[]'::jsonb),
 'customers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'label',c.label,'canInteract',c.credential_hash=w.customer_hash,'lastSeenAt',c.last_seen_at)) from portable_customer_connections c join portable_workstations w on w.id=c.workstation_id where w.key_id=p_key),'[]'::jsonb)) into result;
 return result;
end;$$;
revoke all on function public.manage_portable_device(text,uuid,text,uuid) from public,anon;
grant execute on function public.manage_portable_device(text,uuid,text,uuid) to authenticated;

create table public.portable_customer_connections (
 id uuid primary key default gen_random_uuid(), workstation_id uuid not null references public.portable_workstations(id),
 credential_hash text not null, label text not null check(length(label) between 1 and 64),
 last_seen_at timestamptz not null default now(), unique(workstation_id,credential_hash)
);
alter table public.portable_customer_connections enable row level security;
revoke all on public.portable_customer_connections from public,anon,authenticated;
grant all on public.portable_customer_connections to service_role;
insert into portable_customer_connections(workstation_id,credential_hash,label)
 select id,customer_hash,'Customer screen' from portable_workstations where customer_hash is not null;

alter function public.portable_workstation_command(text,jsonb,jsonb) rename to portable_workstation_command_before_devices;
revoke all on function public.portable_workstation_command_before_devices(text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.portable_workstation_command(p_action text,p_actor jsonb,p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare w public.portable_workstations%rowtype; c public.portable_customer_connections%rowtype; r jsonb; identifier text; attempts_count int;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' and coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role' is distinct from 'service_role' then raise exception 'Server authority required' using errcode='42501';end if;
 if p_actor->>'role'='pair' then
   if p_action<>'pair' then return jsonb_build_object('error','Invalid enrollment','status',403);end if;
   foreach identifier in array array[p_actor->>'attemptHash',p_actor->>'networkHash'] loop
     if coalesce(identifier,'')!~'^[a-f0-9]{64}$' then raise exception 'Invalid enrollment';end if;
     insert into portable_workstation_pair_limits values(identifier,1,now()) on conflict(identifier_hash) do update set
       attempts=case when portable_workstation_pair_limits.window_started_at<now()-interval '15 minutes' then 1 else portable_workstation_pair_limits.attempts+1 end,
       window_started_at=case when portable_workstation_pair_limits.window_started_at<now()-interval '15 minutes' then now() else portable_workstation_pair_limits.window_started_at end returning attempts into attempts_count;
     if attempts_count>20 then return jsonb_build_object('error','Too many pairing attempts. Try again later.','status',429);end if;
   end loop;
   select * into w from portable_workstations where code_hash=p_input->>'codeHash' and code_expires_at>now()
     and exists(select 1 from pos_portable_access_keys k where k.id=portable_workstations.key_id and k.is_active) for update;
   if w.id is null or coalesce(p_input->>'customerHash','')!~'^[a-f0-9]{64}$' or length(btrim(coalesce(p_input->>'label',''))) not between 1 and 64 then return jsonb_build_object('error','Invalid or expired connection code.','status',400);end if;
   insert into portable_customer_connections(workstation_id,credential_hash,label) values(w.id,p_input->>'customerHash',btrim(p_input->>'label'));
   update portable_workstations set customer_hash=coalesce(customer_hash,p_input->>'customerHash'),code_hash=null,code_expires_at=null where id=w.id returning * into w;
 elsif p_actor->>'role'='customer' then
   select * into w from portable_workstations where id=(p_actor->>'workstationId')::uuid
     and exists(select 1 from pos_portable_access_keys k where k.id=portable_workstations.key_id and k.is_active) for update;
   select * into c from portable_customer_connections where workstation_id=w.id and credential_hash=p_actor->>'credentialHash';
   if c.id is null then return jsonb_build_object('error','Customer screen disconnected. Pair it again.','status',401);end if;
   update portable_customer_connections set last_seen_at=now() where id=c.id;
   if p_action<>'current' then
     if w.customer_hash is distinct from c.credential_hash then return jsonb_build_object('error','This customer screen is view only.','status',403);end if;
     r:=portable_workstation_command_before_devices(p_action,p_actor,p_input);
   end if;
 else
   -- Device enrollment fences every station action, including old saved cookies.
   if not exists(select 1 from portable_device_enrollments e where e.key_id=(p_actor->>'keyId')::uuid and e.device_id=(p_actor->>'deviceId')::uuid and e.revoked_at is null) then return jsonb_build_object('error','This POS device was released. Register it again.','status',401);end if;
   update portable_device_enrollments set last_seen_at=now() where key_id=(p_actor->>'keyId')::uuid;
   if p_action='create' and exists(select 1 from portable_workstations where key_id=(p_actor->>'keyId')::uuid) then return jsonb_build_object('error','This POS ID already has a counter. Select it here.','status',409);end if;
   if p_action='select' then
     if exists(select 1 from portable_device_counter_choices where key_id=(p_actor->>'keyId')::uuid and workstation_id<>(p_input->>'workstationId')::uuid)
       or ((select count(*) from portable_workstations where key_id=(p_actor->>'keyId')::uuid)>1 and not exists(select 1 from portable_device_counter_choices where key_id=(p_actor->>'keyId')::uuid))
     then return jsonb_build_object('error','Ask the owner to choose the counter for this POS ID.','status',409);end if;
     -- Only Owner release + a new enrollment permits moving the counter.
     select * into w from portable_workstations where id=(p_input->>'workstationId')::uuid and key_id=(p_actor->>'keyId')::uuid for update;
     if w.id is not null then
       update portable_workstations set writer_hash=p_actor->>'credentialHash',writer_device=(p_actor->>'deviceId')::uuid where id=w.id;
     end if;
   end if;
   if p_action in ('code','removeCustomer','controlCustomer') then
     r:=portable_workstation_command_before_devices('current',p_actor,'{}');
     if r ? 'error' then return r;end if;
     select * into w from portable_workstations where id=(r->>'id')::uuid for update;
     if p_action='code' then
       update portable_workstations set code_hash=p_input->>'codeHash',code_expires_at=now()+interval '5 minutes' where id=w.id returning * into w;
     else
       select * into c from portable_customer_connections where id=(p_input->>'connectionId')::uuid and workstation_id=w.id;
       if c.id is null then return jsonb_build_object('error','Customer screen not found.','status',404);end if;
       if p_action='removeCustomer' then
         delete from portable_customer_connections where id=c.id;
         update portable_workstations set customer_hash=case when customer_hash=c.credential_hash then null else customer_hash end where id=w.id returning * into w;
       else update portable_workstations set customer_hash=c.credential_hash,customer_selection=null where id=w.id returning * into w;end if;
       -- Rotate channel so removed screens cannot keep receiving private bills.
       update portable_workstations set generation=generation+1,event_sequence=0,latest_envelope=null,
         topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') where id=w.id returning * into w;
     end if;
   else r:=portable_workstation_command_before_devices(p_action,p_actor,p_input);end if;
 end if;
 if r is not null then
   if r ? 'error' or jsonb_typeof(r)<>'object' then return r;end if;
   select * into w from portable_workstations where id=(r->>'id')::uuid;
 end if;
 return to_jsonb(w)||jsonb_build_object('can_interact',coalesce(p_actor->>'role'<>'customer' or w.customer_hash=p_actor->>'credentialHash',false),
   'connections',case when p_actor->>'role'='staff' then coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'label',x.label,'canInteract',x.credential_hash=w.customer_hash,'lastSeenAt',x.last_seen_at)) from portable_customer_connections x where x.workstation_id=w.id),'[]'::jsonb) else '[]'::jsonb end);
end;$$;
revoke all on function public.portable_workstation_command(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.portable_workstation_command(text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
