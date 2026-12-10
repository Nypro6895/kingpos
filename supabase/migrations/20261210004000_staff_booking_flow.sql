begin;

-- Add the salon's configured interval to the existing authorized catalog.
-- Keep the current active-staff/owner gate and customer-contact privacy fields.
do $$
declare
  definition text := replace(pg_get_functiondef('public.staff_booking_creation_catalog(uuid)'::regprocedure), E'\r\n', E'\n');
  anchor text := E'    ''services'',coalesce(';
begin
  if position('''slotIntervalMinutes''' in definition) = 0 then
    if position(anchor in definition) = 0 then
      raise exception 'Staff booking catalog changed; review interval integration';
    end if;
    definition := replace(definition, anchor,
      E'    ''slotIntervalMinutes'',coalesce((select slot_interval_minutes from public.booking_settings where salon_id=p_salon),15),\n' || anchor);
    execute definition;
  end if;
end $$;

-- Preserve the selected server-validated instant during a repeated DST clock.
-- Old installed clients still use the original salon-local interpretation.
do $staff_start$
declare
  definition text := replace(pg_get_functiondef('public.create_staff_appointment(uuid,jsonb)'::regprocedure), E'\r\n', E'\n');
  anchor text := 'starts:=(p_input->>''startLocal'')::timestamp at time zone tz;';
begin
  if position('nullif(p_input->>''startAt'','''')::timestamptz' in definition) = 0 then
    if position(anchor in definition) = 0 then
      raise exception 'Staff booking start resolver changed; review exact-start integration';
    end if;
    execute replace(definition, anchor,
      E'starts:=coalesce(nullif(p_input->>''startAt'','''')::timestamptz,(p_input->>''startLocal'')::timestamp at time zone tz);\n  if starts is not null and extract(second from starts)<>0 then raise exception ''Choose a time on the salon booking interval''; end if;');
  end if;
end $staff_start$;

commit;
