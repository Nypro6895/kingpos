create role anon; create role authenticated;
create table users(id uuid primary key);
create table locations(id uuid primary key,name text,account_id uuid,status text default 'active',timezone text default 'America/Chicago',scan_enabled boolean default false);
create table customers(id uuid primary key default gen_random_uuid(),location_id uuid references locations,name text,phone text,email text,status text default 'active',source text,customer_user_id uuid,created_at timestamptz default now());
create table staff(id uuid primary key,salon_id uuid,display_name text,is_active boolean default true,pos_enabled boolean default true,account_user_id uuid,user_id uuid);
create table pos_tickets(id uuid primary key,salon_id uuid,customer_id uuid,status text,source_booking_id uuid,opened_at timestamptz,closed_at timestamptz,ticket_number text);
create table bookings(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,customer_user_id uuid,status text,start_at timestamptz,end_at timestamptz,staff_id uuid,pos_ticket_id uuid,confirmation_status text,salon_timezone_snapshot text default 'America/Chicago',updated_at timestamptz default now());
create table services(id uuid primary key,salon_id uuid,name text,category text,base_price numeric default 30,duration_minutes integer default 30,is_active boolean default true,online_booking_enabled boolean default true);
create table booking_lines(id uuid primary key default gen_random_uuid(),booking_id uuid,salon_id uuid,service_id uuid,line_status text default 'active',display_order integer default 0,assigned_staff_id uuid,service_name_snapshot text,line_total numeric default 30);
create table booking_status_events(id uuid primary key default gen_random_uuid(),actor_source text,booking_id uuid,event_type text,metadata jsonb,new_status text,old_status text,salon_id uuid);
create table customer_visits(id uuid primary key default gen_random_uuid(),salon_id uuid references locations,customer_id uuid references customers,appointment_id uuid references bookings,ticket_id uuid references pos_tickets,source text default 'customer_screen',status text default 'waiting',checked_in_at timestamptz default now(),service_started_at timestamptz,checkout_started_at timestamptz,completed_at timestamptz,cancelled_at timestamptz,cancelled_reason text,created_by_user_id uuid,origin_metadata jsonb default '{}',created_at timestamptz default now(),updated_at timestamptz default now());
create unique index customer_visits_one_active_customer_uidx on customer_visits(salon_id,customer_id) where status in ('waiting','in_service','checkout');
create table customer_visit_services(id uuid primary key default gen_random_uuid(),visit_id uuid references customer_visits,service_id uuid references services,sort_order integer,unique(visit_id,service_id));
create table pos_live_drafts(id uuid primary key default gen_random_uuid(),token text unique,salon_id uuid,status text default 'draft',customer_handoff_started_at timestamptz,customer jsonb,customer_version integer default 0,last_customer_action_id text,version integer default 0,completed_at timestamptz,reset_at timestamptz);
create table service_relay_tickets(visit_id uuid primary key,salon_id uuid,queue_number integer default 1,scan_mode boolean,status text,revision integer default 1,pos_ticket_id uuid);
create table issued_receipts(visit_id uuid primary key,salon_id uuid);
create table app_notifications(account_id uuid,salon_id uuid,recipient_user_id uuid,recipient_kind text,notification_type text,title text,body text,href text,event_key text);
create unique index test_notification_identity on app_notifications(recipient_user_id,event_key) where event_key is not null;
create table account_memberships(account_id uuid,user_id uuid,role_id uuid,status text);
create table roles(id uuid,code text); create table permissions(id uuid,code text); create table role_permissions(role_id uuid,permission_id uuid);
create table service_relay_offers(id uuid,visit_id uuid,staff_id uuid,status text,created_at timestamptz);
create table service_relay_lines(id uuid,offer_id uuid,service_id uuid,amount numeric);
create table staff_workdays(salon_id uuid,staff_id uuid,work_date date,status text);
create table pos_settings(salon_id uuid,staff_check_in_enabled boolean);
create table salon_settings(salon_id uuid,public_profile_logo_path text);
create table customer_history_links(booking_id uuid,visit_id uuid,ticket_id uuid);
create table personal_qr_ready(visit_id uuid,notified_at timestamptz,staff_id uuid,chair text);
create table checkin_receipts(visit_id uuid,queue_number integer);

