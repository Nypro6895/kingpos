import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const read = file => readFileSync(file, 'utf8');
const migration = read('supabase/migrations/20261217210100_phone_history_safety.sql');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const phone = '+14695550101';
function originalFunction(file, name) {
  const sql = read(file), start = sql.indexOf(`function public.${name}(`);
  assert.ok(start >= 0, name);
  return 'create or replace ' + sql.slice(start, sql.indexOf('$$;', start) + 3);
}

async function fixture(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,phone text,phone_confirmed_at timestamptz);
    create table users(id uuid primary key,status text default 'active',display_name text,phone text,email text,auth_user_id uuid);
    create table locations(id uuid primary key,name text,status text default 'active');
    create function account_phone_contact_safe(text,uuid) returns boolean language sql as 'select true';
    create table customers(id uuid primary key default gen_random_uuid(),location_id uuid,name text,phone text,email text,
      customer_user_id uuid,source text,status text default 'active',created_at timestamptz default now(),updated_at timestamptz default now(),
      customer_account_claimed_at timestamptz,customer_account_claim_method text,customer_account_claim_metadata jsonb,
      created_by_user_id uuid,updated_by_user_id uuid,notes text,staff_notes text,internal_notes text);
    create table bookings(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,customer_user_id uuid);
    create table customer_account_claims(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,customer_user_id uuid,
      claim_method text,proof_type text,claim_status text,metadata jsonb,unique(customer_id,customer_user_id,claim_method));
    create table customer_verified_phones(user_id uuid,normalized_phone text unique);
    create table customer_claim_tokens(id uuid primary key default gen_random_uuid(),token_hash text,salon_id uuid,customer_id uuid,
      revoked_at timestamptz,used_at timestamptz,expires_at timestamptz,claimed_by_user_id uuid);
    create table customer_merged_ids(source_id uuid,target_id uuid,salon_id uuid);
    create table pos_live_drafts(id uuid primary key default gen_random_uuid(),token text,salon_id uuid,status text default 'draft',
      customer jsonb,customer_version integer default 0,version integer default 0);
    create table customer_identity_checkin_requests(display_token text,request_id text,input jsonb,result jsonb,created_at timestamptz default now(),primary key(display_token,request_id));
    create table customer_visits(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,status text default 'waiting',ticket_id uuid,appointment_id uuid);
    create table pos_tickets(id uuid primary key,salon_id uuid,customer_id uuid,status text,created_at timestamptz default now(),total numeric);
    create table reward_ledger(ticket_id uuid,user_id uuid,reason text);
    create table financial_effects(ticket_id uuid);
    create table personal_qr_checkins(user_id uuid,request_id uuid,payload jsonb,visit_id uuid);
    create table service_relay_entries(id uuid,display_token text,expires_at timestamptz);
    create table service_relay_tickets(visit_id uuid primary key,salon_id uuid,scan_mode boolean);
    create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select current_setting('test.operator',true)='yes'$$;
    create function customer_name_key(text) returns text language sql immutable as $$select regexp_replace(lower(btrim(coalesce($1,''))),'[^[:alnum:]]','','g')$$;
    create function customer_visit_first_name(text) returns text language sql immutable as $$select split_part($1,' ',1)$$;
    create function customer_claim_token_hash(text) returns text language sql immutable as $$select $1$$;
    create function customer_is_walk_in_input(text,text default null,text default null,uuid default null) returns boolean language sql as $$select nullif(btrim($1),'') is null and $2 is null and $3 is null and $4 is null$$;
    create function claim_customers_for_verified_phone_before_selection(uuid,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
    create function merge_customer_records_phone_internal(uuid,uuid,uuid[],text) returns jsonb language sql as $$select '{}'::jsonb$$;
    create function reward_reconcile_ticket(uuid) returns void language sql as $$insert into financial_effects values($1)$$;
    create function staff_scan_available(uuid) returns boolean language sql as $$select true$$;
    create function get_customer_display_service_catalog(text) returns table(id uuid) language sql as $$select '${id(90)}'::uuid$$;
    create function find_customer_visit_arrival_appointment(uuid,uuid) returns table(appointment_id uuid,match_count integer) language sql as $$select null::uuid,0$$;
    create function create_or_reuse_customer_visit(uuid,uuid,text,uuid,jsonb) returns customer_visits language plpgsql as $$
      declare v customer_visits; begin insert into customer_visits(salon_id,customer_id,appointment_id) values($1,$2,$4) returning * into v; return v; end$$;
    create function update_customer_visit_requested_services(text,uuid,uuid[]) returns jsonb language sql as $$select '{"ok":true}'::jsonb$$;
  `);
  await db.exec(originalFunction('supabase/migrations/202608100003_customer_identity_claims.sql', 'normalize_customer_claim_phone'));
  await db.exec(originalFunction('supabase/migrations/20261105021000_reward_late_identity_reconciliation.sql', 'reward_customer_identity_linked'));
  await db.exec(`create constraint trigger reward_customer_identity_settled after insert or update on customers deferrable initially deferred for each row execute function reward_customer_identity_linked();`);
  const qr = originalFunction('supabase/migrations/20261025190000_personal_qr.sql', 'personal_qr_checkin')
    .replace('public.personal_qr_checkin(', 'public.personal_qr_checkin_before_visit_report(');
  await db.exec(qr);
  await db.exec(migration);
  await db.exec(`
    create trigger auto_link_customer_to_verified_phone before insert or update of phone,customer_user_id on customers for each row execute function auto_link_customer_to_verified_phone();
    create trigger sync_customer_account_phone after update of phone on users for each row execute function sync_customer_account_phone();
    create function resolve_display_customer_identity(uuid,text,text,uuid default null,boolean default false) returns jsonb language plpgsql as $$
      begin if current_setting('test.reported',true)='yes' then return '{"ok":false,"code":"approval_required"}'::jsonb; end if;
      return resolve_display_customer_identity_before_identity_report($1,$2,$3,$4,$5); end$$;
    insert into users(id,status,display_name,phone,email) values('${id(1)}','active','Alice','${phone}','alice@example.invalid'),('${id(2)}','active','Bob',null,'bob@example.invalid');
    insert into locations values('${id(10)}','First Salon','active'),('${id(11)}','Second Salon','active');
    insert into pos_live_drafts(id,token,salon_id) values('${id(20)}','display','${id(10)}'),('${id(21)}','other-display','${id(11)}');
    insert into service_relay_entries values('${id(30)}','display',now()+interval '1 hour');
    insert into customer_verified_phones values('${id(1)}','${phone}');
    select set_config('test.actor','${id(1)}',false),set_config('test.operator','yes',false);
  `);
  return db;
}
const result = async (db, sql, params=[]) => (await db.query(sql, params)).rows[0].result;
const customer = (db,n,name,owner=null,salon=id(10)) => db.query('insert into customers(id,location_id,name,phone,customer_user_id) values($1,$2,$3,$4,$5)',[id(n),salon,name,phone,owner]);
const resolve = (db,name=null,choice=null,fresh=false) => result(db,'select resolve_display_customer_identity($1,$2,$3,$4,$5) result',[id(10),name,phone,choice,fresh]);

test('a single unowned number still offers a new person before opening any visit', async t => {
  const db = await fixture(t);
  await customer(db,100,'Prior guest');
  const first = await resolve(db);
  assert.equal(first.code,'identity_choice_required');
  assert.equal(first.candidates.length,1);
  assert.equal((await resolve(db,'New guest',null,true)).customerId,null);
  assert.equal((await resolve(db,null,id(100))).customerId,id(100));
});

test('shared, recycled and mixed-owner phone groups never merge or claim history', async t => {
  const db = await fixture(t);
  await customer(db,100,'Alice'); await customer(db,101,'Bob');
  await db.exec(`insert into pos_tickets values('${id(200)}','${id(10)}','${id(100)}','closed',now(),150);
    insert into bookings(customer_id,customer_user_id) values('${id(101)}','${id(2)}');`);
  assert.equal(await result(db,'select canonical_customer_for_phone($1,$2) result',[id(10),phone]),null);
  const choices = await resolve(db);
  assert.equal(choices.code,'identity_choice_required'); assert.equal(choices.candidates.length,2);
  assert.equal((await resolve(db,null,id(101))).customerId,id(101));
  assert.equal((await resolve(db,'Different Person',null,true)).customerId,null);
  assert.equal((await result(db,'select claim_customers_for_verified_phone_internal($1,$2,$3) result',[id(1),phone,'verified_phone'])).linkedCount,0);
  assert.deepEqual((await result(db,'select get_my_phone_history_profiles($1) result',[phone])).profiles,[]);
  assert.equal((await result(db,'select claim_selected_phone_history($1,$2) result',[phone,[id(100)]])).code,'customer_unavailable');
  assert.equal((await db.query('select count(*) n from customers where customer_user_id is null')).rows[0].n,2);
  assert.equal((await db.query('select count(*) n from financial_effects')).rows[0].n,0);
  assert.equal((await db.query('select total from pos_tickets')).rows[0].total,'150');
  await assert.rejects(db.query('update customers set customer_user_id=$1 where id=$2',[id(1),id(101)]),/belongs to another account/);
});

test('profile change and clearing retain salon contacts, owned history and two separate visits', async t => {
  const db = await fixture(t);
  await customer(db,100,'Alice',id(1)); await customer(db,101,'Bob',id(2)); await customer(db,102,'Alice elsewhere',id(1),id(11));
  await db.exec(`insert into customer_visits(salon_id,customer_id,status) values('${id(10)}','${id(100)}','waiting'),('${id(10)}','${id(101)}','in_service');
    update users set phone='+14695550999' where id='${id(1)}'; update users set phone=null where id='${id(1)}';`);
  assert.equal((await db.query('select count(*) n from customers where phone=$1',[phone])).rows[0].n,3);
  assert.equal((await db.query('select count(*) n from customer_verified_phones')).rows[0].n,0);
  assert.equal((await resolve(db)).candidates.length,2);
  assert.equal((await resolve(db,null,id(101))).customerId,id(101));
  assert.equal((await db.query('select count(*) n from customer_visits')).rows[0].n,2);
  await db.exec("update customer_visits set status='completed'");
  assert.equal((await db.query('select count(*) n from customers')).rows[0].n,3);
});

test('hiding a public contact preserves the still-confirmed Auth phone proof', async t => {
  const db=await fixture(t);
  await db.exec(`insert into auth.users values('${id(91)}','${phone}',now()); update users set auth_user_id='${id(91)}' where id='${id(1)}';
    update users set phone=null where id='${id(1)}';`);
  assert.equal((await db.query('select count(*) n from customer_verified_phones')).rows[0].n,1);
});

test('paired checkout supports explicit shared-phone selection, separate customer and retry, while respecting reports', async t => {
  const db = await fixture(t); await customer(db,100,'Alice',id(1)); await customer(db,101,'Bob',id(2));
  const call = (name,choice,fresh,request) => result(db,'select resolve_pos_live_draft_customer_identity($1,$2,$3,$4,$5,$6) result',['display',phone,name,choice,fresh,request]);
  assert.equal((await call(null,null,false,'lookup')).candidates.length,2);
  assert.equal((await call(null,id(101),false,'bob')).customer.id,id(101));
  const first = await call('Family Member',null,true,'new-person');
  assert.equal(first.ok,true); assert.deepEqual(await call('Family Member',null,true,'new-person'),first);
  assert.equal((await db.query('select customer_user_id from customers where id=$1',[first.customer.id])).rows[0].customer_user_id,null);
  assert.equal((await call('Changed Name',null,true,'new-person')).code,'request_changed');
  assert.equal((await db.query('select count(*) n from users')).rows[0].n,2);
  await db.exec("select set_config('test.reported','yes',false)");
  assert.equal((await call('Someone else',null,true,'reported')).code,'approval_required');
  assert.equal((await db.query('select count(*) n from customers')).rows[0].n,3);
});

test('a salon claim token grants only its record, never phone ownership or another booking owner', async t => {
  const db = await fixture(t); await customer(db,100,'Proven Customer'); await customer(db,101,'Other History');
  await db.exec(`insert into customer_claim_tokens(token_hash,salon_id,customer_id,expires_at) values('proof','${id(10)}','${id(100)}',now()+interval '1 hour'),('foreign','${id(10)}','${id(101)}',now()+interval '1 hour');
    insert into bookings(customer_id,customer_user_id) values('${id(101)}','${id(2)}'); delete from customer_verified_phones;`);
  assert.equal((await result(db,"select claim_customer_from_token('proof') result")).linkedCount,1);
  assert.equal((await result(db,"select claim_customer_from_token('foreign') result")).code,'customer_unavailable');
  assert.equal((await db.query('select count(*) n from customer_verified_phones')).rows[0].n,0);
  assert.equal((await db.query('select customer_user_id from customers where id=$1',[id(101)])).rows[0].customer_user_id,null);
});

test('account QR creates a fresh owned identity instead of taking unclaimed same-name/phone history', async t => {
  const db = await fixture(t); await customer(db,100,'Alice');
  const visit = await result(db,'select personal_qr_checkin_before_visit_report($1,$2,$3) result',[id(30),[id(90)],id(40)]);
  const identity = (await db.query('select c.id,c.customer_user_id from customer_visits v join customers c on c.id=v.customer_id where v.id=$1',[visit])).rows[0];
  assert.notEqual(identity.id,id(100)); assert.equal(identity.customer_user_id,id(1));
  assert.equal((await db.query('select customer_user_id from customers where id=$1',[id(100)])).rows[0].customer_user_id,null);
  assert.equal(await result(db,'select personal_qr_checkin_before_visit_report($1,$2,$3) result',[id(30),[id(90)],id(40)]),visit);
});

test('authenticated booking and owner creation keep different same-phone people separate', async t => {
  const db = await fixture(t); await customer(db,100,'Alice');
  const booking = await result(db,'select create_booking_customer_identity($1,$2,$3,$4,$5,$6,$7) result',[id(10),'Alice',phone,null,id(1),id(1),'account_link']);
  assert.equal(booking.created,true); assert.notEqual(booking.customer.id,id(100));
  const other = await result(db,'select create_salon_customer_identity($1,$2) result',[id(10),{name:'Bob',phone}]);
  assert.notEqual(other,id(100));
  assert.equal((await db.query('select customer_user_id from customers where id=$1',[id(100)])).rows[0].customer_user_id,null);
  assert.equal(await result(db,'select consolidate_customer_identities($1) result',[id(10)]),0);
  assert.equal((await db.query('select count(*) n from customers')).rows[0].n,3);
  assert.equal((await db.query("select has_function_privilege('anon','public.canonical_customer_for_phone(uuid,text,uuid)','execute') allowed")).rows[0].allowed,false);
});
