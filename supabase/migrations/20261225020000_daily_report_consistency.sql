-- Read-only adapters. Existing signed Portable readers and daily inputs stay intact.
begin;

create function public.get_daily_report_reconciliation(p_salon uuid, p_date date)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
begin
  -- The former second RPC (gift_card_day_cashflow) required reports.view.
  -- Keep that admission in addition to the non-Staff daily reconciliation gate.
  if not coalesce(public.user_has_salon_permission(p_salon, array['reports.view']), false) then
    raise exception 'Report access required' using errcode = '42501';
  end if;
  return public.get_daily_input_reconciliation(p_salon, p_date);
end;
$$;
revoke all on function public.get_daily_report_reconciliation(uuid,date) from public,anon,authenticated,service_role;
grant execute on function public.get_daily_report_reconciliation(uuid,date) to authenticated;

create function public.get_payroll_expected_range(p_salon uuid, p_start date, p_end date)
returns table(business_date date, expected_total numeric)
language plpgsql stable security invoker set search_path = pg_catalog as $$
begin
  if p_salon is null or p_start is null or p_end is null or not isfinite(p_start)
     or not isfinite(p_end) or p_end < p_start or p_end - p_start > 30 then
    raise exception 'A range of 1 to 31 payroll days is required' using errcode = '22023';
  end if;
  if not coalesce(public.payroll_live_is_owner(p_salon), false)
     and not coalesce(public.user_has_salon_permission(p_salon, array['payroll.view','payroll.manage']), false) then
    raise exception 'Payroll access required' using errcode = '42501';
  end if;
  -- One statement snapshot, with the original permission check and inclusive
  -- collection formula per business date. Never omit a day or default errors to 0.
  for day_index in 0..(p_end - p_start) loop
    business_date := p_start + day_index;
    expected_total := (public.get_daily_input_reconciliation(p_salon, business_date)->>'expectedService')::numeric;
    if expected_total is null then
      raise exception 'Incomplete daily reconciliation' using errcode = '22004';
    end if;
    return next;
  end loop;
end;
$$;
revoke all on function public.get_payroll_expected_range(uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function public.get_payroll_expected_range(uuid,date,date) to authenticated;

commit;
