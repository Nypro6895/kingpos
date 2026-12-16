begin;

-- Version policy changes without rewriting customer, booking or payroll data.
alter table public.salon_settings add column if not exists staff_customer_contacts_revision bigint not null default 1;
create or replace function public.version_staff_customer_contacts()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 -- An absent settings row is the existing visible/revision-1 default.
 -- Its first hidden value is a policy change too.
 if tg_op='INSERT' then new.staff_customer_contacts_revision:=case when new.staff_customer_contacts_visible then 1 else 2 end;
 elsif new.staff_customer_contacts_visible is distinct from old.staff_customer_contacts_visible then
   new.staff_customer_contacts_revision:=old.staff_customer_contacts_revision+1;
 else new.staff_customer_contacts_revision:=old.staff_customer_contacts_revision;
 end if;
 return new;
end $$;
revoke all on function public.version_staff_customer_contacts() from public,anon,authenticated;
create trigger version_staff_customer_contacts before insert or update on public.salon_settings
 for each row execute function public.version_staff_customer_contacts();
create trigger staff_customer_contacts_changed after update of staff_customer_contacts_visible on public.salon_settings
 for each row when (old.staff_customer_contacts_visible is distinct from new.staff_customer_contacts_visible)
 execute function public.notify_pos_workspace_change('settings','salon_id');
create trigger staff_customer_contacts_inserted_hidden after insert on public.salon_settings
 for each row when (not new.staff_customer_contacts_visible)
 execute function public.notify_pos_workspace_change('settings','salon_id');

-- Keep the original owner-only setter and access checks; extend only its return projection.
do $$declare definition text; anchor text;
begin
 select pg_get_functiondef('public.salon_staff_customer_contacts(uuid,boolean)'::regprocedure) into definition;
 anchor:='return jsonb_build_object(''visible'',staff_customer_contacts_enabled(p_salon));';
 if position(anchor in definition)=0 then raise exception 'Staff contact policy function changed; review integration'; end if;
 execute replace(definition,anchor,'return jsonb_build_object(''visible'',staff_customer_contacts_enabled(p_salon),''revision'',coalesce((select staff_customer_contacts_revision from salon_settings where salon_id=p_salon),1));');
end $$;
commit;
