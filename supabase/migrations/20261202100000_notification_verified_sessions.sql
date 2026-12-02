begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
-- Requires verified-account sessions + denial retention and notification500.
-- Worker authorization stays recipient/session-param based; service JWTs are
-- not end-user JWTs. The HTTP route supplies the provider-verified JWT session
-- and canonical verified-login ID, never a caller-selected tracking-cookie ID.
do $preflight$
begin
 if to_regclass('public.notification_devices') is null
  or to_regclass('reylumi_security.denied_legacy_sessions') is null
  or not exists(select 1 from pg_attribute where attrelid='public.account_login_sessions'::regclass and attname='auth_session_id' and not attisdropped) then
  raise exception 'Notification verified-session prerequisites missing';
 end if;
end $preflight$;

create function public.notification_verified_session_active(p_user uuid,p_login_session uuid,p_auth_session uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.account_login_sessions l
  join public.users u on u.id=l.user_id
  join auth.sessions s on s.id=p_auth_session and s.user_id=u.auth_user_id
  where l.id=p_login_session and l.user_id=p_user and l.auth_user_id=u.auth_user_id
   and l.auth_session_id=p_auth_session and l.revoked_at is null and u.status='active'
   and (s.not_after is null or s.not_after>now())
   and not exists(select 1 from reylumi_security.denied_legacy_sessions denied where denied.auth_session_id=p_auth_session)
 );
$$;
revoke all on function public.notification_verified_session_active(uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- Preserve the register routine's validation, token transfer, generation and
-- installation lock. Replace only the exact reviewed admission predicate.
do $bind$
declare definition text; original text; replacement text;
begin
 definition:=pg_get_functiondef('public.notification_register_device(uuid,uuid,uuid,uuid,text,text,text,text)'::regprocedure);
 original:='if actor is null or not exists(select 1 from account_login_sessions l join users u on u.id=l.user_id join auth.sessions s on s.id=p_auth_session and s.user_id=u.auth_user_id where l.id=p_login_session and l.user_id=actor and l.revoked_at is null and (s.not_after is null or s.not_after>now())) then';
 replacement:='if actor is null or not public.notification_verified_session_active(actor,p_login_session,p_auth_session) then';
 if strpos(definition,replacement)=0 then
  if (length(definition)-length(replace(definition,original,'')))/length(original)<>1 then
   raise exception 'Unexpected notification registration admission; review verified-session integration';
  end if;
  execute replace(definition,original,replacement);
 end if;
end $bind$;

create or replace function public.notification_device_session_active(d public.notification_devices) returns boolean
language sql stable security definer set search_path='' as $$
 select d.revoked_at is null and public.notification_verified_session_active(d.recipient_user_id,d.login_session_id,d.auth_session_id);
$$;
revoke all on function public.notification_device_session_active(public.notification_devices) from public,anon,authenticated;
grant execute on function public.notification_device_session_active(public.notification_devices) to service_role;
commit;
