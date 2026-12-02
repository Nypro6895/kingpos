import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

test('forward context metadata is replay-safe, private and leaves latest closing/Gift/Reward candidate functions unchanged', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;create role authenticated;create role service_role;
      create table public.customers(id uuid primary key,location_id uuid,name text);
      create table public.pos_tickets(id uuid primary key,salon_id uuid,customer_id uuid);
      create table public.pos_ticket_input_requests(salon_id uuid,request_id uuid,ticket_id uuid,actor_scope text);
      create table public.financial_input_events(id uuid primary key,salon_id uuid,source_id uuid,kind text,request_id uuid,actor_name text,created_at timestamptz,before_values jsonb,after_values jsonb);
      create function public.owner_attention_candidates(p_salon uuid) returns table(item_key text,kind text,facts jsonb)
      language sql stable security definer as $$select 'canonical-closing','closing','{"serviceDifference":12}'::jsonb union all select 'current-gift','gift_sale','{"amount":25}'::jsonb union all select 'current-reward','reward','{"amount":5}'::jsonb$$;
      insert into customers values('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Captured name');
      insert into pos_tickets values('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
      insert into financial_input_events values('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','ticket',null,'Original actor','2026-12-01T10:00:00Z','{}','{"total":30}');
    `);
    const definition = (await db.query(`select pg_get_functiondef('public.owner_attention_candidates(uuid)'::regprocedure) as body`)).rows[0].body;
    const expected = (await db.query(`select * from public.owner_attention_candidates(null)`)).rows;
    const migration = readFileSync('supabase/migrations/20261202090000_attention_display_context_forward.sql', 'utf8');
    await db.exec(migration);
    assert.equal((await db.query(`select attention_context from financial_input_events`)).rows[0].attention_context, null, 'Do not reconstruct historical customer names');
    await db.exec(`insert into financial_input_events values('40000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','ticket',null,'Later actor','2026-12-01T11:00:00Z','{"total":30}','{"total":40}',null);update customers set name='Renamed later';`);
    const context = (await db.query(`select public.owner_attention_event_context('40000000-0000-4000-8000-000000000002') as value`)).rows[0].value;
    assert.equal(context.customerName, 'Captured name');
    assert.equal(context.createdBy, 'Original actor');
    assert.equal(context.source, 'Unknown');
    for (const role of ['anon', 'authenticated', 'service_role']) assert.equal((await db.query(`select has_function_privilege('${role}','public.owner_attention_event_context(uuid)','EXECUTE') as allowed`)).rows[0].allowed, false);
    await db.exec(migration);
    assert.equal((await db.query(`select pg_get_functiondef('public.owner_attention_candidates(uuid)'::regprocedure) as body`)).rows[0].body, definition);
    assert.deepEqual((await db.query(`select * from public.owner_attention_candidates(null)`)).rows, expected);
    assert.deepEqual((await db.query(`select before_values,after_values from financial_input_events where id='40000000-0000-4000-8000-000000000002'`)).rows[0], { before_values: { total: 30 }, after_values: { total: 40 } });
  } finally { await db.close(); }
});
