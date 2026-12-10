import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwnerFixtureController, ownerEditorFixtureData, fixtureIds, startOwnerEditorFixture, buildOwnerEditorFixture } from './owner-appointment-editor-fixture.mjs';

test('synthetic action boundary captures every attempt, isolates sessions, and recovers from one conflict', async () => {
  const controller = createOwnerFixtureController();
  controller.control('retry', 'conflict-once');
  const input = { customerId: fixtureIds.mai, lines: [{ serviceId: fixtureIds.gel, staffId: fixtureIds.linh }], startLocal: '2026-12-11T14:00', idempotencyKey: 'same-retry-key' };
  assert.equal((await controller.create('retry', input)).body.code, 'availability_conflict');
  assert.equal((await controller.create('retry', input)).body.ok, true);
  assert.equal(controller.snapshot('retry').requests.length, 2, 'Harness must expose duplicate attempts rather than hiding them');
  assert.equal(controller.snapshot('unrelated').requests.length, 0);
  assert.deepEqual(controller.snapshot('retry').requests.map(request => request.input.idempotencyKey), ['same-retry-key', 'same-retry-key']);
});

test('held save cannot complete before explicit release and a network failure has non-success HTTP status', async () => {
  const controller = createOwnerFixtureController();
  controller.control('held', 'delay');
  let completed = false;
  const pending = controller.create('held', { idempotencyKey: 'held-key' }).then(result => { completed = true; return result; });
  assert.equal(controller.snapshot('held').pending, 1);
  await Promise.resolve();
  assert.equal(completed, false);
  assert.equal(controller.release('held'), 1);
  assert.equal((await pending).body.ok, true);
  controller.control('network', 'network');
  assert.equal((await controller.create('network', {})).status, 503);
});

test('HTTP capture/control endpoints use only ephemeral local state and reject product routes', async t => {
  const fixture = await startOwnerEditorFixture({ compile: false });
  t.after(() => fixture.close());
  const send = (route, value) => fetch(fixture.origin + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  await send('/__fixture/control?session=qa', { scenario: 'conflict' });
  const result = await send('/__fixture/create-owner?session=qa', { customerName: 'Synthetic customer', idempotencyKey: 'local-only' });
  assert.equal((await result.json()).code, 'availability_conflict');
  const captured = await (await fetch(fixture.origin + '/__fixture/submissions?session=qa')).json();
  assert.equal(captured.synthetic, true);
  assert.equal(captured.requests[0].input.idempotencyKey, 'local-only');
  assert.equal((await fetch(fixture.origin + '/api/pos/owner/bookings')).status, 404);
  assert.equal((await fetch(fixture.origin + '/')).status, 503, 'Controller mode cannot masquerade as actual UI');
});

test('fixture keeps fresh calendar context separate from explicit legacy request time and identity', () => {
  const fresh = ownerEditorFixtureData({ date: '2026-12-15' });
  assert.deepEqual(fresh.prefill, { calendarDate: '2026-12-15' });
  const legacy = ownerEditorFixtureData({ date: '2026-12-15', legacy: true });
  assert.equal(legacy.prefill.startLocal, '2026-12-15T14:00');
  assert.equal(legacy.prefill.source, 'legacy_request');
  assert.equal(legacy.prefill.sourceReferenceType, 'salon_profile_booking_request');
  assert.ok(legacy.prefill.customerUserId);
});

test('actual editor and CSS bundle exclude real server actions and record source hashes', { timeout: 60000 }, async () => {
  const bundle = await buildOwnerEditorFixture();
  assert.equal(bundle.provenance.synthetic, true);
  assert.match(bundle.provenance.editorSha256, /^[a-f0-9]{64}$/);
  assert.match(bundle.provenance.bundleSha256, /^[a-f0-9]{64}$/);
  assert.ok(bundle.provenance.inputs.includes('app/bookings/owner-appointment-editor.tsx'));
  assert.ok(bundle.provenance.inputs.includes('app/bookings/booking-workspace.css'));
  assert.ok(bundle.provenance.inputs.includes('components/use-dialog-viewport.ts'));
  assert.ok(bundle.provenance.inputs.some(file => /owner-appointment.*\.module\.css$/.test(file)), 'Actual component module CSS must be bundled');
  assert.ok(bundle.provenance.inputs.includes('owner-fixture:owner-create'));
  assert.equal(bundle.provenance.inputs.includes('app/bookings/actions.ts'), false);
});
