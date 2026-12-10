import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
async function sourceFunction(file, name) {
  const text = await readFile("supabase/migrations/" + file, "utf8");
  const start = text.search(new RegExp("create(?: or replace)? function public\\." + name + "\\s*\\(", "i"));
  assert.ok(start >= 0, "actual source function " + name);
  const rest = text.slice(start), token = /\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest);
  assert.ok(token, "dollar quoted body " + name);
  const end = rest.indexOf(token[1], token.index + token[0].length);
  return rest.slice(0, end + token[1].length) + ";";
}
async function actualFixture() {
  const db = new PGlite();
  try {
  await db.exec([
    "create role anon;create role authenticated;create role service_role;",
    "create schema auth;create table auth.users(id uuid primary key,encrypted_password text,email text,phone text,email_confirmed_at timestamptz,phone_confirmed_at timestamptz);",
    "create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);",
    "create table public.users(id uuid primary key,auth_user_id uuid,status text,display_name text);",
    "create table public.roles(id uuid primary key,code text);create table public.permissions(id uuid primary key,code text);create table public.role_permissions(role_id uuid,permission_id uuid);",
    "create table public.locations(id uuid primary key,account_id uuid,name text);",
    "create table public.salon_memberships(salon_id uuid,user_id uuid,status text,role_id uuid);",
    "create table public.account_memberships(account_id uuid,user_id uuid,status text,role_id uuid);",
    "create table public.staff(id uuid primary key,salon_id uuid,account_user_id uuid,user_id uuid,is_active boolean,display_name text);",
    "create table public.customers(id uuid primary key,location_id uuid,customer_user_id uuid,name text);",
    "create table public.bookings(id uuid primary key,salon_id uuid,staff_id uuid,customer_id uuid,updated_at timestamptz default now(),status text,confirmation_status text,start_at timestamptz,salon_timezone_snapshot text);",
    "create table public.booking_lines(booking_id uuid,assigned_staff_id uuid,service_name_snapshot text,display_order integer,line_total numeric);",
    "create table public.financial_input_events(id uuid primary key,salon_id uuid,kind text,source_id uuid,business_date date,created_at timestamptz default now(),before_values jsonb,after_values jsonb,event_action text,actor_id uuid,note text,actor_name text);",
    "create table public.financial_input_event_staff(event_id uuid,staff_id uuid,salon_id uuid,kind text,before_values jsonb,after_values jsonb,note text,actor_name text,event_action text,business_date date);",
    "create table public.payroll_live_change_history(id uuid,salon_id uuid,source_table text,before_values jsonb,after_values jsonb,actor_id uuid);",
    "create table public.app_notifications(id uuid primary key default gen_random_uuid(),recipient_user_id uuid,salon_id uuid,recipient_kind text,notification_type text,booking_id uuid,title text,body text,href text,read_at timestamptz,created_at timestamptz default now(),event_key text,forum_topic_id uuid);",
    "create unique index notice_event on public.app_notifications(recipient_user_id,event_key) where event_key is not null;",
    "create table public.notification_preferences(user_id uuid,category text,enabled boolean,updated_at timestamptz default now());",
    "create table public.account_security_preferences(user_id uuid primary key,login_alerts_enabled boolean default true,updated_at timestamptz default now());",
    "create table public.account_login_sessions(id uuid primary key,user_id uuid,revoked_at timestamptz,last_seen_at timestamptz default now());",
    "create table public.account_login_activity(id uuid primary key default gen_random_uuid(),user_id uuid,activity_type text,created_at timestamptz default now());",
    "create table public.user_blocks(blocker_user_id uuid,blocked_user_id uuid);",
    "create table public.forum_topics(id uuid,author_id uuid,deleted_at timestamptz);create table public.forum_replies(id uuid,topic_id uuid,author_id uuid,deleted_at timestamptz);",
    "create table public.customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text);",
    "create table public.pos_tickets(id uuid primary key,salon_id uuid,status text,ticket_number integer,total numeric);",
    "create table public.pos_live_drafts(token text,salon_id uuid,status text,customer jsonb,updated_at timestamptz,total numeric);",
    "create table public.reward_requests(id uuid primary key,visit_id uuid,salon_id uuid,user_id uuid,status text,customer_consented boolean,quote text,expires_at timestamptz,revision integer,offer jsonb,draft_token text);",
    "create table public.reward_ledger(id uuid primary key,salon_id uuid,user_id uuid,ticket_id uuid,delta integer);",
    "create table public.gift_cards(id uuid primary key,salon_id uuid,owner_id uuid,status text,balance integer,generation integer);",
    "create table public.beauty_profiles(id uuid primary key,user_id uuid,visibility text);",
    "create table public.beauty_profile_follows(id uuid primary key,profile_id uuid,user_id uuid,created_at timestamptz default now());",
    "create table public.beauty_posts(id uuid,profile_id uuid,visibility text,moderation_status text,deleted_at timestamptz,created_at timestamptz);",
    "create table public.service_relay_offers(id uuid primary key,staff_id uuid,status text,expires_at timestamptz,visit_id uuid,requested_service_id uuid);",
    "create table public.services(id uuid primary key,name text,base_price numeric);",
    // Only the authenticated-principal boundary is injected. Access, type,
    // privacy, legacy defaults and delivery below use actual source functions.
    "create function public.current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;",
    "alter table public.app_notifications enable row level security;grant select on public.app_notifications to authenticated;create policy baseline_inbox_self on public.app_notifications for select to authenticated using(recipient_user_id=public.current_public_user_id());",
  ].join("\n"));
  const helpers = [
    ["202610020003_notification_center.sql", "notification_category"],
    ["202610020003_notification_center.sql", "notification_delivery_enabled"],
    ["20261008233001_review_case_communication.sql", "filter_notification_preference"],
    ["20261030100000_history_notification_semantics.sql", "classify_financial_input_event"],
    ["20261030100000_history_notification_semantics.sql", "financial_input_staff_recipient"],
    ["20261030100000_history_notification_semantics.sql", "financial_notice_text"],
    ["20261030100000_history_notification_semantics.sql", "financial_notice_money"],
    ["20261030100000_history_notification_semantics.sql", "financial_input_notice_summary"],
    ["20261030100000_history_notification_semantics.sql", "financial_notice_suppressed"],
    ["202610140002_user_blocking.sql", "social_users_blocked"],
    ["202608210006_account_lifecycle_phase3.sql", "lifecycle_user_is_salon_owner"],
    ["20261109223100_forum_notification_visibility.sql", "forum_notification_blocked"],
    ["202610020005_notification_following_and_arrivals.sql", "enqueue_following_notification_digest"],
  ];
  for (const [file, name] of helpers) await db.exec(await sourceFunction(file, name));
  await db.exec("create trigger notification_preference_delivery before insert on public.app_notifications for each row execute function public.filter_notification_preference()");
  for (const file of ["20261202010000_notification_preferences.sql", "20261202040000_notification_inbox.sql", "20261202050000_notification_delivery.sql", "20261202060000_notification_event_coverage.sql", "20261202070000_notification_security_events.sql"]) {
    await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  }
  return db;
  } catch (error) { await db.close(); throw error; }
}

