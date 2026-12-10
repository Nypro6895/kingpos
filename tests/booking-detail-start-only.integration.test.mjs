import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const version = '2026-12-01T12:00:00.000Z';
const migration = 'supabase/migrations/20261210050000_booking_detail_start_only.sql';
async function actualFunction(file, name) {
  const source = await readFile('supabase/migrations/' + file, 'utf8');
  const start = source.search(new RegExp('create(?: or replace)? function public\\.' + name + '\\s*\\(', 'i'));
  assert.ok(start >= 0, `actual ${name} exists`);
  const rest = source.slice(start), quote = /\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest);
  assert.ok(quote); const end = rest.indexOf(quote[1], quote.index + quote[0].length);
  return rest.slice(0, end + quote[1].length) + ';';
}
async function fixture() {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table bookings(id uuid primary key,salon_id uuid not null,start_at timestamptz,end_at timestamptz,status text,confirmation_status text,staff_id uuid,updated_at timestamptz,updated_by_user_id uuid,public_notes text,notes text,internal_notes text,cancellation_reason text,cancelled_at timestamptz,cancelled_by_user_id uuid,no_show_at timestamptz,no_show_by_user_id uuid,no_show_reason text,no_show_kind text,subtotal numeric);
      create table booking_lines(id uuid primary key,booking_id uuid,salon_id uuid,assigned_staff_id uuid,display_order integer,overbooking_override_reason text,overbooking_override_by_user_id uuid,overbooking_override_at timestamptz,scheduled_start_at timestamptz,scheduled_end_at timestamptz,updated_at timestamptz,service_id uuid,service_name_snapshot text,duration_minutes integer,line_total numeric,cleanup_buffer_minutes integer);
      create table staff(id uuid primary key,salon_id uuid,is_active boolean);
      create table booking_status_events(id bigint generated always as identity,salon_id uuid,booking_id uuid,event_type text,old_status text,new_status text,actor_user_id uuid,actor_source text,metadata jsonb);
      create table replacement_calls(booking_id uuid);
      -- Authorization/history and the unrelated service-replacement boundary
      -- are doubles. Reschedule and every save wrapper below are actual source.
      create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
      create function user_has_salon_permission(p_salon uuid,p_permissions text[]) returns boolean language sql stable as $$select current_public_user_id()='${id(1)}'::uuid and p_salon='${id(10)}'::uuid and 'booking.manage'=any(p_permissions) and current_setting('test.manage',true) is distinct from 'off'$$;
      create function salon_is_operational(p_salon uuid) returns boolean language sql stable as $$select current_setting('test.operational',true) is distinct from 'off'$$;
      create function booking_no_show_history(p_salon uuid,p_booking uuid) returns jsonb language sql stable as $$select case when current_setting('test.history',true)='yes' then '[{"fixture":true}]'::jsonb else '[]'::jsonb end$$;
      create function replace_booking_services(p_booking uuid,p_lines jsonb,p_end timestamptz,p_override text) returns uuid language plpgsql as $$begin insert into replacement_calls values(p_booking);return p_booking;end$$;
    `);
    await db.exec(await actualFunction('202607240001_account_salon_baseline.sql', 'reschedule_canonical_booking'));
    await db.exec(await actualFunction('20261105022000_overdue_booking_resolution.sql', 'save_pos_workspace_booking_before_no_show'));
    await db.exec(await actualFunction('202610010001_booking_no_show_classification.sql', 'save_pos_workspace_booking'));
    await db.exec('revoke all on function save_pos_workspace_booking(uuid,timestamptz,jsonb) from public,anon;grant execute on function save_pos_workspace_booking(uuid,timestamptz,jsonb) to authenticated;');
    await db.exec(await readFile('supabase/migrations/20261210040000_booking_detail_atomic_notes.sql', 'utf8'));
    await db.query("select set_config('test.actor',$1,false)", [id(1)]);
    await db.query('insert into staff values($1,$2,true),($3,$2,true),($4,$5,true)', [id(20), id(10), id(21), id(22), id(11)]);
    await db.query("insert into bookings(id,salon_id,start_at,end_at,status,confirmation_status,staff_id,updated_at,public_notes,notes,internal_notes,subtotal) values($1,$2,'2027-01-10T19:00:00Z','2027-01-10T20:55:00Z','confirmed','confirmed',$3,$4,'Public before','Legacy before','Private before',80),($5,$6,'2027-01-10T19:00:00Z','2027-01-10T20:55:00Z','confirmed','confirmed',$7,$4,'Other public','Other legacy','Other private',80)", [id(30), id(10), id(20), version, id(31), id(11), id(22)]);
    await db.query(`insert into booking_lines values
      ($1,$2,$3,$4,0,'Existing override',null,null,'2027-01-10T19:00:00Z','2027-01-10T19:30:00Z',$5,$6,'Full Set',45,50,10),
      ($7,$2,$3,$4,1,null,null,null,'2027-01-10T19:50:00Z','2027-01-10T20:40:00Z',$5,$8,'Pedicure',50,30,15),
      ($9,$2,$3,$4,2,null,null,null,null,null,$5,$8,'Untimed add-on',5,0,0)`, [id(40), id(30), id(10), id(20), version, id(50), id(41), id(51), id(42)]);
    const before = await snapshot(db);
    await db.exec(await readFile(migration, 'utf8'));
    assert.deepEqual(await snapshot(db), before, 'migration changes functions/ACL only');
    return db;
  } catch (error) { await db.close(); throw error; }
}
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const row = async db => (await db.query('select * from bookings where id=$1', [id(30)])).rows[0];
const lines = async db => (await db.query('select * from booking_lines where booking_id=$1 order by display_order', [id(30)])).rows;
const snapshot = async db => ({ bookings: (await db.query('select * from bookings order by id')).rows, lines: await lines(db), history: (await db.query('select * from booking_status_events order by id')).rows });
const save = (db, changes, expected = version, booking = id(30)) => scalar(db, 'select save_pos_workspace_booking($1,$2,$3)', [booking, expected, changes]);
const iso = value => new Date(value).toISOString();
const immutable = rows => rows.map(({ id, service_id, service_name_snapshot, duration_minutes, line_total, cleanup_buffer_minutes, display_order }) => ({ id, service_id, service_name_snapshot, duration_minutes, line_total, cleanup_buffer_minutes, display_order }));

test('actual saved-duration path delegates canonical scheduling atomically without rebuilding services', { timeout: 60000 }, async t => {
  await t.test('preserves custom elapsed duration, line gaps, untimed lines, cleanup buffers and prices', async () => {
    const db = await fixture(); try {
      const before = await lines(db);
      await save(db, { shift_start_at: '2027-01-12T21:00:00Z', override_reason: 'Owner-approved shift' });
      const actual = await row(db), after = await lines(db);
      assert.equal(iso(actual.start_at), '2027-01-12T21:00:00.000Z'); assert.equal(iso(actual.end_at), '2027-01-12T22:55:00.000Z');
      assert.equal(actual.status, 'confirmed'); assert.equal(actual.confirmation_status, 'confirmed'); assert.equal(actual.subtotal, '80');
      assert.notEqual(iso(actual.updated_at), version); assert.deepEqual(immutable(after), immutable(before));
      assert.deepEqual(after.slice(0, 2).map(line => [iso(line.scheduled_start_at), iso(line.scheduled_end_at)]), [['2027-01-12T21:00:00.000Z', '2027-01-12T21:30:00.000Z'], ['2027-01-12T21:50:00.000Z', '2027-01-12T22:40:00.000Z']]);
      assert.equal(after[2].scheduled_start_at, null); assert.equal(after[2].scheduled_end_at, null);
      assert.ok(after.every(line => line.overbooking_override_reason === 'Owner-approved shift'));
      assert.equal(await scalar(db, 'select count(*)::int from replacement_calls'), 0);
      assert.equal(await scalar(db, "select count(*)::int from booking_status_events where event_type='rescheduled'"), 1);
      assert.ok(!JSON.stringify((await snapshot(db)).history).includes('shift_start_at'));
    } finally { await db.close(); }
  });
  await t.test('one save combines start, staff, both notes and legacy-note clear with private metadata', async () => {
    const db = await fixture(); try {
      await save(db, { shift_start_at: '2027-01-12T21:00:00Z', assignments: [{ bookingLineId: id(40), staffId: id(21) }], public_notes: null, internal_notes: 'Secret fixture memo' });
      const actual = await row(db); assert.equal(actual.public_notes, null); assert.equal(actual.notes, null); assert.equal(actual.internal_notes, 'Secret fixture memo');
      assert.equal(actual.staff_id, id(21)); assert.equal((await lines(db))[0].assigned_staff_id, id(21)); assert.equal(iso(actual.end_at), '2027-01-12T22:55:00.000Z');
      const history = (await snapshot(db)).history; assert.ok(!JSON.stringify(history).includes('Secret fixture memo')); assert.ok(!JSON.stringify(history).includes('internal_notes'));
      assert.deepEqual(history.at(-1).metadata, { publicNoteChanged: true, internalNoteChanged: true });
    } finally { await db.close(); }
  });
  await t.test('failure after canonical time/line/staff work rolls back the entire save and audit', async () => {
    const db = await fixture(); try {
      await db.exec("alter table bookings add constraint fixture_note_check check(internal_notes is distinct from 'Rejected memo')"); const before = await snapshot(db);
      await assert.rejects(save(db, { shift_start_at: '2027-01-12T21:00:00Z', assignments: [{ bookingLineId: id(40), staffId: id(21) }], internal_notes: 'Rejected memo' }), /fixture_note_check/);
      assert.deepEqual(await snapshot(db), before);
      await assert.rejects(save(db, { shift_start_at: '2027-01-12T21:00:00Z', assignments: [{ bookingLineId: id(40), staffId: id(22) }], public_notes: 'Not saved' }), /current salon professional/);
      assert.deepEqual(await snapshot(db), before);
    } finally { await db.close(); }
  });
  await t.test('stale versions and a concurrent duration edit cannot derive or overwrite an outdated end', async () => {
    const db = await fixture(); try {
      await db.query("update bookings set end_at='2027-01-10T22:00:00Z',updated_at='2026-12-02T12:00:00Z' where id=$1", [id(30)]); const before = await snapshot(db);
      await assert.rejects(save(db, { shift_start_at: '2027-01-12T21:00:00Z' }), /changed on another screen/); assert.deepEqual(await snapshot(db), before);
      await save(db, { shift_start_at: '2027-01-12T21:00:00Z' }, '2026-12-02T12:00:00Z');
      assert.equal(iso((await row(db)).end_at), '2027-01-13T00:00:00.000Z');
    } finally { await db.close(); }
  });
  await t.test('actor, salon, view-only, operational, read-only and terminal guards remain effective', async () => {
    const db = await fixture(); try {
      const changes = { shift_start_at: '2027-01-12T21:00:00Z' }, before = await snapshot(db);
      await db.query("select set_config('test.actor',$1,false)", [id(2)]); await assert.rejects(save(db, changes), /Not authorized/);
      await db.query("select set_config('test.actor',$1,false)", [id(1)]); await assert.rejects(save(db, changes, version, id(31)), /Not authorized/);
      await db.exec("select set_config('test.manage','off',false)"); await assert.rejects(save(db, changes), /Not authorized/);
      await db.exec("select set_config('test.manage','on',false);select set_config('test.operational','off',false)"); await assert.rejects(save(db, changes), /not active/);
      await db.exec("select set_config('test.operational','on',false)"); await db.exec('begin read only'); try { await assert.rejects(save(db, changes), /read-only transaction/); } finally { await db.exec('rollback'); }
      assert.deepEqual(await snapshot(db), before);
      for (const status of ['completed', 'cancelled', 'no_show']) { await db.query('update bookings set status=$1 where id=$2', [status, id(30)]); await assert.rejects(save(db, changes), /no longer be edited/); }
    } finally { await db.close(); }
  });
  await t.test('existing no-show review/classification remains mandatory and cannot smuggle a terminal shift', async () => {
    const db = await fixture(); try {
      await db.exec("select set_config('test.history','yes',false)"); const before = await snapshot(db);
      await assert.rejects(save(db, { shift_start_at: '2027-01-12T21:00:00Z', command: 'confirm' }), /no-show history/); assert.deepEqual(await snapshot(db), before);
      await save(db, { shift_start_at: '2027-01-12T21:00:00Z', command: 'confirm', acknowledge_no_show: true });
      await save(db, { command: 'mark_no_show_excused', reason: 'Fixture reason' }, (await row(db)).updated_at);
      const classified = await row(db); assert.equal(classified.status, 'no_show'); assert.equal(classified.no_show_kind, 'excused');
      await assert.rejects(save(db, { command: 'mark_no_show', shift_start_at: '2027-01-12T22:00:00Z' }, classified.updated_at), /no longer be edited/);
    } finally { await db.close(); }
  });
  await t.test('spring/fall DST, overnight and over-24h saved durations preserve UTC offsets under a non-UTC session', async () => {
    const db = await fixture(); try {
      await db.exec("set timezone='America/Chicago'");
      const check = async (start, minutes) => {
        const before = await row(db), originalLines = await lines(db);
        await db.query('update bookings set end_at=start_at+make_interval(mins=>$1) where id=$2', [minutes, id(30)]);
        await save(db, { shift_start_at: start }, before.updated_at);
        const after = await row(db), shiftedLines = await lines(db);
        assert.equal(Date.parse(after.end_at) - Date.parse(after.start_at), minutes * 60_000);
        const delta = Date.parse(start) - Date.parse(before.start_at);
        for (const [index, line] of originalLines.entries()) for (const key of ['scheduled_start_at', 'scheduled_end_at']) {
          assert.equal(shiftedLines[index][key] === null ? null : Date.parse(shiftedLines[index][key]), line[key] === null ? null : Date.parse(line[key]) + delta);
        }
        assert.equal(await scalar(db, "select current_setting('TimeZone')"), 'America/Chicago', 'function restores caller timezone');
      };
      await check('2027-03-14T07:30:00Z', 115);
      await check('2027-11-07T06:30:00Z', 115);
      await check('2027-12-02T05:30:00Z', 115);
      await check('2027-03-14T07:30:00Z', 28 * 60);
    } finally { await db.close(); }
  });
  await t.test('malformed or conflicting start-only payloads fail without mutation', async () => {
    const db = await fixture(); try {
      const before = await snapshot(db);
      for (const changes of [{ shift_start_at: null }, { shift_start_at: 4 }, { shift_start_at: [] }, { shift_start_at: 'infinity' }, { shift_start_at: 'invalid' }, { shift_start_at: '2027-01-12T21:00:00Z', start_at: '2027-01-12T21:00:00Z' }, { shift_start_at: '2027-01-12T21:00:00Z', end_at: null }, { shift_start_at: '2027-01-12T21:00:00Z', lines: [] }]) {
        await assert.rejects(save(db, changes)); assert.deepEqual(await snapshot(db), before);
      }
      await db.query('update bookings set end_at=start_at where id=$1', [id(30)]);
      await assert.rejects(save(db, { shift_start_at: '2027-01-12T21:00:00Z' }), /valid appointment start/);
    } finally { await db.close(); }
  });
  await t.test('legacy paired times and service replacement still delegate; helper ACL and replay remain private/stable', async () => {
    const db = await fixture(); try {
      await save(db, { start_at: '2027-01-12T21:00:00Z', end_at: '2027-01-12T22:00:00Z', public_notes: 'Existing caller' });
      assert.equal(iso((await row(db)).end_at), '2027-01-12T22:00:00.000Z'); assert.equal((await row(db)).public_notes, 'Existing caller');
      await save(db, { lines: [], end_at: '2027-01-12T22:00:00Z' }, (await row(db)).updated_at); assert.equal(await scalar(db, 'select count(*)::int from replacement_calls'), 1);
      const helpers = ['save_pos_workspace_booking_before_start_only', 'save_pos_workspace_booking_start_only'];
      for (const name of helpers) for (const role of ['anon', 'authenticated']) assert.equal(await scalar(db, 'select has_function_privilege($1,$2,\'EXECUTE\')', [role, `public.${name}(uuid,timestamptz,jsonb)`]), false);
      assert.equal(await scalar(db, "select has_function_privilege('authenticated','public.save_pos_workspace_booking(uuid,timestamptz,jsonb)','EXECUTE')"), true);
      assert.equal(await scalar(db, "select has_function_privilege('anon','public.save_pos_workspace_booking(uuid,timestamptz,jsonb)','EXECUTE')"), false);
      const captured = await scalar(db, "select pg_get_functiondef('public.save_pos_workspace_booking_before_start_only(uuid,timestamptz,jsonb)'::regprocedure)");
      await db.exec(await readFile(migration, 'utf8'));
      assert.equal(await scalar(db, "select pg_get_functiondef('public.save_pos_workspace_booking_before_start_only(uuid,timestamptz,jsonb)'::regprocedure)"), captured);
    } finally { await db.close(); }
  });
});
