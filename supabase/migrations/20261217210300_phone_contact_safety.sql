begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- An account number is usable for identity-sensitive delivery only when the
-- current Auth identity, active Profile and contact policy all agree. Historic
-- claims (including receipt QR), pending signup and recovery contacts do not count.
create function public.current_account_phone_contact(p_user_id uuid,p_phone text)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists (
  select 1 from public.users u join auth.users a on a.id=u.auth_user_id
  where u.id=p_user_id and u.status='active' and a.phone_confirmed_at is not null
    and a.deleted_at is null and (a.banned_until is null or a.banned_until<=now())
    and public.normalize_customer_claim_phone(a.phone)=public.normalize_customer_claim_phone(p_phone)
    and public.normalize_customer_claim_phone(u.phone)=public.normalize_customer_claim_phone(p_phone)
    and public.account_phone_contact_safe(p_phone,u.id)
 );
$$;
revoke all on function public.current_account_phone_contact(uuid,text) from public,anon,authenticated,service_role;

create function public.my_login_sms_contact_safe(p_phone text)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select public.current_account_phone_contact(public.current_public_user_id(),p_phone)
   and not exists(select 1 from public.account_security_preferences s
    where s.user_id=public.current_public_user_id() and s.sms_login_alerts_enabled is false);
$$;
revoke all on function public.my_login_sms_contact_safe(text) from public,anon,service_role;
grant execute on function public.my_login_sms_contact_safe(text) to authenticated;

-- A guest may receive updates for an unclaimed, unrestricted contact. A number
-- held by another account is never authorization to send that person the
-- booking capability. Contradictory account/CRM ownership requires review.
create function public.booking_sms_contact_safe(p_salon uuid,p_booking uuid,p_recipient text)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists (
  select 1 from public.bookings b join public.customers c on c.id=b.customer_id and c.location_id=b.salon_id
  where b.salon_id=p_salon and b.id=p_booking and b.day_reset_at is null
   and public.normalize_customer_claim_phone(c.phone)=public.normalize_customer_claim_phone(p_recipient)
   and (b.customer_user_id is null or c.customer_user_id is null or b.customer_user_id=c.customer_user_id)
   and public.account_phone_contact_safe(p_recipient,b.customer_user_id)
 );
$$;
revoke all on function public.booking_sms_contact_safe(uuid,uuid,text) from public,anon,authenticated,service_role;

-- Enforce the same boundary on every new SMS, including reminders, edits and
-- deposit holds returning to pending. Leave accepted/unknown transport facts intact.
create function public.guard_booking_sms_contact() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if new.channel='sms' and new.state in ('pending','unconfigured','sending')
    and not public.booking_sms_contact_safe(new.salon_id,new.booking_id,new.recipient) then
  new.state:='skipped';
  new.detail:='Check the saved contact before sending this appointment update.';
 end if;
 return new;
end $$;
revoke all on function public.guard_booking_sms_contact() from public,anon,authenticated,service_role;
create trigger guard_booking_sms_contact before insert or update of state,recipient on public.booking_message_outbox
 for each row execute function public.guard_booking_sms_contact();

