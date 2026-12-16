begin;

-- Exact appointment reads include every saved line status. The existing
-- non-cancelled partial index cannot serve these notification/detail lookups.
-- Large tables can prebuild this exact index concurrently before migration.
set local lock_timeout = '3s';
set local statement_timeout = '60s';
create index if not exists booking_lines_booking_salon_order_idx
 on public.booking_lines(booking_id,salon_id,display_order,id);

commit;
