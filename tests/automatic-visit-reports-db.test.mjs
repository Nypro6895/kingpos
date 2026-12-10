import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createVisitReportFixture, id, phone } from './helpers/visit-report-resolution-fixture.mjs';

test('automatic reports arm one salon and preserve audit without a salon notice or a callable staff reply', async t => {
  const db = await createVisitReportFixture(t);
  await db.exec(`
    create role service_role;
    create function public.resolve_salon_visit_identity_report(uuid,uuid,text,text,uuid)
      returns jsonb language sql security definer as $$select '{}'::jsonb$$;
    grant execute on function public.resolve_salon_visit_identity_report(uuid,uuid,text,text,uuid) to authenticated,service_role;
  `);
  await db.exec(await readFile('supabase/migrations/20261210000800_automatic_visit_reports_only.sql','utf8'));
  const report = request => db.query('select public.report_my_visit_identity($1,$2,$3) as result', ['purchase', id(200), request]);
  const [first] = (await report(id(500))).rows;
  assert.equal(first.result.report.status, 'pending_name_check');
  const [again] = (await report(id(500))).rows;
  assert.equal(again.result.report.id, first.result.report.id);
  const [duplicate] = (await report(id(501))).rows;
  assert.equal(duplicate.result.coalesced, true);

  const rows = (await db.query('select salon_id, normalized_phone, status from customer_identity_name_challenges')).rows;
  assert.deepEqual(rows, [{salon_id:id(10),normalized_phone:phone,status:'pending_name_check'}]);
  assert.equal((await db.query('select count(*)::integer as n from app_notifications')).rows[0].n,0);
  assert.deepEqual((await db.query('select event_type from customer_visit_identity_report_events order by created_at')).rows.map(row=>row.event_type), ['reported','report_repeated']);

  await db.query("select set_config('test.actor',$1,false)", [id(3)]);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select public.resolve_salon_visit_identity_report($1,$2,$3,$4,$5)', [id(10),first.result.report.id,'reviewed','Legacy review',id(502)]), /permission denied/);
  await assert.rejects(db.query('select public.get_salon_visit_identity_reports($1,$2)', [id(10),id(100)]), /permission denied/);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::integer as n from app_notifications')).rows[0].n,0);
});
