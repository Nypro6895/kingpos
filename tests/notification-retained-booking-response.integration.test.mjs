import test from 'node:test';
import assert from 'node:assert/strict';
import { retainedBookingFixture, notificationFor, bookingVersion, notificationResponse, id } from './helpers/notification-retained-booking-db.mjs';
import { count } from './helpers/staff-booking-response-db.mjs';

test('notification-scoped commands reuse canonical authority, transitions, version and durable side effects', { timeout: 120000 }, async t => {
  const db = await retainedBookingFixture();
  try {
    const owner = await notificationFor(db, id(9)), staff = await notificationFor(db, id(1));
    const within = async run => { await db.exec('begin'); try { await run(); } finally { await db.exec('rollback'); } };
    await t.test('Owner can confirm in an unchanged Staff shell with a closed authoritative commit', () => within(async () => {
      await db.exec(`select set_config('test.shell','staff:${id(10)}',false)`);
      const before = await bookingVersion(db), result = await notificationResponse(db, owner);
      assert.equal(result.ok, true); assert.equal(result.viewerId, id(9)); assert.equal(result.salonId, id(10));
      assert.equal(result.committedBooking.id, id(40)); assert.equal(result.committedBooking.status, 'confirmed'); assert.equal(result.committedBooking.confirmationStatus, 'confirmed');
      assert.notEqual(result.committedBooking.updatedAt, before);
      assert.equal(new Date(result.committedBooking.updatedAt).getTime(), new Date(await bookingVersion(db)).getTime());
      assert.equal((await db.query("select current_setting('test.shell') value")).rows[0].value, 'staff:' + id(10));
      assert.deepEqual(Object.keys(result.committedBooking).sort(), ['confirmationStatus', 'id', 'status', 'updatedAt']);
      assert.equal(await count(db, 'booking_status_events'), 1); assert.equal(await count(db, 'booking_message_outbox'), 2);
      assert.equal(await count(db, 'app_notifications', "notification_type='booking_change' and recipient_kind='customer'"), 1);
    }));
    await t.test('Assigned Staff uses its original command; no-show review and exact stale revisions remain mandatory', () => within(async () => {
      await db.exec(`select set_config('test.actor','${id(1)}',false);select set_config('test.history','true',false)`);
      const version = await bookingVersion(db), review = await notificationResponse(db, staff);
      assert.equal(review.ok, false); assert.equal(review.noShowHistory.length, 1); assert.equal(await count(db, 'booking_status_events'), 0);
      const stale = await notificationResponse(db, staff, 'confirm', '2020-01-01T00:00:00Z', true);
      assert.equal(stale.ok, false); assert.match(stale.message, /changed/);
      const confirmed = await notificationResponse(db, staff, 'confirm', version, true);
      assert.equal(confirmed.ok, true); assert.equal(confirmed.viewerId, id(1)); assert.equal(confirmed.committedBooking.status, 'confirmed');
      assert.equal(await count(db, 'booking_status_events', "event_type='confirmed'"), 1);
    }));
    await t.test('Owner stale/no-show review responses are unchanged, and a previous revision cannot replay the confirmed write', () => within(async () => {
      await db.exec("select set_config('test.history','true',false)");
      const version = await bookingVersion(db);
      assert.equal((await notificationResponse(db, owner, 'confirm', '2020-01-01T00:00:00Z')).code, 'conflict');
      const review = await notificationResponse(db, owner); assert.equal(review.code, 'no_show_review_required'); assert.equal(review.noShowHistory.length, 1);
      assert.equal(await count(db, 'booking_status_events'), 0); assert.equal(await count(db, 'booking_message_outbox'), 0);
      assert.equal((await notificationResponse(db, owner, 'confirm', version, true)).ok, true);
      assert.equal((await notificationResponse(db, owner, 'confirm', version, true)).code, 'conflict');
      assert.equal(await count(db, 'booking_status_events'), 1); assert.equal(await count(db, 'booking_message_outbox'), 2);
    }));
    await t.test('Original recipient and current assignment/membership gate every mutation, including after preview', () => within(async () => {
      const expectUnchanged = async (actor, notice) => {
        await db.query("select set_config('test.actor',$1,false)", [actor]);
        assert.equal((await notificationResponse(db, notice)).ok, false); assert.equal(await count(db, 'booking_status_events'), 0);
      };
      await expectUnchanged(id(2), owner); await expectUnchanged(id(2), staff); await expectUnchanged('', owner);
      await db.exec(`select set_config('test.actor','${id(1)}',false);update booking_lines set assigned_staff_id='${id(31)}'`);
      assert.equal((await notificationResponse(db, staff)).ok, false);
      await db.exec(`select set_config('test.actor','${id(9)}',false);update salon_memberships set status='revoked'`);
      assert.equal((await notificationResponse(db, owner)).ok, false); assert.equal(await count(db, 'booking_status_events'), 0);
    }));
    await t.test('Read-only management authority never authorizes a command', () => within(async () => {
      await db.exec("select set_config('test.manage','off',false)");
      assert.ok((await db.query('select notification_preview($1) value', [owner])).rows[0].value);
      await db.exec('savepoint denied_command'); await assert.rejects(notificationResponse(db, owner), /Not authorized/);
      await db.exec('rollback to denied_command'); assert.equal(await count(db, 'booking_status_events'), 0);
    }));
    await t.test('Historical Staff copy falls back only for its original current same-salon Owner', () => within(async () => {
      await db.exec(`update app_notifications set recipient_kind='staff' where id='${owner}';update booking_lines set assigned_staff_id='${id(31)}'`);
      assert.equal((await notificationResponse(db, owner)).ok, true);
    }));
    await t.test('Detached/wrong-salon/customer notice and unsupported commands cannot identify a mutable booking', () => within(async () => {
      for (const mutate of [`booking_id=null`, `salon_id='${id(12)}'`, `recipient_kind='customer'`]) {
        await db.exec(`savepoint notice;update app_notifications set ${mutate} where id='${owner}'`);
        assert.equal((await notificationResponse(db, owner)).ok, false); await db.exec('rollback to notice');
      }
      assert.equal((await notificationResponse(db, owner, 'start_service')).ok, false); assert.equal(await count(db, 'booking_status_events'), 0);
    }));
    await t.test('Staff cancellation preserves the canonical customer rebook notice and outbox atomically', () => within(async () => {
      await db.exec(`select set_config('test.actor','${id(1)}',false)`);
      const result = await notificationResponse(db, staff, 'cancel'); assert.equal(result.ok, true); assert.equal(result.committedBooking.status, 'cancelled');
      assert.equal(await count(db, 'booking_lines', "line_status='cancelled'"), 4); assert.equal(await count(db, 'booking_status_events', "event_type='cancelled'"), 1);
      assert.equal(await count(db, 'app_notifications', "notification_type='booking_change' and recipient_kind='customer'"), 1);
      assert.equal(await count(db, 'booking_message_outbox', "message ilike '%cancelled%'"), 2);
    }));
    await t.test('Staff cancellation still requires payment review and a future unstarted request without a POS ticket', () => within(async () => {
      await db.exec(`select set_config('test.actor','${id(1)}',false)`);
      for (const mutation of ["payment_status='paid',deposit_paid_cents=100", "status='completed'", "start_at=now()-interval '1 day'", `pos_ticket_id='${id(99)}'`]) {
        await db.exec('savepoint blocked_cancel;update bookings set ' + mutation);
        const beforeOutbox = await count(db, 'booking_message_outbox'), beforeVersion = await bookingVersion(db);
        const result = await notificationResponse(db, staff, 'cancel'); assert.equal(result.ok, false);
        assert.equal(await count(db, 'booking_status_events'), 0); assert.equal(await count(db, 'booking_message_outbox'), beforeOutbox); assert.equal(await bookingVersion(db), beforeVersion);
        await db.exec('rollback to blocked_cancel');
      }
      await db.exec("update booking_lines set started_at=now(),line_status='in_service'");
      assert.equal((await notificationResponse(db, staff, 'cancel')).ok, false); assert.equal(await count(db, 'booking_status_events'), 0);
    }));
    await t.test('Owner cancellation remains its existing canonical transition and returns its exact final revision', () => within(async () => {
      const result = await notificationResponse(db, owner, 'cancel'); assert.equal(result.ok, true);
      assert.equal(result.committedBooking.status, 'cancelled'); assert.equal(result.viewerId, id(9));
      assert.equal(new Date(result.committedBooking.updatedAt).getTime(), new Date(await bookingVersion(db)).getTime());
      assert.equal(await count(db, 'booking_status_events'), 1); assert.equal(await count(db, 'app_notifications', "notification_type='booking_change' and recipient_kind='customer'"), 1);
    }));
    await t.test('Notice-storage failure rolls back booking, audit and outbox; no success can escape', () => within(async () => {
      const before = await bookingVersion(db);
      await db.exec("alter table app_notifications add constraint fail_notice check(notification_type<>'booking_change')");
      await assert.rejects(notificationResponse(db, owner), /fail_notice/);
      // The failed SQL statement aborts its explicit transaction; inspect after rollback.
      await db.exec('rollback;begin');
      assert.equal(await bookingVersion(db), before); assert.equal(await count(db, 'booking_status_events'), 0); assert.equal(await count(db, 'booking_message_outbox'), 0);
    }));
    await t.test('Only authenticated may execute; global session/row policies and raw notification visibility stay intact', async () => {
      const signature = 'public.respond_notification_booking_request(uuid,text,timestamptz,boolean)';
      for (const role of ['anon', 'service_role', 'authenticated'])
        assert.equal((await db.query("select has_function_privilege($1,$2,'execute') value", [role, signature])).rows[0].value, role === 'authenticated');
      assert.equal(await count(db, 'booking_status_events'), 0); assert.equal(await count(db, 'app_notifications', 'read_at is not null'), 0);
    });
  } finally { await db.close(); }
});
