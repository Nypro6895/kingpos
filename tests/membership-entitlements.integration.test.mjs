import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {baseMigrations,ids,readCampaignMigration,readCampaignNotificationPrerequisite} from './fixtures/campaign-cumulative-db.mjs';

const {owner,viewer,salon,post,campaign}=ids;
const otherSalon='10000000-0000-0000-0000-000000000002';
const read=name=>readCampaignMigration(name);
const functionSql=(file,name)=>{
 const found=read(file).match(new RegExp(`create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\$\\$;`));
 assert.ok(found,`${file}: ${name}`);return found[0];
};
const laterCampaignMigrations=['20261021040000_campaign_expiry_settlement.sql','20261021050000_campaign_accounting_read.sql',
 '20261021060000_campaign_credit_queue_progress.sql','20261021070000_campaign_pause_lifecycle.sql',
 '20261021080000_campaign_admin_pause_status.sql','20261021090000_campaign_pending_claim_demand.sql',
 '20261021100000_campaign_paused_reserve_lifecycle.sql','20261021110000_campaign_credit_demand_and_budget.sql',
 '20261023190000_campaign_run_again.sql',
 '20261106140000_campaign_period_unused_credit_return.sql'];

async function fixture(){
 const db=new PGlite({extensions:{pgcrypto}});
 try{
  // Real Campaign migrations over the same disposable prerequisite schema as
  // its cumulative accounting suite; external cron/network is excluded.
  const source=fs.readFileSync('tests/fixtures/campaign-cumulative-db.mjs','utf8');
  const bootstrap=source.match(/await db\.exec\(`([\s\S]*?)`\);/)[1];
  await db.exec(bootstrap.replace(/\$\{(owner|viewer|salon)\}/g,(_,key)=>ids[key]));
  await db.exec(readCampaignNotificationPrerequisite());
  for(const name of [...baseMigrations,...laterCampaignMigrations])await db.exec(read(name));
  await db.exec(`create schema extensions;create extension pgcrypto with schema extensions;
   alter table users add column status text default 'active';
   alter table locations add column phone text;alter table locations add column city text;
   create or replace function current_public_user_id() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
   create function user_is_salon_member(p uuid) returns boolean language sql as $$select lifecycle_user_is_salon_owner(p,current_public_user_id(),false)$$;
   create or replace function platform_admin_has_permission(p text) returns boolean language sql as $$select p=any(string_to_array(coalesce(current_setting('test.permissions',true),''),','))$$;
   create or replace function platform_admin_require_permission(p text) returns table(actor_user_id uuid) language plpgsql as $$begin if not platform_admin_has_permission(p) then raise exception 'Permission denied';end if;return query select '${owner}'::uuid;end$$;
   create table if not exists platform_admin_audit_logs(actor_user_id uuid,action text,target_type text,target_id uuid,reason text,after_data jsonb);
   create table staff(salon_id uuid,account_user_id uuid,is_active boolean);
   insert into locations(id,status,account_id,name) values('${otherSalon}','active','${salon}','Other salon');
   create table market_billing_catalog(plugin_id text primary key,publisher text,published boolean,fulfillment_ready boolean);
   insert into market_billing_catalog select p,'Reylumi',true,true from unnest(array['booking-policy','booking-deposit','checkin-receipt','tax-company','booksms','vietnamese-language','print-check']) p;
   create table customers(id uuid primary key,location_id uuid,name text,phone text);
   create table customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text,origin_metadata jsonb,checked_in_at timestamptz,appointment_id uuid,source text,ticket_id uuid);
   create table pos_live_drafts(id uuid primary key,salon_id uuid,token text,status text);
   create function get_salon_business_timezone(uuid) returns text language sql as $$select 'America/Chicago'::text$$;
   create function customer_visit_requested_services_json(uuid) returns jsonb language sql as $$select '[]'::jsonb$$;
   select set_config('test.actor','${owner}',false);
   select set_config('test.permissions','admin.membership.read,admin.membership.configure,admin.membership.manage',false);
  `);
  await db.exec(read('202611030001_reylumi_membership_admin.sql'));
  await db.exec(read('202611030002_membership_desktop_settings.sql'));
  await db.exec(read('20261009130031_booking_policy_plugin.sql'));
  await db.exec(read('202610080006_vietnamese_market_plugin.sql'));
  const deposit=read('20261009140031_booking_deposit_plugin.sql');
  await db.exec(deposit.slice(0,deposit.indexOf('alter table public.bookings'))+'commit;');
  for(const name of ['booking_deposit_save','public_booking_deposit','booking_deposit_install'])await db.exec(functionSql('20261009140031_booking_deposit_plugin.sql',name));
  await db.exec(read('202610080007_checkin_receipt_plugin.sql'));
  for(const name of ['personal_qr_ensure_receipt_for_visit','issue_checkin_receipt'])await db.exec(functionSql('20261025200000_qr_flow_integration.sql',name));
  await db.exec(functionSql('20261025170000_staff_scan_workspace.sql','staff_scan_available'));
  const tax=read('20261009210001_tax_company_plugin.sql');
  await db.exec(tax.slice(0,tax.indexOf('create policy tax_connected_runs'))+'commit;');
  const sms=read('20261011130001_system_messaging_booksms.sql');
  await db.exec(sms.slice(0,sms.indexOf('alter table market_billing_catalog'))+'commit;');
  const trials=read('20261103201759_market_plugin_trials.sql');
  await db.exec(trials.slice(0,trials.indexOf('-- Complete the BookSMS card path'))+'commit;');
  await db.exec(`create table check_writer_subscriptions(salon_id uuid primary key,paid_until timestamptz,payment_owner uuid,trial_ends_at timestamptz,trial_owner uuid);`);
  await db.exec(functionSql('20261103204157_check_writer_trial.sql','check_writer_assert'));
  await db.exec(read('20261110180000_salon_language_choices.sql'));
  await db.exec(read('202611240002_membership_entitlements.sql'));
  const rpc=async(name,args=[]) => (await db.query(`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) value`,args)).rows[0].value;
  const command=async values=>rpc('reylumi_membership_command',[JSON.stringify({request_id:randomUUID(),reason:'Local entitlement validation',...values})]);
  const config=(await rpc('reylumi_membership_workspace')).plans.find(p=>p.key==='growth').config;
  config.monthly_cents=4900;config.annual_cents=49000;config.enrollment_open=true;
  config.allowances.sms={amount:5,period:'month',rollover:2,overage_cents:null};
  config.allowances.campaign={amount:200,period:'month',rollover:50,overage_cents:null};
  await command({action:'publish_plan',key:'growth',revision:2,config});
  await command({action:'set_selling',key:'growth',revision:3,selling:true});
  const version=(await rpc('reylumi_membership_workspace')).plans.find(p=>p.key==='growth').published_version;
  const grant=async({starts_at=new Date(Date.now()-60000).toISOString(),months=1,...rest}={})=>command({action:'grant',salon_id:salon,key:'growth',version_id:version,source:'gift',months,starts_at,...rest});
  const {membership_id:term}=await grant();
  await rpc('reylumi_membership_runtime',[salon]);
  return {db,rpc,command,grant,term};
 }catch(error){await db.close();throw error;}
}

