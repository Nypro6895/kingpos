begin;
-- Observe successful domain records; never change balances, consent, ownership,
-- or the domain transaction because ancillary notification delivery failed.
insert into public.notification_type_catalog(notification_type,source_type,device_default) values
 ('reward_confirmation_requested','reward_confirmation_requested',true),
 ('reward_suggested','reward_suggested',false),
 ('reward_confirmed','reward_confirmed',false),
 ('reward_points_earned','reward_points_earned',false),
 ('reward_redeemed','reward_redeemed',false),
 ('gift_received','gift_received',false),
 ('gift_claimed','gift_claimed',false),
 ('profile_followed','profile_followed',false),
 ('booking_reminder.staff','booking_reminder',false),
 ('security_account_changed','security_account_changed',true),
 ('security_two_factor_changed','security_two_factor_changed',true)
on conflict(notification_type) do nothing;

create function public.notification_reward_checkout_active(p_request uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from public.reward_requests r
 join public.customer_visits v on v.id=r.visit_id and v.salon_id=r.salon_id and v.status='checkout'
 join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id and c.customer_user_id=r.user_id
 join public.pos_live_drafts d on d.token=r.draft_token and d.salon_id=r.salon_id and d.status='draft'
  and d.customer->>'id'=v.customer_id::text and d.updated_at>now()-interval '15 minutes' and d.total>0
 where r.id=p_request and r.status='requested' and not r.customer_consented and r.quote is not null and r.expires_at>now());
$$;
revoke all on function public.notification_reward_checkout_active(uuid) from public,anon,authenticated;
grant execute on function public.notification_reward_checkout_active(uuid) to service_role;

