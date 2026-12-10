create role anon;create role authenticated;
create table qa_context(actor uuid,staff_id uuid,manager boolean,enabled boolean,portable boolean);
insert into qa_context values('00000000-0000-4000-8000-000000000099','00000000-0000-4000-8000-000000000002',true,true,true);
create table locations(id uuid primary key,status text);
create table salon_settings(salon_id uuid,operating_timezone_iana text);
create table booking_settings(salon_id uuid,timezone_iana text,default_cleanup_buffer_minutes integer default 5,slot_interval_minutes integer default 15,auto_assign_enabled boolean default true,
 same_day_booking_enabled boolean default false,minimum_lead_time_minutes integer default 99999,maximum_advance_window_days integer default 0);
create table salon_status_overrides(salon_id uuid,mode text,starts_on date,reopens_on date);
create table salon_special_hours(id uuid default gen_random_uuid(),salon_id uuid,local_date date,is_active boolean default true,status text,opens_at_local time,closes_at_local time);
create table salon_operating_hours(id uuid default gen_random_uuid(),salon_id uuid,day_of_week integer,is_active boolean default true,opens_at_local time,closes_at_local time);
create table staff(id uuid primary key,salon_id uuid,display_name text,is_active boolean default true);
create table services(id uuid primary key,salon_id uuid,name text,category text,description text,base_price numeric default 40,duration_minutes integer default 30,is_active boolean default true);
create table staff_service_assignments(id uuid default gen_random_uuid(),salon_id uuid,staff_id uuid,service_id uuid,is_active boolean default true,effective_start_date date,effective_end_date date,custom_duration_minutes integer,custom_price numeric);
create table staff_availability_rules(id uuid default gen_random_uuid(),salon_id uuid,staff_id uuid,rule_type text,day_of_week integer,starts_at_local time,ends_at_local time,effective_start_date date,effective_end_date date,is_active boolean default true);
create table staff_time_blocks(id uuid default gen_random_uuid(),salon_id uuid,staff_id uuid,starts_at timestamptz,ends_at timestamptz,is_active boolean default true);
create table bookings(id uuid primary key default gen_random_uuid(),salon_id uuid,staff_id uuid,status text default 'confirmed',auto_assigned boolean default false,created_at timestamptz default now(),start_at timestamptz,
 end_at timestamptz,customer_user_id uuid,customer_cancellation_token_hash text,confirmation_status text default 'confirmed',updated_by_user_id uuid,updated_at timestamptz default now());
create table booking_lines(id uuid primary key default gen_random_uuid(),booking_id uuid,salon_id uuid,assigned_staff_id uuid,line_status text default 'active',scheduled_start_at timestamptz,scheduled_end_at timestamptz,updated_at timestamptz default now());
create table booking_status_events(salon_id uuid,booking_id uuid,event_type text,old_status text,new_status text,actor_user_id uuid,actor_source text);
create function current_public_user_id() returns uuid language sql stable as $$select actor from qa_context$$;
create function current_user_staff_id_for_salon(uuid) returns uuid language sql stable as $$select q.staff_id from qa_context q join staff s on s.id=q.staff_id where s.salon_id=$1 and s.is_active$$;
create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select manager from qa_context$$;
create function salon_staff_booking_creation(uuid) returns jsonb language sql stable as $$select jsonb_build_object('enabled',enabled) from qa_context$$;
create function get_salon_business_timezone(uuid) returns text language sql stable as $$select operating_timezone_iana from salon_settings where salon_id=$1$$;
create function pos_portable_access_salon_id(uuid,text) returns uuid language sql stable as $$select case when portable then '00000000-0000-4000-8000-000000000001'::uuid end from qa_context$$;
create function pos_portable_access_has_capability(uuid,text,text) returns boolean language sql stable as $$select portable from qa_context$$;
