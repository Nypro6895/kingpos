begin;
-- Availability only: this never transfers a phone or changes existing ownership.
create function public.check_my_account_phone_available(p_phone text)
returns boolean language plpgsql stable security definer
set search_path=pg_catalog,public as $$
declare actor uuid:=auth.uid();
begin
 if actor is null then raise exception 'Sign in before checking a phone change.' using errcode='42501'; end if;
 return public.account_phone_available(p_phone,actor);
end $$;
revoke all on function public.check_my_account_phone_available(text) from public,anon;
grant execute on function public.check_my_account_phone_available(text) to authenticated;
notify pgrst,'reload schema';
commit;
