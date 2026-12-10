import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
export const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export const phone='+14695551234';
const migration=readFileSync('supabase/migrations/20261210000300_visit_identity_reports.sql','utf8');
const baseline=readFileSync('supabase/migrations/202608100003_customer_identity_claims.sql','utf8');
const normalization=baseline.slice(0,baseline.indexOf('create or replace function public.customer_claim_token_hash('));
export async function createVisitReportFixture(t){
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create table users(id uuid primary key,status text default 'active',display_name text,phone text);
    create table locations(id uuid primary key,account_id uuid);
    create table customers(id uuid primary key,location_id uuid,name text,phone text,customer_user_id uuid,created_at timestamptz default now(),status text default 'active');
    create table pos_tickets(id uuid primary key,salon_id uuid,customer_id uuid,status text,opened_at timestamptz default now(),closed_at timestamptz);
    create table customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,checked_in_at timestamptz default now());
    create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,customer_user_id uuid,start_at timestamptz default now());
    create table customer_verified_phones(user_id uuid,normalized_phone text unique);
    create table pos_live_drafts(token text primary key,salon_id uuid,status text default 'draft');
    create table roles(id uuid primary key,code text);
    create table salon_memberships(user_id uuid,salon_id uuid,role_id uuid,status text);
    create table account_memberships(user_id uuid,account_id uuid,role_id uuid,status text);
    create table permissions(id uuid,code text);
    create table role_permissions(role_id uuid,permission_id uuid);
    create table app_notifications(account_id uuid,salon_id uuid,recipient_user_id uuid,recipient_kind text,notification_type text,title text,body text,href text,event_key text);
    create unique index notification_event on app_notifications(recipient_user_id,event_key) where event_key is not null;
    create table terminal_effects(kind text,salon_id uuid,phone text);
    create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function user_has_salon_permission(p_salon uuid,p_permissions text[]) returns boolean language sql stable as $$select exists(select 1 from salon_memberships where salon_id=p_salon and user_id=current_public_user_id() and status='active')$$;
    create function customer_name_key(value text) returns text language sql immutable as $$select regexp_replace(lower(btrim(coalesce(value,''))),'[^[:alnum:]]+','','g')$$;
  `);
  await db.exec(normalization);
  await db.exec(`
    create function confirm_pos_live_draft_customer(p_token text,p_customer_id uuid,p_request_id text default null) returns jsonb language plpgsql as $$
    begin
      insert into terminal_effects values('confirm',null,null);
      return jsonb_build_object('ok',true);
    end $$;
    create function resolve_display_customer_identity(p_salon uuid,p_name text,p_phone text,p_choice uuid default null,p_new boolean default false) returns jsonb language plpgsql as $$
    begin
      insert into terminal_effects values('identity',p_salon,p_phone);
      return jsonb_build_object('ok',true,'customerId','${id(100)}');
    end $$;
    create function resolve_customer_display_submission_identity(p_token text,p_phone text,p_customer_name text default null,p_request_id text default null,p_identity_choice uuid default null,p_new_customer boolean default false) returns jsonb language plpgsql as $$
    declare salon uuid; result jsonb;
    begin
      select salon_id into salon from pos_live_drafts where token=p_token and status='draft';
      if salon is null then return jsonb_build_object('ok',false,'code','not_ready'); end if;
      result:=resolve_display_customer_identity(salon,p_customer_name,p_phone,p_identity_choice,p_new_customer);
      if result->>'ok' is distinct from 'true' then return result; end if;
      if current_setting('test.reject',true)='1' then return jsonb_build_object('ok',false,'code','fixture_rejected'); end if;
      insert into terminal_effects values('visit',salon,p_phone),('points',salon,p_phone);
      return jsonb_build_object('ok',true,'visit',jsonb_build_object('id','${id(400)}'));
    end $$;
    create function resolve_customer_display_check_in_identity(p_token text,p_phone text,p_customer_name text default null,p_request_id text default null,p_identity_choice uuid default null,p_new_customer boolean default false) returns jsonb language sql as $$
      select resolve_customer_display_submission_identity(p_token,p_phone,p_customer_name,p_request_id,p_identity_choice,p_new_customer)
    $$;
    insert into users values('${id(1)}','active','Mary Ann','${phone}'),('${id(2)}','active','Other Person','+14695559999'),('${id(3)}','active','Owner',null),('${id(4)}','active','Other salon owner',null);
    insert into locations values('${id(10)}','${id(20)}'),('${id(11)}','${id(21)}');
    insert into customers values('${id(100)}','${id(10)}','Mary Ann','${phone}','${id(1)}'),('${id(101)}','${id(11)}','Mary Ann','${phone}','${id(1)}'),('${id(102)}','${id(10)}','Other Person','+14695559999','${id(2)}'),('${id(103)}','${id(10)}','Old different phone','+14695550000','${id(1)}');
    insert into pos_tickets values('${id(200)}','${id(10)}','${id(100)}','closed'),('${id(201)}','${id(10)}','${id(103)}','closed');
    insert into customer_visits values('${id(400)}','${id(10)}','${id(100)}');
    insert into bookings values('${id(300)}','${id(10)}','${id(100)}','${id(1)}'),('${id(301)}','${id(10)}','${id(100)}','${id(2)}');
    insert into customer_verified_phones values('${id(1)}','${phone}'),('${id(2)}','+14695559999');
    insert into pos_live_drafts values('terminal-a','${id(10)}','draft'),('terminal-b','${id(11)}','draft');
    insert into roles values('${id(50)}','OWNER');
    insert into salon_memberships values('${id(3)}','${id(10)}','${id(50)}','active'),('${id(4)}','${id(11)}','${id(50)}','active');
    select set_config('test.actor','${id(1)}',false);
  `);
  await db.exec(migration);
  return db;
}
