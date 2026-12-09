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

const guardFile = "20261209230000_notification_summary_preference_guard.sql";
async function verifiedFixture() {
  const db = await actualFixture();
  try {
    await db.exec("alter table public.account_login_sessions add column auth_user_id uuid,add column auth_session_id uuid;create schema reylumi_security;create table reylumi_security.denied_legacy_sessions(auth_session_id uuid primary key)");
    await db.exec(await readFile("supabase/migrations/20261202100000_notification_verified_sessions.sql", "utf8"));
    return db;
  } catch (error) { await db.close(); throw error; }
}

test("actual summary consent is rechecked at claim and final prepare without changing ordinary delivery", { timeout: 60000 }, async t => {
  const db = await verifiedFixture();
  const person=id(1), other=id(2), authPerson=id(3), authOther=id(4), ticket=id(50);
  const scalar=async (sql, params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
  const setting=async (user,settings)=>{
    await db.query("select set_config('test.actor',$1,false)",[user]);
    return scalar("select public.set_notification_delivery_settings($1)",[settings]);
  };
  const claim=async()=> (await db.query("select * from public.claim_notification_deliveries(20,'production')")).rows;
  const current=async row=>scalar("select public.notification_delivery_claim_current($1,$2)",[row.id,row.claim_id]);
  const prepare=async row=>scalar("select public.prepare_notification_delivery($1,$2)",[row.id,row.claim_id]);
  let own, peer;
  try {
    await db.query("insert into auth.users(id) values($1),($2)",[authPerson,authOther]);
    await db.query("insert into public.users values($1,$2,'active','Kim'),($3,$4,'active','Mai')",[person,authPerson,other,authOther]);
    await db.query("insert into auth.sessions(id,user_id) values($1,$2),($3,$4)",[id(6),authPerson,id(16),authOther]);
    await db.query("insert into account_login_sessions(id,user_id,auth_user_id,auth_session_id) values($1,$2,$3,$4),($5,$6,$7,$8)",[id(5),person,authPerson,id(6),id(15),other,authOther,id(16)]);
    for(const [user,login,session,installation,token] of [[person,id(5),id(6),id(7),"a"],[other,id(15),id(16),id(17),"b"]]) {
      await db.query("select public.notification_register_device($1,$2,$3,$4,$5,'production','authorized','fixture')",[user,login,session,installation,token.repeat(64)]);
      await setting(user,{quiet_enabled:false,morning_summary:true});
      await db.query("insert into app_notifications(id,recipient_user_id,recipient_kind,notification_type,title,href) values($1,$2,'customer','login_alert','Fixture sign in','/settings')",[user===person?id(100):id(101),user]);
    }
    await db.query("insert into pos_tickets values($1,$2,'closed',1042,50)",[ticket,id(10)]);
    await db.exec("update notification_delivery_outbox set state='deferred',quiet_window_end=now()-interval '5 minutes'");
    const summaries=await claim();
    assert.equal(summaries.length,2,"actual deferred processing creates one summary per person/window");
    assert.ok(summaries.every(row=>row.summary_id && !row.notification_id));
    own=summaries.find(row=>row.token.startsWith('a'));peer=summaries.find(row=>row.token.startsWith('b'));

    await t.test("reproduces the shipped gap, then patches the exact two functions",async()=>{
      await setting(person,{morning_summary:false});
      assert.equal(await current(own),true,"baseline accepts an already claimed summary after OFF");
      assert.equal((await prepare(own)).summary_id,own.summary_id,"baseline final prepare also ignores the revoked switch");
      const beforeRows=await scalar("select jsonb_agg(to_jsonb(n) order by id) from app_notifications n");
      const money=await scalar("select to_jsonb(t) from pos_tickets t where id=$1",[ticket]);
      const functions=async()=> (await db.query("select oid::regprocedure::text as signature,proowner,proacl::text,prosecdef,provolatile from pg_proc where oid in ('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure,'public.claim_notification_deliveries(integer,text)'::regprocedure) order by oid")).rows;
      const permissions=await functions();
      await db.exec(await readFile("supabase/migrations/"+guardFile,"utf8"));
      assert.equal(await current(own),false);
      assert.equal(await prepare(own),null,"final payload is withdrawn even if worker claimed before OFF");
      assert.equal(await current(peer),true,"one person's opt-out never revokes another person's summary");
      assert.equal((await prepare(peer)).summary_id,peer.summary_id);
      assert.deepEqual(await functions(),permissions,"function owner, worker-only ACL, stability and definer boundary survive");
      for(const role of ['anon','authenticated']) {
        assert.equal(await scalar("select has_function_privilege($1,'public.claim_notification_deliveries(integer,text)','EXECUTE')",[role]),false);
        assert.equal(await scalar("select has_function_privilege($1,'public.prepare_notification_delivery(uuid,uuid)','EXECUTE')",[role]),false);
      }
      assert.deepEqual(await scalar("select jsonb_agg(to_jsonb(n) order by id) from app_notifications n"),beforeRows,"patch/current/prepare do not change read state or account notification records");
      assert.deepEqual(await scalar("select to_jsonb(t) from pos_tickets t where id=$1",[ticket]),money,"financial state stays unchanged");
      const definitions=await scalar("select string_agg(pg_get_functiondef(oid),'' order by oid) from pg_proc where oid in ('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure,'public.claim_notification_deliveries(integer,text)'::regprocedure)");
      await db.exec(await readFile("supabase/migrations/"+guardFile,"utf8"));
      assert.equal(await scalar("select string_agg(pg_get_functiondef(oid),'' order by oid) from pg_proc where oid in ('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure,'public.claim_notification_deliveries(integer,text)'::regprocedure)"),definitions,"guard application is idempotent");
    });

    await t.test("OFF prevents pending and retry claims; ON restores only eligible work",async()=>{
      await db.query("update notification_delivery_outbox set state='accepted' where id=$1",[peer.id]);
      for(const state of ['pending','retry']) {
        await db.query("update notification_delivery_outbox set state=$2,available_at=now(),claim_id=null where id=$1",[own.id,state]);
        const attempts=await scalar("select attempts from notification_delivery_outbox where id=$1",[own.id]);
        assert.deepEqual(await claim(),[],state+" summary cannot be claimed after OFF");
        assert.equal(await scalar("select attempts from notification_delivery_outbox where id=$1",[own.id]),attempts);
      }
      await setting(person,{morning_summary:true});
      [own]=await claim();
      assert.ok(own?.summary_id,"still relevant/unread summary can be claimed after explicit ON");
      assert.ok(await prepare(own));
      await setting(person,{morning_summary:false});
      assert.equal(await prepare(own),null,"OFF between claim and I/O also blocks a re-enabled summary");
    });

    await t.test("ordinary notifications obey independent device/type/master and DND switches",async()=>{
      await db.query("insert into app_notifications(id,recipient_user_id,recipient_kind,notification_type,title,href) values($1,$2,'customer','login_alert','New fixture sign in','/settings')",[id(102),person]);
      const rows=await claim();assert.equal(rows.length,1);
      const ordinary=rows[0];assert.equal(ordinary.notification_id,id(102));assert.equal(ordinary.summary_id,null);
      assert.equal(await current(ordinary),true,"morning-summary OFF does not disable ordinary device delivery");
      await setting(person,{device_enabled:false});assert.equal(await prepare(ordinary),null);
      await setting(person,{device_enabled:true});
      await db.query("select public.set_notification_type_preference('login_alert','device',false)");
      assert.equal(await prepare(ordinary),null,"type OFF is never bypassed by a summary guard");
      await db.query("select public.set_notification_type_preference('login_alert','device',true)");
      await db.exec("update notification_delivery_settings set quiet_enabled=true,time_zone='UTC',quiet_start=(now() at time zone 'UTC'-interval '1 hour')::time,quiet_end=(now() at time zone 'UTC'+interval '1 hour')::time where user_id='"+person+"'");
      assert.equal(await prepare(ordinary),null,"active DND is still checked immediately before sending");
      await setting(person,{quiet_enabled:false});assert.ok(await prepare(ordinary));
      await db.query("update notification_delivery_outbox set state='accepted' where id=$1",[ordinary.id]);
    });

    await t.test("read state, current person consent and verified-session revocation remain effective",async()=>{
      await setting(person,{morning_summary:true});
      assert.ok(await prepare(own));
      await setting(person,{device_enabled:false});assert.equal(await prepare(own),null,"summary cannot bypass device master OFF");
      await setting(person,{device_enabled:true});
      await db.query("select public.set_notification_type_preference('login_alert','device',false)");
      assert.equal(await prepare(own),null,"summary cannot bypass its underlying event's type OFF");
      await db.query("select public.set_notification_type_preference('login_alert','device',true)");
      await db.query("update app_notifications set created_at=now()-interval '25 hours' where id=$1",[id(100)]);
      assert.equal(await prepare(own),null,"expired events never become morning payloads");
      await db.query("update app_notifications set created_at=now() where id=$1",[id(100)]);
      await db.query("update users set status='suspended' where id=$1",[person]);
      assert.equal(await prepare(own),null,"current recipient access and verified account state still apply");
      await db.query("update users set status='active' where id=$1",[person]);
      await db.query("update app_notifications set read_at=now() where id=$1",[id(100)]);
      assert.equal(await prepare(own),null,"viewing the only event removes its summary payload");
      await db.query("update app_notifications set read_at=null where id=$1",[id(100)]);
      await db.query("update account_login_sessions set revoked_at=now() where id=$1",[id(5)]);
      assert.equal(await current(own),false);assert.equal(await prepare(own),null);
      await db.query("update account_login_sessions set revoked_at=null where id=$1",[id(5)]);
      await db.query("insert into reylumi_security.denied_legacy_sessions values($1)",[id(6)]);
      assert.equal(await prepare(own),null,"actual denied-session table is enforced");
      await db.query("delete from reylumi_security.denied_legacy_sessions where auth_session_id=$1",[id(6)]);
      await db.query("delete from auth.sessions where id=$1",[id(6)]);
      assert.equal(await prepare(own),null,"deleted canonical auth session cannot send");
    });
  } finally { await db.close(); }
});

test("summary guard fails closed on unexpected preimage and rolls back earlier function changes", { timeout:60000 }, async()=>{
  const db=await verifiedFixture();
  const scalar=async sql=>Object.values((await db.query(sql)).rows[0])[0];
  try {
    const before=await scalar("select pg_get_functiondef('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure)");
    const claim=await scalar("select pg_get_functiondef('public.claim_notification_deliveries(integer,text)'::regprocedure)");
    await db.exec(claim.replaceAll('from notification_summaries s join app_notifications n','from public.notification_summaries s join app_notifications n'));
    await assert.rejects(db.exec(await readFile("supabase/migrations/"+guardFile,"utf8")),/Unexpected notification summary predicate/);
    await db.exec("rollback");
    assert.equal(await scalar("select pg_get_functiondef('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure)"),before,"a mismatched second predicate cannot leave the first function partially patched");
    await db.exec(claim);
    await db.exec(await readFile("supabase/migrations/"+guardFile,"utf8"));
    const patched=await scalar("select pg_get_functiondef('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure)");
    const predicate="exists(select 1 from notification_summaries s join app_notifications n on n.id=any(s.event_ids) where s.id=q.summary_id and n.notification_type !~ '(like|share|follow|promotion|advert)' and notification_delivery_relevant(n))";
    const duplicate=patched.replace('where q.id=p_id','where (true or '+predicate+') and q.id=p_id');
    assert.notEqual(duplicate,patched);
    await db.exec(duplicate);
    await assert.rejects(db.exec(await readFile("supabase/migrations/"+guardFile,"utf8")),/Unexpected notification summary predicate/);
    await db.exec("rollback");
    assert.equal(await scalar("select pg_get_functiondef('public.notification_delivery_claim_current(uuid,uuid)'::regprocedure)"),duplicate,"one guarded and one unguarded predicate must not be accepted as an idempotent preimage");
  } finally { await db.close(); }
});
// This isolated fixture uses real 100/400/500/600/700 SQL, copied from the
// combined integration fixture to avoid importing/running its unrelated tests.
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

