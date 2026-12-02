do $$
declare target record;
begin
  for target in select n.nspname,c.relname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','storage') and c.relkind in ('r','p') and c.relrowsecurity
  loop
    execute format('drop policy if exists reylumi_active_account_session on %I.%I',target.nspname,target.relname);
    execute format('create policy reylumi_active_account_session on %I.%I as restrictive for all to authenticated
      using ((select (public.reylumi_account_session_state()->>''allowed'')::boolean))
      with check ((select (public.reylumi_account_session_state()->>''allowed'')::boolean))',target.nspname,target.relname);
  end loop;
end; $$;