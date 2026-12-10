begin;

-- Preserve the already-reviewed resolver, including its authority, finance and
-- booking calendar logic. The forwarding body is not copied or reconstructed.
create schema if not exists reylumi_notification_private;
revoke all on schema reylumi_notification_private from public,anon,authenticated,service_role;
do $preserve$
begin
 if to_regprocedure('reylumi_notification_private.open_target_before_exact_destinations(uuid)') is null then
  if to_regprocedure('public.notification_open_target(uuid)') is null then raise exception 'Notification resolver baseline is missing';end if;
  alter function public.notification_open_target(uuid) set schema reylumi_notification_private;
  alter function reylumi_notification_private.notification_open_target(uuid) rename to open_target_before_exact_destinations;
  comment on function reylumi_notification_private.open_target_before_exact_destinations(uuid) is 'notification-exact-destinations-v1-preserved';
 elsif obj_description('reylumi_notification_private.open_target_before_exact_destinations(uuid)'::regprocedure,'pg_proc') is distinct from 'notification-exact-destinations-v1-preserved'
  or obj_description(to_regprocedure('public.notification_open_target(uuid)'),'pg_proc') is distinct from 'notification-exact-destinations-v1-entry' then
  raise exception 'Unexpected preserved notification resolver; review required';
 end if;
end;$preserve$;
revoke all on function reylumi_notification_private.open_target_before_exact_destinations(uuid) from public,anon,authenticated,service_role;

create or replace function public.notification_open_target(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
 actor uuid:=public.current_public_user_id();
 result jsonb;
 follow_source text[];
 follower_profile uuid;
begin
 result:=reylumi_notification_private.open_target_before_exact_destinations(p_id);
 if result is null or actor is null or result->>'recipient_user_id' is distinct from actor::text then return null;end if;
 if result->>'notification_type' is distinct from 'profile_followed' then return result;end if;

 -- A follow event points at a follow-row, not a profile inferred from its
 -- historical title/href. A private/missing actor is not a shortcut to Self.
 follow_source:=regexp_match(result->>'event_key','^profile-followed:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$','i');
 if follow_source is not null then
  select follower.id into follower_profile
  from public.beauty_profile_follows f
  join public.beauty_profiles recipient on recipient.id=f.profile_id and recipient.user_id=actor and recipient.visibility='public'
  join public.users initiator on initiator.id=f.user_id and initiator.status='active'
  join public.beauty_profiles follower on follower.user_id=f.user_id and follower.visibility='public'
  where f.id=follow_source[1]::uuid and f.user_id<>actor
   and not public.social_users_blocked(actor,f.user_id);
 end if;
 return result||jsonb_build_object(
  'href',case when follower_profile is null then '/notifications' else '/explore/beauty/'||follower_profile::text end,
  'body',case when follower_profile is not null then 'View their public profile.' else null end);
end;$$;
comment on function public.notification_open_target(uuid) is 'notification-exact-destinations-v1-entry';
revoke all on function public.notification_open_target(uuid) from public,anon,service_role;
grant execute on function public.notification_open_target(uuid) to authenticated;
do $owner$
declare baseline_owner name;
begin
 select pg_get_userbyid(proowner) into baseline_owner from pg_proc where oid='reylumi_notification_private.open_target_before_exact_destinations(uuid)'::regprocedure;
 execute format('alter schema reylumi_notification_private owner to %I',baseline_owner);
 execute format('alter function public.notification_open_target(uuid) owner to %I',baseline_owner);
end;$owner$;

notify pgrst,'reload schema';
commit;
