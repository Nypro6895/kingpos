-- Remove services from the catalog without destroying appointment/financial snapshots.
begin;
alter table public.services add column deleted_at timestamptz;

create function public.guard_deleted_service_reactivation() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
 if old.deleted_at is not null and (new.deleted_at is distinct from old.deleted_at or new.is_active or new.online_booking_enabled) then
   raise exception 'This service was deleted. Refresh the catalog before making changes.';
 end if;
 return new;
end $$;
revoke all on function public.guard_deleted_service_reactivation() from public,anon,authenticated;
create trigger guard_deleted_service_reactivation before update on public.services
for each row execute function public.guard_deleted_service_reactivation();

create function public.delete_services_catalog(p_salon_id uuid,p_ids uuid[],p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare selected_count integer; booking_count integer;
begin
 if auth.uid() is null or not coalesce(public.user_has_salon_permission(p_salon_id,array['services.manage']),false) then
   raise exception using errcode='42501',message='Permission denied.';
 end if;
 if p_ids is null or cardinality(p_ids) not between 1 and 500
   or exists(select 1 from unnest(p_ids) id where id is null)
   or cardinality(p_ids)<>(select count(distinct id) from unnest(p_ids) id) then
   raise exception 'Choose between 1 and 500 distinct services.';
 end if;
 -- Serialize with saves and ensure the entire requested batch belongs to this salon.
 perform id from public.services where salon_id=p_salon_id and id=any(p_ids) and deleted_at is null order by id for update;
 select count(*) into selected_count from public.services where salon_id=p_salon_id and id=any(p_ids) and deleted_at is null;
 if selected_count<>cardinality(p_ids) then raise exception 'Some services are unavailable in this salon. Refresh before deleting.';end if;
 select count(distinct booking_id) into booking_count from public.booking_lines where salon_id=p_salon_id and service_id=any(p_ids);
 if p_confirm is not true then
   return jsonb_build_object('requires_confirmation',true,'booking_count',booking_count,'service_count',selected_count);
 end if;
 update public.services set deleted_at=now(),is_active=false,online_booking_enabled=false,updated_at=now()
 where salon_id=p_salon_id and id=any(p_ids);
 update public.service_add_on_links set is_active=false where salon_id=p_salon_id and (parent_service_id=any(p_ids) or add_on_service_id=any(p_ids));
 return jsonb_build_object('ok',true,'deleted_count',selected_count,'booking_count',booking_count);
end $$;
revoke all on function public.delete_services_catalog(uuid,uuid[],boolean) from public,anon;
grant execute on function public.delete_services_catalog(uuid,uuid[],boolean) to authenticated;
notify pgrst,'reload schema';
commit;
