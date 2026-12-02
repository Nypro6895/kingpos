-- PIN escalation and explicit legacy binding reset. No financial rows are deleted.
begin;
create table public.portable_pair_security (
 key_id uuid primary key references public.pos_portable_access_keys(id) on delete cascade,
 failed_attempts integer not null default 0 check(failed_attempts between 0 and 5),
 lock_rounds integer not null default 0 check(lock_rounds between 0 and 2),
 locked_until timestamptz, permanently_locked_at timestamptz, last_failure_at timestamptz
);
alter table public.portable_pair_security enable row level security;
revoke all on public.portable_pair_security from public,anon,authenticated;
grant all on public.portable_pair_security to service_role;

create function public.notify_portable_pair_lock(p_key uuid,p_round integer) returns void
language plpgsql security definer set search_path=public as $$begin
 insert into app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 select l.account_id,k.salon_id,m.user_id,'owner_manager',
  case when p_round=1 then 'security_portable_pair_temporary_lock' else 'security_portable_pair_permanent_lock' end,
  case when p_round=1 then 'POS pair locked for 15 minutes' else 'POS pair permanently locked' end,
  'ID '||k.access_id||case when p_round=1 then ': five incorrect passcodes. New sign-ins are locked for 15 minutes. A second five-failure round permanently locks this ID.' else ': a second five-failure round. Both devices were signed out. Delete this ID and create a new one.' end,
  '/pos/settings#portable-access','security_portable_pair_lock:'||k.id::text||':'||p_round::text||':'||m.user_id::text
 from pos_portable_access_keys k join locations l on l.id=k.salon_id
 join account_memberships m on m.account_id=l.account_id and m.status='active'
 join roles r on r.id=m.role_id and r.code='OWNER'
 where k.id=p_key
 on conflict (recipient_user_id,event_key) where event_key is not null do nothing;
end;$$;
revoke all on function public.notify_portable_pair_lock(uuid,integer) from public,anon,authenticated,service_role;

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
 select * into k from pos_portable_access_keys where lower(btrim(access_id))=q for update;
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
revoke all on function public.check_portable_pair_credentials(text,text,text,boolean) from public,anon,authenticated,service_role;

create or replace function public.guard_portable_pair_key() returns trigger language plpgsql security definer set search_path=public as $$begin
  if TG_OP='UPDATE' and new.pair_deleted_at is null and exists(select 1 from portable_pair_security where key_id=old.id and permanently_locked_at is not null)
   and (new.is_active or new.passcode_digest is distinct from old.passcode_digest or new.passcode_salt is distinct from old.passcode_salt) then
   raise exception 'This ID is permanently locked. Delete it and create a new ID.' using errcode='42501';end if;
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

create or replace function public.manage_portable_pair(p_action text,p_salon uuid,p_key uuid default null,p_access_id text default null,p_passcode text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; salt text; access_query text; chosen uuid;begin
  if p_salon is null or not user_has_salon_permission(p_salon,array['salon_settings.manage']) then
    raise exception 'Owner pair management permission required.' using errcode='42501';end if;
  if p_action='list' then return portable_pair_summary(p_salon);end if;
  if p_action not in ('create','passcode','reset','delete') then return jsonb_build_object('error','Unknown pair action.','status',400);end if;
  if p_action in ('create','passcode','reset') and coalesce(p_passcode,'')!~'^[0-9]{4}$' then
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
    if p_action in ('passcode','reset') then
      if exists(select 1 from portable_pair_security where key_id=k.id and permanently_locked_at is not null) then
        return jsonb_build_object('error','This ID is permanently locked. Delete it and create a new ID.','status',423);end if;
      if p_action='reset' then
        if k.pair_mode then return jsonb_build_object('error','This ID already uses the new pair model.','status',409);end if;
        perform 1 from portable_device_enrollments where key_id=k.id for update;
        perform 1 from portable_workstations where key_id=k.id order by id for update;
        select w.id into chosen from portable_device_counter_choices c join portable_workstations w on w.id=c.workstation_id and w.key_id=k.id where c.key_id=k.id;
        if chosen is null then select id into chosen from portable_workstations where key_id=k.id order by created_at,id limit 1;end if;
        if chosen is not null then insert into portable_device_counter_choices(key_id,workstation_id) values(k.id,chosen) on conflict(key_id) do update set workstation_id=excluded.workstation_id;end if;
      end if;
      if p_action<>'reset' and (select count(*) from portable_workstations where key_id=k.id)>1 and not exists(select 1 from portable_device_counter_choices where key_id=k.id) then
        return jsonb_build_object('error','This legacy ID has several counters. Use Reset old ID to disconnect its old counters and keep ticket history.','status',409);end if;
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

create or replace function public.portable_pair_summary(p_salon uuid) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('pairs',coalesce(jsonb_agg(jsonb_build_object(
    'id',k.id,'accessId',k.access_id,'pairMode',k.pair_mode,'isActive',k.is_active,
    'legacyCounterCount',(select count(*) from portable_workstations where key_id=k.id),
    'lockRounds',coalesce((select lock_rounds from portable_pair_security where key_id=k.id),0),
    'failedAttempts',coalesce((select failed_attempts from portable_pair_security where key_id=k.id),0),
    'lockedUntil',(select case when locked_until>now() then locked_until else null end from portable_pair_security where key_id=k.id),
    'permanentlyLocked',exists(select 1 from portable_pair_security where key_id=k.id and permanently_locked_at is not null),
    'pos',(select jsonb_build_object('label',e.label,'lastSeenAt',e.last_seen_at) from portable_device_enrollments e
      where e.key_id=k.id and e.revoked_at is null and e.passcode_digest=k.passcode_digest and k.is_active),
    'customer',(select jsonb_build_object('label',c.label,'lastSeenAt',c.last_seen_at) from portable_customer_connections c
      join portable_workstations w on w.id=c.workstation_id where w.key_id=k.id order by c.id limit 1),
    'legacyCustomerCount',(select count(*) from portable_customer_connections c join portable_workstations w on w.id=c.workstation_id where w.key_id=k.id)
  ) order by lower(k.access_id)),'[]'::jsonb)) from pos_portable_access_keys k where k.salon_id=p_salon and k.pair_deleted_at is null
$$;
notify pgrst,'reload schema';
commit;
