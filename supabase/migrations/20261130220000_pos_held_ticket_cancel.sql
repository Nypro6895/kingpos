begin;
-- Keep the visit, services and audit evidence. Cancellation never deletes a receipt.
create function public.phone_checkin_cancel_pos_ticket(p_salon uuid,p_visit uuid,p_expected integer,p_key uuid default null,p_signature text default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare t service_relay_tickets; v customer_visits;
begin
 if not coalesce(user_has_salon_permission(p_salon,array['tickets.manage']),false)
 and not coalesce(pos_portable_access_salon_id(p_key,p_signature)=p_salon and pos_portable_access_has_capability(p_key,p_signature,'portable.pos.use'),false) then raise exception 'Not authorized'; end if;
 perform pg_advisory_xact_lock(hashtextextended('service-relay:'||p_salon::text,0));
 select * into t from service_relay_tickets where salon_id=p_salon and visit_id=p_visit for update;
 if t.visit_id is null then raise exception 'This ticket is unavailable in this salon'; end if;
 select * into v from customer_visits where salon_id=p_salon and id=p_visit for update;
 if v.id is null then raise exception 'This check-in is unavailable in this salon'; end if;
 if t.pos_ticket_id is not null or v.ticket_id is not null or t.status='completed' or v.status='completed' then raise exception 'This ticket has a receipt. Open Your tickets to review it.'; end if;
 if t.status='cancelled' and v.status='cancelled' then return jsonb_build_object('ok',true); end if;
 if p_expected is null or t.revision<>p_expected then raise exception 'Ticket changed. Refresh Saved tickets before deleting.'; end if;
 update customer_visits set status='cancelled',cancelled_at=now(),cancelled_reason='Cancelled from POS Saved tickets.' where id=p_visit and salon_id=p_salon;
 update service_relay_offers set status='expired' where visit_id=p_visit and status in ('offered','working');
 update service_relay_tickets set status='cancelled',revision=revision+1 where visit_id=p_visit and salon_id=p_salon;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.phone_checkin_cancel_pos_ticket(uuid,uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.phone_checkin_cancel_pos_ticket(uuid,uuid,integer,uuid,text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
