begin;

-- Observe completed authentication changes. Never copy a password, token,

-- email address, phone number, recovery code or session secret into a preview.

create function public.notify_account_identity_change() returns trigger

language plpgsql security definer set search_path=pg_catalog,public as $$

declare recipient uuid; changes text[]:=array[]::text[];

begin

 if new.encrypted_password is distinct from old.encrypted_password and coalesce(old.encrypted_password,'')<>'' then changes:=array_append(changes,'Password changed');end if;

 if new.email is distinct from old.email and new.email_confirmed_at is not null and coalesce(old.email,'')<>'' then changes:=array_append(changes,'Email address changed');end if;

 if new.phone is distinct from old.phone and new.phone_confirmed_at is not null and coalesce(old.phone,'')<>'' then changes:=array_append(changes,'Phone number changed');end if;

 if cardinality(changes)=0 then return new;end if;

 select id into recipient from public.users where auth_user_id=new.id;

 if recipient is null then return new;end if;

 insert into public.app_notifications(recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)

 values(recipient,'customer','security_account_changed',array_to_string(changes,' · '),array_to_string(changes,' · ')||'. Review your security settings.','/settings?section=login-security','identity-change:'||gen_random_uuid()::text);

 return new;

exception when others then raise warning 'Account notification could not be recorded, SQLSTATE %',SQLSTATE;return new;

end;$$;

revoke all on function public.notify_account_identity_change() from public,anon,authenticated,service_role;

create trigger notify_account_identity_change after update of encrypted_password,email,phone,email_confirmed_at,phone_confirmed_at on auth.users for each row execute function public.notify_account_identity_change();



create function public.notify_account_protection_change() returns trigger

language plpgsql security definer set search_path=pg_catalog,public as $$

declare label text;

begin

 label:=case new.activity_type when 'two_factor_enabled' then 'Two-step verification was turned on'

 when 'two_factor_phone_enabled' then 'Phone verification was turned on'

 when 'two_factor_disabled' then 'Two-step verification was turned off'

 when 'recovery_codes_generated' then 'New recovery codes were created' else null end;

 if label is null then return new;end if;

 insert into public.app_notifications(recipient_user_id,recipient_kind,notification_type,title,body,href,event_key)

 values(new.user_id,'customer','security_two_factor_changed',label,label||'. Review your security settings.','/settings?section=login-security','protection-change:'||new.id::text)

 on conflict(recipient_user_id,event_key) where event_key is not null do nothing;

 return new;

exception when others then raise warning 'Protection notification could not be recorded, SQLSTATE %',SQLSTATE;return new;

end;$$;

revoke all on function public.notify_account_protection_change() from public,anon,authenticated,service_role;

create trigger notify_account_protection_change after insert on public.account_login_activity for each row execute function public.notify_account_protection_change();

notify pgrst,'reload schema';

commit;
