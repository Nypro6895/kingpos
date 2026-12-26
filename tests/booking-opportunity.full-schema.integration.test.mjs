import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomInt, randomUUID as uuid } from 'node:crypto';
import test from 'node:test';
import { startIsolatedSupabase } from './helpers/isolated-supabase-fixture.mjs';

const images = process.env.TEST_SUPABASE_IMAGES ? JSON.parse(process.env.TEST_SUPABASE_IMAGES) : {
  db: 'public.ecr.aws/supabase/postgres:17.11.0.006', auth: 'public.ecr.aws/supabase/gotrue:v2.197.0',
  storage: 'public.ecr.aws/supabase/storage-api:v1.84.19', rest: 'public.ecr.aws/supabase/postgrest:v16.5',
};
const start = (days, hour) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10) + 'T' + String(hour).padStart(2, '0') + ':00:00Z';
const later = (iso, minutes) => new Date(Date.parse(iso) + minutes * 60000).toISOString();

// Both anonymous requests run inside this fixture's isolated network namespace.
// stdin carries only synthetic booking fields. No host networking or ports.
function concurrentGuest(f, request) {
  const docker = process.env.TEST_DOCKER_PATH || (process.platform === 'win32' ? 'C:/Program Files/Docker/Docker/resources/bin/docker.exe' : 'docker');
  const context = process.env.TEST_DOCKER_CONTEXT || (process.platform === 'win32' ? 'desktop-linux' : 'default');
  return new Promise((resolve, reject) => {
    const p = spawn(docker, ['--context', context, 'exec', '-i', f.evidence.containers.db,
      'curl', '-sS', '--max-time', '20', '-H', 'Content-Type: application/json', '--data-binary', '@-',
      'http://127.0.0.1:3000/rpc/create_public_booking'], { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', chunk => { out += chunk; });
    p.stderr.on('data', chunk => { err += chunk; });
    p.on('error', reject);
    p.stdin.on('error', reject);
    p.on('close', code => {
      if (code !== 0) return reject(new Error(f.redact(err)));
      try { resolve(JSON.parse(out)); } catch (error) { reject(error); }
    });
    p.stdin.end(JSON.stringify(request));
  });
}

function setup(f, owner, account) {
  const salon = f.rpc(owner, 'create_account_salon_with_owner_staff', {
    p_account_id: account, p_create_request_key: uuid(), p_name: 'Synthetic cycle ' + uuid().slice(0, 8),
    p_owner_is_staff: false, p_phone: null, p_address_line1: null, p_address_line2: null,
    p_city: null, p_state: null, p_postal_code: null, p_country: 'US',
  }).salon_id;
  const staff = [uuid(), uuid(), uuid()].sort(), [a, b, c] = staff;
  const main = uuid(), pair = uuid(), extra = uuid(), customer = uuid();
  f.sql(`update locations set status='active' where id='${salon}';
    update salon_settings set operating_timezone_iana='UTC' where salon_id='${salon}';
    insert into booking_settings(salon_id,timezone_iana,booking_enabled,online_booking_visible,guest_booking_enabled,auto_assign_enabled,any_professional_enabled,default_cleanup_buffer_minutes,online_booking_window_enabled)
    values ('${salon}','UTC',true,true,true,true,true,0,false) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true,online_booking_visible=true,guest_booking_enabled=true,auto_assign_enabled=true,any_professional_enabled=true,default_cleanup_buffer_minutes=0,online_booking_window_enabled=false;
    insert into customers(id,location_id,name,phone,status) values('${customer}','${salon}','Synthetic owner client','3125550111','active');
    insert into staff(id,salon_id,display_name,is_active,pos_enabled,online_booking_enabled) values
      ('${a}','${salon}','A',true,true,true),('${b}','${salon}','B',true,true,true),('${c}','${salon}','C',true,true,true);
    insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled,booking_add_on_group) values
      ('${main}','${salon}','Manicure','Nails',50,30,true,true,null),
      ('${pair}','${salon}','Gel','Nails',50,30,true,true,null),
      ('${extra}','${salon}','Art','Add-ons',10,15,true,true,'many');
    insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active) values('${salon}','${main}','${extra}',true);
    insert into staff_service_assignments(salon_id,staff_id,service_id,is_active,online_bookable)
      select '${salon}',s.id,v.id,true,true from staff s cross join services v
      where s.salon_id='${salon}' and v.salon_id='${salon}' and (s.id<>'${c}' or v.id='${main}');
    insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active)
      select '${salon}',day,'09:00','19:00',true from generate_series(0,6) day;
    insert into staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active)
      select '${salon}',s.id,'working',day,'09:00','19:00',true from generate_series(0,6) day cross join staff s where s.salon_id='${salon}';
    insert into staff_workdays(salon_id,staff_id,work_date,status,check_in_at,check_in_sequence,queue_turn_count) values
      ('${salon}','${a}',get_salon_business_date('${salon}'),'working',now()-interval '1 hour',2,15),
      ('${salon}','${b}',get_salon_business_date('${salon}'),'working',now()-interval '2 hours',1,0);`);
  const cycle = () => f.json(`select public.booking_opportunity_state('${salon}') ||
    jsonb_build_object('version',coalesce((select version from booking_staff_cycle where salon_id='${salon}'),0))`);
  const turns = () => f.json(`select json_agg(to_jsonb(w) order by staff_id) from staff_workdays w where salon_id='${salon}'`);
  const assigned = booking => {
    assert.ok(booking);
    return f.json(`select json_agg(assigned_staff_id order by display_order) from booking_lines
      where booking_id='${booking}' and salon_id='${salon}' and line_status<>'cancelled'`);
  };
  function guest(when, selected = null) {
    const end = later(when, 30);
    return {
      p_salon_id: salon, p_customer_first_name: 'Fixture', p_customer_last_name: 'Guest',
      p_customer_phone: '3125550101', p_customer_email: 'guest@example.invalid', p_start_at: when, p_end_at: end,
      p_lines: [{ service_id: main, assigned_staff_id: selected ?? a, scheduled_start_at: when,
        scheduled_end_at: end, unit_price: 50, display_order: 0, line_type: 'service',
        auto_assigned: !selected, cleanup_buffer_minutes: 0, parent_service_id: null }],
      p_public_notes: null, p_source: 'public_profile', p_source_reference_type: null, p_source_reference_id: null,
      p_idempotency_key: 'review-v1-' + uuid().replaceAll('-', '').repeat(2),
    };
  }
  function ownerQuote(when, services = [{ serviceId: main, staffId: null }]) {
    const plan = f.rpc(owner, 'read_booking_availability', {
      p_salon: salon, p_date: when.slice(0, 10), p_lines: services, p_ignore_booking: null, p_requested_start: when,
    }).requested;
    assert.ok(plan);
    assert.doesNotMatch(JSON.stringify(plan), /"opportunities"|"balances"/);
    return {
      p_customer: { id: customer }, p_source_reference_type: null, p_source_reference_id: null,
      p_booking: { p_salon_id: salon, p_start_at: plan.startAt, p_end_at: plan.endAt, p_confirmation_mode: 'instant_booking',
        p_confirmation_status: 'confirmed', p_status: 'confirmed', p_source: 'owner_manual', p_idempotency_key: uuid(),
        p_lines: plan.lines.map((line, index) => ({
          service_id: line.serviceId, service_name_snapshot: line.serviceName, service_category_snapshot: line.category,
          service_description_snapshot: line.description, unit_price: line.price, quantity: 1, duration_minutes: line.durationMinutes,
          cleanup_buffer_minutes: line.bufferMinutes, display_order: index, assigned_staff_id: line.staffId,
          scheduled_start_at: line.startAt, scheduled_end_at: line.endAt, line_type: services[index].parentServiceId ? 'add_on' : 'service',
          auto_assigned: !services[index].staffId && !services[index].parentServiceId,
          parent_display_order: services[index].parentServiceId ? services.findIndex(s => s.serviceId === services[index].parentServiceId) : null,
        })),
      },
    };
  }
  function register() {
    const id = 'opportunity-' + uuid().slice(0, 12), pin = String(randomInt(1000, 10000));
    const created = f.rpc(owner, 'manage_portable_id', {
      p_action: 'create', p_salon: salon, p_key: null, p_access_id: id, p_passcode: pin, p_request: uuid(),
    });
    const key = created.pairs.find(p => p.accessId === id).id;
    const session = f.rpc(null, 'enroll_pos_portable_device', {
      p_access_id: id, p_passcode: pin, p_device: uuid(), p_secret: f.rememberToken(randomBytes(32).toString('hex')),
      p_label: 'Synthetic register', p_user_agent: 'Isolated test',
    });
    const access = { p_key_id: key, p_session_signature: f.rememberToken(session.signature) };
    const request = (when, service = main, staffId = null) => ({
      ...access, p_operation_id: uuid(), p_kind: 'booking', p_occurred_at: new Date().toISOString(),
      p_payload: { customerId: customer, customerName: 'Synthetic owner client', customerPhone: '3125550111',
        serviceId: service, serviceIds: [service], staffId, staffIds: [staffId], startAt: when, idempotencyKey: uuid(),
        reviewedLines: [{ serviceId: service, price: 50, startAt: when, endAt: later(when, 30) }] },
    });
    const replay = args => f.rpc({ token: f.serviceToken }, 'replay_pos_portable_operation', args);
    return { access, request, replay };
  }
  return { salon, a, b, c, staff, customer, main, extra, pair, guest, ownerQuote, register, cycle, assigned, turns };
}

function balances(s, expected) {
  const saved = s.cycle();
  s.staff.forEach((id, i) => {
    const actual = Number(saved.balances?.[id] ?? 0);
    assert.ok(Math.abs(actual - expected[i]) < 0.000001, `staff ${i} expected ${expected[i]}, got ${actual}`);
  });
}

test('one opportunity rotation across real guest, owner and Portable booking RPCs', { timeout: 900000 }, async t => {
  const f = await startIsolatedSupabase('booking-opportunity', images, { allowConcurrentFixtureCleanup: true });
  t.after(() => f.close());
  const owner = f.person('booking-opportunity'), worker = { token: f.serviceToken };
  const account = f.rpc(owner, 'ensure_personal_account_for_current_user', { p_account_name: 'Opportunity fixture' })[0].account_id;
  const s = setup(f, owner, account);
  const { a, b, c, main, extra, pair, salon, assigned, cycle, guest, ownerQuote } = s;
  const newGuest = request => f.rpc(null, 'create_public_booking', request).booking_id;
  const newOwner = request => f.rpc(owner, 'create_owner_booking_atomic', request).booking_id;
  const pos = s.register(), turns = s.turns();

  await t.test('clients cannot inspect or mutate private balances through SQL grants or public context', () => {
    const exposed = f.json(`select coalesce(json_agg(p.proname),'[]') from pg_proc p
      where p.pronamespace='public'::regnamespace and p.proname like '%opportunity%'
      and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))`);
    assert.deepEqual(exposed, []);
    const args = { target_salon_id: salon, p_range_start: start(2, 9), p_range_end: start(3, 19) };
    const publicContext = f.rpc(null, 'get_public_booking_context', args);
    assert.equal(publicContext.state, 'ready');
    assert.doesNotMatch(JSON.stringify(publicContext), /"opportunities"|"balances"/);
    assert.equal(f.sql("select has_function_privilege('service_role','public.get_booking_opportunity_context(uuid,timestamptz,timestamptz)','EXECUTE')"), 't');
  });

  await t.test('one shared queue advances A, B, C in commit order across dates, previews and retries', () => {
    const req = guest(start(5, 10)), first = newGuest(req);
    assert.deepEqual(assigned(first), [a]);
    assert.equal(newGuest(req), first);
    const afterGuest = cycle();
    assert.equal(afterGuest.version, 1);
    balances(s, [-2 / 3, 1 / 3, 1 / 3]);
    const context = { target_salon_id: salon, p_range_start: start(2, 9), p_range_end: start(5, 19) };
    assert.doesNotMatch(JSON.stringify(f.rpc(null, 'get_public_booking_context', context)), /"balances"/);
    assert.deepEqual(f.rpc(worker, 'get_booking_opportunity_context', context).staff_cycle.balances, afterGuest.balances);
    const quote = ownerQuote(start(2, 10));
    assert.equal(quote.p_booking.p_lines[0].assigned_staff_id, b);
    const slots = f.rpc(worker, 'get_pos_portable_booking_slots_v3', {
      ...pos.access, p_service_ids: [main], p_staff_id: null, p_staff_ids: [null], p_date: start(3, 10).slice(0, 10), p_booking_id: null,
    });
    assert.equal(slots.find(slot => Date.parse(slot.startAt) === Date.parse(start(3, 10)))?.lines[0].staffId, b);
    assert.doesNotMatch(JSON.stringify(slots), /"opportunities"|"balances"/);
    assert.deepEqual(cycle(), afterGuest);
    const second = newOwner(quote);
    assert.deepEqual(assigned(second), [b]);
    assert.equal(newOwner(quote), second);
    const ticket = pos.request(start(3, 10)), third = pos.replay(ticket);
    assert.deepEqual(assigned(third.id), [c]);
    assert.equal(pos.replay(ticket).id, third.id);
    assert.equal(cycle().version, 3);
    balances(s, [0, 0, 0]);
    assert.deepEqual(s.turns(), turns);
  });

  await t.test('explicit assignments in all channels, rejected prices and failed retries consume nothing', () => {
    const before = cycle();
    assert.deepEqual(assigned(newGuest(guest(start(2, 11), a))), [a]);
    assert.deepEqual(assigned(newOwner(ownerQuote(start(2, 12), [{ serviceId: main, staffId: a }]))), [a]);
    assert.deepEqual(assigned(pos.replay(pos.request(start(2, 13), main, a)).id), [a]);
    const stale = ownerQuote(start(2, 14));
    stale.p_booking.p_lines[0].unit_price += 5;
    assert.throws(() => newOwner(stale), /price|quote|changed|review|cost|pricing/i);
    const badPos = pos.request(start(2, 14));
    badPos.p_payload.reviewedLines[0].price += 5;
    assert.throws(() => pos.replay(badPos), /price|quote|changed|review|cost|pricing/i);
    const denied = pos.request(start(2, 14));
    denied.p_session_signature = 'invalid';
    assert.throws(() => pos.replay(denied), /authorized|access/i);
    assert.deepEqual(cycle(), before);
  });

  await t.test('a missed service or shift earns nothing, one add-on follows its parent, and the next common slot uses the deficit', () => {
    assert.deepEqual(assigned(newGuest(guest(start(4, 10)))), [a]);
    const group = ownerQuote(start(4, 11), [{ serviceId: main, staffId: null }, { serviceId: extra, staffId: null, parentServiceId: main }]);
    assert.deepEqual(assigned(newOwner(group)), [b, b]);
    balances(s, [-1 / 6, -1 / 6, 1 / 3]);
    f.sql(`insert into staff_time_blocks(salon_id,staff_id,block_type,starts_at,ends_at)
      values('${salon}','${c}','time_off','${start(4, 12)}','${start(4, 13)}')`);
    assert.deepEqual(assigned(pos.replay(pos.request(start(4, 12))).id), [a]);
    balances(s, [-2 / 3, 1 / 3, 1 / 3]);
    // A second two-person slot gives the specialist a deficit advantage over A/B.
    assert.deepEqual(assigned(pos.replay(pos.request(start(4, 13), pair)).id), [b]);
    balances(s, [-1 / 6, -1 / 6, 1 / 3]);
    assert.deepEqual(assigned(newGuest(guest(start(4, 14)))), [c]);
    assert.equal(cycle().version, 8);
    balances(s, [1 / 6, 1 / 6, -1 / 3]);
    // Two more restricted appointments move the UUID cursor back to B.
    // The deficit then gives the next shared slot to A instead of C.
    assert.deepEqual(assigned(pos.replay(pos.request(start(4, 15), pair)).id), [a]);
    assert.deepEqual(assigned(newOwner(ownerQuote(start(4, 16), [{ serviceId: pair, staffId: null }]))), [b]);
    assert.deepEqual(assigned(newGuest(guest(start(4, 17)))), [a]);
    balances(s, [-1 / 2, 1 / 2, 0]);
    assert.equal(cycle().version, 11);
    assert.deepEqual(s.turns(), turns);
  });

  await t.test('a staff member hidden online can still receive internal bookings, with no credit for a hidden slot', () => {
    f.sql(`update staff set online_booking_enabled=false where id='${b}'`);
    assert.deepEqual(assigned(newGuest(guest(start(6, 10)))), [c]);
    balances(s, [0, 1 / 2, -1 / 2]);
    const args = { target_salon_id: salon, p_range_start: start(6, 9), p_range_end: start(6, 19) };
    const context = f.rpc(worker, 'get_booking_opportunity_context', args);
    assert.ok(!Object.hasOwn(context.staff_cycle.balances, b));
    assert.deepEqual(assigned(newOwner(ownerQuote(start(6, 11)))), [b]);
    balances(s, [1 / 3, -1 / 6, -1 / 6]);
    assert.deepEqual(s.turns(), turns);
  });

  await t.test('two guest requests for one time serialize and the second excludes the occupied professional', async () => {
    const other = setup(f, owner, account), before = cycle();
    const left = other.guest(start(3, 10)), right = { ...other.guest(start(3, 10)), p_customer_phone: '3125550102', p_customer_email: 'another@example.invalid' };
    const results = await Promise.all([concurrentGuest(f, left), concurrentGuest(f, right)]);
    const ids = results.map(r => { assert.ok(r.booking_id, r.message); return r.booking_id; });
    assert.equal(new Set(ids).size, 2);
    assert.deepEqual(ids.flatMap(other.assigned).sort(), [other.a, other.b]);
    assert.equal(other.cycle().version, 2);
    balances(other, [-2 / 3, -1 / 6, 5 / 6]);
    assert.deepEqual(cycle(), before, 'another salon does not affect this salon');
  });

  await t.test('the owner can retry an exact automatic request after another channel changed its winner', () => {
    const other = setup(f, owner, account);
    const preview = other.ownerQuote(start(2, 10));
    assert.equal(preview.p_booking.p_lines[0].assigned_staff_id, other.a);
    assert.deepEqual(other.assigned(newGuest(other.guest(start(2, 10)))), [other.a]);
    const saved = newOwner(preview);
    assert.deepEqual(other.assigned(saved), [other.b]);
    const afterSave = other.cycle();
    assert.equal(afterSave.version, 2);
    assert.equal(newOwner(preview), saved);
    for (const changed of [{ assigned_staff_id: other.c }, { auto_assigned: false }, { unit_price: 80 }]) {
      const edited = structuredClone(preview);
      Object.assign(edited.p_booking.p_lines[0], changed);
      assert.throws(() => newOwner(edited), /changed|different|already|review/i);
    }
    assert.deepEqual(other.cycle(), afterSave);
    assert.deepEqual(other.assigned(saved), [other.b]);
  });

  await t.test('Owner and POS holds reserve a person but settle opportunities once only after payment', () => {
    const d = setup(f, owner, account), register = d.register();
    f.sql(`update market_payment_settings set booking_deposit_test_enabled=true where id=true;
      insert into booking_deposit_subscriptions(salon_id,installed,enabled,paid_until,trial_ends_at,booking_scope,mode,value,checkout)
        values('${d.salon}',true,true,now()+interval '1 day',now()+interval '1 day','all','fixed',20,'hosted')
        on conflict(salon_id) do update set installed=true,enabled=true,paid_until=excluded.paid_until,trial_ends_at=excluded.trial_ends_at,booking_scope='all';`);
    const initial = d.cycle();
    const cancelled = register.replay(register.request(start(2, 9)));
    assert.equal(cancelled.paymentRequired, true);
    assert.equal(f.rpc(worker, 'cancel_manual_booking_deposit', { p_token: cancelled.orderToken, p_session_expired: false }), true);
    assert.deepEqual(d.cycle(), initial);
    const args = { p_salon: d.salon, p_entry: 'owner', p_input: {
      customer: { customerId: d.customer, name: 'Synthetic owner client', phone: '3125550111' },
      serviceIds: [d.main], staffIds: [null], startAt: start(2, 10), idempotencyKey: uuid(), confirmationMode: 'instant_booking',
    } };
    const hold = f.rpc(owner, 'prepare_authenticated_booking_deposit', args);
    assert.equal(f.rpc(owner, 'prepare_authenticated_booking_deposit', args).bookingId, hold.bookingId);
    assert.deepEqual(d.assigned(hold.bookingId), [d.a]);
    assert.deepEqual(d.cycle(), initial);
    const finalize = pending => {
      const order = f.sql(`select id from booking_deposit_orders where booking_id='${pending.bookingId}' and is_test`);
      assert.ok(order);
      for (let i = 0; i < 2; i++) {
        const saved = f.rpc(worker, 'booking_deposit_finalize', { p_order: order });
        assert.equal(saved.ok, true);
        assert.equal(saved.booking_id, pending.bookingId);
      }
    };
    finalize(hold);
    assert.equal(d.cycle().version, 1);
    const next = register.replay(register.request(start(5, 10)));
    assert.deepEqual(d.assigned(next.bookingId), [d.b]);
    assert.equal(d.cycle().version, 1);
    finalize(next);
    assert.equal(d.cycle().version, 2);
    balances(d, [-1 / 3, -1 / 3, 2 / 3]);
  });
});
