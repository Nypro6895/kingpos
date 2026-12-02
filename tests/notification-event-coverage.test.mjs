import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PGlite } = require("@electric-sql/pglite");
test("thin event producers observe committed state, preserve privacy and never invent pending earnings", async () => {
  const db = new PGlite();
  const a = "00000000-0000-4000-8000-000000000001", b = "00000000-0000-4000-8000-000000000002";
  const salon = "10000000-0000-4000-8000-000000000001", visit = "20000000-0000-4000-8000-000000000001";
  const customer = "30000000-0000-4000-8000-000000000001", request = "40000000-0000-4000-8000-000000000001", ticket = "50000000-0000-4000-8000-000000000001";
  const card = "60000000-0000-4000-8000-000000000001", profile = "70000000-0000-4000-8000-000000000001";
  const follow = "80000000-0000-4000-8000-000000000001";
  try {
    await db.exec([
      "create role anon;create role authenticated;create role service_role;",
      "create table public.users(id uuid primary key,status text,display_name text);",
      "create table public.locations(id uuid primary key,name text);",
      "create table public.customers(id uuid primary key,location_id uuid,customer_user_id uuid);",
      "create table public.customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text);",
      "create table public.pos_tickets(id uuid primary key,salon_id uuid,status text,ticket_number integer);",
      "create table public.reward_requests(id uuid primary key,visit_id uuid,salon_id uuid,user_id uuid,status text,customer_consented boolean,quote text,expires_at timestamptz,revision integer,offer jsonb,draft_token text);",
      "create table public.pos_live_drafts(token text,salon_id uuid,status text,customer jsonb,updated_at timestamptz,total numeric);",
      "create table public.reward_ledger(id uuid primary key,salon_id uuid,user_id uuid,ticket_id uuid,delta integer);",
      "create table public.gift_cards(id uuid primary key,salon_id uuid,owner_id uuid,status text,balance integer,generation integer,seed text,credential_hash text);",
      "create table public.beauty_profiles(id uuid primary key,user_id uuid,visibility text);",
      "create table public.beauty_profile_follows(id uuid primary key,profile_id uuid,user_id uuid);",
      "create table public.notification_type_catalog(notification_type text primary key,source_type text,device_default boolean);",
      "create table public.app_notifications(id uuid default gen_random_uuid(),salon_id uuid,recipient_user_id uuid,recipient_kind text,notification_type text,title text,body text,href text,event_key text);",
      "create unique index notice_event on public.app_notifications(recipient_user_id,event_key) where event_key is not null;",
      "create function public.current_public_user_id() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;",
      "create function public.social_users_blocked(uuid,uuid) returns boolean language sql stable as $$ select coalesce(current_setting('test.blocked',true),'false')='true' $$;",
      "create function public.forum_notification_blocked(n public.app_notifications) returns boolean language sql stable as $$ select false $$;",
      "create function public.notification_recipient_can_access(n public.app_notifications) returns boolean language sql stable as $$ select not public.forum_notification_blocked(n) $$;",
      "create function public.notification_visible_to_actor(n public.app_notifications) returns boolean language sql stable as $$ select n.recipient_user_id=current_public_user_id() and public.notification_recipient_can_access(n) $$;",
      "insert into public.users values('" + a + "','active','An'),('" + b + "','active','Kim');",
      "insert into public.locations values('" + salon + "','Fixture Salon');",
      "insert into public.customers values('" + customer + "','" + salon + "','" + a + "');",
      "insert into public.customer_visits values('" + visit + "','" + salon + "','" + customer + "','waiting');",
      "insert into public.pos_tickets values('" + ticket + "','" + salon + "','closed',1042);",
    ].join("\n"));
    const originalFollowing = await readFile("supabase/migrations/202610020005_notification_following_and_arrivals.sql", "utf8");
    await db.exec(originalFollowing.match(/create or replace function public.enqueue_following_notification_digest[\s\S]*?end;\$\$;/)[0]);
    await db.exec(await readFile("supabase/migrations/20261202060000_notification_event_coverage.sql", "utf8"));
    const followingDefinition = (await db.query("select pg_get_functiondef('public.enqueue_following_notification_digest(integer)'::regprocedure) as definition")).rows[0].definition;
    assert.match(followingDefinition,/left join notification_preferences/);
    assert.match(followingDefinition,/public.notification_delivery_enabled/);
    assert.match(followingDefinition,/profile.visibility='public'/);
    await db.query("select set_config('test.actor',$1,false)", [a]);
    const count = async type => (await db.query("select count(*)::integer as amount from public.app_notifications where notification_type=$1", [type])).rows[0].amount;
    await db.query("insert into public.reward_requests values($1,$2,$3,$4,'requested',false,null,now()+interval '1 hour',1,$5,null)", [request,visit,salon,a,{title:"$5 off"}]);
    assert.equal(await count("reward_confirmation_requested"),0);
    await db.query("update public.reward_requests set quote='private-quote',revision=2 where id=$1",[request]);
    assert.equal(await count("reward_confirmation_requested"),0,"waiting visit suggestion is not an urgent checkout consent");
    assert.equal(await count("reward_suggested"),1);
    await db.query("update public.customer_visits set status='checkout' where id=$1",[visit]);
    await db.query("insert into public.pos_live_drafts values('fixture-token',$1,'draft',$2,now(),45)",[salon,{id:customer}]);
    await db.query("update public.reward_requests set quote='private-quote-2',draft_token='fixture-token',revision=3 where id=$1",[request]);
    assert.equal(await count("reward_confirmation_requested"),1);
    await db.query("update public.reward_requests set quote=quote,revision=revision where id=$1",[request]);
    assert.equal(await count("reward_confirmation_requested"),1);
    await db.query("update public.reward_requests set status='confirmed',customer_consented=true,revision=3 where id=$1",[request]);
    assert.equal(await count("reward_confirmed"),1);
    assert.equal(await count("reward_points_earned"),0,"confirmation is not settlement");
    await db.query("insert into public.reward_ledger values('90000000-0000-4000-8000-000000000001',$1,$2,null,50)",[salon,a]);
    assert.equal(await count("reward_points_earned"),0,"read/welcome balance is not a paid earning");
    await db.query("insert into public.reward_ledger values('90000000-0000-4000-8000-000000000002',$1,$2,$3,50)",[salon,a,ticket]);
    assert.equal(await count("reward_points_earned"),1);
    await db.query("insert into public.gift_cards values($1,$2,null,'active',2500,1,'DO_NOT_LEAK_SEED','DO_NOT_LEAK_HASH')",[card,salon]);
    assert.equal(await count("gift_received"),0,"unclaimed card has no invented recipient");
    await db.query("update public.gift_cards set owner_id=$1,generation=2 where id=$2",[a,card]);
    assert.equal(await count("gift_claimed"),1);
    const notices = JSON.stringify((await db.query("select title,body,href,event_key from public.app_notifications")).rows);
    assert.equal(notices.includes("DO_NOT_LEAK"),false); assert.equal(notices.includes("private-quote"),false);
    await db.query("insert into public.beauty_profiles values($1,$2,'public')",[profile,b]);
    await db.query("insert into public.beauty_profile_follows values($1,$2,$3)",[follow,profile,a]);
    assert.equal(await count("profile_followed"),1);
    await db.query("select set_config('test.actor',$1,false)",[b]);
    assert.equal((await db.query("select public.notification_visible_to_actor(n) as ok from public.app_notifications n where notification_type='profile_followed'")).rows[0].ok,true);
    await db.query("select set_config('test.blocked','true',false)");
    assert.equal((await db.query("select public.notification_visible_to_actor(n) as ok from public.app_notifications n where notification_type='profile_followed'")).rows[0].ok,false,"block applies to existing history as well");
    await db.query("insert into public.beauty_profile_follows values('80000000-0000-4000-8000-000000000002',$1,$2)",[profile,a]);
    assert.equal(await count("profile_followed"),1);
    await db.query("select set_config('test.blocked','false',false)");
    await db.query("update public.beauty_profiles set visibility='self' where id=$1",[profile]);
    assert.equal((await db.query("select public.notification_visible_to_actor(n) as ok from public.app_notifications n where notification_type='profile_followed'")).rows[0].ok,false);
    await db.query("select set_config('test.actor',$1,false)",[a]);
    assert.equal((await db.query("select public.notification_event_coverage_visible(n) as ok from public.app_notifications n where notification_type='reward_confirmation_requested'")).rows[0].ok,false,"stale consent request is hidden after confirmation");
    await db.exec("create function public.fixture_fail_notification() returns trigger language plpgsql as $$ begin if new.notification_type='reward_confirmed' then raise exception 'fixture provider-independent storage outage';end if;return new;end $$;create trigger fixture_failure before insert on public.app_notifications for each row execute function public.fixture_fail_notification()");
    await db.query("update public.reward_requests set status='requested',customer_consented=false,revision=4 where id=$1",[request]);
    await db.query("update public.reward_requests set status='confirmed',customer_consented=true,revision=5 where id=$1",[request]);
    assert.equal((await db.query("select status from public.reward_requests where id=$1",[request])).rows[0].status,"confirmed","ancillary failure must not undo domain consent");
    assert.equal((await db.query("select sum(delta)::integer as balance from public.reward_ledger")).rows[0].balance,100,"notification observer never changes money or points");
  } finally { await db.close(); }
});
