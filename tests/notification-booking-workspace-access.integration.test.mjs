import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const setup = readFileSync('tests/notification-booking-calendar-focus.integration.test.mjs', 'utf8').match(/const setup=`([\s\S]*?)`;/)?.[1];
assert.ok(setup);

test('historical Staff booking notices reuse only the original recipient current management authority', { timeout: 30000 }, async t => {
  const db = new PGlite();
  try {
    await db.exec(setup);
    await db.exec(`alter table staff add column display_name text; alter table booking_lines add column line_total numeric;
      create function financial_notice_money(value jsonb) returns text language sql as $$select '$'||(value#>>'{}')$$;`);
    for (const migration of ['20261202040000_notification_inbox.sql', '20261210023000_notification_booking_calendar_focus.sql', '20261210060000_notification_preview.sql', '20261215223000_notification_booking_workspace_access.sql'])
      await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'));
    await db.exec(`
      insert into users values('${id(1)}','active','${id(101)}'),('${id(2)}','active','${id(102)}'),('${id(3)}','active','${id(103)}');
      insert into roles values('${id(90)}','OWNER'),('${id(91)}','MANAGER');
      insert into permissions values('${id(92)}','booking.view'); insert into role_permissions values('${id(91)}','${id(92)}');
      insert into locations values('${id(10)}','${id(11)}'),('${id(20)}','${id(21)}');
      insert into salon_memberships values('${id(10)}','${id(1)}','active','${id(90)}');
      insert into staff values('${id(30)}','${id(10)}','${id(1)}',null,true,'Owner professional'),('${id(31)}','${id(10)}','${id(2)}',null,true,'Assigned professional');
      insert into customers values('${id(40)}','Customer');
      insert into bookings values('${id(50)}','${id(10)}','${id(31)}','${id(40)}','2026-12-15T20:00:00Z','scheduled','requested','2026-12-16T16:00:00Z','America/Chicago');
      insert into booking_lines values('${id(60)}','${id(10)}','${id(50)}','${id(31)}','Current service',0,'2026-12-16T16:00:00Z',40);
      insert into app_notifications(id,recipient_user_id,salon_id,recipient_kind,notification_type,booking_id,title,href) values
      ('${id(70)}','${id(1)}','${id(10)}','staff','booking_change','${id(50)}','Historical notice','/staff/appointments'),
      ('${id(71)}','${id(2)}','${id(10)}','staff','booking_change','${id(50)}','Assigned notice','/staff/appointments'),
      ('${id(72)}','${id(1)}','${id(10)}','staff','booking_change',null,'Appointment left your schedule','/staff/appointments?date=2026-12-16'),
      ('${id(73)}','${id(1)}','${id(20)}','staff','booking_change','${id(50)}','Wrong salon notice','/staff/appointments');
      select set_config('test.actor','${id(1)}',false);`);
    const target = async n => (await db.query(`select notification_open_target_with_booking_access('${id(n)}') as value`)).rows[0].value;
    const preview = async n => (await db.query(`select notification_preview('${id(n)}') as value`)).rows[0].value;
    await t.test('Owner recipient opens reassigned booking through management without relaxing Staff/raw visibility', async () => {
      assert.equal((await db.query(`select notification_open_target('${id(70)}') as value`)).rows[0].value, null);
      const result = await target(70);
      assert.equal(result.recipient_user_id, id(1)); assert.equal(result.recipient_kind, 'owner_manager');
      const url = new URL(result.href, 'https://fixture.invalid');
      assert.equal(url.pathname, '/bookings'); assert.equal(url.searchParams.get('focusBookingId'), id(50));
      assert.equal(url.searchParams.get('date'), '2026-12-16');
      assert.match((await preview(70)).appointment_summary, /Current service/);
      assert.equal((await db.query(`select notification_visible_to_actor(n) as visible from app_notifications n where id='${id(70)}'`)).rows[0].visible, false);
    });
    await t.test('Foreign recipient, wrong salon and intentionally detached booking remain closed', async () => {
      assert.equal(await target(71), null); assert.equal(await target(73), null);
      const detached = await target(72); assert.equal(detached.booking_id, null); assert.equal(detached.recipient_kind, 'staff');
      assert.equal(new URL(detached.href, 'https://fixture.invalid').pathname, '/staff/appointments');
    });
    await t.test('Current Staff assignment retains its own route and summary', async () => {
      await db.exec(`select set_config('test.actor','${id(2)}',false)`);
      assert.equal((await target(71)).recipient_kind, 'staff');
      assert.equal(new URL((await target(71)).href, 'https://fixture.invalid').pathname, '/staff/appointments');
      assert.match((await preview(71)).appointment_summary, /Assigned professional/);
      await db.exec(`select set_config('test.actor','${id(1)}',false)`);
    });
    await t.test('Revoked owner and ordinary Staff cannot fall back; owner elsewhere cannot grant access', async () => {
      await db.exec(`update salon_memberships set status='revoked'; insert into salon_memberships values('${id(20)}','${id(1)}','active','${id(90)}')`);
      assert.equal(await target(70), null); assert.equal(await preview(70), null);
    });
    await t.test('Existing booking.view manager grant is sufficient only while current', async () => {
      await db.exec(`update salon_memberships set status='active',role_id='${id(91)}' where salon_id='${id(10)}'`);
      assert.equal((await target(70)).recipient_kind, 'owner_manager');
      await db.exec(`delete from role_permissions where role_id='${id(91)}'`);
      assert.equal(await target(70), null);
    });
    await t.test('Existing account-owner authority retains exact same-salon coverage', async () => {
      await db.exec(`insert into account_memberships values('${id(11)}','${id(1)}','active','${id(90)}')`);
      assert.ok(await target(70));
      await db.exec(`update account_memberships set status='revoked'`); assert.equal(await target(70), null);
    });
    await t.test('Signed-out/anonymous/foreign access and business/read writes remain absent', async () => {
      assert.equal((await db.query('select count(*) as n from app_notifications where read_at is not null')).rows[0].n, 0);
      assert.equal((await db.query(`select recipient_kind from app_notifications where id='${id(70)}'`)).rows[0].recipient_kind, 'staff');
      assert.equal((await db.query(`select has_function_privilege('anon','public.notification_open_target_with_booking_access(uuid)','execute') as ok`)).rows[0].ok, false);
      await db.exec(`select set_config('test.actor','${id(3)}',false)`); assert.equal(await target(70), null);
      await db.exec(`select set_config('test.actor','',false)`); assert.equal(await preview(70), null);
    });
    await t.test('An exact fallback ACK requires current same-salon management, excludes foreign IDs and stays idempotent', async () => {
      await db.exec(`select set_config('test.actor','${id(1)}',false)`);
      const ack = async () => (await db.query(`select mark_visible_notifications(array['${id(70)}','${id(71)}']::uuid[]) as ids`)).rows[0].ids;
      assert.deepEqual(await ack(), []);
      await db.exec(`update salon_memberships set status='active',role_id='${id(90)}' where salon_id='${id(10)}'`);
      assert.deepEqual(await ack(), [id(70)]);
      const first = (await db.query(`select read_at from app_notifications where id='${id(70)}'`)).rows[0].read_at;
      assert.deepEqual(await ack(), [id(70)]);
      assert.deepEqual((await db.query(`select read_at from app_notifications where id='${id(70)}'`)).rows[0].read_at, first);
      assert.equal((await db.query(`select read_at from app_notifications where id='${id(71)}'`)).rows[0].read_at, null);
      await db.exec(`update salon_memberships set status='revoked' where salon_id='${id(10)}'`);
      assert.deepEqual(await ack(), []);
    });
  } finally { await db.close(); }
});
