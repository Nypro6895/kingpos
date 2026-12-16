begin;

-- Add a booking revision to the existing hint, so the originating retained
-- view can recognize its exact acknowledged write. Other actors/revisions and
-- every coarse/legacy hint continue to request an authorized reconciliation.
-- Keep the trigger, channel, existing payload keys, exception policy and ACL.
create or replace function public.notify_pos_workspace_change()
returns trigger language plpgsql security definer set search_path=public as $$
declare row_data jsonb; salon uuid; resource text; target text;
begin
 row_data:=case when TG_OP='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 salon:=nullif(row_data->>'salon_id','')::uuid;
 if salon is null then return null; end if;
 resource:=TG_ARGV[0]; target:=coalesce(row_data->>TG_ARGV[1],row_data->>'id');
 begin
 perform realtime.send(jsonb_build_object('salonId',salon,'resource',resource,'ids',jsonb_build_array(target))
  || case when TG_TABLE_NAME='bookings' and resource='booking' and TG_OP<>'DELETE' and row_data->>'updated_at' is not null
   then jsonb_build_object('bookingUpdatedAt',row_data->>'updated_at') else '{}'::jsonb end,
  'workspace_changed','pos-staff:'||salon::text,false);
 exception when others then null;
 end;
 return null;
end; $$;
revoke all on function public.notify_pos_workspace_change() from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
