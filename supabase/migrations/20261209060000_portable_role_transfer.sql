-- Explicit PIN-confirmed role transfer. No clock-based session expiration.
-- Owner authority, financial payloads and durable operation identities stay intact.
begin;

create table public.portable_role_action_receipts(
 request_id uuid primary key,
 key_id uuid not null references public.pos_portable_access_keys(id) on delete cascade,
 role text not null check(role in ('staff','customer')),
 action text not null check(action in ('admit','exit')),
 proof_hash text not null,
 request_salt text not null,
 input_hmac text not null,
 passcode_digest text,
 enrollment_generation uuid,
 workstation_id uuid references public.portable_workstations(id) on delete set null,
 workstation_generation bigint,
 connection_id uuid references public.portable_customer_connections(id) on delete set null,
 confirmed_target jsonb not null default '{}'::jsonb,
 handoff_hash text unique,
 handoff_expires_at timestamptz,
 handoff_document uuid,
 handoff_bound_at timestamptz,
 created_at timestamptz not null default now()
);
alter table public.portable_role_action_receipts enable row level security;
revoke all on public.portable_role_action_receipts from public,anon,authenticated;
grant all on public.portable_role_action_receipts to service_role;

create function public.portable_role_service_required() returns void
language plpgsql security definer set search_path=public as $$begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role'
  and coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role' is distinct from 'service_role' then
  raise exception 'Server authority required.' using errcode='42501';end if;
end;$$;
revoke all on function public.portable_role_service_required() from public,anon,authenticated,service_role;

