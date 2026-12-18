import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { execFileSync } from 'node:child_process';

const loadCode = (source, require) => {
  const module = { exports: {} };
  new Function('module', 'exports', 'require', transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2022' }).code)(module, module.exports, require);
  return module.exports;
};
const load = (path, require) => loadCode(readFileSync(path, 'utf8'), require);
const status = load('types/booking.ts', () => { throw new Error('Unexpected dependency'); });
const search = load('lib/search-normalization.ts', () => { throw new Error('Unexpected dependency'); });
const context = { user: { id: 'owner' }, currentSalon: { id: 'salon' }, currentAccount: { id: 'account' }, allowed: true };
const base = {
  id: 'booking-1', start_at: '2026-12-08T16:00:00Z', end_at: '2026-12-08T17:00:00Z',
  status: 'scheduled', source: 'owner_manual', staff_id: 'staff-1', idempotency_key: 'request-1', source_reference_id: 'ref-1', no_show_kind: null,
  customer: { id: 'customer-1', name: 'Nguyễn Kim', phone: '5551234567', email: 'kim@example.invalid' },
  staff: { id: 'staff-1', display_name: 'Mai' },
  booking_lines: [{ service_id: 'service-1', service_name_snapshot: 'Gel manicure', assigned_staff_id: 'staff-2', display_order: 1 }],
};
function fixture({ rows = [base], errors = {}, settings = { timezone_iana: 'America/Chicago' }, waitBookings } = {}) {
  const queries = [], permissions = [];
  let clients = 0;
  const db = { from(table) {
    const query = { table, operations: [] }; queries.push(query);
    const resolve = async () => {
      if (table === 'bookings' && waitBookings) await waitBookings;
      if (!['booking_settings', 'bookings', 'staff'].includes(table)) throw new Error('Optional full workspace read: ' + table);
      return { data: table === 'booking_settings' ? settings : table === 'bookings' ? rows : [{ id: 'staff-2', display_name: 'Linh' }], error: errors[table] ?? null };
    };
    const chain = { then: (fulfilled, rejected) => resolve().then(fulfilled, rejected) };
    for (const name of ['select', 'eq', 'lt', 'gt', 'order', 'limit', 'returns']) chain[name] = (...args) => { query.operations.push([name, ...args]); return chain; };
    chain.maybeSingle = () => resolve();
    return chain;
  } };
  const never = name => () => { throw new Error('Unrelated full-workspace dependency: ' + name); };
  const mod = load('lib/bookings.ts', name => {
    if (name === 'server-only') return {};
    if (name === '@/types/booking') return status;
    if (name === '@/lib/search-normalization') return search;
    if (name === '@/lib/current-context') return { isSalonManageContext: value => Boolean(value.currentSalon && value.currentAccount) };
    if (name === '@/lib/permissions') return { requirePermission: async (permission, value) => { permissions.push(permission); if (!value.allowed) throw new Error('Forbidden'); } };
    if (name === '@/lib/supabase/server') return { createAuthenticatedSupabaseServerClient: async () => { clients++; return db; } };
    return new Proxy({}, { get: (_, key) => never(name + '.' + String(key)) });
  });
  return { read: (args = { date: '2026-12-08' }, value = context) => mod.getCurrentSalonBookingGlance(args, value), queries, permissions, clients: () => clients };
}

test('essential schedule resolves without history, editor catalogs, money, Beauty or no-show reads', async () => {
  const f = fixture();
  const result = await f.read();
  assert.deepEqual(f.permissions, ['booking.view']);
  assert.deepEqual(f.queries.map(query => query.table), ['booking_settings', 'bookings', 'staff']);
  assert.equal(result.salonId, 'salon');
  assert.equal(result.filters.date, '2026-12-08');
  assert.deepEqual(result.rows, [{ id: 'booking-1', startAt: base.start_at, endAt: base.end_at, customerName: 'Nguyễn Kim', staffNames: ['Mai', 'Linh'], serviceNames: ['Gel manicure'], status: 'confirmed' }]);
  const query = f.queries.find(query => query.table === 'bookings').operations;
  assert.ok(query.some(operation => operation[0] === 'eq' && operation[1] === 'salon_id' && operation[2] === 'salon'));
  assert.ok(query.some(operation => operation[0] === 'lt' && operation[1] === 'start_at' && operation[2] === result.range.endIso));
  assert.ok(query.some(operation => operation[0] === 'gt' && operation[1] === 'end_at' && operation[2] === result.range.startIso));
  assert.equal(result.hasMore, false);
  assert.ok(result.verifiedAt > 0);
  assert.ok(!JSON.stringify(result).includes('5551234567'), 'filter-only phone is not serialized');
  assert.ok(!JSON.stringify(result).includes('idempotency_key'));
});

test('glance preserves normalized status, line staff, service, source and accent-insensitive query filters', async () => {
  for (const args of [
    { status: 'confirmed' }, { status: 'scheduled' }, { staff: 'staff-2' }, { service: 'service-1' },
    { source: 'owner_manual' }, { q: 'nguyen linh' }, { q: '555123' }, { q: 'request-1' },
  ]) assert.equal((await fixture().read({ date: '2026-12-08', ...args })).rows.length, 1, JSON.stringify(args));
  for (const args of [{ status: 'cancelled' }, { staff: 'staff-3' }, { service: 'unknown' }, { q: 'absent' }, { source: 'phone' }])
    assert.equal((await fixture().read({ date: '2026-12-08', ...args })).rows.length, 0, JSON.stringify(args));
  const noShow = { ...base, status: 'no_show', no_show_kind: 'excused' };
  assert.equal((await fixture({ rows: [noShow] }).read({ status: 'no_show_excused' })).rows.length, 1);
  assert.equal((await fixture({ rows: [noShow] }).read({ status: 'no_show_unexcused' })).rows.length, 0);
});

test('authorization rejects before any private query; query failures reject instead of reporting empty', async () => {
  const denied = fixture();
  await assert.rejects(denied.read({}, { ...context, allowed: false }), /Forbidden/);
  assert.equal(denied.clients(), 0);
  for (const table of ['booking_settings', 'bookings', 'staff']) {
    const f = fixture({ errors: { [table]: { message: table + ' unavailable' } } });
    await assert.rejects(f.read(), new RegExp(table + ' unavailable'));
  }
});

test('same timezone/range limits remain bounded and overflow cannot claim a verified empty result', async () => {
  const rows = Array.from({ length: 201 }, (_, index) => ({ ...base, id: 'booking-' + index }));
  const f = fixture({ rows });
  const result = await f.read({ date: '2026-12-08', q: 'absent' });
  assert.equal(result.rows.length, 0);
  assert.equal(result.hasMore, true);
  assert.ok(f.queries[1].operations.some(operation => operation[0] === 'limit' && operation[1] === 201));
  assert.equal(result.range.startIso, '2026-12-08T06:00:00.000Z');
  assert.equal(result.range.endIso, '2026-12-09T06:00:00.000Z');
});

test('late essential result never fabricates an early empty snapshot', async () => {
  let release;
  const f = fixture({ waitBookings: new Promise(resolve => { release = resolve; }) });
  let settled = false;
  const pending = f.read().then(value => { settled = true; return value; });
  await new Promise(setImmediate);
  assert.equal(settled, false);
  release();
  assert.equal((await pending).rows.length, 1);
});

test('parallel enrichment preserves complete workspace output against the shipped loader', async () => {
  const fixtures = {
    booking_settings: null,
    bookings: [{ ...base, customer_id: 'customer-1', pos_ticket_id: null }],
    booking_lines: [{ ...base.booking_lines[0], id: 'line-1', booking_id: 'booking-1', line_total: 45, quantity: 1 }],
    staff: [{ id: 'staff-1', display_name: 'Mai' }, { id: 'staff-2', display_name: 'Linh' }],
  };
  async function full(source) {
    const tables = [], calls = [];
    const db = {
      from(table) {
        tables.push(table);
        const resolve = () => Promise.resolve({ data: fixtures[table] ?? (table === 'booking_settings' ? null : []), error: null });
        const chain = { then: (yes, no) => resolve().then(yes, no) };
        for (const name of ['select', 'eq', 'lt', 'gt', 'in', 'or', 'order', 'limit', 'returns']) chain[name] = () => chain;
        chain.maybeSingle = resolve;
        return chain;
      },
      rpc: async (name, args) => { calls.push({ name, args }); return { data: { 'booking-1': 2 }, error: null }; },
    };
    const mod = loadCode(source, name => {
      if (name === 'server-only') return {};
      if (name === '@/types/booking') return status;
      if (name === '@/lib/search-normalization') return search;
      if (name === '@/lib/current-context') return { isSalonManageContext: value => Boolean(value.currentSalon && value.currentAccount) };
      if (name === '@/lib/permissions') return { requirePermission: async () => {}, hasPermission: async () => false };
      if (name === '@/lib/supabase/server') return { createAuthenticatedSupabaseServerClient: async () => db };
      if (name === '@/lib/beauty-relationship') return { resolveBeautyProfilesForSalonCustomers: async () => new Map([['customer-1', { id: 'beauty-1' }]]) };
      if (name === '@/lib/booking-inspirations') return { mapBookingInspirationsByBookingId: () => new Map() };
      return {};
    });
    const result = await mod.getCurrentSalonBookingWorkspace({ date: '2026-12-08' }, context);
    return { result, tables: tables.sort(), calls };
  }
  const old = execFileSync('git', ['show', '32d64f5:lib/bookings.ts'], { encoding: 'utf8' });
  const current = await full(readFileSync('lib/bookings.ts', 'utf8'));
  const expected = await full(old);
  // The shipped reference predates the add-on catalog and the default-off booking window.
  // Preserve exact comparison of all other output, table reads and RPC arguments.
  expected.result.options.addOnLinks = [];
  expected.result.settings.online_booking_window_enabled = false;
  expected.tables.push('service_add_on_links');expected.tables.sort();
  assert.deepEqual(current, expected);
});