test('membership opens only released official plugins and keeps scoped authorization and independent paid access', {timeout:120000},async t=>{
 const {db,rpc,command,term}=await fixture();
 try{
  const memberActive=plugin=>rpc('reylumi_membership_plugin_active',[salon,plugin]);
  await t.test('fresh grant has neutral settings rows and no paid subscription, installation, provider config or card',async()=>{
   for(const table of ['booking_policy_subscriptions','booking_deposit_subscriptions','checkin_receipt_subscriptions','tax_company_subscriptions','booksms_subscriptions']){
    const row=(await db.query(`select paid_until,stripe_subscription,payment_owner from ${table} where salon_id=$1`,[salon])).rows[0];
    assert.deepEqual(row,{paid_until:null,stripe_subscription:null,payment_owner:null});
   }
   const row=(await db.query('select installed,encrypted_config from booksms_subscriptions where salon_id=$1',[salon])).rows[0];
   assert.deepEqual(row,{installed:false,encrypted_config:null});
  });
  await t.test('catalog publication and fulfillment gates; names alone cannot make a third-party or future plugin official',async()=>{
   const runtime=await rpc('reylumi_membership_runtime',[salon]);assert.equal(runtime.active,true);assert.ok(runtime.plugins.includes('booksms'));
   await db.exec("insert into market_billing_catalog values('external-demo','Reylumi',true,true)");
   assert.equal(await memberActive('external-demo'),false);assert.equal(await memberActive('unreleased-plugin'),false);
   await db.exec("update market_billing_catalog set published=false where plugin_id='booksms'");assert.equal(await memberActive('booksms'),false);
   await db.exec("update market_billing_catalog set published=true,fulfillment_ready=false where plugin_id='booksms'");assert.equal(await memberActive('booksms'),true,'published BookSMS can use versioned membership quota while separate paid purchases remain closed');
   assert.equal((await rpc('reylumi_membership_runtime',[salon])).plugins.includes('booksms'),true);
   assert.equal((await db.query("select fulfillment_ready from market_billing_catalog where plugin_id='booksms'")).rows[0].fulfillment_ready,false,'membership must not open separate paid sales');
   await db.exec("update market_billing_catalog set fulfillment_ready=false where plugin_id='print-check'");assert.equal(await memberActive('print-check'),false,'other official plugins still require release readiness');
   await db.exec("update market_billing_catalog set fulfillment_ready=true where plugin_id='print-check'");
  });
  await t.test('runtime snapshot, internal helpers and balances cannot be read or spent by unrelated users or anonymous clients',async()=>{
   await db.exec(`select set_config('test.actor','${viewer}',false);select set_config('test.permissions','',false);set role authenticated;`);
   await assert.rejects(rpc('reylumi_membership_runtime',[salon]),/Salon access/);
   await assert.rejects(rpc('reylumi_membership_plugin_active',[salon,'booksms']),/permission denied/);
   await assert.rejects(rpc('reylumi_membership_consume',[salon,'sms',1,'untrusted']),/permission denied/);
   await assert.rejects(db.query('select * from reylumi_membership_usage'),/permission denied/);
   await db.exec('reset role;set role anon');await assert.rejects(rpc('reylumi_membership_runtime',[salon]),/permission denied/);
   await db.exec(`reset role;select set_config('test.actor','${owner}',false);set role authenticated`);
   assert.equal((await rpc('reylumi_membership_runtime',[salon])).active,true);
   await assert.rejects(rpc('reylumi_membership_runtime',[otherSalon]),/Salon access/);
   await db.exec('reset role;set role service_role');assert.equal((await rpc('reylumi_membership_runtime',[salon])).active,true);await db.exec('reset role');
  });
  await t.test('booking rules and deposit retain publish/install/Stripe configuration',async()=>{
   await rpc('booking_policy_save',[salon,'Arrive on time.',true]);assert.equal(await rpc('public_booking_policy',[salon]),'Arrive on time.');
   await rpc('booking_policy_save',[salon,'Arrive on time.',false]);assert.equal(await rpc('public_booking_policy',[salon]),null);
   await db.exec('update market_payment_settings set booking_deposit_test_enabled=false');
   assert.equal(await rpc('public_booking_deposit',[salon]),null);
   await rpc('booking_deposit_install',[salon,true]);await assert.rejects(rpc('booking_deposit_save',[salon,true,'fixed',20,'both']),/connect Stripe/);
   await db.query("update booking_deposit_subscriptions set stripe_account='acct_fixture' where salon_id=$1",[salon]);
   await rpc('booking_deposit_save',[salon,true,'fixed',20,'both']);assert.equal((await rpc('public_booking_deposit',[salon])).testMode,false);
  });
  await t.test('all receipt gates execute real definitions, preserving display pairing, waiting status and salon identity',async()=>{
   const customer=randomUUID(),visit=randomUUID(),display=randomUUID();
   await db.query("insert into customers values($1,$2,'Local customer','+15555550100')",[customer,salon]);
   await db.query("insert into customer_visits(id,salon_id,customer_id,status,origin_metadata,checked_in_at) values($1,$2,$3,'waiting','{\"token\":\"paired\"}',now())",[visit,salon,customer]);
   await db.query("insert into pos_live_drafts values($1,$2,'paired','draft')",[display,salon]);
   assert.equal(await rpc('staff_scan_available',[salon]),true);
   const first=await rpc('issue_checkin_receipt',['paired',visit]);assert.equal(first.visitId,visit);
   assert.equal((await rpc('personal_qr_ensure_receipt_for_visit',[salon,visit])).queueNumber,first.queueNumber);
   assert.equal((await rpc('resolve_checkin_receipt',[salon,visit])).id,visit);
   await assert.rejects(rpc('issue_checkin_receipt',['wrong',visit]),/Invalid customer display/);
   assert.equal(await rpc('resolve_checkin_receipt',[otherSalon,visit]),null);
   await db.query("update customer_visits set status='completed' where id=$1",[visit]);
   await assert.rejects(rpc('issue_checkin_receipt',['paired',visit]),/no longer waiting/);
   assert.equal(await rpc('resolve_checkin_receipt',[salon,visit]),null);
  });
  await t.test('Tax Company and Print Check execute real authorization gates without altering payer fields',async()=>{
   const setup=await rpc('tax_company_settings',[salon,'Local-only-password-123',false]);assert.equal(setup.active,true);
   await db.exec(`select set_config('test.actor','${viewer}',false)`);
   await assert.rejects(rpc('tax_company_settings',[salon,null,false]),/Salon owner/);
   assert.equal(await rpc('tax_company_has_access',[salon]),false);
   assert.ok((await rpc('tax_company_connect',[setup.login_id,'bad-password'])).error);
   assert.equal((await rpc('tax_company_connect',[setup.login_id,'Local-only-password-123'])).salon_id,salon);
   assert.equal(await rpc('tax_company_has_access',[salon]),true);
   await assert.rejects(rpc('check_writer_assert',[salon,viewer,true]),/active salon Owner/);
   await rpc('check_writer_assert',[salon,owner,true]);
   await db.exec(`select set_config('test.actor','${owner}',false)`);
  });
  await t.test('membership language entitlement still requires install, staff grant and explicit language consent',async()=>{
   assert.deepEqual(await rpc('salon_language_offers',[salon]),[]);
   await rpc('vietnamese_plugin_set',[salon,true,false,false]);
   await db.exec("update vietnamese_plugin_subscriptions set trial_ends_at=now()-interval '1 day'");
   assert.equal((await rpc('vietnamese_plugin_state',[salon])).active,true);
   assert.equal((await rpc('salon_language_state',[salon])).effective,'en');
   assert.equal((await rpc('salon_language_choose',[salon,'vi'])).effective,'vi');
   await db.query('insert into staff values($1,$2,true)',[salon,viewer]);
   await db.exec(`select set_config('test.actor','${viewer}',false)`);assert.deepEqual(await rpc('salon_language_offers',[salon,true]),[]);
   await db.exec(`select set_config('test.actor','${owner}',false)`);
   await db.exec('begin');
   await db.query('update reylumi_membership_terms set cancelled_at=now() where id=$1',[term]);
   assert.equal((await rpc('salon_language_state',[salon])).effective,'en');
   await db.query("insert into reylumi_membership_terms(salon_id,version_id,starts_at,ends_at,source,amount_cents,reason) select salon_id,version_id,now(),now()+interval '1 month','gift',0,'Local new language activation' from reylumi_membership_terms where id=$1",[term]);
   assert.equal((await rpc('salon_language_state',[salon])).effective,'en','a later membership cannot silently reuse an expired language consent');
   await db.exec('rollback');
  });
  await t.test('scheduled, expired, cancelled and suspended terms cannot open a plugin; paid subscription remains independent',async()=>{
   for(const changed of ["starts_at=now()+interval '1 day',ends_at=now()+interval '1 month'","starts_at=now()-interval '2 months',ends_at=now()-interval '1 day'","cancelled_at=now()"]){
    await db.exec('begin');await db.query(`update reylumi_membership_terms set ${changed} where id=$1`,[term]);
    assert.equal(await memberActive('booksms'),false);assert.equal((await rpc('reylumi_membership_runtime',[salon])).active,false);
    await assert.rejects(rpc('check_writer_assert',[salon,owner,true]),/Activate Check Writer/);await db.exec('rollback');
   }
   await db.exec("update locations set status='suspended'");assert.equal(await memberActive('booksms'),false);await db.exec("update locations set status='active'");
   await db.query('update booking_policy_subscriptions set paid_until=now()+interval \'1 year\',published=true where salon_id=$1',[salon]);
   await db.exec("select set_config('test.permissions','admin.membership.read,admin.membership.manage',false)");
   await command({action:'cancel',membership_id:term});
   assert.equal(await rpc('public_booking_policy',[salon]),'Arrive on time.');assert.equal(await memberActive('booksms'),false);
  });
 }finally{await db.close();}
});

