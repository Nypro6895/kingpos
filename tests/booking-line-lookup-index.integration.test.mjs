import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const migration = readFileSync('supabase/migrations/20261216021000_booking_line_lookup_index.sql', 'utf8');
const booking = "md5('booking:2000')::uuid", salon = "md5('salon:60')::uuid";
const query = `select id,line_status,line_total from public.booking_lines where booking_id=${booking} and salon_id=${salon} order by display_order,id`;
const nodeTypes = plan => [plan['Node Type'], ...(plan.Plans ?? []).flatMap(nodeTypes)];
const indexNames = plan => [plan['Index Name'], ...(plan.Plans ?? []).flatMap(indexNames)].filter(Boolean);

test('full-status appointment index preserves data, grants and RLS while replacing a global line scan at synthetic scale', { timeout: 30000 }, async t => {
  const db = new PGlite();
  try {
    // Reduced fixture table with the production query/index shapes. RLS is
    // deliberately active during both plans and reads; full application grant
    // behavior is exercised separately by the real-schema notification tests.
    await db.exec(`create role authenticated;
      create table public.booking_lines(id uuid primary key,salon_id uuid not null,booking_id uuid not null,
       assigned_staff_id uuid,performed_by_staff_id uuid,display_order integer,line_status text,service_name_snapshot text,line_total numeric,
       service_id uuid,line_type text default 'service');
      create index beauty_booking_lines_staff_lookup_idx on public.booking_lines(booking_id,salon_id,assigned_staff_id,performed_by_staff_id) where line_status<>'cancelled';
      create index booking_lines_public_identity_service_idx on public.booking_lines(service_id,salon_id,booking_id) where line_type='service' and line_status<>'cancelled';
      insert into public.booking_lines(id,salon_id,booking_id,assigned_staff_id,performed_by_staff_id,display_order,line_status,service_name_snapshot,line_total)
       select md5('line:'||n)::uuid,md5('salon:'||(n/100))::uuid,md5('booking:'||(n/3))::uuid,
       null,null,n%3,case when n%10=0 then 'cancelled' else 'scheduled' end,'Synthetic service',40 from generate_series(1,50000)n;
      alter table public.booking_lines enable row level security;
      create policy exact_salon_read on public.booking_lines for select to authenticated using(salon_id=nullif(current_setting('test.salon',true),'')::uuid);
      grant select on public.booking_lines to authenticated;analyze public.booking_lines;`);
    const integrity = async () => (await db.query(`select md5(string_agg(row_to_json(b)::text,'' order by id)) as hash from public.booking_lines b`)).rows[0].hash;
    const authority = async () => ({
      policies: (await db.query(`select policyname,permissive,roles,cmd,qual,with_check from pg_policies where tablename='booking_lines' order by policyname`)).rows,
      table: (await db.query(`select relacl::text,relrowsecurity,relforcerowsecurity from pg_class where oid='public.booking_lines'::regclass`)).rows,
    });
    const originalData = await integrity(), originalAuthority = await authority();
    const timeouts = (await db.query(`select current_setting('lock_timeout') as lock,current_setting('statement_timeout') as statement`)).rows[0];
    async function asActor(allowed, read) {
      await db.exec(`set role authenticated;select set_config('test.salon',${allowed ? `${salon}::text` : "md5('foreign-salon')::uuid::text"},false);`);
      try { return await read(); } finally { await db.exec('reset role;'); }
    }
    const beforeRows = await asActor(true, async () => (await db.query(query)).rows);
    const beforePlan = await asActor(true, async () => (await db.query('explain (analyze,buffers,format json) ' + query)).rows[0]['QUERY PLAN'][0]);
    assert.equal(beforeRows.length, 3); assert.ok(beforeRows.some(row => row.line_status === 'cancelled'));
    assert.ok(nodeTypes(beforePlan.Plan).includes('Seq Scan'), 'Existing partial indices cannot satisfy the all-status read.');

    await db.exec(migration);
    const afterRows = await asActor(true, async () => (await db.query(query)).rows);
    const afterPlan = await asActor(true, async () => (await db.query('explain (analyze,buffers,format json) ' + query)).rows[0]['QUERY PLAN'][0]);
    await t.test('authorized current and cancelled rows remain identical and another salon stays denied', async () => {
      assert.deepEqual(afterRows, beforeRows); assert.deepEqual(await asActor(false, async () => (await db.query(query)).rows), []);
      assert.equal(await integrity(), originalData); assert.deepEqual(await authority(), originalAuthority);
    });
    await t.test('the actual migration provides a usable non-partial ordered booking/salon index', async () => {
      assert.ok(indexNames(afterPlan.Plan).includes('booking_lines_booking_salon_order_idx'));
      const index = (await db.query(`select i.indisvalid,i.indisready,i.indpred is null as full_status,pg_get_indexdef(i.indexrelid) as definition
       from pg_index i where i.indexrelid='public.booking_lines_booking_salon_order_idx'::regclass`)).rows[0];
      assert.equal(index.indisvalid, true); assert.equal(index.indisready, true); assert.equal(index.full_status, true);
      assert.match(index.definition, /\(booking_id, salon_id, display_order, id\)/);
    });
    await t.test('migration is idempotent and transaction-local timeout settings do not leak', async () => {
      await db.exec(migration);
      assert.deepEqual((await db.query(`select current_setting('lock_timeout') as lock,current_setting('statement_timeout') as statement`)).rows[0], timeouts);
      assert.equal((await db.query(`select count(*) as n from pg_indexes where schemaname='public' and tablename='booking_lines' and indexname='booking_lines_booking_salon_order_idx'`)).rows[0].n, 1);
      assert.equal(await integrity(), originalData);
    });
    const output = 'artifacts/notification-booking-read-latency-20261215'; mkdirSync(output, { recursive: true });
    writeFileSync(output + '/booking-line-index-synthetic-plan.json', JSON.stringify({ source: process.cwd(), syntheticRows: 50000, activeRls: true, hostedLatency: false,
      beforePlan, afterPlan, preservedRows: beforeRows.length, tableDataHash: originalData, authorityUnchanged: true }, null, 2));
  } finally { await db.close(); }
});