create function public.notify_reward_request_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare event_type text; salon_name text; offer_name text;
begin
 if not exists(select 1 from public.users where id=new.user_id and status='active')
 or not exists(select 1 from public.customer_visits v join public.customers c on c.id=v.customer_id and c.location_id=v.salon_id
   where v.id=new.visit_id and v.salon_id=new.salon_id and c.customer_user_id=new.user_id) then return new;end if;
 if new.status in('requested','suggested') and not new.customer_consented and new.quote is not null and new.expires_at>now()
 and exists(select 1 from public.customer_visits where id=new.visit_id and status in('waiting','in_service','checkout'))
 and (tg_op='INSERT' or old.quote is distinct from new.quote or old.status is distinct from new.status or old.revision is distinct from new.revision) then
  -- requested is authored by the customer path (or a previously confirmed
  -- customer quote needing review). Staff-authored suggested is informative.
  event_type:=case when public.notification_reward_checkout_active(new.id) then 'reward_confirmation_requested' else 'reward_suggested' end;
 elsif new.status='confirmed' and new.customer_consented and (tg_op='INSERT' or old.status is distinct from new.status) then
  event_type:='reward_confirmed';
 else return new;end if;
 select name into salon_name from public.locations where id=new.salon_id;
 offer_name:=coalesce(nullif(new.offer->>'title',''),'Reward');
 insert into public.app_notifications(salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 values(new.salon_id,new.user_id,'customer',event_type,
  case when event_type='reward_confirmed' then offer_name||' confirmed at '||coalesce(salon_name,'your salon')
   when event_type='reward_confirmation_requested' then 'Confirm '||offer_name||' at '||coalesce(salon_name,'your salon')
   else offer_name||' is available for your visit at '||coalesce(salon_name,'your salon') end,
  case when event_type='reward_confirmed' then 'Applied only when this visit qualifies and its ticket is paid.'
   else 'Review the current reward and services before confirming. You can decline.' end,
  '/qr?visit='||new.visit_id::text,event_type||':'||new.id::text||':'||new.revision::text)
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 return new;
exception when others then
 raise warning 'Reward notification failed, SQLSTATE %',SQLSTATE;return new;
end $$;
revoke all on function public.notify_reward_request_event() from public,anon,authenticated;
create trigger notify_reward_request_event after insert or update on public.reward_requests for each row execute function public.notify_reward_request_event();

create function public.notify_reward_ledger_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon_name text; ticket_number text; event_type text;
begin
 -- A pending estimate or welcome/read operation is not a paid earning event.
 if new.ticket_id is null or new.delta=0 or not exists(select 1 from public.users where id=new.user_id and status='active') then return new;end if;
 if not exists(select 1 from public.pos_tickets where id=new.ticket_id and salon_id=new.salon_id and status='closed') then return new;end if;
 select name into salon_name from public.locations where id=new.salon_id;
 select t.ticket_number::text into ticket_number from public.pos_tickets t where t.id=new.ticket_id;
 event_type:=case when new.delta>0 then 'reward_points_earned' else 'reward_redeemed' end;
 insert into public.app_notifications(salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 values(new.salon_id,new.user_id,'customer',event_type,
  case when new.delta>0 then new.delta::text||' reward points recorded at ' else abs(new.delta)::text||' reward points used at ' end||coalesce(salon_name,'your salon'),
  'Paid ticket '||coalesce(ticket_number,'')||'. View your reward transaction and receipt.',
  '/rewards?salon='||new.salon_id::text,event_type||':'||new.id::text)
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 return new;
exception when others then raise warning 'Reward ledger notification failed, SQLSTATE %',SQLSTATE;return new;
end $$;
revoke all on function public.notify_reward_ledger_event() from public,anon,authenticated;
create trigger notify_reward_ledger_event after insert on public.reward_ledger for each row execute function public.notify_reward_ledger_event();

create function public.notify_gift_wallet_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare salon_name text; event_type text;
begin
 if new.owner_id is null or new.status<>'active' or not exists(select 1 from public.users where id=new.owner_id and status='active')
 or (tg_op='UPDATE' and old.owner_id is not distinct from new.owner_id) then return new;end if;
 select name into salon_name from public.locations where id=new.salon_id;
 event_type:=case when tg_op='UPDATE' and old.owner_id is null then 'gift_claimed' else 'gift_received' end;
 insert into public.app_notifications(salon_id,recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 values(new.salon_id,new.owner_id,'customer',event_type,
  '$'||to_char(new.balance::numeric/100,'FM9999990.00')||' Gift Card from '||coalesce(salon_name,'your salon'),
  'Added to your Gift Cards wallet. Open your wallet to view this card.',
  '/gift-cards?card='||new.id::text,event_type||':'||new.id::text||':'||new.generation::text||':'||new.owner_id::text)
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 return new;
exception when others then raise warning 'Gift wallet notification failed, SQLSTATE %',SQLSTATE;return new;
end $$;
revoke all on function public.notify_gift_wallet_event() from public,anon,authenticated;
create trigger notify_gift_wallet_event after insert or update of owner_id on public.gift_cards for each row execute function public.notify_gift_wallet_event();

create function public.notify_profile_follow_event() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare recipient uuid; actor_name text;
begin
 select p.user_id into recipient from public.beauty_profiles p join public.users u on u.id=p.user_id and u.status='active'
 where p.id=new.profile_id and p.visibility='public';
 if recipient is null or recipient=new.user_id or public.social_users_blocked(recipient,new.user_id) then return new;end if;
 select coalesce(nullif(display_name,''),'Someone') into actor_name from public.users where id=new.user_id and status='active';
 if not found then return new;end if;
 insert into public.app_notifications(recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)
 values(recipient,'customer','profile_followed',actor_name||' followed your public profile',
  'View your public profile.','/explore/beauty/'||new.profile_id::text,'profile-followed:'||new.id::text)
 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;
 return new;
exception when others then raise warning 'Follow notification failed, SQLSTATE %',SQLSTATE;return new;
end $$;
revoke all on function public.notify_profile_follow_event() from public,anon,authenticated;
create trigger notify_profile_follow_event after insert on public.beauty_profile_follows for each row execute function public.notify_profile_follow_event();

create function public.notification_event_coverage_visible(n public.app_notifications) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare source uuid;
begin
 if n.notification_type not in('profile_followed','gift_received','gift_claimed','reward_confirmation_requested','reward_suggested') then return true;end if;
 if split_part(n.event_key,':',2)!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false;end if;
 source:=split_part(n.event_key,':',2)::uuid;
 if n.notification_type='profile_followed' then
  return exists(select 1 from public.beauty_profile_follows f join public.beauty_profiles p on p.id=f.profile_id
   join public.users u on u.id=f.user_id and u.status='active'
   where f.id=source and p.user_id=n.recipient_user_id and p.visibility='public' and not public.social_users_blocked(f.user_id,n.recipient_user_id));
 elsif n.notification_type in('gift_received','gift_claimed') then
  return exists(select 1 from public.gift_cards where id=source and owner_id=n.recipient_user_id);
 else
  return exists(select 1 from public.reward_requests r join public.customer_visits v on v.id=r.visit_id
   where r.id=source and r.user_id=n.recipient_user_id and r.status in('requested','suggested') and not r.customer_consented and r.quote is not null
   and r.expires_at>now() and r.revision::text=split_part(n.event_key,':',3) and v.status in('waiting','in_service','checkout')
   and (n.notification_type<>'reward_confirmation_requested' or public.notification_reward_checkout_active(r.id)));
 end if;
end $$;
revoke all on function public.notification_event_coverage_visible(public.app_notifications) from public,anon,authenticated;
grant execute on function public.notification_event_coverage_visible(public.app_notifications) to service_role;
create function public.notification_event_coverage_visible_to_actor(n public.app_notifications) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select n.recipient_user_id=public.current_public_user_id() and public.notification_event_coverage_visible(n);
$$;
revoke all on function public.notification_event_coverage_visible_to_actor(public.app_notifications) from public,anon;
grant execute on function public.notification_event_coverage_visible_to_actor(public.app_notifications) to authenticated;
create policy notification_event_coverage_privacy on public.app_notifications as restrictive for select to authenticated using(public.notification_event_coverage_visible_to_actor(app_notifications));
do $guard$
declare definition text; revised text;
begin
 definition:=pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure);
 if (length(definition)-length(replace(definition,'not public.forum_notification_blocked(n)','')))/length('not public.forum_notification_blocked(n)')<>1 then
  raise exception 'Review recipient access preimage before coverage migration';end if;
 revised:=replace(definition,'not public.forum_notification_blocked(n)','not public.forum_notification_blocked(n) and public.notification_event_coverage_visible(n)');
 execute revised;
end $guard$;
-- No notification producer is attached to account_post_saves or
-- salon_profile_look_saves: those are private favorites, not public likes.
-- The native share/copy flow has no durable public-share event to observe.
do $following$
declare definition text; revised text; gate text:='join notification_preferences pref on pref.user_id=f.user_id and pref.category=''following'' and pref.enabled';
begin
 definition:=pg_get_functiondef('public.enqueue_following_notification_digest(integer)'::regprocedure);
 if (length(definition)-length(replace(definition,gate,'')))/length(gate)<>1
 or position('where f.user_id<>profile.user_id and p.created_at>' in definition)=0 then
  raise exception 'Review following digest preimage before preference integration';end if;
 revised:=replace(definition,gate,'left join notification_preferences pref on pref.user_id=f.user_id and pref.category=''following''');
 revised:=replace(revised,'where f.user_id<>profile.user_id and p.created_at>',
  'where f.user_id<>profile.user_id and public.notification_delivery_enabled(f.user_id,''followed_post_digest'',''customer'') and p.created_at>');
 execute revised;
end $following$;
notify pgrst,'reload schema';
commit;
