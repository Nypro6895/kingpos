begin;

-- A new request type uses the existing channel settings and check-in opt-outs.
-- It never changes OS permission, existing preferences, visits or payments.
insert into public.notification_type_catalog(notification_type,source_type,device_default)
values('check_in_identity_confirmation','check_in_identity_confirmation',true)
on conflict(notification_type) do nothing;

create function public.notification_check_in_approval_source(n public.app_notifications)
returns uuid language sql immutable set search_path=pg_catalog,public as $$
 select case when n.notification_type='check_in_identity_confirmation' and n.recipient_kind='customer'
   and n.booking_id is null and n.salon_id is not null
   and n.event_key ~ '^check-in-identity:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   and n.href='/notifications/check-in/'||split_part(n.event_key,':',2)
 then split_part(n.event_key,':',2)::uuid else null end
$$;
create function public.notification_check_in_approval_visible(n public.app_notifications)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select n.notification_type<>'check_in_identity_confirmation' or exists(
   select 1 from public.reported_check_in_approvals a
   where a.id=public.notification_check_in_approval_source(n)
     and a.recipient_user_id=n.recipient_user_id and a.salon_id=n.salon_id
 )
$$;
revoke all on function public.notification_check_in_approval_source(public.app_notifications),
 public.notification_check_in_approval_visible(public.app_notifications) from public,anon,authenticated;
grant execute on function public.notification_check_in_approval_source(public.app_notifications),
 public.notification_check_in_approval_visible(public.app_notifications) to service_role;

-- Patch only bounded branches of the installed notification policies, preserving
-- their current authorization, read state, quiet hours and retry calculations.
do $policy$
declare body text; anchor text; extra text;
begin
 body:=pg_get_functiondef('public.notification_category(text)'::regprocedure);
 anchor:='when p_type=''salon_check_in'' then ''check_in''';
 if strpos(body,anchor)=0 then raise exception 'Review check-in notification category preimage'; end if;
 execute replace(body,anchor,'when p_type in (''salon_check_in'',''check_in_identity_confirmation'') then ''check_in''');

 body:=pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure);
 anchor:='not public.forum_notification_blocked(n)';
 if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then raise exception 'Review check-in notification recipient preimage'; end if;
 execute replace(body,anchor,anchor||' and public.notification_check_in_approval_visible(n)');

 body:=pg_get_functiondef('public.notification_delivery_relevant(public.app_notifications)'::regprocedure);
 anchor:=' if n.read_at is not null';
 if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then raise exception 'Review check-in notification relevance preimage'; end if;
 extra:=' if n.notification_type=''check_in_identity_confirmation'' and not public.reported_check_in_approval_is_current(public.notification_check_in_approval_source(n),n.recipient_user_id) then return false; end if;'||chr(10);
 execute replace(body,anchor,extra||anchor);

 body:=pg_get_functiondef('public.queue_notification_device_delivery()'::regprocedure);
 anchor:=' if expires is null or expires<=now() then return new; end if;';
 if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then raise exception 'Review check-in notification expiry preimage'; end if;
 extra:=' if new.notification_type=''check_in_identity_confirmation'' then'||chr(10)||
   '  select least(expires,a.expires_at) into expires from public.reported_check_in_approvals a where a.id=public.notification_check_in_approval_source(new) and a.recipient_user_id=new.recipient_user_id and a.salon_id=new.salon_id and public.reported_check_in_approval_is_current(a.id,new.recipient_user_id);'||chr(10)||
   ' end if;'||chr(10);
 execute replace(body,anchor,extra||anchor);
end $policy$;

notify pgrst,'reload schema';
commit;
