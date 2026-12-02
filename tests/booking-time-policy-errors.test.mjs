import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const helperPath = path.join(root, 'lib/booking-domain/errors.ts');
const baselineCommit = '46defd007eab5c2f5f682f6b528aa951196bf004';
const fallback = { ok: false, error: { code: 'database_error', message: 'Booking domain operation failed.' } };
const sameDay = 'Same-day booking is disabled. Choose tomorrow or a later date.';

async function loadActualHelper(contents) {
  const output = await build({
    stdin: { contents, loader: 'ts', resolveDir: root, sourcefile: 'actual-booking-errors.ts' },
    bundle: true, write: false, platform: 'node', format: 'cjs', metafile: true,
    plugins: [{ name: 'pure-error-helper-boundary', setup(builder) {
      builder.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server-only', namespace: 'boundary' }));
      builder.onLoad({ filter: /.*/, namespace: 'boundary' }, () => ({ contents: '', loader: 'js' }));
    } }],
  });
  assert.deepEqual(Object.keys(output.metafile.inputs).sort(), ['actual-booking-errors.ts', 'boundary:server-only']);
  const module = { exports: {} };
  new Function('module', 'exports', output.outputFiles[0].text)(module, module.exports);
  return module.exports;
}

const current = await loadActualHelper(await fs.readFile(helperPath, 'utf8'));
const baseline = await loadActualHelper(execFileSync('git', ['show', `${baselineCommit}:lib/booking-domain/errors.ts`], { cwd: root, encoding: 'utf8' }));
const policyResult = message => ({ ok: false, error: { code: 'invalid_input', field: 'startLocal', message } });

test('baseline reproduces the hidden same-day validation; current helper returns its actionable start-field error', () => {
  const plainPostgrest = { code: 'P0001', message: sameDay, details: null, hint: null };
  assert.deepEqual(baseline.bookingFailureFromUnknown(plainPostgrest), fallback);
  assert.deepEqual(current.bookingFailureFromUnknown(plainPostgrest), policyResult(sameDay));
});

test('each declared fixed PostgreSQL time validation is safe and actionable', () => {
  for (const message of [
    'Choose a valid appointment time and duration.',
    'Choose a future appointment time. Past times cannot be booked.',
    sameDay,
  ]) assert.deepEqual(current.bookingFailureFromUnknown({ code: 'P0001', message }), policyResult(message));
});

test('lead-time and book-ahead messages keep ordinary numeric configuration values', () => {
  for (const message of [
    'Allow at least 120 minutes before the appointment.',
    'Allow at least 0 minutes before the appointment.',
    'Appointments can be booked up to 60 days ahead.',
    'Appointments can be booked up to 730 days ahead.',
  ]) assert.deepEqual(current.bookingFailureFromUnknown({ code: 'P0001', message }), policyResult(message));
});

test('new policy messages are not trusted under unrelated or missing SQL codes', () => {
  for (const code of [undefined, '', 'p0001', '23505', 'PGRST202', 'XX000']) {
    assert.deepEqual(current.bookingFailureFromUnknown({ code, message: sameDay }), fallback);
  }
});

test('permission denial retains the existing safe forbidden result', () => {
  assert.deepEqual(current.bookingFailureFromUnknown({ code: '42501', message: sameDay, details: 'PRIVATE_DETAIL' }), {
    ok: false, error: { code: 'forbidden', message: 'You do not have permission to change this booking.' },
  });
});

test('unknown P0001 exception and its SQL details or hints remain hidden', () => {
  const result = current.bookingFailureFromUnknown({ code: 'P0001', message: 'internal SQL object PRIVATE_TABLE failed', details: 'PRIVATE_DETAIL', hint: 'PRIVATE_HINT' });
  assert.deepEqual(result, fallback);
  assert(!JSON.stringify(result).includes('PRIVATE_'));
});

test('a valid policy message cannot carry a SQL suffix, prefix or trailing newline', () => {
  for (const clean of [sameDay, 'Allow at least 120 minutes before the appointment.', 'Appointments can be booked up to 60 days ahead.']) {
    for (const message of [`${clean}\n`, `${clean}\r\n`, `${clean} PRIVATE_DETAIL`, `PRIVATE_DETAIL ${clean}`, ` ${clean}`]) {
      assert.deepEqual(current.bookingFailureFromUnknown({ code: 'P0001', message }), fallback);
    }
  }
});

test('numeric policy wording rejects signs, exponent syntax, leading zeroes and unbounded payloads', () => {
  for (const message of [
    'Allow at least -120 minutes before the appointment.',
    'Allow at least 1e3 minutes before the appointment.',
    'Allow at least 0120 minutes before the appointment.',
    'Allow at least 12345678901 minutes before the appointment.',
    'Appointments can be booked up to 0 days ahead.',
    'Appointments can be booked up to 060 days ahead.',
    'Appointments can be booked up to PRIVATE_VALUE days ahead.',
  ]) assert.deepEqual(current.bookingFailureFromUnknown({ code: 'P0001', message }), fallback);
});

test('non-string messages and absent error values use the existing unknown fallback', () => {
  for (const error of [undefined, null, false, 0, '', [], {}, { code: 'P0001' }, { code: 'P0001', message: null }, { code: 'P0001', message: 120 }, { code: 'P0001', message: { value: sameDay } }]) {
    assert.deepEqual(current.bookingFailureFromUnknown(error), fallback);
  }
});

test('safe time validation drops private extra fields from its serialized result', () => {
  const result = current.bookingFailureFromUnknown({ code: 'P0001', message: sameDay, details: 'PRIVATE_DETAIL', hint: 'PRIVATE_HINT', secret: 'PRIVATE_SECRET' });
  assert.deepEqual(result, policyResult(sameDay));
  assert(!JSON.stringify(result).includes('PRIVATE_'));
});

test('typed booking domain errors keep their original public contract', () => {
  const error = new current.BookingDomainError('relationship_invalid', 'Customer must belong to this salon.', { field: 'customerId' });
  assert.deepEqual(current.bookingFailureFromUnknown(error), { ok: false, error: { code: 'relationship_invalid', field: 'customerId', message: error.message } });
});

test('existing conflict and duration messages keep their established mappings', () => {
  const message = "The appointment must include this professional's service duration and the salon cleanup buffer.";
  assert.deepEqual(current.bookingFailureFromUnknown({ code: 'P0001', message }), policyResult(message));
  assert.deepEqual(current.bookingFailureFromUnknown({ code: '23P01', message: 'PRIVATE_EXCLUSION' }), {
    ok: false, error: { code: 'availability_conflict', field: 'startLocal', message: 'This time was just booked. Choose another time or professional.' },
  });
  assert.deepEqual(current.bookingFailureFromUnknown({ code: 'P0001', message: 'Professional is unavailable: check service eligibility, working hours, breaks, time off, and overlapping appointments.' }), {
    ok: false, error: { code: 'availability_conflict', field: 'staffId', message: 'Professional is unavailable: check service eligibility, working hours, breaks, time off, and overlapping appointments.' },
  });
});

test('ordinary Error instances retain existing compatibility behavior outside this narrow PostgREST change', () => {
  const message = 'A known server Error message';
  assert.deepEqual(current.bookingFailureFromUnknown(new Error(message)), { ok: false, error: { code: 'database_error', message } });
});