create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select coalesce(current_setting('test.authorized',true),'true')<>'false'$$;
create function salon_is_operational(uuid) returns boolean language sql stable as $$select exists(select 1 from locations where id=$1 and status='active')$$;
create function get_salon_business_timezone(uuid) returns text language sql stable as $$select timezone from locations where id=$1$$;
create function get_salon_business_date(uuid) returns date language sql stable as $$select (statement_timestamp() at time zone get_salon_business_timezone($1))::date$$;
create function normalize_customer_claim_phone(text) returns text language sql immutable as $$select case when length(regexp_replace($1,'\D','','g')) between 10 and 15 then regexp_replace($1,'\D','','g') end$$;
create function customer_name_key(text) returns text language sql immutable as $$select lower(btrim($1))$$;
create function customer_identity_candidates(uuid,text,text) returns table(customer_id uuid,automatic boolean,name_score numeric,reason text) language sql stable as $$select id,true,1::numeric,'Exact name and phone' from customers where location_id=$1 and lower(btrim(name))=lower(btrim($2)) and normalize_customer_claim_phone(phone)=normalize_customer_claim_phone($3) and status='active'$$;
create function customer_visit_normalize_booking_status(text) returns text language sql immutable as $$select case when $1='scheduled' then 'confirmed' else $1 end$$;
create function customer_visit_first_name(text) returns text language sql immutable as $$select split_part($1,' ',1)$$;
create function customer_visit_requested_services_json(uuid) returns jsonb language sql stable as $$select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'basePrice',s.base_price,'durationMinutes',s.duration_minutes,'category',s.category,'sortOrder',v.sort_order) order by v.sort_order),'[]') from customer_visit_services v join services s on s.id=v.service_id where v.visit_id=$1$$;
create function get_pos_live_draft_by_token(text) returns table(id uuid,token text,salon_id uuid,status text,customer jsonb) language sql stable as $$select id,token,salon_id,status,customer from pos_live_drafts where token=$1$$;
create function staff_scan_available(uuid) returns boolean language sql stable as $$select scan_enabled from locations where id=$1$$;
create function service_relay_staff(uuid) returns uuid language sql stable as $$select null::uuid$$;
create function notification_delivery_enabled(uuid,text,text) returns boolean language sql stable as $$select false$$;
create function personal_qr_ensure_receipt_for_visit(uuid,uuid) returns void language sql as $$insert into issued_receipts values($2,$1) on conflict do nothing$$;
create function service_relay_payload(uuid) returns jsonb language sql stable as $$select jsonb_build_object('visitId',v.id,'revision',t.revision,'customerId',v.customer_id,'customerName',c.name,'queueNumber',1,'status',v.status,'lines','[]'::jsonb,'offers','[]'::jsonb,'requestedServices',customer_visit_requested_services_json(v.id)) from customer_visits v join customers c on c.id=v.customer_id join service_relay_tickets t on t.visit_id=v.id where v.id=$1$$;
create function history_salon_location(uuid) returns jsonb language sql stable as $$select '{}'::jsonb$$;
create function history_ticket_payload(uuid) returns jsonb language sql stable as $$select null::jsonb$$;
create function get_customer_activity_before_history(integer) returns jsonb language sql stable as $$select '{"purchases":[],"bookings":[]}'::jsonb$$;
create function get_customer_activity_receipt(uuid) returns jsonb language sql stable as $$select '{"ok":false}'::jsonb$$;
create function service_relay_phone_checkin(p_entry uuid,p_phone text,p_name text,p_services uuid[],p_request text) returns jsonb language plpgsql as $$declare result jsonb; entry_token text;begin result:=resolve_customer_display_check_in(entry_token,p_phone,p_name,p_request);return result;end$$;

-- A deliberately isolated receipt boundary: payment/pricing internals are not
-- under test here. It enforces authorization and returns one closed receipt per
-- immutable request so the new explicit visit association can be exercised.
create function submit_owner_workspace_receipt_core(p_key_id uuid,p_session_signature text,p_receipt jsonb,p_work_date date default current_date) returns jsonb language plpgsql as $$
declare receipt_id uuid:=(p_receipt->>'requestId')::uuid;
begin
 if not user_has_salon_permission(p_key_id,array['tickets.manage']) then raise exception 'POS access required';end if;
 insert into pos_tickets(id,salon_id,customer_id,status) values(receipt_id,p_key_id,(p_receipt->>'customerId')::uuid,'closed') on conflict(id) do nothing;
 return jsonb_build_object('ticketId',receipt_id);
end $$;
