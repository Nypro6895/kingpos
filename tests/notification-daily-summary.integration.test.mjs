import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const salon='00000000-0000-4000-8000-000000000011',owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('Daily difference notifications seed no backlog, use canonical prior entered days, dedupe owners/revisions and honor exact Attention Ignore',{timeout:30000},async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table public.users(id uuid primary key,status text default 'active',display_name text default 'Owner');insert into users(id) values('${owner}'),('${other}');
   create table public.locations(id uuid primary key,name text);insert into locations values('${salon}','King Nails');
   create table public.fixture_owners(salon_id uuid,user_id uuid);insert into fixture_owners values('${salon}','${owner}'),('${salon}','${other}');
   create function public.lifecycle_user_is_salon_owner(s uuid,u uuid,b boolean) returns boolean language sql stable as $$select exists(select 1 from fixture_owners where salon_id=s and user_id=u)$$;
   create function public.financial_input_ticket_owners(s uuid) returns table(user_id uuid) language sql stable as $$select user_id from fixture_owners where salon_id=s$$;
   create function public.get_salon_business_date(uuid) returns date language sql stable as $$select coalesce(nullif(current_setting('fixture.today',true),''),'2099-01-03')::date$$;
   create function public.get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'::text$$;
   create table public.pos_daily_closings(salon_id uuid,report_date date,live_report_entered_at timestamptz,marker text,primary key(salon_id,report_date));
   create table public.financial_input_events(id uuid primary key,salon_id uuid,business_date date,kind text);
   create table public.fixture_canonical_values(salon_id uuid,business_date date,expected numeric,actual numeric,difference numeric,primary key(salon_id,business_date));
   create function public.daily_input_reconciliation_values(s uuid,d date) returns jsonb language sql stable as $$select jsonb_build_object('expectedService',expected,'actualService',actual,'serviceDifference',difference) from fixture_canonical_values where salon_id=s and business_date=d$$;
   create function public.financial_notice_money(n jsonb) returns text language sql immutable as $$select '$'||to_char((n#>>'{}')::numeric,'FM999999990.00')$$;
   create table public.owner_attention_ignored(salon_id uuid,user_id uuid,item_key text);
   create table public.owner_attention_acknowledgments(salon_id uuid,user_id uuid,item_key text,revision text);
   create table public.app_notifications(id uuid primary key default gen_random_uuid(),salon_id uuid,recipient_user_id uuid,recipient_kind text,notification_type text,title text,body text,href text,event_key text,read_at timestamptz);
   create unique index fixture_notice_key on app_notifications(recipient_user_id,event_key) where event_key is not null;
   create table public.notification_type_catalog(notification_type text primary key,source_type text,device_default boolean);
   insert into pos_daily_closings values('${salon}','2099-01-01',now(),'old'),('${salon}','2099-01-02',null,'not-entered');
   insert into fixture_canonical_values values('${salon}','2099-01-01',500,480,-20),('${salon}','2099-01-02',100,90,-10),('${salon}','2099-01-03',200,175,-25);
  `);
  // Apply the actual preceding coverage migration, including its guarded
  // shared-access rewrite, before applying Daily's second guarded extension.
  await db.exec(`create table public.customers(id uuid primary key,location_id uuid,customer_user_id uuid);
   create table public.customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text);
   create table public.pos_tickets(id uuid primary key,salon_id uuid,status text,ticket_number integer);
   create table public.reward_requests(id uuid primary key,visit_id uuid,salon_id uuid,user_id uuid,status text,customer_consented boolean,quote text,expires_at timestamptz,revision integer,offer jsonb,draft_token text);
   create table public.pos_live_drafts(token text,salon_id uuid,status text,customer jsonb,updated_at timestamptz,total numeric);
   create table public.reward_ledger(id uuid primary key,salon_id uuid,user_id uuid,ticket_id uuid,delta integer);
   create table public.gift_cards(id uuid primary key,salon_id uuid,owner_id uuid,status text,balance integer,generation integer);
   create table public.beauty_profiles(id uuid primary key,user_id uuid,visibility text);
   create table public.beauty_profile_follows(id uuid primary key,profile_id uuid,user_id uuid);
   create function public.current_public_user_id() returns uuid language sql stable as $$select '${owner}'::uuid$$;
   create function public.social_users_blocked(uuid,uuid) returns boolean language sql stable as $$select false$$;
   create function public.forum_notification_blocked(n public.app_notifications) returns boolean language sql stable as $$select n.title='blocked-forum-fixture'$$;
   create function public.notification_recipient_can_access(n public.app_notifications) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$select exists(select 1 from users where id=n.recipient_user_id) and not public.forum_notification_blocked(n)$$;
   create function public.notification_visible_to_actor(n public.app_notifications) returns boolean language sql stable security definer as $$select n.recipient_user_id=public.current_public_user_id() and public.notification_recipient_can_access(n)$$;
   create function public.enqueue_following_notification_digest(integer) returns integer language plpgsql as $$begin
    perform count(*) from beauty_profile_follows f join notification_preferences pref on pref.user_id=f.user_id and pref.category='following' and pref.enabled
    join beauty_profiles profile on profile.id=f.profile_id join beauty_posts p on p.profile_id=profile.id
    where f.user_id<>profile.user_id and p.created_at>now()-interval '1 day';return 0;end$$;
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261202060000_notification_event_coverage.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261202080000_notification_daily_summary.sql',import.meta.url),'utf8'));
  const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
  const run=()=>scalar('select notification_enqueue_daily_changes()');
  const accessDefinition=await scalar("select pg_get_functiondef('public.notification_recipient_can_access(public.app_notifications)'::regprocedure)");
  assert.match(accessDefinition,/notification_event_coverage_visible/);assert.match(accessDefinition,/notification_daily_difference_relevant/);
  assert.equal(await scalar('select count(*)::int from notification_daily_checkpoints'),1);
  assert.equal(await run(),0);assert.equal(await scalar('select count(*)::int from app_notifications'),0,'installation never emits old backlog');
  await db.exec(`update pos_daily_closings set marker='unrelated' where report_date='2099-01-01';update notification_daily_pending_dates set available_at=now();`);
  assert.equal(await run(),0,'same canonical figures do not generate another notification');
  await db.exec(`update fixture_canonical_values set actual=470,difference=-30 where business_date='2099-01-01';insert into financial_input_events values('${id(1)}','${salon}','2099-01-01','ticket');update notification_daily_pending_dates set available_at=now();`);
  assert.equal(await run(),2,'one exact daily revision per current Owner, not per ticket/staff line');
  assert.equal(await run(),0,'worker retry sees no new pending revision');
  const notices=(await db.query('select * from app_notifications order by recipient_user_id')).rows;assert.equal(notices.length,2);assert.match(notices[0].title,/Short \$30\.00/);assert.equal(notices[0].href,'/reports?date=2099-01-01#daily-closing');
  assert.equal(await scalar('select notification_daily_difference_relevant(n) from app_notifications n where recipient_user_id=$1',[owner]),true);
  assert.equal(await scalar('select notification_recipient_can_access(n) from app_notifications n where recipient_user_id=$1',[owner]),true);
  const fingerprint=notices[0].event_key.split(':')[3];
  await db.query("insert into owner_attention_acknowledgments values($1,$2,$3,'fixture-revision')",[salon,owner,'closing:2099-01-01:'+fingerprint]);
  assert.equal(await scalar('select notification_daily_difference_relevant(n) from app_notifications n where recipient_user_id=$1',[owner]),false,'Ignore prevents an unseen phone reminder');
  assert.equal(await scalar('select notification_recipient_can_access(n) from app_notifications n where recipient_user_id=$1',[owner]),false,'shared feed, open and worker predicate all honor the same exact Ignore');
  assert.equal(await scalar('select notification_daily_difference_relevant(n) from app_notifications n where recipient_user_id=$1',[other]),true,'another Owner remains independent');
  await db.exec(`update fixture_canonical_values set actual=460,difference=-40 where business_date='2099-01-01';insert into financial_input_events values('${id(2)}','${salon}','2099-01-01','ticket');update notification_daily_pending_dates set available_at=now();`);
  assert.equal(await run(),2,'changed figures resurface after earlier exact Ignore');
  assert.equal(await scalar('select notification_daily_difference_relevant(n) from app_notifications n where id=$1',[notices[0].id]),false,'superseded figure cannot be sent');
  await db.exec(`update fixture_canonical_values set actual=500,difference=0 where business_date='2099-01-01';insert into financial_input_events values('${id(3)}','${salon}','2099-01-01','ticket');update notification_daily_pending_dates set available_at=now();`);
  assert.equal(await run(),0,'balanced day never generates an alert');
  assert.equal(await scalar('select count(*)::int from app_notifications n where notification_daily_difference_relevant(n)'),0);
  await db.exec(`insert into financial_input_events values('${id(4)}','${salon}','2099-01-02','ticket');update notification_daily_pending_dates set available_at=now();`);assert.equal(await run(),0,'unentered report cannot notify');
  await db.exec(`update pos_daily_closings set live_report_entered_at=now() where report_date='2099-01-02';update notification_daily_pending_dates set available_at=now();`);assert.equal(await run(),2,'newly entered completed day is eligible');
  await db.exec(`insert into pos_daily_closings values('${salon}','2099-01-03',now(),'today');update notification_daily_pending_dates set available_at=now();`);assert.equal(await run(),0,'current business day does not notify prematurely');
  assert.equal(await scalar("select count(*)::int from notification_daily_pending_dates where business_date='2099-01-03'"),1);
  await db.exec(`select set_config('fixture.today','2099-01-04',false);update notification_daily_pending_dates set available_at=now();`);assert.equal(await run(),2,'today becomes eligible after business rollover');
  await db.exec(`delete from fixture_owners where user_id='${other}'`);assert.equal(await scalar("select count(*)::int from app_notifications n where recipient_user_id=$1 and notification_daily_difference_relevant(n)",[other]),0,'former Owner denied before phone delivery');
  await db.exec(`update fixture_canonical_values set actual=165,difference=-35 where business_date='2099-01-03';insert into financial_input_events values('${id(5)}','${salon}','2099-01-03','ticket');update notification_daily_pending_dates set available_at=now();`);assert.equal(await run(),1,'only current Owner receives later revision');
  const source=(await db.query('select expected,actual,difference from fixture_canonical_values order by business_date')).rows;
  assert.deepEqual(source.map(x=>Number(x.actual)),[500,90,165],'notification pipeline leaves canonical financial input unchanged');
  assert.equal(await scalar("select device_default from notification_type_catalog where notification_type='daily_report_difference'"),true);
  await db.exec('set role authenticated');await assert.rejects(()=>db.query('select notification_enqueue_daily_changes()'),/permission denied/);await assert.rejects(()=>db.query('select * from notification_daily_checkpoints'),/permission denied/);
 }finally{await db.close();}
});
