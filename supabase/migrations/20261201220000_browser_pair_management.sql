-- Browser management is explicit. Historical keys stay protected until classified by Owner.
begin;
create table public.portable_pair_management_scopes(
 key_id uuid primary key references public.pos_portable_access_keys(id) on delete cascade,
 management_scope text not null check(management_scope in ('browser','windows')),
 classified_by uuid, classified_at timestamptz not null default now()
);
alter table public.portable_pair_management_scopes enable row level security;
revoke all on public.portable_pair_management_scopes from public,anon,authenticated;
grant all on public.portable_pair_management_scopes to service_role;
create table public.portable_browser_bulk_receipts(
 request_id uuid primary key, salon_id uuid not null references public.locations(id),owner_id uuid not null,
 action text not null check(action in ('signoutAll','deleteAll')),affected_count integer not null,protected_count integer not null,
 created_at timestamptz not null default now()
);
alter table public.portable_browser_bulk_receipts enable row level security;
revoke all on public.portable_browser_bulk_receipts from public,anon,authenticated;
grant all on public.portable_browser_bulk_receipts to service_role;

alter function public.portable_pair_summary(uuid) rename to portable_pair_summary_before_browser;
revoke all on function public.portable_pair_summary_before_browser(uuid) from public,anon,authenticated,service_role;
create function public.portable_pair_summary(p_salon uuid) returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('pairs',coalesce(jsonb_agg(p.value||jsonb_build_object('managementScope',coalesce(s.management_scope,'legacy')) order by lower(p.value->>'accessId')),'[]'::jsonb))
 from jsonb_array_elements(portable_pair_summary_before_browser(p_salon)->'pairs') p(value)
 left join portable_pair_management_scopes s on s.key_id=(p.value->>'id')::uuid
$$;
revoke all on function public.portable_pair_summary(uuid) from public,anon,authenticated,service_role;

