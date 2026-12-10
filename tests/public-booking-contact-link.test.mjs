import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
const module = { exports: {} };
const code = buildSync({ stdin: { contents: 'export * from "./lib/public-booking-contact";export * from "./lib/public-booking-link-selection";', loader: 'ts', resolveDir: process.cwd() }, bundle: true, write: false, format: 'cjs', platform: 'node' }).outputFiles[0].text;
new Function('module', 'exports', code)(module, module.exports);
const { splitPublicBookingName, publicBookingContactErrors, publicBookingLinkServiceIds } = module.exports;
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('a full name preserves single names and every remaining surname without fabricated identity', () => {
  assert.deepEqual(splitPublicBookingName('  Mai   Thi Nguyen  '), { firstName: 'Mai', lastName: 'Thi Nguyen' });
  assert.deepEqual(splitPublicBookingName('Nene'), { firstName: 'Nene', lastName: '' });
  assert.deepEqual(splitPublicBookingName('  '), { firstName: '', lastName: '' });
});
test('unpaid guest booking accepts a name and phone with optional email; malformed optional contact is rejected', () => {
  assert.deepEqual(publicBookingContactErrors({ firstName: 'Nene', phone: '414 555 0182' }, { name: true, phone: true, email: false }), {});
  assert.ok(publicBookingContactErrors({ firstName: 'Nene', phone: '4145550182', email: 'invalid' }, { name: true, phone: true, email: false }).email);
  assert.ok(publicBookingContactErrors({ firstName: '', phone: '12' }, { name: true, phone: true, email: false }).firstName);
  assert.ok(publicBookingContactErrors({ firstName: 'Mai', phone: '12' }, { name: true, phone: true, email: false }).phone);
});
test('payment requires a valid receipt email while existing-account contact can satisfy required fields', () => {
  assert.ok(publicBookingContactErrors({ firstName: 'Mai', phone: '4145550182', email: '' }, { name: true, phone: true, email: true }).email);
  assert.deepEqual(publicBookingContactErrors({}, { name: false, phone: false, email: false }), {});
  assert.deepEqual(publicBookingContactErrors({ firstName: 'Mai', lastName: 'Nguyen', phone: '4145550182', email: 'mai@example.test' }, { name: true, phone: true, email: true }), {});
});
test('explicit multi-service links accept comma/repeated UUIDs and preserve first-service compatibility', () => {
  assert.deepEqual(publicBookingLinkServiceIds(`${uuid(1)},${uuid(2)}`), [uuid(1), uuid(2)]);
  assert.deepEqual(publicBookingLinkServiceIds([uuid(1), uuid(2), uuid(1)]), [uuid(1), uuid(2)]);
  assert.deepEqual(publicBookingLinkServiceIds(uuid(1)), [uuid(1)]);
  assert.deepEqual(publicBookingLinkServiceIds(undefined), []);
});
test('malformed or oversized explicit service links do not silently select partial service lists', () => {
  for (const value of ['', 'not-a-uuid', `${uuid(1)},invalid`, Array.from({ length: 21 }, (_, index) => uuid(index + 1))]) assert.deepEqual(publicBookingLinkServiceIds(value), []);
});