const forward="supabase/migrations/20261209233000_notification_event_source_reference.sql";
test("real gift source column: reproduce badge failure, then preserve gift ownership, follow privacy and reward consent",{timeout:60000},async t=>{
 const db=await actualFixture();
 const owner=id(1),other=id(2),salon=id(10),card=id(20),profile=id(30),follow=id(31),visit=id(40),customer=id(41),request=id(42);
 const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
 const visible=async(type,recipient=owner)=>scalar("select public.notification_recipient_can_access(n) from app_notifications n where notification_type=$1 and recipient_user_id=$2 limit 1",[type,recipient]);
 const badge=()=>scalar("select count(*)::integer from app_notifications n where n.recipient_user_id=$1 and n.read_at is null and public.notification_recipient_can_access(n) and public.notification_channel_enabled(n.recipient_user_id,public.notification_effective_preference_type(n),'in_app',n.salon_id)",[owner]);
 try{
  // The former minimal fixture omitted this canonical column and masked 42702.
  await db.exec("alter table public.gift_cards add column source text");
  await db.query("insert into users values($1,$2,'active','Kim'),($3,$4,'active','Mai')",[owner,id(3),other,id(4)]);
  await db.query("insert into locations values($1,$2,'Synthetic salon')",[salon,id(11)]);
  await db.query("select set_config('test.actor',$1,false)",[owner]);
  await db.query("insert into gift_cards(id,salon_id,owner_id,status,balance,generation,source) values($1,$2,$3,'active',2500,1,'purchased')",[card,salon,owner]);
  assert.equal(await scalar("select count(*)::integer from app_notifications where notification_type='gift_received'"),1);
  await t.test("actual coverage/access and badge fail on the ambiguous baseline",async()=>{
   for(const query of [()=>visible('gift_received'),badge]){
    await assert.rejects(query(),e=>e.code==='42702' && /source.*ambiguous/i.test(e.message));
   }
  });
  const snapshot=()=>scalar("select jsonb_build_object('cards',(select jsonb_agg(to_jsonb(g) order by id) from gift_cards g),'notices',(select jsonb_agg(to_jsonb(n) order by id) from app_notifications n))");
  const before=await snapshot();
  const metadata=()=>scalar("select jsonb_build_object('owner',proowner,'acl',proacl::text,'definer',prosecdef,'volatility',provolatile,'config',proconfig) from pg_proc where oid='public.notification_event_coverage_visible(public.app_notifications)'::regprocedure");
  const authority=await metadata();
  await db.exec(await readFile(forward,'utf8'));
  await t.test("owned gift is visible; wrong and revoked owner are rejected without row mutation",async()=>{
   assert.equal(await visible('gift_received'),true);assert.equal(await badge(),1);
   assert.equal(await scalar("select public.notification_event_coverage_visible(jsonb_populate_record(n,jsonb_build_object('recipient_user_id',$1::uuid))) from app_notifications n where notification_type='gift_received'",[other]),false);
   assert.deepEqual(await snapshot(),before,"migration and read-only coverage/badge do not change balance, ownership, notification/read state");
   assert.deepEqual(await metadata(),authority,"owner, ACL, definer, stability and search path stay unchanged");
   await db.query("update gift_cards set owner_id=$1 where id=$2",[other,card]);
   assert.equal(await visible('gift_received',owner),false,"old recipient loses access after a real ownership transfer in the synthetic domain");
   assert.equal(await visible('gift_received',other),true);
   for(const role of ['anon','authenticated']) assert.equal(await scalar("select has_function_privilege($1,'public.notification_event_coverage_visible(public.app_notifications)','EXECUTE')",[role]),false);
  });
  await t.test("profile follows retain real blocked/private/current-user checks",async()=>{
   await db.query("insert into beauty_profiles values($1,$2,'public')",[profile,owner]);
   await db.query("insert into beauty_profile_follows(id,profile_id,user_id) values($1,$2,$3)",[follow,profile,other]);
   assert.equal(await visible('profile_followed'),true);
   await db.query("insert into user_blocks values($1,$2)",[owner,other]);
   assert.equal(await visible('profile_followed'),false);
   await db.query("delete from user_blocks where blocker_user_id=$1 and blocked_user_id=$2",[owner,other]);
   await db.query("update beauty_profiles set visibility='self' where id=$1",[profile]);
   assert.equal(await visible('profile_followed'),false);
   await db.query("update beauty_profiles set visibility='public' where id=$1",[profile]);
   await db.query("update users set status='suspended' where id=$1",[other]);
   assert.equal(await visible('profile_followed'),false);
   await db.query("update users set status='active' where id=$1",[other]);
   assert.equal(await visible('profile_followed'),true);
  });
  await t.test("reward revision, checkout and confirmed-consent visibility remain canonical",async()=>{
   await db.query("insert into customers values($1,$2,$3,'Fixture customer')",[customer,salon,owner]);
   await db.query("insert into customer_visits values($1,$2,$3,'waiting')",[visit,salon,customer]);
   await db.query("insert into reward_requests(id,visit_id,salon_id,user_id,status,customer_consented,quote,expires_at,revision,offer) values($1,$2,$3,$4,'requested',false,'fixture-quote',now()+interval '1 hour',1,$5)",[request,visit,salon,owner,{title:'Fixture reward'}]);
   assert.equal(await visible('reward_suggested'),true);
   await db.query("update customer_visits set status='checkout' where id=$1",[visit]);
   await db.query("insert into pos_live_drafts values('fixture-draft',$1,'draft',$2,now(),50)",[salon,{id:customer}]);
   await db.query("update reward_requests set draft_token='fixture-draft',revision=2 where id=$1",[request]);
   assert.equal(await visible('reward_confirmation_requested'),true);
   assert.equal(await visible('reward_suggested'),false,"old revision remains hidden");
   await db.query("update reward_requests set customer_consented=true,status='confirmed' where id=$1",[request]);
   assert.equal(await visible('reward_confirmation_requested'),false);
   assert.equal(await scalar("select customer_consented from reward_requests where id=$1",[request]),true);
   assert.equal(await scalar("select count(*)::integer from reward_ledger"),0,"notification reads do not invent points");
  });
  await t.test("rerun preserves exact definition and unexpected preimage is rejected",async()=>{
   const definition=await scalar("select pg_get_functiondef('public.notification_event_coverage_visible(public.app_notifications)'::regprocedure)");
   await db.exec(await readFile(forward,'utf8'));
   assert.equal(await scalar("select pg_get_functiondef('public.notification_event_coverage_visible(public.app_notifications)'::regprocedure)"),definition);
   const changed=definition.replace('where g.id=v_source_id and g.owner_id=n.recipient_user_id','where g.id=v_source_id and g.owner_id is not distinct from n.recipient_user_id');
   assert.notEqual(changed,definition);await db.exec(changed);
   await assert.rejects(db.exec(await readFile(forward,'utf8')),/Unexpected notification coverage source preimage/);
   await db.exec('rollback');
   assert.equal(await scalar("select pg_get_functiondef('public.notification_event_coverage_visible(public.app_notifications)'::regprocedure)"),changed,"unexpected definition remains untouched");
  });
 }finally{await db.close();}
});

