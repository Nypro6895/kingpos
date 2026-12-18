-- Read-only release preflight. An ambiguous_work_groups value above zero is
-- a stop/review boundary. Never delete, merge or reassign those rows blindly.
begin read only;
select current_setting('transaction_read_only') as transaction_read_only;
select count(*) as ambiguous_work_groups from (
 select v.id,b.service_id
 from public.customer_visits v
 join public.booking_lines b on b.booking_id=v.appointment_id and b.salon_id=v.salon_id and b.line_status<>'cancelled'
 join public.service_relay_offers o on o.visit_id=v.id and
  (o.requested_service_id=b.service_id or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id and l.service_id=b.service_id))
 where v.ticket_id is null and v.status in ('waiting','in_service','checkout') and public.customer_visit_has_arrived(v)
 and (o.status='working' or exists(select 1 from public.service_relay_lines l where l.offer_id=o.id))
 group by v.id,b.service_id
 having count(distinct o.staff_id)>1 or count(distinct b.id)>1
) ambiguous;
select count(*) as preserved_unarrived_automatic_rows
from public.customer_visits v
where v.origin_metadata->>'autoQueuedAppointment'='true'
and not public.customer_visit_has_arrived(v)
and v.status in ('waiting','in_service','checkout');
select count(*) as existing_active_offers_for_unarrived_rows
from public.service_relay_offers o join public.customer_visits v on v.id=o.visit_id
where o.status in ('offered','working') and not public.customer_visit_has_arrived(v);
rollback;
