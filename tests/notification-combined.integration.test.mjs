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

test("actual SQL 100+400+500+600+700 composes: delayed own-staff reason, person feed, revocation and session-bound provider claims", { timeout: 30000 }, async () => {
  const db = await actualFixture();
  const person = id(1), other = id(2), authPerson = id(3), authOther = id(4), ownerRole = id(90);
  const salonA = id(10), salonB = id(20), staffA = id(30), staffB = id(31), booking = id(40);
  const ticket = id(50), financial = id(60), ownNotice = id(100), loginNotice = id(101), ownerNotice = id(102), staffNotice = id(103);
  const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
  try {
    await db.query("select set_config('test.actor',$1,false)", [person]);
    await db.query("insert into auth.users(id,encrypted_password,email) values($1,'fixture-hash-old','person@example.invalid'),($2,'fixture-other','other@example.invalid')", [authPerson,authOther]);
    await db.query("insert into public.users values($1,$2,'active','Kim'),($3,$4,'active','Mai')", [person,authPerson,other,authOther]);
    await db.query("insert into public.roles values($1,'OWNER')", [ownerRole]);
    await db.query("insert into public.locations values($1,$2,'Fixture A'),($3,$4,'Fixture B')", [salonA,id(11),salonB,id(21)]);
    await db.query("insert into public.salon_memberships values($1,$2,'active',$3)", [salonA,person,ownerRole]);
    await db.query("insert into public.staff values($1,$2,$3,null,true,'Kim A'),($4,$5,null,$6,true,'Kim B')", [staffA,salonA,person,staffB,salonB,authPerson]);
    await db.query("insert into public.account_login_sessions(id,user_id) values($1,$2)", [id(5),person]);
    await db.query("insert into auth.sessions(id,user_id) values($1,$2)", [id(6),authPerson]);
    await db.query("select public.notification_register_device($1,$2,$3,$4,$5,'production','authorized','fixture')", [person,id(5),id(6),id(7),"a".repeat(64)]);
    await db.query("select public.set_notification_delivery_settings($1)", [{ quiet_enabled:false, sensitive_preview:true }]);
    for (const channel of ["in_app","device"]) {
      await db.query("select public.set_notification_type_preference('financial_input_updated.owner_manager',$1,false)", [channel]);
      await db.query("select public.set_notification_type_preference('financial_input_updated.staff',$1,true)", [channel]);
    }
    await db.query("insert into public.pos_tickets values($1,$2,'closed',1042,50)", [ticket,salonA]);
    await db.query("insert into public.financial_input_events(id,salon_id,kind,source_id,business_date,before_values,after_values,event_action,actor_id) values($1,$2,'ticket',$3,current_date,$4,$5,'updated',$6)", [financial,salonA,ticket,{status:"closed",service_total:950},{status:"closed",service_total:999},other]);
    const moneyBefore = await scalar("select row_to_json(t)::text from public.pos_tickets t where id=$1", [ticket]);
    await db.exec("begin");
    await db.query("insert into public.app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,title,body,href,event_key) values($1,$2,$3,'owner_manager','financial_input_updated','Ticket 1042 updated','Other Staff SECRET: ticket-wide $999.00','/staff/today',$4)", [ownNotice,person,salonA,"financial-input-owner:"+financial+":"+person]);
    assert.equal(await scalar("select count(*)::integer from public.app_notifications where id=$1",[ownNotice]),1,"owner OFF must not drop an audit before staff-link creation");
    assert.equal(await scalar("select count(*)::integer from public.notification_delivery_outbox where notification_id=$1",[ownNotice]),1,"queue captures late-resolved financial reason");
    assert.equal(await scalar("select notification_effective_preference_type(n) from public.app_notifications n where id=$1",[ownNotice]),"financial_input_updated.owner_manager");
    await db.query("insert into public.financial_input_event_staff(event_id,staff_id,salon_id,kind,before_values,after_values,event_action,business_date) values($1,$2,$3,'ticket',$4,$5,'updated',current_date)",[financial,staffA,salonA,{service_total:45},{service_total:50}]);
    await db.exec("commit");
    assert.equal(await scalar("select notification_effective_preference_type(n) from public.app_notifications n where id=$1",[ownNotice]),"financial_input_updated.staff");
    const claims = (await db.query("select * from public.claim_notification_deliveries(20,'production')")).rows;
    assert.equal(claims.length,1);assert.equal(claims[0].notification_id,ownNotice);
    const prepared = await scalar("select public.prepare_notification_delivery($1,$2)",[claims[0].id,claims[0].claim_id]);
    assert.equal(prepared.notification_id,ownNotice);
    assert.equal(prepared.body.includes("SECRET"),false,"combined own-staff push cannot echo an owner-wide body even when amounts are enabled");
    await db.query("select public.finish_notification_delivery($1,$2,'accepted','fixture-no-provider',false)",[claims[0].id,claims[0].claim_id]);
    const target = await scalar("select public.notification_open_target($1)",[ownNotice]);
    assert.equal(target.recipient_kind,"staff");assert.match(target.href,/\/staff\/my-work\?inputEvent=/);
    await db.query("insert into public.bookings(id,salon_id,status,confirmation_status,start_at,salon_timezone_snapshot) values($1,$2,'scheduled','pending',now()+interval '1 day','America/Chicago')",[booking,salonA]);
    await db.query("insert into public.app_notifications(id,recipient_user_id,recipient_kind,notification_type,title,href) values($1,$2,'customer','login_alert','New sign in','/settings')",[loginNotice,person]);
    await db.query("insert into public.app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,booking_id,title,href) values($1,$2,$3,'owner_manager','public_booking_created',$4,'Booking at Fixture A','/bookings')",[ownerNotice,person,salonA,booking]);
    await db.query("insert into public.service_relay_offers(id,staff_id,status,expires_at) values($1,$2,'offered',now()+interval '5 minutes')",[id(80),staffB]);
    await db.query("insert into public.app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,title,href,event_key) values($1,$2,$3,'staff','service_relay_offer','Kim B has an offer','/staff/my-work',$4)",[staffNotice,person,salonB,"service-relay:"+id(80)]);
    await db.query("insert into public.app_notifications(recipient_user_id,recipient_kind,notification_type,title,href) values($1,'customer','login_alert','Other person','/settings')",[other]);
    const feed = await scalar("select public.notification_feed('customer',$1,null,false,null,null,50)",[salonB]);
    assert.deepEqual(new Set(feed.items.map(row=>row.id)),new Set([ownNotice,loginNotice,ownerNotice,staffNotice]),"active role/salon does not hide other valid person contexts");
    await db.query("update public.staff set is_active=false where id=$1",[staffB]);
    assert.equal(await scalar("select public.notification_open_target($1)",[staffNotice]),null,"removed staff cannot open a stale assignment");
    await db.query("update public.salon_memberships set status='removed' where salon_id=$1",[salonA]);
    assert.equal(await scalar("select public.notification_open_target($1)",[ownerNotice]),null,"former owner cannot open the owner-only booking");
    // The remaining Staff reason survives removing only the Owner role.
    const formerOwner = await scalar("select public.notification_open_target($1)",[ownNotice]);
    assert.equal(formerOwner?.recipient_kind,"staff");
    assert.match(formerOwner.body,/\$45\.00.*\$50\.00/);
    assert.equal(formerOwner.body.includes("999.00"),false);assert.equal(formerOwner.body.includes("SECRET"),false);
    const formerFeed = await scalar("select public.notification_feed('staff',null,null,false,null,null,50)");
    assert.equal(formerFeed.items.find(row=>row.id===ownNotice).body,formerOwner.body);
    await db.exec("set role authenticated");
    assert.equal((await db.query("select id from public.app_notifications where id=$1",[ownNotice])).rows.length,0,"former owner cannot bypass the safe record by selecting the raw owner row");
    await db.exec("reset role");
    await db.query("update auth.users set encrypted_password='fixture-hash-new' where id=$1",[authPerson]);
    const security = (await db.query("select * from public.app_notifications where notification_type='security_account_changed'")).rows;
    assert.equal(security.length,1,"actual authentication transition emits a person-wide security event after losing an Owner role");
    assert.equal(security[0].recipient_user_id,person);
    assert.equal(JSON.stringify(security).includes("fixture-hash"),false);
    assert.equal(JSON.stringify(security).includes("person@example.invalid"),false);
    await db.query("delete from auth.sessions where id=$1",[id(6)]);
    assert.equal((await db.query("select * from public.claim_notification_deliveries(20,'production')")).rows.length,0,"revoked auth session prevents all stale provider work");
    assert.equal(await scalar("select row_to_json(t)::text from public.pos_tickets t where id=$1",[ticket]),moneyBefore,"notification processing never mutates financial state");
    await db.query("insert into public.financial_input_events(id,salon_id,kind,source_id,business_date,before_values,after_values,event_action,actor_id) values($1,$2,'ticket',$3,current_date,$4,$5,'updated',$6)", [id(61),salonA,ticket,{service_total:30},{service_total:40},person]);
    await db.query("insert into public.app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,title,href,event_key) values($1,$2,$3,'owner_manager','financial_input_updated','Own action','/staff/today',$4)",[id(110),person,salonA,'financial-input-owner:'+id(61)+':'+person]);
    assert.notEqual(await scalar("select read_at from app_notifications where id=$1",[id(110)]),null,"server-confirmed self-financial action is recorded as read");
    assert.equal(await scalar("select count(*)::int from notification_delivery_outbox where notification_id=$1",[id(110)]),0,"self-financial action does not queue a duplicate phone alert");
    await db.query("update financial_input_events set kind='payroll_settings' where id=$1",[financial]);
    const payTarget=await scalar("select notification_open_target($1)",[ownNotice]);
    assert.match(payTarget.href,/tab=payroll&payPeriodStart=/,"pay changes open the exact pay period");

    assert.equal(await scalar("select read_at is null from app_notifications where id=$1",[security[0].id]),true,"security events are not self-suppressed");
    const definition = await scalar("select pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure)");
    assert.match(definition,/financial_notice_suppressed/);assert.match(definition,/forum_notification_blocked/);assert.match(definition,/notification_event_coverage_visible/);
  } finally { await db.close(); }
});

test("Daily 800 access-extension preimage composes with actual Coverage 600 (not a reconciliation fixture)", { timeout: 30000 }, async () => {
  const db = await actualFixture();
  try {
    // Execute the actual shared-access extension and its actual typed predicate,
    // without claiming to test Daily's separate canonical reconciliation graph.
    await db.exec(await sourceFunction("20261202080000_notification_daily_summary.sql", "notification_daily_difference_relevant"));
    const daily = await readFile("supabase/migrations/20261202080000_notification_daily_summary.sql", "utf8");
    const guard = daily.match(/do \$daily_access\$[\s\S]*?end \$daily_access\$;/)?.[0];
    assert.ok(guard);
    await db.exec(guard);
    const definition = (await db.query("select pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure) as definition")).rows[0].definition;
    for (const name of ["financial_notice_suppressed", "forum_notification_blocked", "notification_event_coverage_visible", "notification_daily_difference_relevant"]) assert.equal(definition.split(name).length - 1, 1, name + " retained exactly once");
  } finally { await db.close(); }
});
