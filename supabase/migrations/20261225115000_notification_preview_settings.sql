begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Keep privacy choices on the existing account-scoped device preference rows.
-- Do not register the flags in notification_type_catalog. They cannot be
-- written separately via set_notification_type_preference or enabled per salon.
create function public.notification_preview_mode(p_user uuid) returns text
language sql stable set search_path=pg_catalog,public,pg_temp as $$
 select case
  when bool_or(p.notification_type='preview.private') then 'private'
  when bool_or(p.notification_type='preview.detail') then 'detail'
  else 'compact' end
 from public.notification_type_preferences p
 where p.user_id=p_user and p.channel='device' and p.salon_id is null and p.enabled
 and p.notification_type in ('preview.private','preview.detail');
$$;
revoke all on function public.notification_preview_mode(uuid) from public,anon,authenticated,service_role;

-- The same authenticated JSON patch still accepts all existing settings.
-- Lock the account before resolving the effective mode so a concurrent save
-- from another device (including an old client) cannot restore amounts while
-- private. A switch back to compact/detail never opts into amounts by itself.
create or replace function public.set_notification_delivery_settings(p_settings jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare actor uuid:=public.current_public_user_id(); item record; result public.notification_delivery_settings; mode text;
begin
 if actor is null then raise exception 'Please sign in again' using errcode='42501';end if;
 if jsonb_typeof(p_settings) is distinct from 'object' or p_settings='{}'::jsonb then raise exception 'Invalid settings';end if;
 for item in select key,value from jsonb_each(p_settings) loop
  if item.key in('in_app_enabled','device_enabled','quiet_enabled','morning_summary','sensitive_preview') then
   if jsonb_typeof(item.value)<>'boolean' then raise exception 'Invalid switch';end if;
  elsif item.key='preview_mode' then
   if jsonb_typeof(item.value)<>'string' or (item.value#>>'{}') not in ('private','compact','detail') then raise exception 'Invalid preview mode';end if;
  elsif item.key in('quiet_start','quiet_end') then
   if jsonb_typeof(item.value)<>'string' or (item.value#>>'{}')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Invalid time';end if;
  elsif item.key='time_zone' then
   if jsonb_typeof(item.value)<>'string' or not exists(select 1 from pg_timezone_names where name=item.value#>>'{}') then raise exception 'Invalid time zone';end if;
  else raise exception 'Invalid setting';end if;
 end loop;
 insert into public.notification_delivery_settings(user_id) values(actor) on conflict do nothing;
 perform 1 from public.notification_delivery_settings where user_id=actor for update;
 mode:=coalesce(p_settings->>'preview_mode',public.notification_preview_mode(actor));
 if p_settings ? 'preview_mode' then
  insert into public.notification_type_preferences(user_id,notification_type,channel,enabled)
  values(actor,'preview.private','device',mode='private'),(actor,'preview.detail','device',mode='detail')
  on conflict(user_id,notification_type,channel) where salon_id is null
  do update set enabled=excluded.enabled,updated_at=now();
 end if;
 update public.notification_delivery_settings s set
 in_app_enabled=coalesce((p_settings->>'in_app_enabled')::boolean,s.in_app_enabled),
 device_enabled=coalesce((p_settings->>'device_enabled')::boolean,s.device_enabled),
 quiet_enabled=coalesce((p_settings->>'quiet_enabled')::boolean,s.quiet_enabled),
 quiet_start=coalesce((p_settings->>'quiet_start')::time,s.quiet_start),
 quiet_end=coalesce((p_settings->>'quiet_end')::time,s.quiet_end),
 time_zone=coalesce(p_settings->>'time_zone',s.time_zone),
 morning_summary=coalesce((p_settings->>'morning_summary')::boolean,s.morning_summary),
 sensitive_preview=(mode<>'private' and coalesce((p_settings->>'sensitive_preview')::boolean,s.sensitive_preview)),
 updated_at=now() where s.user_id=actor returning * into result;
 if result.quiet_enabled and result.quiet_start=result.quiet_end then raise exception 'Choose different start and end times';end if;
 return (to_jsonb(result)-'user_id')||jsonb_build_object('preview_mode',mode);
end $$;
revoke all on function public.set_notification_delivery_settings(jsonb) from public,anon;
grant execute on function public.set_notification_delivery_settings(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
