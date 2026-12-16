begin;

-- A notification is an object identifier, never a reusable write capability.
-- Derive its original recipient, exact salon and effective reader anew, then
-- invoke the existing canonical command with its own write/version guards.
create function public.respond_notification_booking_request(
 p_notification_id uuid,p_command text,p_expected_updated_at timestamptz,p_acknowledge_no_show boolean default false
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 actor uuid:=public.current_public_user_id();
 notice jsonb;
 result jsonb;
 target_booking uuid;
 target_salon uuid;
 committed public.bookings%rowtype;
begin
 if actor is null or p_command not in ('confirm','cancel') or p_command is null then
  return jsonb_build_object('ok',false,'message','Not authorized.');
 end if;
 notice:=public.notification_open_target_with_booking_access(p_notification_id);
 if notice is null or notice->>'recipient_user_id' is distinct from actor::text
  or notice->>'recipient_kind' not in ('owner_manager','staff')
  or notice->>'booking_id' is null or notice->>'salon_id' is null then
  return jsonb_build_object('ok',false,'message','Appointment not found.');
 end if;
 target_booking:=(notice->>'booking_id')::uuid;
 target_salon:=(notice->>'salon_id')::uuid;
 -- Retain this row lock through the canonical transition and closed response.
 select * into committed from public.bookings b where b.id=target_booking and b.salon_id=target_salon for update;
 if not found then return jsonb_build_object('ok',false,'message','Appointment not found.');end if;
 if notice->>'recipient_kind'='owner_manager' then
  result:=public.save_owner_workspace_booking(target_salon,target_booking,p_expected_updated_at,
   jsonb_build_object('command',p_command,'acknowledge_no_show',coalesce(p_acknowledge_no_show,false),'reason',null,'override_reason',null));
 else
  result:=public.respond_current_assigned_booking_request(target_booking,p_command,p_expected_updated_at,coalesce(p_acknowledge_no_show,false));
 end if;
 if result is null or result->>'ok' is distinct from 'true' then return result;end if;
 select * into committed from public.bookings b where b.id=target_booking and b.salon_id=target_salon;
 if not found then raise exception 'The saved appointment could not be verified.';end if;
 return jsonb_build_object('ok',true,'viewerId',actor,'salonId',target_salon,
  'committedBooking',jsonb_build_object('id',committed.id,'status',committed.status,
   'confirmationStatus',committed.confirmation_status,'updatedAt',committed.updated_at));
end;$$;
revoke all on function public.respond_notification_booking_request(uuid,text,timestamptz,boolean) from public,anon,service_role;
grant execute on function public.respond_notification_booking_request(uuid,text,timestamptz,boolean) to authenticated;

notify pgrst,'reload schema';
commit;