-- Retain every installed consent, rate, edit-revision, day-reset, deposit and
-- caller check. Stop on unexpected predecessor text rather than broadening it.
do $guards$
declare signature text; anchor text; replacement text; body text;
begin
 for signature,anchor,replacement in select * from (values
  ('public.request_booking_manage_links(text,text,uuid,uuid)',
   'else normalize_customer_claim_phone(c.phone)=contact end',
   'else normalize_customer_claim_phone(c.phone)=contact and public.booking_sms_contact_safe(b.salon_id,b.id,contact) end'),
  ('public.request_salon_booking_manage_link(uuid,text,uuid)',
   'result:=request_booking_manage_links(p_channel,',
   $insert$if p_channel='sms' and not public.booking_sms_contact_safe(b.salon_id,b.id,c.phone) then
    return '{"ok":false,"code":"messaging_disabled"}'::jsonb;
   end if;
   result:=request_booking_manage_links(p_channel,$insert$),
  ('public.claim_booking_link_recovery_messages(integer,boolean,boolean)',
   'and (r.created_at<=now()',
   $insert$and ((t.channel='sms' and not public.booking_sms_contact_safe(t.salon_id,t.booking_id,t.recipient)) or r.created_at<=now()$insert$),
  ('public.booking_message_manage_path(uuid)',
   $find$if m.event_key not like 'recovery:%'$find$,
   $insert$if not found or m.state<>'sending' then return null; end if;
   if m.channel='sms' then
    perform 1 from public.bookings where id=m.booking_id and salon_id=m.salon_id for update;
    if not public.booking_sms_contact_safe(m.salon_id,m.booking_id,m.recipient) then return null; end if;
   end if;
   if m.event_key not like 'recovery:%'$insert$),
  ('public.booking_message_manage_path_before_recovery(uuid)',
   'if coalesce(m.event_key in (current_event,',
   'if public.booking_edit_message_is_current(m.event_key,b.id) or coalesce(m.event_key in (current_event,')
 ) changes(signature,anchor,replacement) loop
  body:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
  if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review contact delivery predecessor: %',signature;
  end if;
  execute replace(body,anchor,replacement);
 end loop;
end $guards$;

-- Rotating a private capability must not look like a booking edit to an
-- offline receipt, a referral reward or either campaign attribution trigger.
-- A reset appointment is already inaccessible on every guest path. Defer
-- rotation until restore to keep its signed-off replay evidence untouched.
create table reylumi_security.pending_booking_link_rotations(
 booking_id uuid primary key references public.bookings(id) on delete cascade
);
alter table reylumi_security.pending_booking_link_rotations enable row level security;
revoke all on reylumi_security.pending_booking_link_rotations from public,anon,authenticated,service_role;

create function public.guard_booking_capability_version() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if old.day_reset_at is not null and new.day_reset_at is null then
  delete from reylumi_security.pending_booking_link_rotations where booking_id=old.id;
  if found then
   new.customer_cancellation_token_hash:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  end if;
 elsif new.customer_cancellation_token_hash is distinct from old.customer_cancellation_token_hash
    and to_jsonb(new)-array['customer_cancellation_token_hash','updated_at']
        =to_jsonb(old)-array['customer_cancellation_token_hash','updated_at'] then
  new.updated_at:=old.updated_at;
 end if;
 return new;
end $$;
revoke all on function public.guard_booking_capability_version() from public,anon,authenticated,service_role;
-- Alphabetically after the established set_bookings_updated_at trigger.
create trigger zz_booking_capability_version before update of customer_cancellation_token_hash,day_reset_at
 on public.bookings for each row execute function public.guard_booking_capability_version();

do $conversions$
declare signature text; body text; anchor text:=E'begin\n';
begin
 foreach signature in array array['public.reward_capture_booking()','public.owner_campaign_conversion()',
     'public.campaign_custom_booking_conversion()'] loop
  body:=replace(pg_get_functiondef(signature::regprocedure),chr(13),'');
  if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review booking conversion trigger: %',signature;
  end if;
  execute replace(body,anchor,anchor||$guard$
   if tg_op='UPDATE' and tg_table_name='bookings' then
    if new.customer_cancellation_token_hash is distinct from old.customer_cancellation_token_hash
       and to_jsonb(new)-'customer_cancellation_token_hash'=to_jsonb(old)-'customer_cancellation_token_hash' then
     return new;
    end if;
   end if;
  $guard$);
 end loop;
end $conversions$;

create function public.rotate_private_booking_link(p_salon uuid,p_booking uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare b public.bookings;
begin
 select * into b from public.bookings where salon_id=p_salon and id=p_booking for update;
 if not found or b.customer_cancellation_token_hash is null then return; end if;
 if b.day_reset_at is not null then
  insert into reylumi_security.pending_booking_link_rotations values(b.id) on conflict do nothing;
 else
  update public.bookings set customer_cancellation_token_hash=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','')
   where id=b.id and salon_id=b.salon_id;
 end if;
end $$;
revoke all on function public.rotate_private_booking_link(uuid,uuid) from public,anon,authenticated,service_role;

-- The bearer token is shared by all four guest paths (read, claim, cancel and
-- reschedule). Rotate on an in-place contact correction as well as a release.
-- Reissuing by a safe stored email can then recover the same booking.
create function public.rotate_booking_link_on_phone_correction() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if public.normalize_customer_claim_phone(old.phone) is not null and
    public.normalize_customer_claim_phone(old.phone) is distinct from public.normalize_customer_claim_phone(new.phone) then
  perform public.rotate_private_booking_link(b.salon_id,b.id)
   from public.bookings b where b.customer_id=new.id and b.salon_id=new.location_id order by b.id;
 end if;
 return new;
end $$;
revoke all on function public.rotate_booking_link_on_phone_correction() from public,anon,authenticated,service_role;
create trigger rotate_booking_link_on_phone_correction after update of phone on public.customers
 for each row execute function public.rotate_booking_link_on_phone_correction();

-- Old QR evidence cannot substitute for an active verified account phone.
create or replace function public.staff_connection_invite_phone_status(p_user_id uuid,p_target_phone text)
returns text language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare profile_phone text; target text:=public.normalize_customer_claim_phone(p_target_phone);
begin
 if nullif(btrim(p_target_phone),'') is null then return 'not_required'; end if;
 if p_user_id is null then return 'missing_account_phone'; end if;
 if target is null then return 'invalid_invite_phone'; end if;
 select public.normalize_customer_claim_phone(u.phone) into profile_phone
 from public.users u where u.id=p_user_id and u.status='active';
 if profile_phone is null then return 'missing_account_phone'; end if;
 if profile_phone<>target then return 'phone_mismatch'; end if;
 if not public.current_account_phone_contact(p_user_id,target) then return 'phone_unverified'; end if;
 return 'phone_verified';
end $$;
revoke all on function public.staff_connection_invite_phone_status(uuid,text) from public,anon,authenticated,service_role;

create or replace function public.staff_link_code_verified_contacts(p_user_id uuid)
returns table(email text,phone text)
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select case when a.email_confirmed_at is not null and public.staff_link_code_email(a.email)=public.staff_link_code_email(u.email)
    then public.staff_link_code_email(u.email) end,
   case when public.current_account_phone_contact(u.id,u.phone) then public.staff_link_code_phone(u.phone) end
 from public.users u join auth.users a on a.id=u.auth_user_id
 where u.id=p_user_id and u.status='active' and a.deleted_at is null and (a.banned_until is null or a.banned_until<=now());
$$;
revoke all on function public.staff_link_code_verified_contacts(uuid) from public,anon,authenticated,service_role;

-- A phone-only lookup must not propose an unverified, disputed or released
-- identity. Reject ambiguous email/phone matches in both server consumers.
create or replace function public.search_staff_connection_account_exact(
 p_email text,p_phone text,target_account_id uuid,target_salon_id uuid
) returns table(account_user_id uuid,avatar_url text,display_name text,masked_email text,masked_phone text,match_type text)
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 with proposed as (
  select public.staff_link_code_email(p_email) as email,public.staff_link_code_phone(p_phone) as phone
 )
 select u.id,u.avatar_url,u.display_name,
   case when v.email is not null then left(v.email,2)||'***' end,
   case when v.phone is not null then '***'||right(v.phone,4) end,
   case when v.email=p.email and v.phone=p.phone then 'email_phone' when v.email=p.email then 'email' else 'phone' end
 from public.users u cross join proposed p cross join lateral public.staff_link_code_verified_contacts(u.id) v
 where exists(select 1 from public.locations l where l.id=target_salon_id and l.account_id=target_account_id)
   and public.user_has_salon_permission(target_salon_id,array['staff.manage'])
   and (public.staff_link_code_email(u.email)=p.email or public.staff_link_code_phone(u.phone)=p.phone)
   and (v.email=p.email or v.phone=p.phone)
 limit 2;
$$;
revoke all on function public.search_staff_connection_account_exact(text,text,uuid,uuid) from public,anon;
grant execute on function public.search_staff_connection_account_exact(text,text,uuid,uuid) to authenticated;

-- Personal QR can reuse a staff record only on independently confirmed contact.
-- Preserve the existing authorization and active-invitation checks around it.
create function reylumi_security.phone_was_retired(p_phone text) returns boolean
language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from reylumi_security.phone_retirements t
  where t.source='auth' and t.target=public.normalize_customer_claim_phone(p_phone));
$$;
revoke all on function reylumi_security.phone_was_retired(text) from public,anon,authenticated,service_role;
do $qr$
declare body text; anchor text:='and exists(select 1 from customer_verified_phones v';
begin
 body:=replace(pg_get_functiondef('public.personal_qr_staff_send(uuid,uuid)'::regprocedure),chr(13),'');
 if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then
  raise exception 'Review personal staff QR phone comparison';
 end if;
 execute replace(body,anchor,$guard$and public.current_account_phone_contact(target.id,target.phone)
   and not reylumi_security.phone_was_retired(target.phone) $guard$||anchor);
 -- A reassigned number must not reveal past staff profiles in My Place.
 -- A new, account-targeted owner code or independent email still works.
 body:=replace(pg_get_functiondef('public.staff_link_code_candidates()'::regprocedure),chr(13),'');
 anchor:='where s.matches_in_salon=1';
 if (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 then
  raise exception 'Review staff discovery contacts';
 end if;
 execute replace(body,anchor,anchor||$guard$
    and (not reylumi_security.phone_was_retired(s.target_phone)
      or exists(select 1 from actor where actor.id=s.viewer_id and actor.email=s.target_email)
      or exists(select 1 from public.staff_salon_connection_requests explicit_invite
         where explicit_invite.id=r.id and explicit_invite.account_user_id=s.viewer_id))$guard$);
end $qr$;

-- Revalidate targeted phone invitations at issue, resend and final acceptance.
-- A fresh link code or legacy email must not revive a revoked request.
create function public.guard_staff_invitation_contact() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare target text;
begin
 if new.direction<>'salon_invite' or new.status not in ('pending','accepted') then return new; end if;
 if tg_op='UPDATE' and old.status='revoked' then raise exception 'Create a new staff invitation.'; end if;
 if tg_op='UPDATE' and old.status='accepted' then return new; end if;
 target:=public.normalize_customer_claim_phone(new.target_phone_e164);
 -- Personal QR uses an account ID without recording which of the two
 -- contacts matched. Serialize implicit phone matches with retirement too.
 if target is null and new.target_email_normalized is null and new.account_user_id is not null then
  select public.staff_link_code_phone(s.phone) into target
  from public.staff s join public.users u on u.id=new.account_user_id
  where s.id=new.staff_id and s.salon_id=new.salon_id
   and public.staff_link_code_phone(s.phone)=public.staff_link_code_phone(u.phone)
   and not exists(select 1 from public.staff_link_code_verified_contacts(u.id) v
    where v.email=public.staff_link_code_email(s.email));
 end if;
 if target is null then return new; end if;
 if not pg_try_advisory_xact_lock(hashtextextended('staff-phone-contact:'||target,0))
    or public.account_phone_contact_safe(target,new.account_user_id) is not true
    or (new.status='accepted' and not public.current_account_phone_contact(new.account_user_id,target)
       and not (new.connection_method='link_code' and exists(
         select 1 from public.staff_link_code_verified_contacts(new.account_user_id) v
         where v.email=new.target_email_normalized))) then
  raise exception 'Verify the staff contact and request a new invitation.' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function public.guard_staff_invitation_contact() from public,anon,authenticated,service_role;
create trigger guard_staff_invitation_contact before insert or update of status,target_phone_e164,account_user_id
 on public.staff_salon_connection_requests for each row execute function public.guard_staff_invitation_contact();

-- These indexes bound lookup of a specific former recipient across salons,
-- including cases where the CRM contact was corrected after a prior SMS.
create index booking_sms_contact_history_idx on public.booking_message_outbox
 (public.normalize_customer_claim_phone(recipient),booking_id,salon_id) where channel='sms';
create index booking_recovery_sms_contact_idx on public.booking_link_recovery_targets
 (public.normalize_customer_claim_phone(recipient),booking_id,salon_id) where channel='sms';
create index booking_contact_rotation_idx on public.bookings(customer_id,salon_id);

-- Private hook called only by the reviewed phone lifecycle or erasure path.
-- Legacy orphan accounts can lack a public UUID. Suppress exact-number
-- delivery in that case, without inferring an account for implicit QR invites.
create or replace function public.quarantine_account_phone_contacts(p_phone text,p_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare target text:=public.normalize_customer_claim_phone(p_phone);
begin
 if target is null then raise exception 'A verified prior account contact is required.'; end if;
 perform pg_advisory_xact_lock(hashtextextended('staff-phone-contact:'||target,0));
 update public.staff_salon_connection_requests r set status='revoked',token_hash=null,revoked_at=now(),updated_at=now()
 where r.direction='salon_invite' and r.status in ('pending','expired') and (
  public.normalize_customer_claim_phone(r.target_phone_e164)=target or
  (p_user_id is not null and r.target_phone_e164 is null and r.target_email_normalized is null and r.account_user_id=p_user_id
   and exists(select 1 from public.staff s where s.salon_id=r.salon_id and s.id=r.staff_id
    and public.normalize_customer_claim_phone(s.phone)=target)));
 update public.booking_link_recovery_targets t set state='skipped'
 where t.channel='sms' and t.state='pending' and public.normalize_customer_claim_phone(t.recipient)=target;
 update public.booking_message_outbox m set state='skipped',updated_at=now(),detail='Check the saved contact before sending this appointment update.'
 where m.channel='sms' and m.state in ('pending','unconfigured') and public.normalize_customer_claim_phone(m.recipient)=target;
 perform public.rotate_private_booking_link(a.salon_id,a.id) from (
  select b.id,b.salon_id from public.bookings b join public.customers c on c.location_id=b.salon_id and c.id=b.customer_id
   where c.phone is not null and public.normalize_customer_claim_phone(c.phone)=target
  union select m.booking_id,m.salon_id from public.booking_message_outbox m
   where m.channel='sms' and public.normalize_customer_claim_phone(m.recipient)=target
  union select t.booking_id,t.salon_id from public.booking_link_recovery_targets t
   where t.channel='sms' and public.normalize_customer_claim_phone(t.recipient)=target
 ) a order by a.id;
end $$;
revoke all on function public.quarantine_account_phone_contacts(text,uuid) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
