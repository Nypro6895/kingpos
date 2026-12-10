begin;
alter table public.booking_deposit_subscriptions add column booking_scope text not null default 'online'
 check(booking_scope in ('online','all'));

-- Payment requirements are opt-in configuration on an active plugin. Provider
-- test mode changes how checkout runs; it never grants plugin access.
create or replace function public.public_booking_deposit(p_salon uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('enabled',true,'mode',p.mode,'value',p.value,'checkout',p.checkout,'testMode',m.booking_deposit_test_enabled)
 from public.booking_deposit_subscriptions p
 join public.locations l on l.id=p.salon_id
 cross join public.market_payment_settings m
 where p.salon_id=p_salon and l.status='active' and p.enabled and m.id=true
 and public.reylumi_effective_plugin_access(p_salon,'booking-deposit',
   p.installed and greatest(p.paid_until,p.trial_ends_at)>now())
 and (m.booking_deposit_test_enabled or p.stripe_account is not null);
$$;

create function public.booking_deposit_save(p_salon uuid,p_enabled boolean,p_mode text,p_value numeric,p_checkout text,p_scope text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_scope is null or p_scope not in ('online','all') then raise exception 'Choose online bookings or all appointments.'; end if;
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,public.current_public_user_id(),false),false)
 or not exists(select 1 from public.locations where id=p_salon and status='active') then
   raise exception 'Active salon owner access required.';
 end if;
 if p_enabled and not exists(
   select 1 from public.booking_deposit_subscriptions p
   cross join public.market_payment_settings m
   where p.salon_id=p_salon and m.id=true
   and public.reylumi_effective_plugin_access(p_salon,'booking-deposit',
     p.installed and greatest(p.paid_until,p.trial_ends_at)>now())
   and (m.booking_deposit_test_enabled or p.stripe_account is not null)
 ) then raise exception 'Activate Booking Deposit and connect Stripe before enabling payments.'; end if;
 insert into public.booking_deposit_subscriptions(salon_id,enabled,mode,value,checkout,booking_scope)
 values(p_salon,p_enabled,p_mode,p_value,p_checkout,p_scope)
 on conflict(salon_id) do update set enabled=p_enabled,mode=p_mode,value=p_value,checkout=p_checkout,booking_scope=p_scope,updated_at=now();
end $$;

-- Existing clients retain the selected scope when changing other settings.
create or replace function public.booking_deposit_save(p_salon uuid,p_enabled boolean,p_mode text,p_value numeric,p_checkout text) returns void
language sql security definer set search_path=public,pg_temp as $$
 select public.booking_deposit_save(p_salon,p_enabled,p_mode,p_value,p_checkout,
   coalesce((select booking_scope from public.booking_deposit_subscriptions where salon_id=p_salon),'online'));
$$;

revoke all on function public.public_booking_deposit(uuid) from public,anon,authenticated;
grant execute on function public.public_booking_deposit(uuid) to anon,authenticated;
revoke all on function public.booking_deposit_save(uuid,boolean,text,numeric,text) from public,anon,authenticated;
grant execute on function public.booking_deposit_save(uuid,boolean,text,numeric,text) to authenticated;
revoke all on function public.booking_deposit_save(uuid,boolean,text,numeric,text,text) from public,anon,authenticated;
grant execute on function public.booking_deposit_save(uuid,boolean,text,numeric,text,text) to authenticated;

notify pgrst,'reload schema';
commit;
