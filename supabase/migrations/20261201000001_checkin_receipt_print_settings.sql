begin;

-- Printing preferences do not alter receipt entitlement, numbering, QR authority,
-- subscriptions or POS workspace settings. Existing salons retain the same defaults.
create table public.checkin_receipt_print_settings (
 salon_id uuid primary key references public.locations(id) on delete cascade,
 settings jsonb not null,
 updated_at timestamptz not null default now()
);
alter table public.checkin_receipt_print_settings enable row level security;
revoke all on public.checkin_receipt_print_settings from anon,authenticated;
grant select on public.checkin_receipt_print_settings to authenticated;
grant select on public.checkin_receipt_print_settings to service_role;
create policy checkin_receipt_print_settings_owner_read on public.checkin_receipt_print_settings for select to authenticated
 using (public.lifecycle_user_is_salon_owner(salon_id,public.current_public_user_id(),false)
  and exists(select 1 from public.locations l join public.accounts a on a.id=l.account_id where l.id=salon_id and l.status='active' and a.status='active')
  and exists(select 1 from public.users u where u.id=public.current_public_user_id() and u.status='active'));

create function public.save_checkin_receipt_print_settings(p_salon uuid,p_settings jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not coalesce(lifecycle_user_is_salon_owner(p_salon,current_public_user_id(),false),false)
 or not exists(select 1 from locations l join accounts a on a.id=l.account_id where l.id=p_salon and l.status='active' and a.status='active')
 or not exists(select 1 from users where id=current_public_user_id() and status='active')
 then raise exception 'Active salon owner access required.'; end if;
 if jsonb_typeof(p_settings) is distinct from 'object'
 or (select count(*) from jsonb_object_keys(p_settings))<>4
 or not p_settings ?& array['enabled','paperWidth','footer','showCustomerName']
 or jsonb_typeof(p_settings->'enabled') is distinct from 'boolean'
 or jsonb_typeof(p_settings->'showCustomerName') is distinct from 'boolean'
 or jsonb_typeof(p_settings->'paperWidth') is distinct from 'number'
 or p_settings->>'paperWidth' not in ('58','80')
 or jsonb_typeof(p_settings->'footer') is distinct from 'string'
 or length(p_settings->>'footer')>200
 then raise exception 'Invalid receipt settings.'; end if;
 insert into checkin_receipt_print_settings(salon_id,settings) values(p_salon,p_settings)
 on conflict(salon_id) do update set settings=excluded.settings,updated_at=now();
 return p_settings;
end $$;
revoke all on function public.save_checkin_receipt_print_settings(uuid,jsonb) from public,anon;
grant execute on function public.save_checkin_receipt_print_settings(uuid,jsonb) to authenticated;

-- Invoke the original security boundary, numbering and entitlement checks once.
-- Off suppresses printing in the UI without suppressing the check-in/receipt.
create function public.issue_configured_checkin_receipt(p_token text,p_visit uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt jsonb; target_salon uuid; preferences jsonb;
begin
 receipt:=public.issue_checkin_receipt(p_token,p_visit);
 if receipt is null then return null; end if;
 select salon_id into strict target_salon from checkin_receipts where visit_id=(receipt->>'visitId')::uuid;
 select settings into preferences from checkin_receipt_print_settings where salon_id=target_salon;
 return receipt||jsonb_build_object('printSettings',coalesce(preferences,jsonb_build_object(
  'enabled',true,'paperWidth',80,'footer','Scan at the front desk to create your ticket.','showCustomerName',true)));
end $$;
revoke all on function public.issue_configured_checkin_receipt(text,uuid) from public;
grant execute on function public.issue_configured_checkin_receipt(text,uuid) to anon,authenticated;

-- A reprint reads the already-issued receipt. It remains available after service
-- starts, but cannot enumerate another display's visits or allocate a number.
create function public.read_configured_checkin_receipt(p_token text,p_visit uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt jsonb;
begin
 select jsonb_build_object('visitId',r.visit_id,'queueNumber',r.queue_number,'businessDate',r.business_date,
  'salonName',l.name,'customerName',c.name,'printSettings',coalesce(s.settings,jsonb_build_object(
   'enabled',true,'paperWidth',80,'footer','Scan at the front desk to create your ticket.','showCustomerName',true)))
 into receipt
 from pos_live_drafts d join customer_visits v on v.salon_id=d.salon_id
 join checkin_receipts r on r.visit_id=v.id and r.salon_id=d.salon_id
 join locations l on l.id=d.salon_id
 left join customers c on c.id=v.customer_id and c.location_id=d.salon_id
 left join checkin_receipt_print_settings s on s.salon_id=d.salon_id
 where d.token=p_token and d.status='draft' and v.id=p_visit
 and coalesce(v.origin_metadata->>'token','')=p_token;
 if receipt is null then raise exception 'Receipt does not belong to this display'; end if;
 return receipt;
end $$;
revoke all on function public.read_configured_checkin_receipt(text,uuid) from public;
grant execute on function public.read_configured_checkin_receipt(text,uuid) to anon,authenticated;

commit;