test('BookSMS uses membership segments, idempotent reservations/refunds and separate paid quota without underflow', {timeout:120000},async()=>{
 const {db,rpc,term}=await fixture();
 try{
  await db.exec("update market_billing_catalog set fulfillment_ready=false where plugin_id='booksms'");
  const balance=async()=>Number((await db.query("select b.amount+coalesce(sum(l.delta),0) n from reylumi_membership_buckets b left join reylumi_membership_ledger l on l.bucket_id=b.id where b.membership_id=$1 and b.resource='sms' and b.starts_at<=now() and b.ends_at>now() group by b.id",[term])).rows[0].n);
  const reserve=(reference,segments=1)=>rpc('booksms_reserve_send',[salon,false,reference,segments]);
  await rpc('booksms_save',[owner,salon,true,'encrypted-local-fixture',{enabled:true,confirmation:true,reminders:false}]);
  assert.equal(await rpc('booksms_has_access',[salon]),true);assert.equal((await rpc('booksms_owner_state',[salon])).active,true);
  assert.equal((await db.query("select fulfillment_ready from market_billing_catalog where plugin_id='booksms'")).rows[0].fulfillment_ready,false);
  assert.equal(await reserve('first',3),true);assert.equal(await balance(),2);
  assert.equal(await reserve('first',3),false);assert.equal(await balance(),2,'replayed message cannot send or debit again');
  assert.equal(await reserve('too-large',3),false);assert.equal(await balance(),2);
  assert.equal(await reserve('last',2),true);assert.equal(await balance(),0);assert.equal(await reserve('exhausted'),false);
  await assert.rejects(reserve('invalid',0),/Invalid SMS/);
  assert.equal(await rpc('booksms_reserve_send',[salon,true,'reminder',1]),false,'reminder opt-out remains effective');
  assert.equal(await rpc('booksms_release_send',[salon,'first']),true);assert.equal(await balance(),3);
  assert.equal(await rpc('booksms_release_send',[salon,'first']),true);assert.equal(await balance(),3,'definite provider rejection refunded once');
  assert.equal(await rpc('booksms_release_send',[otherSalon,'last']),false,'cannot refund another salon');
  assert.equal(await reserve('next',3),true);assert.equal(await balance(),0);
  await db.query('update booksms_subscriptions set paid_until=now()+interval \'1 month\',monthly_limit=1 where salon_id=$1',[salon]);
  assert.equal(await reserve('paid-fallback'),true);assert.equal(await reserve('paid-exhausted'),false);
  assert.equal(await balance(),0);assert.equal((await db.query('select sends from booksms_usage')).rows[0].sends,1);
  assert.equal(await rpc('booksms_release_send',[salon,'paid-fallback']),true);assert.equal((await db.query('select sends from booksms_usage')).rows[0].sends,0);
  await db.query('update reylumi_membership_terms set cancelled_at=now() where id=$1',[term]);
  assert.equal(await reserve('paid-after-cancel'),true,'separate paid access survives membership cancellation');
  await db.exec("update booksms_subscriptions set paid_until=now()-interval '1 day'");assert.equal(await reserve('no-entitlement'),false);
  await db.exec('set role authenticated');await assert.rejects(reserve('untrusted'),/permission denied/);await assert.rejects(rpc('booksms_release_send',[salon,'last']),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});

test('Campaign membership credit preserves purchased balances through funding, delivery, cap changes, refund and renewal', {timeout:120000},async t=>{
 const {db,rpc,term}=await fixture();
 try{
  await db.query("insert into salon_profile_looks values($1,$2,'Local manicure','Test','published',$3,false,null)",[post,salon,owner]);
  await rpc('campaign_plugin_set',[salon,owner,true]);
  await db.exec('update campaign_wallets set available_credits=100');
  await rpc('campaign_create_versioned',[1,campaign,salon,owner,'salon_profile_look',post,'city','Milwaukee','United States','Wisconsin','Milwaukee',500,3,300,true,false]);
  const wallet=async()=>(await db.query('select available_credits,reserved_credits from campaign_wallets where salon_id=$1',[salon])).rows[0];
  const balance=async()=>Number((await db.query("select b.amount+coalesce(sum(l.delta),0) n from reylumi_membership_buckets b left join reylumi_membership_ledger l on l.bucket_id=b.id where b.membership_id=$1 and b.resource='campaign' and b.starts_at<=now() and b.ends_at>now() group by b.id",[term])).rows[0].n);
  await t.test('fund combines plan and purchased credit, cannot replay or underflow',async()=>{
   await assert.rejects(rpc('campaign_credit_fund',[campaign,salon,viewer,true]),/owner workspace/);assert.equal(await balance(),200);
   assert.equal(await rpc('campaign_credit_fund',[campaign,salon,owner,true]),'pending_review');
   assert.deepEqual(await wallet(),{available_credits:0,reserved_credits:300});assert.equal(await balance(),0);
   assert.equal(await rpc('campaign_credit_fund',[campaign,salon,owner,true]),'pending_review');assert.equal(await balance(),0);
  });
  await t.test('lowering a funded cap returns purchased reserve first; raising it consumes restored membership allowance',async()=>{
   await rpc('campaign_set_credit_limit',[salon,owner,campaign,150,true]);
   assert.deepEqual(await wallet(),{available_credits:100,reserved_credits:150});assert.equal(await balance(),50);
   await rpc('campaign_set_credit_limit',[salon,owner,campaign,250,true]);
   assert.deepEqual(await wallet(),{available_credits:50,reserved_credits:250});assert.equal(await balance(),0);
  });
  await t.test('actual delivery consumes membership reserve first; rejection returns only unused plan and original paid credits',async()=>{
   await rpc('owner_campaign_review',[campaign,true]);await db.exec("update owner_campaigns set starts_at=now()-interval '1 day'");
   assert.equal(await rpc('owner_campaign_admit',[campaign,'a'.repeat(64),'view',{country:'US',state:'WI',city:'Milwaukee'},viewer,randomUUID()]),true);
   await rpc('owner_campaign_change',[campaign,salon,owner,'cancel']);
   assert.deepEqual(await wallet(),{available_credits:100,reserved_credits:0});assert.equal(await balance(),199);
   await rpc('owner_campaign_change',[campaign,salon,owner,'cancel']);assert.equal(await balance(),199);
  });
  await t.test('expired plan refunds stay in the original bucket and cannot turn into purchased wallet credit',async()=>{
   const next=randomUUID(),nextPost=randomUUID();
   await db.query("insert into salon_profile_looks values($1,$2,'Other look','Test','published',$3,false,null)",[nextPost,salon,owner]);
   await rpc('campaign_create_versioned',[1,next,salon,owner,'salon_profile_look',nextPost,'city','Milwaukee','United States','Wisconsin','Milwaukee',500,3,250,true,false]);
   await rpc('campaign_credit_fund',[next,salon,owner,true]);assert.equal(await balance(),0);
   await db.query('update reylumi_membership_terms set cancelled_at=now() where id=$1',[term]);
   await rpc('owner_campaign_change',[next,salon,owner,'cancel']);assert.deepEqual(await wallet(),{available_credits:100,reserved_credits:0});
   assert.equal((await rpc('reylumi_membership_runtime',[salon])).active,false);
  });
 }finally{await db.close();}
});

test('usable plan credit prevents automatic order/claim and renews without buying; cancelled credit cannot fund a new period', {timeout:120000},async()=>{
 const {db,rpc,term}=await fixture();
 try{
  await db.query("insert into salon_profile_looks values($1,$2,'Local manicure','Test','published',$3,false,null)",[post,salon,owner]);
  await rpc('campaign_plugin_set',[salon,owner,true]);
  await db.query("update campaign_wallets set available_credits=0,auto_topup_enabled=true,payment_owner=$1,stripe_customer='cus_local',stripe_payment_method='pm_local' where salon_id=$2",[owner,salon]);
  await rpc('campaign_create_versioned',[1,campaign,salon,owner,'salon_profile_look',post,'city','Milwaukee','United States','Wisconsin','Milwaukee',500,3,150,true,true]);
  assert.equal(await rpc('campaign_credit_has_active_demand',[salon,owner]),false);
  assert.equal(await rpc('campaign_credit_order',[salon,owner,500,true]),null,'no purchase intent while package can fund the ad');
  await db.query('update reylumi_membership_terms set cancelled_at=now() where id=$1',[term]);
  const order=await rpc('campaign_credit_order',[salon,owner,500,true]);assert.ok(order,'ordinary opted-in paid fallback still creates intent when no plan credit');
  await db.query('update reylumi_membership_terms set cancelled_at=null where id=$1',[term]);
  assert.equal(await rpc('campaign_credit_claim',[order]),null,'unclaimed automatic intent cannot charge after usable membership appears');
  assert.deepEqual((await db.query('select status,provider_reference,claim_payload from campaign_credit_orders where id=$1',[order])).rows[0],{status:'pending',provider_reference:null,claim_payload:null});
  await rpc('campaign_credit_fund',[campaign,salon,owner,true]);
  await rpc('owner_campaign_review',[campaign,true]);
  await db.exec("update owner_campaigns set ends_at=now(),starts_at=now()-interval '1 day'");
  await rpc('campaign_credit_close_expired',[salon]);
  assert.equal(await rpc('campaign_credit_renew',[campaign]),true,'next eligible period consumes returned plan allowance without a purchase');
  assert.equal(await rpc('campaign_credit_renew',[campaign]),false,'replayed renewal cannot reserve twice');
  assert.deepEqual((await db.query('select available_credits,reserved_credits from campaign_wallets')).rows[0],{available_credits:0,reserved_credits:150});
  await db.query('update reylumi_membership_terms set cancelled_at=now() where id=$1',[term]);
  await db.exec("update owner_campaigns set ends_at=now(),starts_at=now()-interval '1 day'");
  await rpc('campaign_credit_close_expired',[salon]);
  assert.equal(await rpc('campaign_credit_renew',[campaign]),false,'returned cancelled allowance is not available for another period');
  assert.deepEqual((await db.query('select available_credits,reserved_credits from campaign_wallets')).rows[0],{available_credits:0,reserved_credits:0});
  await db.exec('update campaign_wallets set available_credits=150');
  assert.equal(await rpc('campaign_credit_renew',[campaign]),true,'purchased wallet remains independent and can fund the period');
 }finally{await db.close();}
});

test('consumption binds resource, units and salon to its reference; anchored allowance rollover stays capped', {timeout:120000},async()=>{
 const {db,rpc,term}=await fixture();
 try{
  assert.equal(await rpc('reylumi_membership_consume',[salon,'sms',2,'local:first']),true);
  assert.equal(await rpc('reylumi_membership_consume',[salon,'sms',2,'local:first']),true);
  assert.equal((await rpc('reylumi_membership_runtime',[salon])).balances.find(b=>b.resource==='sms').balance,3);
  await assert.rejects(rpc('reylumi_membership_consume',[salon,'sms',3,'local:first']),/different values/);
  await assert.rejects(rpc('reylumi_membership_consume',[otherSalon,'sms',2,'local:first']),/different values/);
  assert.equal(await rpc('reylumi_membership_consume',[salon,'sms',4,'local:excess']),false);
  const historical=randomUUID();
  await db.query("insert into reylumi_membership_terms(id,salon_id,version_id,starts_at,ends_at,source,amount_cents,reason) select $1,$2,version_id,now()-interval '2 months',now()+interval '10 months','gift',0,'Local historical rollover' from reylumi_membership_terms where id=$3",[historical,otherSalon,term]);
  await db.exec('set role service_role');
  const state=await rpc('reylumi_membership_runtime',[otherSalon]);assert.equal(state.balances.find(b=>b.resource==='sms').balance,7);
  assert.equal(state.balances.find(b=>b.resource==='campaign').balance,250);
  await db.exec('reset role');
  assert.equal(await rpc('reylumi_membership_consume',[otherSalon,'sms',7,'local:rollover']),true);
  assert.equal(await rpc('reylumi_membership_consume',[otherSalon,'sms',1,'local:rollover-exhausted']),false);
 }finally{await db.close();}
});

test('admin membership automatically activates plugins and removal revokes activation', {timeout:120000}, async t=>{
 const {db,rpc,command,grant,term}=await fixture();
 try {
  const phone=read('20261009150032_service_relay_phone_checkin.sql');
  await db.exec(phone.slice(0,phone.indexOf('create function public.service_relay_entry'))+'commit;');
  await db.exec(functionSql('20261009150032_service_relay_phone_checkin.sql','service_relay_entry'));
  await db.exec("alter table salon_market_plugins drop constraint salon_market_plugins_plugin_id_check;alter table salon_market_plugins add constraint salon_market_plugins_plugin_id_check check(plugin_id in ('service-relay','campaigns','payroll-data-download'))");
  await db.exec(read('20261130231000_membership_automatic_activation.sql'));
  await t.test('backfill supplies activation without trials, billing, messages or payment requirements',async()=>{
   const runtime=await rpc('reylumi_membership_runtime',[salon]);
   assert.equal(runtime.managed,true);assert.equal(runtime.active,true);
   assert.equal(runtime.plugins.length,10);
   await db.exec("update market_billing_catalog set fulfillment_ready=false where plugin_id='print-check'");
   assert.equal(await rpc('reylumi_membership_plugin_active',[salon,'print-check']),true,'membership activation is independent of separate paid sales readiness');
   assert.equal(await rpc('staff_scan_available',[salon]),true);
   const customer=randomUUID(),visit=randomUUID();
   await db.query("insert into customers values($1,$2,'Local customer','+15555550101')",[customer,salon]);
   await db.query("insert into customer_visits(id,salon_id,customer_id,status,origin_metadata,checked_in_at) values($1,$2,$3,'waiting','{\"token\":\"paired-auto\"}',now())",[visit,salon,customer]);
   await db.query("insert into pos_live_drafts values($1,$2,'paired-auto','draft')",[randomUUID(),salon]);
   assert.ok(await rpc('service_relay_entry',['paired-auto']),'real Phone Checkin token works without Market install');
   assert.equal(await rpc('service_relay_entry',['unknown-pairing']),null);
   await rpc('issue_checkin_receipt',['paired-auto',visit]);
   assert.equal((await rpc('resolve_checkin_receipt',[salon,visit])).id,visit);
   await rpc('booking_policy_save',[salon,'Automatic membership rules',true]);
   assert.equal(await rpc('public_booking_policy',[salon]),'Automatic membership rules');
   assert.equal(await rpc('campaign_plugin_installed',[salon]),true);
   const installed=(await db.query('select plugin_id from reylumi_effective_market_plugins where salon_id=$1 order by plugin_id',[salon])).rows.map(x=>x.plugin_id);
   assert.deepEqual(installed,['campaigns','payroll-data-download','service-relay']);
   const vi=await rpc('vietnamese_plugin_state',[salon]);assert.equal(vi.installed,true);assert.equal(vi.active,true);
   assert.ok(Date.parse(vi.trial_ends_at)<=Date.now(),'no automatic trial');
   const sms=await rpc('booksms_owner_state',[salon]);assert.equal(sms.installed,true);assert.equal(sms.active,true);
   assert.equal(await rpc('booksms_has_access',[salon]),false,'no SMS without provider and opt-in');
   assert.equal(await rpc('public_booking_deposit',[salon]),null,'no automatic payment requirement');
   const wallet=(await db.query('select available_credits,auto_topup_enabled,stripe_payment_method from campaign_wallets where salon_id=$1',[salon])).rows[0];
   assert.deepEqual(wallet,{available_credits:0,auto_topup_enabled:false,stripe_payment_method:null});
  });
  await t.test('new grants provision all neutral configuration in the same transaction',async()=>{
   await grant({salon_id:otherSalon});
   assert.equal((await rpc('reylumi_membership_runtime',[otherSalon])).managed,true);
   assert.equal(await rpc('campaign_plugin_installed',[otherSalon]),true);
   assert.equal((await db.query('select count(*)::int n from vietnamese_plugin_subscriptions where salon_id=$1',[otherSalon])).rows[0].n,1);
  });
  await t.test('cancellation revokes backend activation even with old manual installs, paid time and trials',async()=>{
   await db.exec(`insert into salon_market_plugins(salon_id,plugin_id) values('${salon}','service-relay') on conflict do nothing;
    update booksms_subscriptions set installed=true,paid_until=now()+interval '1 month' where salon_id='${salon}';
    update vietnamese_plugin_subscriptions set installed=true,paid_until=now()+interval '1 month' where salon_id='${salon}';
    update checkin_receipt_subscriptions set paid_until=now()+interval '1 month' where salon_id='${salon}';`);
   await command({action:'cancel',membership_id:term});
   const runtime=await rpc('reylumi_membership_runtime',[salon]);assert.equal(runtime.active,false);assert.equal(runtime.managed,true);
   assert.equal(await rpc('staff_scan_available',[salon]),false);
   assert.equal(await rpc('service_relay_entry',['paired-auto']),null,'real Phone Checkin token is inactive after removal');
   assert.equal(await rpc('public_booking_policy',[salon]),null);
   await assert.rejects(rpc('check_writer_assert',[salon,owner,true]),/Activate Check Writer/);
   const visit=(await db.query('select id from customer_visits where salon_id=$1',[salon])).rows[0].id;
   assert.equal(await rpc('resolve_checkin_receipt',[salon,visit]),null);
   assert.equal(await rpc('campaign_plugin_installed',[salon]),false);
   assert.equal((await rpc('vietnamese_plugin_state',[salon])).active,false);
   assert.equal((await rpc('vietnamese_plugin_state',[salon])).installed,false);
   assert.equal((await rpc('booksms_owner_state',[salon])).active,false);
   assert.equal((await rpc('booksms_owner_state',[salon])).installed,false);
   assert.equal((await db.query('select count(*)::int n from reylumi_effective_market_plugins where salon_id=$1',[salon])).rows[0].n,0);
   assert.ok((await db.query('select paid_until from booksms_subscriptions where salon_id=$1',[salon])).rows[0].paid_until,'billing retained');
  });
  await t.test('renewal, overlapping terms and expiry use current membership without reinstalling',async()=>{
   const next=await grant();assert.equal(await rpc('campaign_plugin_installed',[salon]),true);
   const {version_id,starts_at,ends_at}= (await db.query('select version_id,starts_at,ends_at from reylumi_membership_terms where id=$1',[next.membership_id])).rows[0];
   const overlap={membership_id:randomUUID()};
   await db.query("insert into reylumi_membership_terms(id,salon_id,version_id,starts_at,ends_at,source,amount_cents,reason) values($1,$2,$3,$4,$5,'gift',0,'Local overlap validation')",[overlap.membership_id,salon,version_id,starts_at,ends_at]);
   await command({action:'cancel',membership_id:next.membership_id});
   assert.equal(await rpc('campaign_plugin_installed',[salon]),true,'another current term still grants access');
   await db.query("update reylumi_membership_terms set starts_at=now()-interval '2 months',ends_at=now()-interval '1 month' where id=$1",[overlap.membership_id]);
   assert.equal(await rpc('campaign_plugin_installed',[salon]),false,'expiry needs no cleanup job');
  });
  await t.test('anonymous clients cannot read private activation state',async()=>{
   await db.exec('set role anon');
   await assert.rejects(db.query('select * from reylumi_effective_market_plugins'),/permission denied/);
   await assert.rejects(db.query('select * from reylumi_membership_managed_salons'),/permission denied/);
   await assert.rejects(rpc('reylumi_effective_plugin_access',[salon,'service-relay',true]),/permission denied/);
   await db.exec('reset role');
  });
 } finally {await db.close();}
});