-- Lock the stable request before credentials. Strong completed retries use the
-- current PIN/digest and proof; they cannot turn an old request into a new login.
create function public.portable_role_login_identity(p_role text,p_access_id text,p_passcode text,p_request uuid,p_proof text,p_payload jsonb,p_network text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; r portable_role_action_receipts%rowtype; checked jsonb; pin text;begin
 if p_request is null then return jsonb_build_object('error','Invalid login request.','status',400);end if;
 perform pg_advisory_xact_lock(hashtextextended('portable-role-request:'||p_request::text,0));
 select * into r from portable_role_action_receipts where request_id=p_request;
 if r.request_id is not null then
  if r.role<>p_role or r.action<>'admit' or r.proof_hash<>p_proof
   or r.input_hmac is distinct from encode(extensions.hmac(p_payload::text,r.request_salt,'sha256'),'hex') then
   return jsonb_build_object('error','This request belongs to another login. Start again.','status',409);end if;
  select * into k from pos_portable_access_keys where lower(btrim(access_id))=lower(btrim(coalesce(p_access_id,''))) and pair_deleted_at is null for update;
  pin:=case when k.pair_mode then p_passcode else btrim(p_passcode) end;
  if k.id is distinct from r.key_id or not k.is_active or r.passcode_digest is distinct from k.passcode_digest
   or (k.pair_mode and coalesce(p_passcode,'')!~'^[0-9]{4}$')
   or k.passcode_digest is distinct from encode(extensions.digest(lower(btrim(k.access_id))||':'||pin||':'||k.passcode_salt,'sha256'),'hex') then
   return jsonb_build_object('error','This login request is no longer valid. Sign in again.','status',401);end if;
  -- A successful admission retry only recovers a lost, unconsumed response.
  -- Once its document received it, a later PIN form must use a new request.
  -- Do not reissue a bound/expired nonce and trap that form in consume 409.
  if r.handoff_document is not null or r.handoff_expires_at is null or r.handoff_expires_at<=clock_timestamp() then
   return jsonb_build_object('error','This sign-in has already been used or expired. Enter the PIN again to start a new sign-in.','status',401);end if;
  return jsonb_build_object('key_id',k.id,'replayed',true);
 end if;
 checked:=check_portable_pair_credentials(p_access_id,p_passcode,p_network,p_role='customer');
 if checked ? 'error' then return checked;end if;
 select * into k from pos_portable_access_keys where id=(checked->>'key_id')::uuid and pair_deleted_at is null for update;
 pin:=case when k.pair_mode then p_passcode else btrim(p_passcode) end;
 if k.id is null or not k.is_active or k.passcode_digest is distinct from encode(extensions.digest(lower(btrim(k.access_id))||':'||pin||':'||k.passcode_salt,'sha256'),'hex') then
  return jsonb_build_object('error','ID or passcode is incorrect.','status',401);end if;
 if p_role='customer' and not k.pair_mode then
  return jsonb_build_object('error','Ask the owner to change this ID to a four-digit pair passcode first.','status',409);end if;
 return jsonb_build_object('key_id',k.id,'replayed',false);
end;$$;
revoke all on function public.portable_role_login_identity(text,text,text,uuid,text,jsonb,text) from public,anon,authenticated,service_role;

-- No Customer grants, numeric stream generation or business data are revoked.
create function public.release_portable_staff_role(p_key uuid) returns void
language plpgsql security definer set search_path=public as $$declare d record; origin uuid;begin
 perform 1 from pos_portable_access_keys where id=p_key for update;
 update portable_device_enrollments set revoked_at=now(),generation=gen_random_uuid(),
  signature_hash=encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex') where key_id=p_key;
 perform 1 from portable_workstations where key_id=p_key order by id for update;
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
  lease_until=null,heartbeat_at=null,code_hash=null,code_expires_at=null,code_replace_connection=null,
  event_sequence=0,latest_envelope=null,customer_selection=null,
  topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') where key_id=p_key;
end;$$;
revoke all on function public.release_portable_staff_role(uuid) from public,anon,authenticated,service_role;

-- Caller has locked key -> enrollment -> station -> exact Customer connection.
create function public.release_portable_customer_role(p_workstation uuid,p_connection uuid) returns void
language plpgsql security definer set search_path=public as $$declare old_hash text;begin
 select credential_hash into old_hash from portable_customer_connections where id=p_connection and workstation_id=p_workstation for update;
 if old_hash is null then return;end if;
 delete from portable_customer_connections where id=p_connection and workstation_id=p_workstation;
 -- Credential receipts remain as null-connection replay fences via their FKs.
 update portable_workstations set customer_hash=case when customer_hash=old_hash then null else customer_hash end,
  generation=generation+1,event_sequence=0,latest_envelope=null,customer_selection=null,
  code_hash=null,code_expires_at=null,code_replace_connection=null,
  topic='portable-workstation:'||replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') where id=p_workstation;
end;$$;
revoke all on function public.release_portable_customer_role(uuid,uuid) from public,anon,authenticated,service_role;

create function public.portable_role_ready(p_request uuid,p_data jsonb,p_replayed boolean) returns jsonb
language plpgsql security definer set search_path=public as $$declare r portable_role_action_receipts%rowtype; nonce text;begin
 select * into r from portable_role_action_receipts where request_id=p_request;
 nonce:=encode(extensions.hmac('portable-document-handoff:'||r.request_id::text,r.request_salt,'sha256'),'hex');
 return jsonb_build_object('kind','ready','role',r.role,'data',p_data,'replayed',p_replayed,
  'handoffNonce',nonce,'handoffExpiresAt',r.handoff_expires_at);
end;$$;
revoke all on function public.portable_role_ready(uuid,jsonb,boolean) from public,anon,authenticated,service_role;

create function public.admit_portable_pos_role(p_access_id text,p_passcode text,p_device uuid,p_secret text,p_label text,p_user_agent text,p_request uuid,p_confirm boolean default false,p_expected_generation uuid default null,p_legacy_resume boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; e portable_device_enrollments%rowtype; r portable_role_action_receipts%rowtype;
 checked jsonb; payload jsonb; proof text; result jsonb; salt text; chosen uuid; active_count integer; target jsonb:='{}'; retired jsonb;begin
 perform portable_role_service_required();
 p_confirm:=coalesce(p_confirm,false);
 p_legacy_resume:=coalesce(p_legacy_resume,false);
 if p_legacy_resume and p_confirm then return jsonb_build_object('error','Update Portable to confirm a role transfer.','status',400);end if;
 if p_device is null or coalesce(p_secret,'')!~'^[a-f0-9]{64}$' or length(btrim(coalesce(p_label,''))) not between 1 and 64 then
  return jsonb_build_object('error','Invalid POS login request.','status',400);end if;
 proof:=encode(extensions.digest(p_secret,'sha256'),'hex');
 payload:=jsonb_build_object('role','staff','id',lower(btrim(coalesce(p_access_id,''))),'device',p_device,'proof',proof,'label',btrim(p_label),'agent',p_user_agent,'legacyResume',p_legacy_resume);
 checked:=portable_role_login_identity('staff',p_access_id,p_passcode,p_request,proof,payload,null);
 if checked ? 'error' then return checked;end if;
 select * into k from pos_portable_access_keys where id=(checked->>'key_id')::uuid;
 select * into e from portable_device_enrollments where key_id=k.id for update;
 perform 1 from portable_workstations where key_id=k.id order by id for update;
 select * into r from portable_role_action_receipts where request_id=p_request;
 if r.request_id is not null then
  if e.key_id is null or e.revoked_at is not null or e.generation is distinct from r.enrollment_generation
   or e.device_id<>p_device or e.secret_hash<>proof or e.passcode_digest<>k.passcode_digest then
   return jsonb_build_object('error','This POS login was replaced. Sign in again.','status',401);end if;
  if p_confirm and r.confirmed_target is distinct from jsonb_build_object('generation',p_expected_generation) then
   return jsonb_build_object('error','This confirmation belongs to another POS session.','status',409);end if;
  result:=enroll_pos_portable_device_before_pair_ids(p_access_id,p_passcode,p_device,p_secret,p_label,p_user_agent);
  if result is null or result ? 'error' then return coalesce(result,jsonb_build_object('error','ID or passcode is incorrect.','status',401));end if;
  return portable_role_ready(p_request,result,true);
 end if;
 if p_confirm and (e.key_id is null or e.revoked_at is not null or e.generation is distinct from p_expected_generation) then
  return jsonb_build_object('error','The POS session changed. Sign in again before transferring it.','status',409);end if;
 if e.key_id is not null and e.revoked_at is null and not(p_legacy_resume and e.device_id=p_device and e.secret_hash=proof) then
  if not p_confirm then return jsonb_build_object('kind','transfer_required','role','staff','expectedGeneration',e.generation,'deviceLabel',e.label);end if;
  -- Preserve an explicit primary or a sole counter; never guess between legacy counters.
  select w.id into chosen from portable_device_counter_choices c join portable_workstations w on w.id=c.workstation_id
   and w.key_id=k.id and w.authority_retired_at is null where c.key_id=k.id;
  select count(*) into active_count from portable_workstations where key_id=k.id and authority_retired_at is null;
  if chosen is null and active_count>1 then return jsonb_build_object('error','This old ID has several counters. Ask the owner to review its binding first.','status',409);end if;
  if chosen is null and active_count=1 then select id into chosen from portable_workstations where key_id=k.id and authority_retired_at is null;end if;
  select jsonb_build_object('id',id,'generation',generation,'event_sequence',event_sequence,'topic',topic) into retired from portable_workstations where id=chosen;
  target:=jsonb_build_object('generation',e.generation);
  perform release_portable_staff_role(k.id);
 end if;
 result:=enroll_pos_portable_device_before_pair_ids(p_access_id,p_passcode,p_device,p_secret,p_label,p_user_agent);
 if result is null or result ? 'error' then
  result:=coalesce(result,jsonb_build_object('error','ID or passcode is incorrect.','status',401));
  raise exception 'Admission failed atomically.' using errcode='PPT01';end if;
 salt:=encode(extensions.gen_random_bytes(32),'hex');
 insert into portable_role_action_receipts(request_id,key_id,role,action,proof_hash,request_salt,input_hmac,passcode_digest,enrollment_generation,confirmed_target,handoff_hash,handoff_expires_at)
 values(p_request,k.id,'staff','admit',proof,salt,encode(extensions.hmac(payload::text,salt,'sha256'),'hex'),k.passcode_digest,
  (result->>'enrollment_generation')::uuid,target,
  encode(extensions.digest(encode(extensions.hmac('portable-document-handoff:'||p_request::text,salt,'sha256'),'hex'),'sha256'),'hex'),now()+interval '120 seconds');
 return portable_role_ready(p_request,result,false)||case when retired is null then '{}'::jsonb else jsonb_build_object('retiredStation',retired) end;
exception when sqlstate 'PPT01' then return result;
end;$$;
revoke all on function public.admit_portable_pos_role(text,text,uuid,text,text,text,uuid,boolean,uuid,boolean) from public,anon,authenticated;
grant execute on function public.admit_portable_pos_role(text,text,uuid,text,text,text,uuid,boolean,uuid,boolean) to service_role;

create function public.admit_portable_customer_role(p_access_id text,p_passcode text,p_request uuid,p_secret text,p_network text default null,p_confirm boolean default false,p_expected_connection uuid default null,p_expected_workstation uuid default null,p_expected_generation bigint default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; w portable_workstations%rowtype; c portable_customer_connections%rowtype; r portable_role_action_receipts%rowtype;
 checked jsonb; payload jsonb; proof text; result jsonb; salt text; chosen uuid; target jsonb:='{}'; retired jsonb;begin
 perform portable_role_service_required();
 p_confirm:=coalesce(p_confirm,false);
 if coalesce(p_secret,'')!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid Customer login request.','status',400);end if;
 if p_request is null then return jsonb_build_object('error','Invalid login request.','status',400);end if;
 -- The old credential RPC takes this request lock before its key lock too.
 -- Keep that order when a cached/older client retries the same request.
 perform pg_advisory_xact_lock(hashtextextended('portable-pair-request:'||p_request::text,0));
 proof:=encode(extensions.digest(p_secret,'sha256'),'hex');
 payload:=jsonb_build_object('role','customer','id',lower(btrim(coalesce(p_access_id,''))),'proof',proof);
 checked:=portable_role_login_identity('customer',p_access_id,p_passcode,p_request,proof,payload,p_network);
 if checked ? 'error' then return checked;end if;
 select * into k from pos_portable_access_keys where id=(checked->>'key_id')::uuid;
 perform 1 from portable_device_enrollments where key_id=k.id for update;
 select * into r from portable_role_action_receipts where request_id=p_request;
 if r.request_id is null and not exists(select 1 from portable_device_enrollments where key_id=k.id and revoked_at is null and passcode_digest=k.passcode_digest) then
  return jsonb_build_object('error','Sign in on the POS first, then connect the Customer screen.','status',409);end if;
 perform 1 from portable_workstations where key_id=k.id order by id for update;
 if r.request_id is not null then chosen:=r.workstation_id;
 else select c0.workstation_id into chosen from portable_device_counter_choices c0 join portable_workstations s on s.id=c0.workstation_id and s.key_id=k.id and s.authority_retired_at is null where c0.key_id=k.id;end if;
 if chosen is null and (select count(*) from portable_workstations where key_id=k.id and authority_retired_at is null)=1 then
  select id into chosen from portable_workstations where key_id=k.id and authority_retired_at is null;end if;
 select * into w from portable_workstations where id=chosen and key_id=k.id and authority_retired_at is null;
 if w.id is null then return jsonb_build_object('error','Open this ID on its POS before connecting the Customer screen.','status',409);end if;
 perform 1 from portable_customer_connections x join portable_workstations s on s.id=x.workstation_id where s.key_id=k.id order by x.id for update of x;
 if r.request_id is not null then
  select * into c from portable_customer_connections where id=r.connection_id and workstation_id=w.id and credential_hash=proof;
  if c.id is null or w.generation is distinct from r.workstation_generation or w.customer_hash is distinct from proof then
   return jsonb_build_object('error','This Customer login was replaced. Sign in again.','status',401);end if;
  if p_confirm and r.confirmed_target is distinct from jsonb_build_object('connection',p_expected_connection,'workstation',p_expected_workstation,'generation',p_expected_generation) then
   return jsonb_build_object('error','This confirmation belongs to another Customer session.','status',409);end if;
  -- A completed Customer admission keeps its own authority if staff later exits.
  -- Return the current descriptor without re-enrolling or touching the writer.
  result:=to_jsonb(w)||jsonb_build_object('connection_id',c.id,'can_interact',true,'connections','[]'::jsonb);
  return portable_role_ready(p_request,result,true);
 end if;
 -- A legacy completed request is already a replay fence and cannot transfer.
 if not exists(select 1 from portable_pair_credential_receipts where request_id=p_request) then
  select x.* into c from portable_customer_connections x join portable_workstations s on s.id=x.workstation_id where s.key_id=k.id order by x.id limit 1;
  if p_confirm and (c.id is null or c.id is distinct from p_expected_connection or c.workstation_id is distinct from p_expected_workstation or w.generation is distinct from p_expected_generation) then
   return jsonb_build_object('error','The Customer session changed. Sign in again before transferring it.','status',409);end if;
  if c.id is not null then
   if not p_confirm then return jsonb_build_object('kind','transfer_required','role','customer','expectedConnection',c.id,'expectedWorkstation',c.workstation_id,'expectedGeneration',w.generation,'deviceLabel',c.label);end if;
   target:=jsonb_build_object('connection',c.id,'workstation',c.workstation_id,'generation',w.generation);
   select jsonb_build_object('id',id,'generation',generation,'event_sequence',event_sequence,'topic',topic) into retired from portable_workstations where id=c.workstation_id;
   perform release_portable_customer_role(c.workstation_id,c.id);
  end if;
 end if;
 result:=enroll_portable_pair_customer(p_access_id,p_passcode,p_request,p_secret,p_network);
 if result is null or result ? 'error' then
  result:=coalesce(result,jsonb_build_object('error','Customer admission is unavailable.','status',409));
  raise exception 'Admission failed atomically.' using errcode='PPT01';end if;
 salt:=encode(extensions.gen_random_bytes(32),'hex');
 insert into portable_role_action_receipts(request_id,key_id,role,action,proof_hash,request_salt,input_hmac,passcode_digest,workstation_id,workstation_generation,connection_id,confirmed_target,handoff_hash,handoff_expires_at)
 values(p_request,k.id,'customer','admit',proof,salt,encode(extensions.hmac(payload::text,salt,'sha256'),'hex'),k.passcode_digest,
  (result->>'id')::uuid,(result->>'generation')::bigint,(result->>'connection_id')::uuid,target,
  encode(extensions.digest(encode(extensions.hmac('portable-document-handoff:'||p_request::text,salt,'sha256'),'hex'),'sha256'),'hex'),now()+interval '120 seconds');
 return portable_role_ready(p_request,result,false)||case when retired is null then '{}'::jsonb else jsonb_build_object('retiredStation',retired) end;
exception when sqlstate 'PPT01' then return result;
end;$$;
revoke all on function public.admit_portable_customer_role(text,text,uuid,text,text,boolean,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.admit_portable_customer_role(text,text,uuid,text,text,boolean,uuid,uuid,bigint) to service_role;

create function public.exit_portable_pos_role(p_key uuid,p_signature text,p_generation uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r portable_role_action_receipts%rowtype; e portable_device_enrollments%rowtype; k pos_portable_access_keys%rowtype; proof text; payload text; salt text; retired jsonb; chosen uuid;begin
 perform portable_role_service_required();
 if p_request is null or p_key is null or p_generation is null or coalesce(p_signature,'')!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid POS exit request.','status',400);end if;
 proof:=encode(extensions.digest(p_signature,'sha256'),'hex');payload:=jsonb_build_object('role','staff','action','exit','key',p_key,'generation',p_generation,'proof',proof)::text;
 perform pg_advisory_xact_lock(hashtextextended('portable-role-request:'||p_request::text,0));
 select * into r from portable_role_action_receipts where request_id=p_request;
 if r.request_id is not null then
  if r.key_id<>p_key or r.role<>'staff' or r.action<>'exit' or r.proof_hash<>proof or r.input_hmac is distinct from encode(extensions.hmac(payload,r.request_salt,'sha256'),'hex') then
   return jsonb_build_object('error','This request belongs to another role action.','status',409);end if;
  return jsonb_build_object('ok',true,'role','staff','replayed',true);end if;
 select * into k from pos_portable_access_keys where id=p_key for update;
 select * into e from portable_device_enrollments where key_id=p_key for update;
 if k.id is null or not k.is_active or k.pair_deleted_at is not null or e.key_id is null or e.revoked_at is not null
  or e.generation is distinct from p_generation or e.signature_hash is distinct from proof or e.passcode_digest is distinct from k.passcode_digest then
  return jsonb_build_object('error','This POS session changed.','status',401);end if;
 perform 1 from portable_workstations where key_id=k.id order by id for update;
 select w.id into chosen from portable_device_counter_choices c join portable_workstations w on w.id=c.workstation_id and w.key_id=k.id and w.authority_retired_at is null where c.key_id=k.id;
 if chosen is null and (select count(*) from portable_workstations where key_id=k.id and authority_retired_at is null)=1 then
  select id into chosen from portable_workstations where key_id=k.id and authority_retired_at is null;end if;
 select jsonb_build_object('id',id,'generation',generation,'event_sequence',event_sequence,'topic',topic) into retired from portable_workstations where id=chosen;
 perform release_portable_staff_role(k.id);
 salt:=encode(extensions.gen_random_bytes(32),'hex');
 insert into portable_role_action_receipts(request_id,key_id,role,action,proof_hash,request_salt,input_hmac,enrollment_generation)
 values(p_request,p_key,'staff','exit',proof,salt,encode(extensions.hmac(payload,salt,'sha256'),'hex'),p_generation);
 return jsonb_build_object('ok',true,'role','staff','replayed',false)||case when retired is null then '{}'::jsonb else jsonb_build_object('retiredStation',retired) end;
end;$$;
revoke all on function public.exit_portable_pos_role(uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.exit_portable_pos_role(uuid,text,uuid,uuid) to service_role;

create function public.exit_portable_customer_role(p_workstation uuid,p_secret text,p_connection uuid,p_generation bigint,p_request uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r portable_role_action_receipts%rowtype; w portable_workstations%rowtype; c portable_customer_connections%rowtype; k pos_portable_access_keys%rowtype; proof text; payload text; salt text;begin
 perform portable_role_service_required();
 if p_request is null or p_workstation is null or p_generation is null or coalesce(p_secret,'')!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid Customer exit request.','status',400);end if;
 proof:=encode(extensions.digest(p_secret,'sha256'),'hex');payload:=jsonb_build_object('role','customer','action','exit','workstation',p_workstation,'connection',p_connection,'generation',p_generation,'proof',proof)::text;
 perform pg_advisory_xact_lock(hashtextextended('portable-role-request:'||p_request::text,0));
 select * into r from portable_role_action_receipts where request_id=p_request;
 if r.request_id is not null then
  if r.role<>'customer' or r.action<>'exit' or r.proof_hash<>proof or r.input_hmac is distinct from encode(extensions.hmac(payload,r.request_salt,'sha256'),'hex') then
   return jsonb_build_object('error','This request belongs to another role action.','status',409);end if;
  return jsonb_build_object('ok',true,'role','customer','replayed',true);end if;
 select * into k from pos_portable_access_keys where id=(select key_id from portable_workstations where id=p_workstation) for update;
 perform 1 from portable_device_enrollments where key_id=k.id for update;
 select * into w from portable_workstations where id=p_workstation and key_id=k.id for update;
 select * into c from portable_customer_connections where workstation_id=w.id and credential_hash=proof and (p_connection is null or id=p_connection) for update;
 if k.id is null or not k.is_active or k.pair_deleted_at is not null or w.generation is distinct from p_generation
  or c.id is null or c.credential_hash is distinct from proof then return jsonb_build_object('error','This Customer session changed.','status',401);end if;
 -- The caller uses this private snapshot only to notify the old channel.
 -- It is captured under the same locks as the role mutation.
 perform release_portable_customer_role(w.id,c.id);
 salt:=encode(extensions.gen_random_bytes(32),'hex');
 insert into portable_role_action_receipts(request_id,key_id,role,action,proof_hash,request_salt,input_hmac,workstation_id,workstation_generation,confirmed_target)
 values(p_request,k.id,'customer','exit',proof,salt,encode(extensions.hmac(payload,salt,'sha256'),'hex'),w.id,p_generation,jsonb_build_object('connection',c.id));
 return jsonb_build_object('ok',true,'role','customer','replayed',false,'retiredStation',
  jsonb_build_object('id',w.id,'generation',w.generation,'event_sequence',w.event_sequence,'topic',w.topic));
end;$$;
revoke all on function public.exit_portable_customer_role(uuid,text,uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.exit_portable_customer_role(uuid,text,uuid,bigint,uuid) to service_role;

create function public.consume_portable_role_handoff(p_nonce text,p_document uuid,p_role text,p_key uuid,p_signature text default null,p_staff_generation uuid default null,p_workstation uuid default null,p_secret text default null,p_connection uuid default null,p_customer_generation bigint default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r portable_role_action_receipts%rowtype; e portable_device_enrollments%rowtype; w portable_workstations%rowtype; c portable_customer_connections%rowtype; k pos_portable_access_keys%rowtype;begin
 perform portable_role_service_required();
 if coalesce(p_nonce,'')!~'^[a-f0-9]{64}$' or p_document is null or p_role is null or p_role not in ('staff','customer') or p_key is null then return jsonb_build_object('error','Invalid document admission.','status',400);end if;
 select * into r from portable_role_action_receipts where handoff_hash=encode(extensions.digest(p_nonce,'sha256'),'hex');
 if r.request_id is null or r.action<>'admit' or r.role<>p_role or r.key_id<>p_key then return jsonb_build_object('error','Sign in with the ID and passcode in this window.','status',401);end if;
 -- Same request lock ordering as admission/exit, then key and current role rows.
 perform pg_advisory_xact_lock(hashtextextended('portable-role-request:'||r.request_id::text,0));
 select * into k from pos_portable_access_keys where id=p_key for update;
 select * into e from portable_device_enrollments where key_id=p_key for update;
 select * into r from portable_role_action_receipts where request_id=r.request_id for update;
 if k.id is null or not k.is_active or k.pair_deleted_at is not null or r.passcode_digest is distinct from k.passcode_digest then return jsonb_build_object('error','This document admission was revoked.','status',401);end if;
 if p_role='staff' then
  if e.key_id is null or e.revoked_at is not null or e.generation is distinct from p_staff_generation or e.generation is distinct from r.enrollment_generation
   or e.secret_hash is distinct from r.proof_hash or e.signature_hash is distinct from encode(extensions.digest(coalesce(p_signature,''),'sha256'),'hex') then
   return jsonb_build_object('error','This POS session changed.','status',401);end if;
 else
  select * into w from portable_workstations where id=p_workstation and key_id=p_key for update;
  select * into c from portable_customer_connections where id=coalesce(p_connection,r.connection_id) and workstation_id=w.id for update;
  if w.id is null or w.authority_retired_at is not null or w.generation is distinct from p_customer_generation or w.generation is distinct from r.workstation_generation
   or c.id is null or c.id is distinct from r.connection_id or c.credential_hash is distinct from r.proof_hash or w.customer_hash is distinct from c.credential_hash
   or c.credential_hash is distinct from encode(extensions.digest(coalesce(p_secret,''),'sha256'),'hex') then
   return jsonb_build_object('error','This Customer session changed.','status',401);end if;
 end if;
 if r.handoff_document is not null and r.handoff_document<>p_document then return jsonb_build_object('error','This sign-in was opened in another window. Enter the PIN here.','status',409);end if;
 if r.handoff_document is null and r.handoff_expires_at<=clock_timestamp() then return jsonb_build_object('error','This sign-in expired before the window opened. Enter the PIN again.','status',401);end if;
 if r.handoff_document is null then update portable_role_action_receipts set handoff_document=p_document,handoff_bound_at=now() where request_id=r.request_id;end if;
 return jsonb_build_object('ok',true,'role',p_role,'keyId',p_key,'document',p_document,'replayed',r.handoff_document is not null);
end;$$;
revoke all on function public.consume_portable_role_handoff(text,uuid,text,uuid,text,uuid,uuid,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.consume_portable_role_handoff(text,uuid,text,uuid,text,uuid,uuid,text,uuid,bigint) to service_role;

notify pgrst,'reload schema';
commit;
