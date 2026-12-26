import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const owner = '00000000-0000-4000-8000-000000000001';
const salon = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');

// Load the actual three layers including the old projection hidden by the new
// one. Only the surrounding schema and financial inputs use test fixtures.
async function candidate(name) {
  const sql = await migration(name);
  const body = sql.match(/create (?:or replace )?function public\.owner_attention_candidates\(p_salon uuid\)[\s\S]+?\$\$;/i);
  assert.ok(body, name);
  return body[0] + ' revoke all on function public.owner_attention_candidates(uuid) from public,anon,authenticated,service_role;';
}

async function setup(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table users(id uuid primary key, display_name text);
    create table locations(id uuid primary key);
    insert into users values ('${owner}','Owner');
    insert into locations values ('${salon}'), ('${other}');
    create table pos_daily_closings(salon_id uuid,report_date date,live_report_entered_at timestamptz);
    create table staff_day_financial_inputs(salon_id uuid,business_date date);
    create table pos_tickets(id uuid,salon_id uuid,ticket_number text,status text,opened_at timestamptz,updated_at timestamptz,customer_id uuid);
    create table customers(id uuid,location_id uuid,name text);
    create table customer_visits(id uuid primary key,salon_id uuid,status text,checked_in_at timestamptz,ticket_id uuid,customer_id uuid,checkout_started_at timestamptz,updated_at timestamptz);
    create table financial_input_events(id uuid,salon_id uuid,kind text,business_date date,created_at timestamptz,source_id uuid,
      before_values jsonb,after_values jsonb,actor_name text,note text,event_action text);
    create table reward_requests(ticket_id uuid,salon_id uuid,status text,offer jsonb,id uuid default gen_random_uuid());
    create table reward_ledger(ticket_id uuid,reason text,delta numeric);
    create table gift_cards(id uuid,last4 text);
    create table gift_card_ledger(id uuid,created_at timestamptz,ticket_id uuid,salon_id uuid,actor_id uuid,card_id uuid,kind text,delta numeric);
    create table gift_card_counter_sales(id uuid,created_at timestamptz,salon_id uuid,service_ticket_id uuid,card_id uuid,actor_id uuid,status text,amount_cents integer);
    create table owner_attention_ignored(salon_id uuid,user_id uuid,item_key text);
    create function current_public_user_id() returns uuid language sql stable as $$select '${owner}'::uuid$$;
    create function lifecycle_user_is_salon_owner(uuid,uuid,boolean) returns boolean language sql stable as $$select $1='${salon}' and $2='${owner}'$$;
    create function get_salon_business_date(uuid) returns date language sql stable as $$select date '2026-12-01'$$;
    create function get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'::text$$;
    create function financial_notice_money(jsonb) returns text language sql stable as $$select $1::text$$;
    create sequence ticket_reads;
    create function pos_ticket_input_snapshot(uuid,uuid) returns jsonb language plpgsql stable as $$
    begin
      perform nextval('public.ticket_reads');
      return '{"service_total":20,"recorded_payment_total":5,"discount_amount":1}'::jsonb;
    end;$$;
    create function ticket_reward_value(uuid) returns numeric language sql stable as $$select 0::numeric$$;
    create function classify_financial_input_event(uuid,text,uuid,jsonb,jsonb,timestamptz,uuid) returns text language sql stable as $$select 'updated'::text$$;
    create function owner_attention_event_context(uuid) returns jsonb language sql stable as $$select '{}'::jsonb$$;
    create sequence reads;
    -- nextval counts evaluations, never enters the returned financial JSON.
    create function daily_input_reconciliation_values(uuid,date) returns jsonb language plpgsql stable as $$
    declare n int:=date '2026-12-01'-$2; diff numeric:=case n%4 when 0 then 0 when 1 then 10 when 2 then -3 else null end;
    begin
      perform nextval('public.reads');
      return jsonb_build_object('expectedService',110,'actualService',110+diff,'serviceDifference',diff,
         'expectedTip',10,'collectionIncludesTips',true,'staffInputs',jsonb_build_array(n));
    end;$$;
    insert into pos_daily_closings select '${salon}',date '2026-12-01'-i,'2026-11-30T12:00Z' from generate_series(-1,80) i;
    insert into pos_daily_closings values ('${other}','2025-12-10','2025-12-11T12:00Z');
    insert into staff_day_financial_inputs values ('${salon}','2026-11-30'),('${salon}','2026-01-01');
    insert into pos_tickets values ('${owner}','${salon}','1','closed','2026-11-30T12:00Z','2026-11-30T12:00Z',null);
    insert into customer_visits(id,salon_id,checked_in_at,status,ticket_id,checkout_started_at)
      select gen_random_uuid(),'${salon}',d,st,'${owner}',started from (values
      ('2026-12-01T18:00Z'::timestamptz,'waiting',null::timestamptz),
      ('2026-12-01T18:00Z','completed',null),
      ('2026-11-29T18:00Z','waiting',null),
      ('2026-12-01T18:00Z','checkout',now()-interval '20 minutes'),
      ('2026-12-01T18:00Z','checkout',now()-interval '5 minutes'),
      ('2026-11-29T18:00Z','cancelled',null)) v(d,st,started);
    insert into financial_input_events values ('${owner}','${salon}','ticket','2026-11-30','2026-11-30T11:00Z',
      '${owner}','{"discount_amount":0}','{"discount_amount":5}','Demo','demo','updated');
    insert into gift_cards values ('${other}','1234');
    insert into gift_card_counter_sales values ('${owner}','2026-11-30T11:00Z','${salon}','${owner}','${other}','${owner}','completed',1500);
    insert into gift_card_ledger values ('${other}','2026-11-30T11:00Z','${owner}','${salon}','${owner}','${other}','redeem',-100);
    insert into reward_requests(ticket_id,salon_id,status,offer) values ('${owner}','${salon}','redeemed','{"valueCents":100,"points":10}');
  `);
  await db.exec(await candidate('20261103221000_closing_attention_short_over'));
  await db.exec('alter function public.owner_attention_candidates(uuid) rename to owner_attention_candidates_before_gift');
  await db.exec(await candidate('20261113120000_gift_ticket_unified'));
  await db.exec('alter function public.owner_attention_candidates(uuid) rename to owner_attention_candidates_before_total_collection');
  await db.exec(await candidate('20261209235000_daily_total_collection'));
  await db.exec(await migration('20261202020000_attention_selection'));
}

test('Owner Today reconciles each day once per projection, preserving revisions, access, and history', async t => {
  const db = new PGlite();
  try {
    await setup(db);
    const patch = await migration('20261218235500_owner_attention_read_once');
    const query = async (sql, args=[]) => (await db.query(sql, args)).rows;
    const read = async (id=salon,item=null,page=0,history=false) =>
      (await query('select public.owner_financial_attention_v2($1,$2,$3,$4) as data', [id,item,page,history]))[0].data;
    const calls = async () => {
      await query("select setval('reads',1,false)");
      const result = await read();
      return { result, reads:Number((await query('select last_value from reads'))[0].last_value) };
    };
    const permissions = () => query(`select oid,proname,proacl::text,proconfig,prosecdef,provolatile,
      has_function_privilege('authenticated',oid,'execute') as can_run from pg_proc
      where proname like 'owner_attention_candidates%' or proname='owner_financial_attention_v2' order by oid`);
    const visits = async () => {
      await query("select setval('ticket_reads',1,false)");
      const items = await query('select * from owner_attention_candidates_before_gift($1) where kind=\'checkin\' order by item_key',[salon]);
      const count = Number((await query('select last_value from ticket_reads'))[0].last_value);
      return {items,count};
    };
    const oldVisits = await visits();
    assert.equal(oldVisits.items.length,3);
    const beforeAcl = await permissions();
    const before = await calls();
    const page2 = await read(salon,null,1);
    const full = [...before.result.items,...page2.items];
    assert.equal(before.result.total, full.length);
    assert.equal(before.result.items.length,50);
    assert.ok(page2.items.length>0);
    for (const kind of ['gift_sale','gift_use','discount','reward','closing']) assert.ok(full.some(row=>row.kind===kind),kind);
    const closing = full.filter(row=>row.kind==='closing');
    assert.ok(closing.some(row=>row.collected===null));
    assert.ok(closing.some(row=>row.difference<0) && closing.some(row=>row.difference>0));
    assert.ok(closing.every(row=>row.expected===110 && row.difference!==0 && row.revision));
    const key = closing[0].item_key;
    const detail = await read(salon,key);
    await query("insert into owner_attention_ignored values ($1,$2,$3)",[salon,owner,key]);
    const history = await read(salon,null,0,true);
    assert.ok(history.items.some(item=>item.item_key===key));
    await db.exec(patch);
    await db.exec(patch);
    const newVisits = await visits();
    assert.deepEqual(newVisits.items,oldVisits.items);
    assert.ok(newVisits.count < oldVisits.count);
    assert.deepEqual(await permissions(),beforeAcl);
    assert.ok(beforeAcl.every(r=>r.can_run===(r.proname==='owner_financial_attention_v2')));
    assert.deepEqual(await read(salon,null,0,true),history);
    await query('delete from owner_attention_ignored where salon_id=$1',[salon]);
    const after = await calls();
    t.diagnostic(JSON.stringify({before:before.reads,after:after.reads,days:81,legacyDays:80,items:full.length}));
    assert.deepEqual(after.result,before.result);
    assert.deepEqual(await read(salon,null,1),page2);
    assert.deepEqual(await read(salon,key),detail);
    assert.equal(after.reads,80+81);
    assert.ok(before.reads>after.reads);
    await db.exec('set role authenticated');
    await assert.rejects(read(other),{code:'42501'});
    await assert.rejects(read(salon,null,-1),{code:'22023'});
    await assert.rejects(query('select * from public.owner_attention_candidates($1)',[salon]),{code:'42501'});
    await db.exec('reset role; set role anon');
    await assert.rejects(read(),{code:'42501'});
    await db.exec('reset role');
    // An intervening edit must abort the entire migration rather than
    // replace either definition with an outdated copy.
    const current = (await query("select pg_get_functiondef('public.owner_attention_candidates(uuid)'::regprocedure) as ddl"))[0].ddl;
    await db.exec(current.replace('Review daily collections.', 'Modified meanwhile.'));
    await assert.rejects(db.exec(patch),/Unexpected Owner Attention definition/);
    await db.exec('rollback');
    assert.equal((await query("select strpos(prosrc,'Modified meanwhile.') > 0 as kept from pg_proc where oid='public.owner_attention_candidates(uuid)'::regprocedure"))[0].kept,true);
  } finally {
    await db.close();
  }
});
