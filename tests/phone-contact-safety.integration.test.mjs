import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFileSync('supabase/migrations/' + name + '.sql', 'utf8').replaceAll('\r', '');
function between(source, start, end) {
  const i = source.indexOf(start);
  const j = source.indexOf(end, i + 1);
  assert.ok(i >= 0 && j > i, 'Expected SQL predecessor ' + start);
  return source.slice(i, j);
}

// Private in-memory Postgres only. Use installed recovery, QR, code-discovery,
// phone-policy and delivery definitions; no provider, Vault or live test users.
async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema reylumi_security;
    create function uid(int) returns uuid language sql immutable as $$select ('00000000-0000-4000-8000-'||lpad($1::text,12,'0'))::uuid$$;
    create table auth.users(id uuid primary key,phone text,phone_confirmed_at timestamptz,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
    create table auth.mfa_factors(user_id uuid,phone text,status text,factor_type text);
    create table users(id uuid primary key,auth_user_id uuid,phone text,email text,display_name text,avatar_url text,
      status text default 'active',first_name text,last_name text);
    create table customer_verified_phones(user_id uuid, normalized_phone text);
    create table account_security_preferences(user_id uuid primary key,sms_login_alerts_enabled boolean);
    create table locations(id uuid primary key,name text,account_id uuid,status text default 'active');
    create table salon_settings(salon_id uuid,business_name text);
    create table customers(id uuid primary key,location_id uuid,name text,phone text,email text,customer_user_id uuid);
    create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,customer_user_id uuid,
      start_at timestamptz default now()+interval '2 days',end_at timestamptz default now()+interval '2 days 1 hour',
      status text default 'confirmed',confirmation_status text default 'confirmed',salon_timezone_snapshot text default 'America/Chicago',
      customer_cancellation_token_hash text,day_reset_at timestamptz,deposit_paid_cents int default 2500,
      updated_at timestamptz default '2010-01-01');
    create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at:=now();return new;end$$;
    create trigger set_bookings_updated_at before update on bookings for each row execute function set_updated_at();
    create table conversions(name text);
    create table booking_settings(salon_id uuid primary key,confirmation_email_enabled boolean default true);
    create table booking_message_outbox(id uuid primary key default gen_random_uuid(),salon_id uuid,booking_id uuid references bookings(id),
      channel text,event_key text,recipient text,message text,state text default 'pending',attempts int default 0,
      created_at timestamptz default now(),updated_at timestamptz default now(),detail text,unique(booking_id,channel,event_key));
    create table staff(id uuid primary key default gen_random_uuid(),salon_id uuid,phone text,email text,display_name text,
      first_name text,last_name text,is_active boolean default true,account_user_id uuid,user_id uuid);
    create table staff_salon_connection_requests(id uuid primary key default gen_random_uuid(),salon_id uuid,staff_id uuid,
      initiated_by_user_id uuid,account_user_id uuid,direction text default 'salon_invite',status text default 'pending',
      target_phone_e164 text,target_email_normalized text,token_hash text,connection_method text default 'legacy',
      expires_at timestamptz default now()+interval '1 day',revoked_at timestamptz,created_at timestamptz default now(),updated_at timestamptz);
    create table staff_link_code_secrets(request_id uuid primary key,encrypted_code bytea,verified_by uuid);
    create function booksms_allows(uuid,boolean) returns boolean language sql stable as $$select true$$;
    create function current_public_user_id() returns uuid language sql stable as $$select uid(current_setting('test.actor',true)::int)$$;
    create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select current_public_user_id()=uid(1) and $1=uid(10)$$;
    create function personal_qr_staff_preview(uuid,uuid) returns jsonb language sql stable as $$select jsonb_build_object('userId',$2,'status','available')$$;
    create function booking_edit_message_is_current(text,uuid) returns boolean language sql stable as $$select $1='edit:current' and $2=uid(30)$$;`);
  await db.exec(migration('202608100003_customer_identity_claims').split('create or replace function public.customer_claim_token_hash(')[0]);
  await db.exec(migration('20261210000100_booking_message_manage_link'));
  await db.exec(migration('20261210000400_booking_link_recovery'));
  await db.exec(between(migration('20261025190000_personal_qr'), 'create function public.personal_qr_staff_send(', 'create function public.personal_qr_notify_ready('));
  await db.exec(between(migration('202608180006_staff_connection_phone_identity'), 'create or replace function public.staff_connection_invite_phone_status(', 'create or replace function public.apply_staff_connection_invite_decision('));
  const codes = migration('20261211180000_staff_link_codes');
  await db.exec(between(codes, 'create function public.staff_link_code_email(', 'create index staff_link_code_unlinked_email'));
  await db.exec(between(codes, 'create function public.staff_link_code_verified_contacts(', 'create function public.staff_link_code_require_owner('));
  await db.exec(between(codes, 'create function public.staff_link_code_clear_terminal(', 'create function public.staff_link_code_view('));
  await db.exec(between(codes, 'create function public.staff_link_code_candidates()', 'create function public.staff_link_code_accept('));
  const policy = migration('20261217210000_phone_access_safety');
  await db.exec(between(policy, 'create table reylumi_security.phone_requests (', 'create table reylumi_security.phone_notices ('));
  await db.exec(between(policy, 'create or replace function public.account_phone_available(', 'create function reylumi_security.live_phone_session('));
  // Keep each original function header + trigger entry point. Replace only the
  // work after BEGIN with a counter instead of loading financial dependencies.
  for (const [name, trigger] of [
    ['20261030060000_rewardlumi','reward_capture_booking'],
    ['202610080002_owner_campaigns','owner_campaign_conversion'],
    ['202610080004_campaign_market_credits','campaign_custom_booking_conversion'],
  ]) {
    const original = between(migration(name), 'create function public.' + trigger + '()', 'end $$;');
    assert.equal(original.split('begin\n').length, 2);
    await db.exec(original.split('begin\n')[0] + `begin
      insert into conversions values(tg_name); return new; end $$;
      create trigger ${trigger} after insert or update on bookings for each row execute function ${trigger}();`);
  }
  await db.exec(migration('20261217210300_phone_contact_safety'));
  await db.exec(`
    set test.actor='1';
    insert into auth.users(id,phone,phone_confirmed_at,email,email_confirmed_at) values
     (uid(101),'14695550101',now(),'one@example.invalid',now()), (uid(102),null,null,'two@example.invalid',now());
    insert into users(id,auth_user_id,phone,email,display_name) values
     (uid(1),uid(101),'+14695550101','one@example.invalid','One'),(uid(2),uid(102),null,'two@example.invalid','Two');
    insert into customer_verified_phones values(uid(1),'+14695550101');
    insert into locations(id,name,account_id) values(uid(10),'First',uid(11)),(uid(12),'Second',uid(13));
    insert into customers values
     (uid(20),uid(10),'First','(469) 555-0101','saved@example.invalid',uid(1)),
     (uid(21),uid(12),'Second','+14695550101',null,null),
     (uid(22),uid(10),'Unrelated','+14695550102',null,null),
     (uid(23),uid(12),'Corrected','+14695550103',null,null);
    insert into bookings(id,salon_id,customer_id,customer_user_id,customer_cancellation_token_hash) values
     (uid(30),uid(10),uid(20),uid(1),repeat('a',64)),(uid(31),uid(12),uid(21),null,repeat('b',64)),
     (uid(32),uid(10),uid(22),null,repeat('c',64)),(uid(33),uid(12),uid(23),null,repeat('d',64)),
     (uid(34),uid(12),uid(21),null,repeat('e',64));
    update bookings set day_reset_at=now(),status='cancelled' where id=uid(34);
    truncate conversions;
    insert into staff(id,salon_id,phone,display_name) values(uid(70),uid(10),'+14695550101','Staff');
  `);
  const value = async sql => (await db.query('select ' + sql + ' as v')).rows[0].v;
  return { db, value };
}

test('retirement closes every prior booking capability across salons, retaining financial and delivery facts', async t => {
  const { db, value } = await fixture(t);
  const path = id => value('booking_message_manage_path(uid(' + id + '))');
  const token = id => value('(select customer_cancellation_token_hash from bookings where id=uid(' + id + '))');
  assert.equal(await value("booking_sms_contact_safe(uid(10),uid(30),'+14695550101')"), true);
  assert.equal(await value("booking_sms_contact_safe(uid(12),uid(31),'+14695550101')"), false, 'account-bound number on a guest row');
  assert.equal(await value("booking_sms_contact_safe(uid(10),uid(32),'+14695550102')"), true, 'unclaimed guest contact');
  assert.equal(await value("booking_sms_contact_safe(uid(12),uid(30),'+14695550101')"), false, 'wrong salon');
  await db.exec(`insert into booking_message_outbox(id,salon_id,booking_id,channel,event_key,recipient,state) values
    (uid(40),uid(10),uid(30),'sms','pending','+14695550101','pending'),
    (uid(41),uid(10),uid(30),'sms','unconfigured','4695550101','unconfigured'),
    (uid(42),uid(10),uid(30),'sms','edit:current','+14695550101','sending'),
    (uid(43),uid(12),uid(33),'sms','past','+14695550101','accepted'),
    (uid(44),uid(10),uid(30),'sms','review','+14695550101','unknown'),
    (uid(45),uid(10),uid(30),'sms','edit:obsolete','+14695550101','sending'),
    (uid(46),uid(10),uid(30),'email','pending','saved@example.invalid','pending');
    select request_booking_manage_links('sms','+14695550101',uid(50));`);
  assert.equal(await path(42), '/booking/manage/' + 'a'.repeat(64));
  assert.equal(await path(45), null);
  assert.equal(await value("(select count(*)::int from booking_link_recovery_targets where state='pending')"), 1);
  await db.exec(`insert into reylumi_security.phone_requests(target,owner_id,state) values('+14695550101',uid(101),'lost');
    select quarantine_account_phone_contacts('(469) 555-0101',uid(1));`);
  assert.equal(await path(42), null);
  assert.deepEqual(await value('(select array_agg(state order by id) from booking_message_outbox)'), ['skipped','skipped','sending','accepted','unknown','sending','pending']);
  assert.equal(await value('(select state from booking_link_recovery_targets)'), 'skipped');
  assert.equal(await value("(select count(*)::int from bookings where deposit_paid_cents=2500)"), 5);
  assert.equal(await value("(select count(*)::int from conversions)"), 0);
  assert.equal(await value("(select count(*)::int from bookings where updated_at='2010-01-01')"), 4);
  assert.equal(await token(34), 'e'.repeat(64), 'reset evidence remains untouched while hidden');
  assert.equal(await value('(select booking_id=uid(34) from reylumi_security.pending_booking_link_rotations)'), true);
  await db.exec("update bookings set day_reset_at=null,status='confirmed' where id=uid(34)");
  assert.notEqual(await token(34), 'e'.repeat(64), 'rotation occurs within the same restore transaction');
  assert.equal(await value('(select count(*)::int from reylumi_security.pending_booking_link_rotations)'), 0);
  assert.equal(await value('(select count(*)::int from conversions)'), 3, 'ordinary booking edits still run the three triggers');
  assert.equal(await value('(select customer_user_id from bookings where id=uid(30))'), await value('uid(1)'));
  for (const [n, letter] of [[30,'a'],[31,'b'],[33,'d']]) assert.notEqual(await token(n), letter.repeat(64));
  assert.equal(await token(32), 'c'.repeat(64));
  await db.exec(`update booking_link_recovery_requests set created_at=now()-interval '6 minutes';
    insert into booking_message_outbox(id,salon_id,booking_id,channel,event_key,recipient)
     values(uid(47),uid(10),uid(30),'sms','future','+14695550101');`);
  assert.equal(await value('(select state from booking_message_outbox where id=uid(47))'), 'skipped');
  assert.deepEqual(await value("request_booking_manage_links('sms','+14695550101',uid(51))"), { ok: true });
  assert.equal(await value('(select count(*)::int from booking_link_recovery_targets where request_id=uid(51))'), 0);
  assert.deepEqual(await value("request_salon_booking_manage_link(uid(30),'sms',uid(52))"), { ok: false, code: 'messaging_disabled' });
  assert.deepEqual(await value("request_salon_booking_manage_link(uid(30),'email',uid(53))"), { ok: true });
  const row = (await db.query('select * from claim_booking_link_recovery_messages()')).rows[0];
  assert.equal(row.recipient, 'saved@example.invalid');
  assert.equal(await value("booking_message_manage_path('" + row.id + "')"), '/booking/manage/' + await token(30));
  await db.exec("update customers set phone='469 555 0102' where id=uid(22)");
  assert.equal(await token(32), 'c'.repeat(64));
  await db.exec("update customers set phone='469 555 0104' where id=uid(22)");
  assert.notEqual(await token(32), 'c'.repeat(64));
});

test('staff, recovery and login permissions follow current Auth evidence and never inherit a retired contact', async t => {
  const { db, value } = await fixture(t);
  for (const signature of ['quarantine_account_phone_contacts(text,uuid)','current_account_phone_contact(uuid,text)','booking_sms_contact_safe(uuid,uuid,text)']) {
    for (const role of ['anon','authenticated','service_role']) assert.equal(await value("has_function_privilege('" + role + "','" + signature + "','execute')"), false);
  }
  const alert = () => value("my_login_sms_contact_safe('4695550101')");
  assert.equal(await alert(), true);
  await db.exec('insert into account_security_preferences values(uid(1),false)');
  assert.equal(await alert(), false);
  await db.exec('update account_security_preferences set sms_login_alerts_enabled=true;update auth.users set phone_confirmed_at=null where id=uid(101)');
  assert.equal(await alert(), false);
  assert.equal(await value("staff_connection_invite_phone_status(uid(1),'+14695550101')"), 'phone_unverified');
  await db.exec('update auth.users set phone_confirmed_at=now() where id=uid(101)');
  assert.equal(await value("staff_connection_invite_phone_status(uid(1),'+14695550101')"), 'phone_verified');
  assert.equal(await value("(select count(*)::int from search_staff_connection_account_exact('two@example.invalid','4695550101',uid(11),uid(10)))"), 2);
  assert.equal((await value('staff_link_code_candidates()')).length, 1);
  await db.exec(`insert into staff_salon_connection_requests(id,salon_id,staff_id,account_user_id,target_phone_e164,status,connection_method,token_hash) values
    (uid(80),uid(10),uid(70),uid(1),'+14695550101','pending','link_code',null),
    (uid(81),uid(10),uid(70),uid(1),'+14695550101','expired','legacy','old'),
    (uid(82),uid(10),uid(70),uid(1),null,'pending','legacy','qr'),
    (uid(83),uid(10),uid(70),uid(1),'+14695550101','accepted','legacy',null);
    insert into staff_link_code_secrets values(uid(80),'abc',uid(1));
    insert into staff_salon_connection_requests(id,salon_id,staff_id,account_user_id,target_email_normalized)
      values(uid(84),uid(10),uid(70),uid(1),'one@example.invalid');
    select request_booking_manage_links('sms','+14695550101',uid(50));
    insert into reylumi_security.phone_requests(target,owner_id,state) values('+14695550101',uid(101),'disputed');`);
  assert.equal(await alert(), false);
  assert.equal(await value("(select count(*)::int from search_staff_connection_account_exact(null,'4695550101',uid(11),uid(10)))"), 0);
  assert.equal(await value('(select count(*)::int from claim_booking_link_recovery_messages())'), 0);
  assert.equal(await value('(select state from booking_link_recovery_targets)'), 'skipped');
  await assert.rejects(db.exec("update staff_salon_connection_requests set status='accepted' where id=uid(80)"), /Verify the staff contact/);
  await db.exec("select quarantine_account_phone_contacts('4695550101',uid(1))");
  assert.deepEqual(await value('(select array_agg(status order by id) from staff_salon_connection_requests)'), ['revoked','revoked','revoked','accepted','pending']);
  assert.equal(await value('(select encrypted_code is null and verified_by is null from staff_link_code_secrets)'), true);
  await db.exec(`update reylumi_security.phone_requests set state='completed';
    insert into reylumi_security.phone_retirements(target,source) values('+14695550101','auth');
    update auth.users set phone=null,phone_confirmed_at=null where id=uid(101);
    update users set phone=null where id=uid(1);
    update auth.users set phone='14695550101',phone_confirmed_at=now() where id=uid(102);
    update users set phone='+14695550101' where id=uid(2);
    update customer_verified_phones set user_id=uid(2);
    set test.actor='2';`);
  assert.equal(await alert(), true, 'new holder may receive their own security alerts');
  assert.equal(await value("booking_sms_contact_safe(uid(10),uid(30),'+14695550101')"), false);
  assert.equal(await value("booking_sms_contact_safe(uid(12),uid(31),'+14695550101')"), false);
  assert.equal(await value("(select count(*)::int from search_staff_connection_account_exact(null,'4695550101',uid(11),uid(10)))"), 0, 'unprivileged search');
  assert.deepEqual(await value('staff_link_code_candidates()'), []);
  await assert.rejects(db.exec("select personal_qr_staff_send(uid(10),uid(2))"), /Verify the account contact/);
  await assert.rejects(db.exec("update staff_salon_connection_requests set account_user_id=uid(2),status='accepted' where id=uid(80)"), /Create a new staff invitation/);
  await db.exec(`insert into staff_salon_connection_requests(id,salon_id,staff_id,account_user_id,target_phone_e164,connection_method)
     values(uid(85),uid(10),uid(70),uid(2),'+14695550101','link_code');
     insert into staff_link_code_secrets values(uid(85),'xyz',null);`);
  assert.equal((await value('staff_link_code_candidates()'))[0].requestId, await value('uid(85)'));
});

test('orphaned Auth suppresses exact-number delivery without inferring a public staff account', async t => {
  const { db, value } = await fixture(t);
  await db.exec(`
    insert into staff_salon_connection_requests(id,salon_id,staff_id,account_user_id,target_phone_e164) values
      (uid(80),uid(10),uid(70),uid(1),'+14695550101'),
      (uid(81),uid(10),uid(70),uid(1),null);
    insert into booking_message_outbox(id,salon_id,booking_id,channel,event_key,recipient,state)
      values (uid(40),uid(10),uid(30),'sms','pending','+14695550101','pending');
    select quarantine_account_phone_contacts('4695550101',null);`);
  assert.equal(await value("(select customer_cancellation_token_hash<>repeat('a',64) from bookings where id=uid(30))"), true);
  assert.equal(await value('(select state from booking_message_outbox where id=uid(40))'), 'skipped');
  assert.deepEqual(await value('(select array_agg(status order by id) from staff_salon_connection_requests)'), ['revoked','pending']);
  await assert.rejects(db.exec("select quarantine_account_phone_contacts(null,null)"), /prior account contact/);
});
