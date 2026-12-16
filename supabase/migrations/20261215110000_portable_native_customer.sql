-- A Windows main process may delegate only its currently admitted POS's
-- Customer role. No PIN/draft bearer, Owner authority or new financial API.
begin;
create table public.portable_native_customer_receipts (
 request_id uuid primary key,
 key_id uuid not null references public.pos_portable_access_keys(id) on delete cascade,
 device_id uuid not null,
 customer_hash text not null,
 workstation_id uuid not null references public.portable_workstations(id) on delete cascade,
 connection_id uuid references public.portable_customer_connections(id) on delete set null,
 created_at timestamptz not null default now()
);
alter table public.portable_native_customer_receipts enable row level security;
revoke all on public.portable_native_customer_receipts from public,anon,authenticated;
grant all on public.portable_native_customer_receipts to service_role;

create function public.admit_portable_native_customer(p_key uuid,p_signature text,p_device uuid,p_device_secret text,p_generation uuid,p_workstation uuid,p_request uuid,p_customer_secret text,p_expected_connection uuid default null,p_expected_generation bigint default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; e portable_device_enrollments%rowtype; w portable_workstations%rowtype;
 c portable_customer_connections%rowtype; r portable_native_customer_receipts%rowtype; proof text; retired jsonb;
begin
 perform portable_role_service_required();
 if p_key is null or p_device is null or p_generation is null or p_workstation is null or p_request is null
  or coalesce(p_signature,'')!~'^[a-f0-9]{64}$' or coalesce(p_device_secret,'')!~'^[a-f0-9]{64}$'
  or coalesce(p_customer_secret,'')!~'^[a-f0-9]{64}$' then return jsonb_build_object('error','Invalid native customer request.','status',400);end if;
 perform pg_advisory_xact_lock(hashtextextended('portable-native-customer:'||p_request::text,0));
 select * into k from pos_portable_access_keys where id=p_key for update;
 select * into e from portable_device_enrollments where key_id=p_key for update;
 if k.id is null or not k.is_active or k.pair_deleted_at is not null or e.key_id is null or e.revoked_at is not null
  or e.generation is distinct from p_generation or e.device_id is distinct from p_device or e.passcode_digest is distinct from k.passcode_digest
  or e.signature_hash is distinct from encode(extensions.digest(p_signature,'sha256'),'hex')
  or e.secret_hash is distinct from encode(extensions.digest(p_device_secret,'sha256'),'hex')
  or not ('portable.pos.use'=any(k.capabilities)) then return jsonb_build_object('error','This POS session changed. Sign in again.','status',401);end if;
 perform 1 from portable_workstations where key_id=p_key order by id for update;
 select * into w from portable_workstations where id=p_workstation and key_id=p_key and authority_retired_at is null;
 if w.id is null or w.writer_device is distinct from p_device then return jsonb_build_object('error','Open this ID on its POS first.','status',409);end if;
 proof:=encode(extensions.digest(p_customer_secret,'sha256'),'hex');
 select * into r from portable_native_customer_receipts where request_id=p_request;
 if r.request_id is not null and (r.key_id<>p_key or r.device_id<>p_device or r.customer_hash<>proof or r.workstation_id<>w.id) then
  return jsonb_build_object('error','This request belongs to another customer screen.','status',409);end if;
 perform 1 from portable_customer_connections x join portable_workstations s on s.id=x.workstation_id where s.key_id=p_key order by x.id for update of x;
 select x.* into c from portable_customer_connections x join portable_workstations s on s.id=x.workstation_id where s.key_id=p_key order by x.id limit 1;
 if r.request_id is not null and (r.connection_id is null or c.id is distinct from r.connection_id or c.credential_hash is distinct from proof) then
  return jsonb_build_object('error','This customer enrollment was replaced. Open the screen again.','status',401);end if;
 if c.id is not null and (c.credential_hash<>proof or c.workstation_id<>w.id) then
  if p_expected_connection is null then return jsonb_build_object('kind','transfer_required','connectionId',c.id,'generation',w.generation,'deviceLabel',c.label);end if;
  if c.id is distinct from p_expected_connection or w.generation is distinct from p_expected_generation then
   return jsonb_build_object('error','The customer screen changed. Open it again before transferring.','status',409);end if;
  select jsonb_build_object('id',id,'generation',generation,'event_sequence',event_sequence,'topic',topic) into retired from portable_workstations where id=c.workstation_id;
  perform release_portable_customer_role(c.workstation_id,c.id);
  select * into w from portable_workstations where id=p_workstation;
  c:=null;
 elsif p_expected_connection is not null and r.request_id is null then
  return jsonb_build_object('error','This customer transfer was already completed. Open it again.','status',409);
 end if;
 if c.id is null then insert into portable_customer_connections(workstation_id,credential_hash,label) values(w.id,proof,'Windows customer screen') returning * into c;end if;
 update portable_workstations set customer_hash=proof,code_hash=null,code_expires_at=null,code_replace_connection=null where id=w.id returning * into w;
 insert into portable_native_customer_receipts(request_id,key_id,device_id,customer_hash,workstation_id,connection_id)
  values(p_request,p_key,p_device,proof,w.id,c.id) on conflict(request_id) do nothing;
 return jsonb_build_object('kind','ready','workstationId',w.id,'generation',w.generation,'salonId',w.salon_id,'replayed',r.request_id is not null)
  ||case when retired is null then '{}'::jsonb else jsonb_build_object('retiredStation',retired) end;
end;$$;
revoke all on function public.admit_portable_native_customer(uuid,text,uuid,text,uuid,uuid,uuid,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.admit_portable_native_customer(uuid,text,uuid,text,uuid,uuid,uuid,text,uuid,bigint) to service_role;
notify pgrst,'reload schema';
commit;
