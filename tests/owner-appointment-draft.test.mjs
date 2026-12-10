import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownerEditorFixtureData, fixtureIds as ids } from './owner-appointment-editor-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = buildSync({ absWorkingDir: root, entryPoints: ['lib/owner-appointment-draft.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', metafile: true });
const actual = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(actual, actual.exports, createRequire(import.meta.url));
const { ownerAppointmentInitialDate, ownerAppointmentEstimate, ownerAppointmentLinesForDate } = actual.exports;
const line = (serviceId = ids.gel, staffId = ids.linh) => ({ serviceId, staffId });
const assignmentFor = (options, staffId = ids.linh, serviceId = ids.gel) => options.assignments.find(row => row.staff_id === staffId && row.service_id === serviceId);

test('fresh owner context retains the selected salon calendar day and requires explicit time', () => {
  assert.deepEqual(ownerAppointmentInitialDate({ calendarDate: '2026-12-11' }, '2026-12-12'), { date: '2026-12-11', time: '' });
  assert.deepEqual(ownerAppointmentInitialDate(null, '2026-12-11'), { date: '2026-12-11', time: '' });
  assert.deepEqual(ownerAppointmentInitialDate({ calendarDate: '2026-12-11', startLocal: '2026-12-10T09:00' }, '2026-12-12'), { date: '2026-12-11', time: '' }, 'Fresh calendar marker must not silently select a supplied default clock time');
});

test('explicit legacy request date/time survives a different selected calendar day', () => {
  assert.deepEqual(ownerAppointmentInitialDate({ startLocal: '2026-12-11T23:45' }, '2026-12-12'), { date: '2026-12-11', time: '23:45' });
  assert.deepEqual(ownerAppointmentInitialDate({ startLocal: '2026-12-12T00:15' }, '2026-12-11'), { date: '2026-12-12', time: '00:15' }, 'Salon-local request time is not reinterpreted through the browser day');
});

test('empty services remain empty and have zero duration, cleanup and price', () => {
  const { options } = ownerEditorFixtureData();
  assert.deepEqual(ownerAppointmentEstimate(options, [], '2026-12-11', 5), { serviceMinutes: 0, cleanupMinutes: 0, durationMinutes: 0, price: 0 });
  assert.deepEqual(ownerAppointmentLinesForDate(options, [], '2026-12-11'), []);
});

test('qualified effective assignment controls estimate, including a zero custom price', () => {
  const { options } = ownerEditorFixtureData();
  Object.assign(assignmentFor(options), { effective_start_date: '2026-12-01', effective_end_date: '2026-12-20', custom_duration_minutes: 60, custom_price: '52.50' });
  assert.deepEqual(ownerAppointmentEstimate(options, [line()], '2026-12-11', 5), { serviceMinutes: 60, cleanupMinutes: 5, durationMinutes: 65, price: 52.5 });
  assignmentFor(options).custom_price = 0;
  assert.equal(ownerAppointmentEstimate(options, [line()], '2026-12-11', 5).price, 0, 'A free assigned service must not fall back to its base price');
});

test('expired, future, inactive and cross-salon overrides never alter the base estimate', () => {
  for (const invalid of [
    { effective_end_date: '2026-12-10' },
    { effective_start_date: '2026-12-12' },
    { is_active: false },
    { salon_id: ids.otherSalon },
  ]) {
    const { options } = ownerEditorFixtureData();
    Object.assign(assignmentFor(options), { custom_duration_minutes: 90, custom_price: 999, ...invalid });
    assert.deepEqual(ownerAppointmentEstimate(options, [line()], '2026-12-11', 5), { serviceMinutes: 45, cleanupMinutes: 5, durationMinutes: 50, price: 40 }, JSON.stringify(invalid));
  }
});

test('multiple selected services include cleanup per line and unassigned lines keep service estimates', () => {
  const { options } = ownerEditorFixtureData();
  assert.deepEqual(ownerAppointmentEstimate(options, [line(), line(ids.pedi, '')], '2026-12-11', 5), { serviceMinutes: 75, cleanupMinutes: 10, durationMinutes: 85, price: 75 });
  assert.deepEqual(ownerAppointmentEstimate(options, [line(), line(ids.art)], '2026-12-11', 0), { serviceMinutes: 60, cleanupMinutes: 0, durationMinutes: 60, price: 50 });
});

test('date changes clear expired staff without selecting a replacement or mutating the draft', () => {
  const { options } = ownerEditorFixtureData();
  assignmentFor(options).effective_end_date = '2026-12-10';
  const draft = [line(), line(ids.pedi, ids.tracy), line(ids.full, '')];
  const before = structuredClone(draft);
  assert.deepEqual(ownerAppointmentLinesForDate(options, draft, '2026-12-09'), draft);
  assert.deepEqual(ownerAppointmentLinesForDate(options, draft, '2026-12-11'), [line(ids.gel, ''), line(ids.pedi, ids.tracy), line(ids.full, '')]);
  assert.deepEqual(draft, before, 'Normalization must preserve the caller’s React draft');
});

test('changed service and invalid staff states clear attribution while preserving service rows', () => {
  const { options } = ownerEditorFixtureData();
  const draft = [line(ids.full, ids.tracy), line(ids.gel, ids.inactive), line(ids.gel, ids.expired), line(ids.gel, ids.unrelated)];
  assert.deepEqual(ownerAppointmentLinesForDate(options, draft, '2026-12-11'), draft.map(row => ({ ...row, staffId: '' })));
});

test('runtime helper tests execute the owning module and its real eligibility helper only', () => {
  assert.deepEqual(Object.keys(result.metafile.inputs).sort(), ['lib/booking-slot-hints.ts', 'lib/owner-appointment-draft.ts']);
});
