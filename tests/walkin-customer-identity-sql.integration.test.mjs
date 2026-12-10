import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = file => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8').replaceAll('\r', '');
function functionSql(file, name) {
  const source = read(file);
  const match = new RegExp(`create (?:or replace )?function public\\.${name}\\(`, 'i').exec(source);
  assert.ok(match, name);
  const end = source.indexOf('$$;', match.index);
  assert.ok(end > match.index, name);
  return source.slice(match.index, end + 3);
}
const salon = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const staff = '20000000-0000-4000-8000-000000000001';
const person = '30000000-0000-4000-8000-000000000001';
const legacy = '30000000-0000-4000-8000-000000000002';
const visit = '40000000-0000-4000-8000-000000000001';
const migration = read('20261209190000_walkin_customer_identity.sql');

test('Walk-in receipt identities, offline replay and selectable queries preserve separate history and real customer information', async t => {
  const db = new PGlite();
  const rpc = async (name, args) => (await db.query(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) as value`, args)).rows[0].value;
  const receipt = extra => ({ lines: [{ staffId: staff, serviceId: null, serviceLabel: 'Fixture', total: 35, amountInput: '35', amountParts: [35] }], tipAmount: 5, ...extra });
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema extensions;
      create function auth.uid() returns uuid language sql stable as $$select '${person}'::uuid$$;
      create function public.current_public_user_id() returns uuid language sql stable as $$select '${person}'::uuid$$;
      create table public.customers(id uuid primary key default gen_random_uuid(),location_id uuid not null,name text not null,phone text,email text,
        customer_user_id uuid,notes text,staff_notes text,internal_notes text,source text default 'manual',status text default 'active',
        created_by_user_id uuid,updated_by_user_id uuid,created_at timestamptz default now(),updated_at timestamptz default now());
      create table public.pos_settings(salon_id uuid,large_turn_threshold numeric default 25,staff_check_in_enabled boolean default false);
      create table public.pos_portable_access_keys(id uuid,access_id text);
      create table public.staff(id uuid,salon_id uuid,is_active boolean,pos_enabled boolean);
      create table public.staff_workdays(salon_id uuid,staff_id uuid,work_date date,status text);
      create table public.services(id uuid,salon_id uuid,is_active boolean);
      create table public.booking_settings(salon_id uuid);
      create table public.staff_service_assignments(id uuid);
      create table public.pos_tickets(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,closed_at timestamptz,opened_at timestamptz,
        discount_type text,discount_value numeric,notes text,status text,tax_rate numeric,ticket_number text,ticket_sequence integer,tip_type text,tip_value numeric);
      create table public.pos_ticket_items(id uuid primary key default gen_random_uuid(),assigned_staff_id uuid,line_total numeric,notes text,pos_ticket_id uuid,
        quantity numeric,salon_id uuid,service_id uuid,unit_price numeric,source_booking_id uuid,source_kind text,source_booking_line_id uuid);
      create table public.pos_ticket_item_turn_parts(amount numeric,salon_id uuid,staff_id uuid,ticket_id uuid,ticket_item_id uuid,turn_index integer,turn_type text,work_date date);
      create table public.pos_payments(amount numeric,note text,payment_method text,salon_id uuid,ticket_id uuid,created_at timestamptz default now());
      create table public.pos_ticket_audit_logs(action text,note text,salon_id uuid,ticket_id uuid);
      create table public.customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text,checked_in_at timestamptz default now(),completed_at timestamptz,ticket_id uuid,appointment_id uuid);
      create table public.bookings(id uuid primary key,salon_id uuid,customer_id uuid,pos_ticket_id uuid,status text,updated_at timestamptz);
      create table public.booking_lines(id uuid,booking_id uuid,line_status text,service_id uuid,display_order integer);
      create table public.booking_status_events(salon_id uuid,booking_id uuid,event_type text,old_status text,new_status text,actor_source text,metadata jsonb);
      alter table public.pos_tickets add column source_booking_id uuid;
      create table public.customer_merged_ids(source_id uuid,target_id uuid,salon_id uuid);
      create table public.fixture_queue(delta integer);
      create function public.customer_name_key(value text) returns text language sql immutable as $$select regexp_replace(lower(btrim(coalesce(value,''))),'[^[:alnum:]]+','','g')$$;
      create function public.normalize_customer_claim_phone(value text) returns text language sql immutable as $$select case when length(regexp_replace(coalesce(value,''),'\\D','','g'))>=10 then regexp_replace(value,'\\D','','g') else null end$$;
      create function public.normalize_search_text(value text) returns text language sql immutable as $$select nullif(lower(btrim(value)),'')$$;
      create function public.search_text_has_all_tokens(value text,tokens text[]) returns boolean language sql immutable as $$select false$$;
      create function extensions.word_similarity(text,text) returns real language sql immutable as $$select 0::real$$;
      create function extensions.similarity(text,text) returns real language sql immutable as $$select 0::real$$;
      create function public.pos_portable_access_salon_id(key uuid,signature text) returns uuid language sql stable as $$select case when signature='allowed' then key else null end$$;
      create function public.pos_portable_access_has_capability(uuid,text,text) returns boolean language sql stable as $$select true$$;
      create function public.user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select true$$;
      create function public.canonical_customer_for_phone(uuid,text,uuid default null) returns uuid language sql as $$select null::uuid$$;
      create function public.booking_phone_customer(uuid,text,uuid default null) returns uuid language sql as $$select null::uuid$$;
      create function public.increment_staff_queue_turns(uuid,uuid,date,amount integer) returns void language sql as $$insert into fixture_queue values(amount)$$;
      create function public.insert_missing_pos_ticket_staff_earnings_for_ticket(uuid) returns integer language sql as $$select 0$$;
      create function public.validate_pos_workspace_receipt(uuid,jsonb) returns void language sql as $$select$$;
      create function public.get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'::text$$;
      insert into pos_settings(salon_id) values('${salon}');
      insert into pos_portable_access_keys values('${salon}','Fixture');
      insert into staff values('${staff}','${salon}',true,true);
      insert into customers(id,location_id,name) values('${person}','${salon}','Mary'),('${legacy}','${salon}','Walk-in Customer');
      insert into customer_visits(id,salon_id,customer_id,status) values('${visit}','${salon}','${legacy}','waiting');
    `);
    await db.exec(functionSql('202608160001_portable_receipt_staff_earnings.sql', 'submit_pos_portable_receipt').replace('public.submit_pos_portable_receipt(', 'public.submit_pos_portable_receipt_without_booking('));
    const sync = read('202609240009_pos_workspace_sync.sql');
    const patchStart = sync.indexOf('do $patch$');
    await db.exec(sync.slice(patchStart, sync.indexOf('$patch$;', patchStart) + 8));
    await db.exec('alter function public.submit_owner_workspace_receipt_core(uuid,text,jsonb,date) rename to submit_owner_workspace_receipt_before_input_events');
    await db.exec(functionSql('202608150007_canonical_waiting_queue_identity.sql', 'complete_customer_visit_for_ticket_core'));
    await db.exec(functionSql('202607240006_portable_pos_access.sql', 'create_pos_portable_customer'));
    await db.exec(functionSql('20261026230000_phone_customer_consolidation.sql', 'create_salon_customer_identity'));
    await db.exec(functionSql('20261026230000_phone_customer_consolidation.sql', 'create_booking_customer_identity'));
    await db.exec(functionSql('202609240002_booking_scheduler_touch.sql', 'create_pos_portable_appointment_v2'));
    await db.exec(functionSql('202608280002_smart_search_foundation.sql', 'search_salon_customers'));
    await db.exec(read('20261119194501_pos_customer_lookup_security.sql'));
    await db.exec(`create function public.submit_pos_portable_receipt(uuid,text,jsonb,date default current_date) returns jsonb language sql security definer as $$select public.submit_pos_portable_receipt_without_booking($1,$2,$3,$4)$$;
      create function public.fixture_outer_wrapper(uuid,text,jsonb,date) returns jsonb language sql security invoker as $$select public.submit_pos_portable_receipt($1,$2,$3,$4)$$;
      create table public.pos_portable_operations(key_id uuid,operation_id uuid,kind text,payload_hash text,occurred_at timestamptz,result jsonb,created_at timestamptz default now(),primary key(key_id,operation_id));`);
    await db.exec(functionSql('202609240006_portable_booking_ticket.sql','submit_pos_portable_receipt').replace('public.submit_pos_portable_receipt(', 'public.fixture_booking_wrapper('));
    await db.exec(functionSql('202609230003_portable_operations.sql', 'replay_pos_portable_operation'));
    await db.exec('revoke all on function public.submit_pos_portable_receipt_without_booking(uuid,text,jsonb,date),public.submit_owner_workspace_receipt_before_input_events(uuid,text,jsonb,date) from public,anon,authenticated,service_role');
    const outerBefore = (await db.query(`select pg_get_functiondef('public.fixture_outer_wrapper(uuid,text,jsonb,date)'::regprocedure) as body`)).rows[0].body;
    const bookingBefore = (await db.query(`select pg_get_functiondef('public.fixture_booking_wrapper(uuid,text,jsonb,date)'::regprocedure) as body`)).rows[0].body;
    await db.exec(migration);

    await t.test('blank/legacy placeholder labels are generic only without contact/account; Unicode names remain real', async () => {
      for (const name of [null, '', ' ', 'Walk-in Customer', 'WALK IN', 'Guest', 'Walking customer']) assert.equal(await rpc('customer_is_walk_in_input', [name]), true);
      for (const name of ['Mary', 'Quỳnh Trâm', '客人', '😊']) assert.equal(await rpc('customer_is_walk_in_input', [name]), false);
      for (const extra of [['Walk-in Customer','123',null,null],['Guest',null,'guest@example.invalid',null],['Walk-in',null,null,person]]) assert.equal(await rpc('customer_is_walk_in_input',extra), false);
    });

    await t.test('independent anonymous Portable and Owner sales have NULL identity without new profiles or a completed unrelated visit', async () => {
      const before = Number((await db.query('select count(*) as count from customers')).rows[0].count);
      const tickets = [];
      for (const core of ['submit_pos_portable_receipt_without_booking', 'submit_owner_workspace_receipt_before_input_events']) {
        for (const extra of [{}, { customerName: 'Walk-in Customer', customerLookup: 'Guest' }, { customerId: legacy, customerName: 'Walk-in Customer' }]) {
          const result = await rpc(core, [salon, 'allowed', JSON.stringify(receipt(extra)), '2026-12-09']);
          tickets.push(result.ticketId);
          assert.equal((await db.query('select customer_id from pos_tickets where id=$1', [result.ticketId])).rows[0].customer_id, null);
          assert.equal(Number((await db.query('select amount from pos_payments where ticket_id=$1', [result.ticketId])).rows[0].amount), 40);
        }
      }
      assert.equal(new Set(tickets).size, 6);
      assert.equal(Number((await db.query('select count(*) as count from customers')).rows[0].count), before);
      assert.equal((await db.query('select status from customer_visits where id=$1', [visit])).rows[0].status, 'waiting');
      assert.equal(Number((await db.query('select sum(delta) as total from fixture_queue')).rows[0].total), 6);
    });

    await t.test('exact historical visit keeps its customer and completes independently; real selected/name-only/contact customers remain identifiable', async () => {
      const linked = await rpc('submit_pos_portable_receipt_without_booking', [salon, 'allowed', JSON.stringify(receipt({ customerId: legacy, customerVisitId: visit })), '2026-12-09']);
      assert.equal((await db.query('select customer_id from pos_tickets where id=$1',[linked.ticketId])).rows[0].customer_id, legacy);
      assert.deepEqual((await db.query('select status,ticket_id from customer_visits where id=$1',[visit])).rows[0], {status:'completed', ticket_id:linked.ticketId});
      for (const extra of [{customerId:person},{customerName:'Named only'},{customerName:'Walk-in Customer',customerLookup:'4145550199'},{customerName:'Guest',customerLookup:'fixture@example.invalid'}]) {
        const result = await rpc('submit_pos_portable_receipt_without_booking',[salon,'allowed',JSON.stringify(receipt(extra)),'2026-12-09']);
        assert.ok((await db.query('select customer_id from pos_tickets where id=$1',[result.ticketId])).rows[0].customer_id);
      }
      await assert.rejects(()=>rpc('submit_pos_portable_receipt_without_booking',[salon,'allowed',JSON.stringify(receipt({customerId:other})),'2026-12-09']),/belong to the current salon/);
      assert.equal(await rpc('submit_pos_portable_receipt_without_booking',[salon,'denied',JSON.stringify(receipt({})),'2026-12-09']),null);
    });

    await t.test('placeholder-only offline quick add syncs once without a customer; request identity mismatch remains rejected', async () => {
      const payload = JSON.stringify(receipt({newCustomer:{name:'Walk-in Customer'},customerName:'Walk-in Customer'}));
      const date = new Date().toISOString();
      const args=[salon,'allowed',other,'receipt',date,payload];
      const first=await rpc('replay_pos_portable_operation',args);
      assert.deepEqual(await rpc('replay_pos_portable_operation',args),first);
      assert.equal((await db.query('select customer_id from pos_tickets where id=$1',[first.ticketId])).rows[0].customer_id,null);
      await assert.rejects(()=>rpc('replay_pos_portable_operation',[...args.slice(0,5),JSON.stringify(receipt({newCustomer:{name:'Someone else'}}))]),/identity mismatch/);
      for (const [name,args] of [
        ['create_pos_portable_customer',[salon,'allowed','Walk-in Customer',null,null]],
        ['create_salon_customer_identity',[salon,JSON.stringify({name:'Guest'})]],
        ['create_booking_customer_identity',[salon,'Walk-in Customer',null,null,null,person,'owner_booking']]
      ]) await assert.rejects(()=>rpc(name,args),/Enter customer information/);
    });

    await t.test('historical anonymous appointment retains its own identity; duplicate checkout and no-show stay blocked', async () => {
      await db.exec(`insert into bookings(id,salon_id,customer_id,status) values('${other}','${salon}','${legacy}','scheduled');`);
      const payload=JSON.stringify(receipt({customerId:legacy,sourceBookingId:other}));
      const result=await rpc('fixture_booking_wrapper',[salon,'allowed',payload,'2026-12-09']);
      assert.equal((await db.query('select customer_id,source_booking_id from pos_tickets where id=$1',[result.ticketId])).rows[0].customer_id,legacy);
      assert.equal((await db.query('select pos_ticket_id from bookings where id=$1',[other])).rows[0].pos_ticket_id,result.ticketId);
      await assert.rejects(()=>rpc('fixture_booking_wrapper',[salon,'allowed',payload,'2026-12-09']),/already has a ticket/);
      await db.exec(`update bookings set status='no_show',pos_ticket_id=null where id='${other}';`);
      await assert.rejects(()=>rpc('fixture_booking_wrapper',[salon,'allowed',payload,'2026-12-09']),/not ready for a ticket/);
    });

    await t.test('query excludes hundreds of anonymous rows before pagination, preserves named/contact/account placeholders and table RLS', async () => {
      await db.exec(`insert into customers(location_id,name) select '${salon}','Walk-in Customer' from generate_series(1,340);
        insert into customers(location_id,name,phone,email,customer_user_id) values('${salon}','Guest','4145550100',null,null),('${salon}','Guest',null,null,'${person}'),('${other}','Other salon',null,null,null);
        grant usage on schema public,extensions to authenticated; grant select on customers to authenticated;
        alter table customers enable row level security; create policy fixture_customer_scope on customers for select to authenticated using(location_id='${salon}');`);
      await db.exec('set role authenticated');
      const rows=(await db.query('select * from get_salon_selectable_customers($1) limit 20',[salon])).rows;
      assert.ok(rows.length>=6);
      assert.ok(rows.every(c=>c.name!=='Walk-in Customer'||c.phone));
      assert.equal((await db.query('select * from get_salon_selectable_customers($1)',[other])).rows.length,0);
      const search=(await db.query('select * from search_salon_customers($1,null,100,0,\'active\')',[salon])).rows;
      assert.equal(search.length,rows.length);
      assert.equal(Number(search[0].total_count),rows.length);
      assert.equal((await db.query(`select prosecdef from pg_proc where oid='public.search_salon_customers(uuid,text,integer,integer,text)'::regprocedure`)).rows[0].prosecdef,false);
      await db.exec('reset role');
      assert.equal((await db.query(`select has_function_privilege('anon','public.get_salon_selectable_customers(uuid)','execute') as allowed`)).rows[0].allowed,false);
      assert.equal(Number((await db.query(`select count(*) as count from customers where name='Walk-in Customer' and phone is null`)).rows[0].count),341,'Historical anonymous records remain intact');
    });

    await t.test('migration can run again without changing wrappers or restoring private core privileges', async () => {
      await db.exec(migration);
      assert.equal((await db.query(`select pg_get_functiondef('public.fixture_outer_wrapper(uuid,text,jsonb,date)'::regprocedure) as body`)).rows[0].body,outerBefore);
      assert.equal((await db.query(`select pg_get_functiondef('public.fixture_booking_wrapper(uuid,text,jsonb,date)'::regprocedure) as body`)).rows[0].body,bookingBefore);
      for(const core of ['submit_pos_portable_receipt_without_booking','submit_owner_workspace_receipt_before_input_events']) {
        for(const role of ['anon','authenticated','service_role']) assert.equal((await db.query(`select has_function_privilege('${role}','public.${core}(uuid,text,jsonb,date)','execute') as allowed`)).rows[0].allowed,false);
      }
    });
  } finally { await db.close(); }
});
