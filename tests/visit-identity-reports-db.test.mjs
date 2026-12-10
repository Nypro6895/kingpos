import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const phone='+14695551234';
const migration=readFileSync('supabase/migrations/20261210000300_visit_identity_reports.sql','utf8');
const baseline=readFileSync('supabase/migrations/202608100003_customer_identity_claims.sql','utf8');
const normalization=baseline.slice(0,baseline.indexOf('create or replace function public.customer_claim_token_hash('));

async function fixture(t){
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
async function call(db,fn,args){return (await db.query(`select ${fn}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as value`,args)).rows[0].value;}
const report=(db,kind='purchase',record=id(200),request=id(500))=>call(db,'report_my_visit_identity',[kind,record,request]);
const submit=(db,name=null,token='terminal-a',choice=null,fresh=false)=>call(db,'resolve_customer_display_submission_identity',[token,phone,name,'entry',choice,fresh]);
const count=async(db,table)=>Number((await db.query(`select count(*) as n from ${table}`)).rows[0].n);

test('report accepts only an authenticated owner of the referenced personal history record',async t=>{
  const db=await fixture(t);
  await db.exec("select set_config('test.actor','',false)");
  await assert.rejects(report(db),/Sign in/);
  await db.exec(`select set_config('test.actor','${id(2)}',false)`);
  await assert.rejects(report(db),/unavailable/);
  await assert.rejects(report(db,'visit',id(400)),/unavailable/);
  await db.exec(`select set_config('test.actor','${id(1)}',false)`);
  await assert.rejects(report(db,'booking',id(301)),/unavailable/);
  assert.equal(await count(db,'customer_visit_identity_reports'),0);
  assert.equal(await count(db,'customer_identity_name_challenges'),0);
});

test('owned report is idempotent, auditable and notifies only this salon owner',async t=>{
  const db=await fixture(t);const first=await report(db);const retry=await report(db);
  assert.equal(first.report.status,'pending_name_check');assert.equal(retry.idempotent,true);assert.equal(retry.report.id,first.report.id);
  assert.equal(await count(db,'customer_visit_identity_reports'),1);assert.equal(await count(db,'customer_visit_identity_report_events'),1);
  assert.deepEqual((await db.query('select recipient_user_id from app_notifications')).rows,[{recipient_user_id:id(3)}]);
  await assert.rejects(report(db,'visit',id(400),id(500)),/already been used/);
  await report(db,'booking',id(300),id(501));await report(db,'visit',id(400),id(502));
  assert.equal(await count(db,'customer_visit_identity_reports'),3);
  assert.equal(await count(db,'terminal_effects'),0);
  assert.equal(await count(db,'pos_tickets'),2);
  await assert.rejects(call(db,'get_salon_visit_identity_reports',[id(10),id(100)]),/management access/);
  await db.exec(`select set_config('test.actor','${id(3)}',false)`);
  const ownerReports=await call(db,'get_salon_visit_identity_reports',[id(10),id(100)]);assert.equal(ownerReports.length,3);assert.ok(ownerReports[0].occurredAt);
  await assert.rejects(call(db,'get_salon_visit_identity_reports',[id(11),id(101)]),/management access/);
});

test('report never arms a different number and an unverified current account phone requires review',async t=>{
  const db=await fixture(t);
  const different=await report(db,'purchase',id(201));assert.equal(different.report.status,'needs_review');
  assert.equal(await count(db,'customer_identity_name_challenges'),0);
  await db.exec('delete from customer_verified_phones');
  const unverified=await report(db,'purchase',id(200),id(501));assert.equal(unverified.report.status,'needs_review');
  assert.equal(await count(db,'customer_identity_name_challenges'),0);
  assert.equal((await submit(db)).ok,true);
});

test('pending challenge blocks phone-only, wrong-name and direct choice/new bypass before any normal effects',async t=>{
  const db=await fixture(t);await report(db);
  assert.deepEqual(await call(db,'search_pos_live_draft_customers_by_phone',['terminal-a','1234']),[]);
  assert.equal((await call(db,'search_pos_live_draft_customers_by_phone',['terminal-b','1234']))[0].name,'Mary Ann');
  await assert.rejects(call(db,'confirm_pos_live_draft_customer',['terminal-a',id(100),'stale-suggestion']),/enter your phone and name/);
  const blank=await submit(db);assert.equal(blank.code,'profile_required');assert.equal(blank.candidates,undefined);
  assert.ok(!JSON.stringify(blank).includes('Mary'));
  for(const [name,choice,fresh] of [['Wrong Name',null,false],[null,id(102),true],['Wrong Name',id(100),true]]){
    const result=await submit(db,name,'terminal-a',choice,fresh);
    assert.equal(result.ok,false);assert.ok(['profile_required','identity_name_mismatch'].includes(result.code));
    assert.ok(!JSON.stringify(result).includes('Mary'));
  }
  const direct=await call(db,'resolve_display_customer_identity',[id(10),'Wrong Name',phone,id(100),true]);assert.equal(direct.code,'identity_name_mismatch');
  const secondRpc=await call(db,'resolve_customer_display_check_in_identity',['terminal-a',phone,null,'other',null,false]);assert.equal(secondRpc.code,'profile_required');
  assert.equal(await count(db,'terminal_effects'),0);
  assert.equal((await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report.status,'pending_name_check');
  assert.deepEqual((await db.query('select customer_user_id from customers where id=$1',[id(100)])).rows,[{customer_user_id:id(1)}]);
});

test('normal other salon remains unchanged and correct first/full account name clears only after successful check-in',async t=>{
  const db=await fixture(t);await report(db);
  assert.equal((await submit(db,null,'terminal-b')).ok,true);
  assert.equal((await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report.status,'pending_name_check');
  await db.exec("select set_config('test.reject','1',false)");
  assert.equal((await submit(db,'Mary')).ok,false);
  assert.equal((await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report.status,'pending_name_check');
  await db.exec("select set_config('test.reject','0',false)");
  assert.equal((await submit(db,'  MARY  ')).ok,true);
  const view=await call(db,'get_my_visit_identity_report',['purchase',id(200)]);assert.equal(view.report.status,'name_verified');assert.ok(view.report.nameVerifiedAt);
  assert.equal((await call(db,'search_pos_live_draft_customers_by_phone',['terminal-a','1234']))[0].name,'Mary Ann');
  assert.equal((await submit(db)).ok,true);
  assert.equal((await db.query("select count(*)::integer as n from customer_visit_identity_report_events where event_type='name_verified'")).rows[0].n,1);
  await report(db,'purchase',id(200),id(501));assert.equal((await submit(db)).code,'profile_required');
  assert.equal((await submit(db,'MARY ANN')).ok,true);
  assert.equal((await db.query('select report_count from customer_visit_identity_reports')).rows[0].report_count,2);
  assert.equal(await count(db,'pos_tickets'),2);
});

test('repeat requests after name confirmation do not rearm; fresh reports serialize and remain recorded',async t=>{
  const db=await fixture(t);await report(db);await submit(db,'Mary');
  const replay=await report(db);assert.equal(replay.idempotent,true);assert.equal(replay.report.status,'name_verified');
  assert.equal((await submit(db)).ok,true);
  await Promise.all([report(db,'purchase',id(200),id(501)),report(db,'purchase',id(200),id(502))]);
  assert.equal((await submit(db)).code,'profile_required');
  assert.equal((await db.query('select generation from customer_identity_name_challenges')).rows[0].generation,2);
  assert.equal((await db.query('select report_count from customer_visit_identity_reports')).rows[0].report_count,2);
  assert.equal(await count(db,'app_notifications'),2);
  assert.equal((await db.query("select count(*)::integer as n from customer_visit_identity_report_events where event_type='report_repeated'")).rows[0].n,1);
  await db.exec(`update users set display_name='' where id='${id(1)}'`);
  assert.equal((await submit(db,'Someone')).code,'identity_name_mismatch');
});

test('private helpers and pre-report adapters are not public bypasses',async t=>{
  const db=await fixture(t);
  for(const signature of ['check_reported_pos_phone_name(uuid,text,text)','finish_reported_pos_phone_name(uuid,text,text)','resolve_display_customer_identity_before_identity_report(uuid,text,text,uuid,boolean)','resolve_customer_display_submission_identity_before_report(text,text,text,text,uuid,boolean)']){
    assert.equal((await db.query('select has_function_privilege($1,$2,$3) as allowed',['anon',signature,'EXECUTE'])).rows[0].allowed,false);
  }
  assert.equal((await db.query("select has_function_privilege('anon','report_my_visit_identity(text,uuid,uuid)','EXECUTE') as allowed")).rows[0].allowed,false);
  assert.equal((await db.query("select has_function_privilege('authenticated','report_my_visit_identity(text,uuid,uuid)','EXECUTE') as allowed")).rows[0].allowed,true);
});