alter function public.manage_portable_pair(text,uuid,uuid,text,text) rename to manage_portable_pair_before_browser;
revoke all on function public.manage_portable_pair_before_browser(text,uuid,uuid,text,text) from public,anon,authenticated,service_role;
create function public.manage_portable_pair(p_action text,p_salon uuid,p_key uuid default null,p_access_id text default null,p_passcode text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare k pos_portable_access_keys%rowtype; channel text; result jsonb;begin
 if p_salon is null or not user_has_salon_permission(p_salon,array['salon_settings.manage']) then raise exception 'Owner pair management permission required.' using errcode='42501';end if;
 if p_action='list' then return portable_pair_summary(p_salon);end if;
 if p_action is null or p_action not in ('create','createWindows','passcode','reset','delete','release','protectWindows','convertBrowser') then return jsonb_build_object('error','Unknown pair action.','status',400);end if;
 perform pg_advisory_xact_lock(hashtextextended('portable-browser-management:'||p_salon::text,0));
 if p_action in ('create','createWindows') then
  result:=manage_portable_pair_before_browser('create',p_salon,p_key,p_access_id,p_passcode);
  if result ? 'error' then return result;end if;
  insert into portable_pair_management_scopes(key_id,management_scope,classified_by)
   select id,case when p_action='createWindows' then 'windows' else 'browser' end,public.current_public_user_id() from pos_portable_access_keys where salon_id=p_salon and lower(btrim(access_id))=lower(btrim(p_access_id));
  return portable_pair_summary(p_salon);
 end if;
 select * into k from pos_portable_access_keys where id=p_key and salon_id=p_salon and pair_deleted_at is null for update;
 if k.id is null then return jsonb_build_object('error','Pair ID not found.','status',404);end if;
 select management_scope into channel from portable_pair_management_scopes where key_id=k.id;
 if p_action='protectWindows' then
  if channel='browser' then return jsonb_build_object('error','A browser ID cannot be reclassified as Windows. Create a separate Windows ID.','status',409);end if;
  insert into portable_pair_management_scopes(key_id,management_scope,classified_by) values(k.id,'windows',public.current_public_user_id()) on conflict(key_id) do nothing;
  return portable_pair_summary(p_salon);
 end if;
 if p_action='convertBrowser' then
  if channel='windows' then return jsonb_build_object('error','This Windows ID is protected. Use a separate browser ID.','status',423);end if;
  if channel='browser' then return jsonb_build_object('error','This ID is already managed as a browser pair.','status',409);end if;
  if exists(select 1 from portable_pair_security where key_id=k.id and permanently_locked_at is not null) then
   -- Classification does not change credentials or reactivate a permanently locked ID.
   insert into portable_pair_management_scopes(key_id,management_scope,classified_by) values(k.id,'browser',public.current_public_user_id());
   return portable_pair_summary(p_salon)||jsonb_build_object('classificationOnly',true);
  end if;
  if coalesce(p_passcode,'')!~'^[0-9]{4}$' then return jsonb_build_object('error','Passcode must be exactly four digits.','status',400);end if;
  result:=manage_portable_pair_before_browser(case when k.pair_mode then 'passcode' else 'reset' end,p_salon,p_key,null,p_passcode);
  if result ? 'error' then return result;end if;
  insert into portable_pair_management_scopes(key_id,management_scope,classified_by) values(k.id,'browser',public.current_public_user_id());
  return portable_pair_summary(p_salon);
 end if;
 if channel is distinct from 'browser' then return jsonb_build_object('error',case when channel='windows' then 'This Windows ID is protected from browser management.' else 'This older ID is protected. Confirm it belongs only to browsers before converting it, or protect it as Windows.' end,'status',409);end if;
 if p_action='release' then
  perform revoke_portable_pair_authority(k.id);
  return portable_pair_summary(p_salon);
 end if;
 return manage_portable_pair_before_browser(p_action,p_salon,p_key,p_access_id,p_passcode);
end;$$;
revoke all on function public.manage_portable_pair(text,uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.manage_portable_pair(text,uuid,uuid,text,text) to authenticated;

create function public.manage_browser_portable_pairs(p_action text,p_salon uuid,p_request uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare receipt portable_browser_bulk_receipts%rowtype; key_id uuid; affected integer:=0;protected integer;result jsonb;begin
 if p_salon is null or not user_has_salon_permission(p_salon,array['salon_settings.manage']) or public.current_public_user_id() is null then raise exception 'Owner browser management permission required.' using errcode='42501';end if;
 if p_action not in ('signoutAll','deleteAll') or p_action is null or p_request is null then return jsonb_build_object('error','Choose a browser action and request ID.','status',400);end if;
 -- Request lock precedes salon then sorted key locks on every bulk request.
 perform pg_advisory_xact_lock(hashtextextended('portable-browser-request:'||p_request::text,0));
 select * into receipt from portable_browser_bulk_receipts where request_id=p_request;
 if receipt.request_id is not null then
  if receipt.salon_id<>p_salon or receipt.owner_id<>public.current_public_user_id() or receipt.action<>p_action then return jsonb_build_object('error','This request belongs to another management action.','status',409);end if;
  return portable_pair_summary(p_salon)||jsonb_build_object('affectedCount',receipt.affected_count,'protectedCount',receipt.protected_count,'replayed',true);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('portable-browser-management:'||p_salon::text,0));
 select count(*) into protected from pos_portable_access_keys k left join portable_pair_management_scopes s on s.key_id=k.id where k.salon_id=p_salon and k.pair_deleted_at is null and s.management_scope is distinct from 'browser';
 for key_id in select k.id from pos_portable_access_keys k join portable_pair_management_scopes s on s.key_id=k.id where k.salon_id=p_salon and k.pair_deleted_at is null and s.management_scope='browser' order by k.id for update of k loop
  if p_action='signoutAll' then perform revoke_portable_pair_authority(key_id);
  else
   result:=manage_portable_pair_before_browser('delete',p_salon,key_id,null,null);
   if result ? 'error' then raise exception 'Browser pair deletion failed; nothing was changed.';end if;
  end if;
  affected:=affected+1;
 end loop;
 insert into portable_browser_bulk_receipts(request_id,salon_id,owner_id,action,affected_count,protected_count) values(p_request,p_salon,public.current_public_user_id(),p_action,affected,protected);
 return portable_pair_summary(p_salon)||jsonb_build_object('affectedCount',affected,'protectedCount',protected,'replayed',false);
end;$$;
revoke all on function public.manage_browser_portable_pairs(text,uuid,uuid) from public,anon,service_role;
grant execute on function public.manage_browser_portable_pairs(text,uuid,uuid) to authenticated;
-- This is a route hint only. UA never grants Windows exemption or changes scope.
alter function public.enroll_pos_portable_device(text,text,uuid,text,text,text) rename to enroll_pos_portable_device_before_browser;
revoke all on function public.enroll_pos_portable_device_before_browser(text,text,uuid,text,text,text) from public,anon,authenticated,service_role;
create function public.enroll_pos_portable_device(p_access_id text,p_passcode text,p_device uuid,p_secret text,p_label text,p_user_agent text default null)
returns jsonb language plpgsql security definer set search_path=public as $$begin
 if coalesce(p_user_agent,'')~*'Electron/[0-9]' and exists(select 1 from pos_portable_access_keys k join portable_pair_management_scopes s on s.key_id=k.id where lower(btrim(k.access_id))=lower(btrim(p_access_id)) and s.management_scope='browser') then
  return jsonb_build_object('error','This ID is for browsers. Use the Windows POS ID.','status',409);end if;
 if coalesce(p_user_agent,'')!~*'Electron/[0-9]' and exists(select 1 from pos_portable_access_keys k join portable_pair_management_scopes s on s.key_id=k.id where lower(btrim(k.access_id))=lower(btrim(p_access_id)) and s.management_scope='windows') then
  return jsonb_build_object('error','This ID is protected for the Windows app. Use a browser pair ID.','status',409);end if;
 return enroll_pos_portable_device_before_browser(p_access_id,p_passcode,p_device,p_secret,p_label,p_user_agent);
end;$$;
revoke all on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) from public;
grant execute on function public.enroll_pos_portable_device(text,text,uuid,text,text,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
