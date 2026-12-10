import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function fixture() {
  const timers = [], routes = [], requests = [];
  const source = fs.readFileSync('lib/portable-booking-ticket.ts', 'utf8');
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  }).outputText, {
    exports, Promise, Error,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    window: {dispatchEvent(event) { requests.push(event); }, history: {pushState(_state, _title, route) { routes.push(route); }}},
    setTimeout(run, delay) { const timer = {run, delay}; timers.push(timer); return timer; },
    clearTimeout(timer) { timer.cleared = true; },
  });
  return {...exports, timers, routes, requests};
}
const appointment = {id: 'booking-a', customerId: 'customer-a', updatedAt: '2026-12-10T20:00:00Z'};
const tick = () => new Promise(resolve => setImmediate(resolve));

test('Book stays in place until POS confirms its asynchronously saved shared draft', async () => {
  const f = fixture(); let settled = false;
  const opening = f.openBookingInPortablePos(appointment).then(() => { settled = true; });
  await tick();
  assert.equal(settled, false);
  assert.deepEqual(f.routes, []);
  assert.equal(f.requests[0].type, f.PORTABLE_BOOKING_TICKET);
  assert.equal(f.requests[0].detail.appointment, appointment);
  assert.equal(f.requests[0].detail.isCurrent(), true);
  assert.equal(f.timers[0].delay, 45000);
  f.requests[0].detail.respond(); await opening;
  assert.equal(settled, true);
  assert.deepEqual(f.routes, ['/pos/portable']);
  assert.equal(f.timers[0].cleared, true);
  assert.equal(f.requests[0].detail.isCurrent(), false);
});

test('a failed durable Book claim propagates its error without navigating or accepting a later success', async () => {
  const f = fixture(); const opening = f.openBookingInPortablePos(appointment);
  const rejected = assert.rejects(opening, /Draft changed on another device/);
  f.requests[0].detail.respond('Draft changed on another device'); await rejected;
  f.requests[0].detail.respond(); await tick();
  assert.deepEqual(f.routes, []);
  assert.equal(f.requests[0].detail.isCurrent(), false);
  assert.equal(f.timers[0].cleared, true);
});

test('a timed-out Book handoff invalidates its late POS apply and tells the user to inspect Saved', async () => {
  const f = fixture(); const opening = f.openBookingInPortablePos(appointment);
  const rejected = assert.rejects(opening, /Check Saved tickets before trying again/);
  f.timers[0].run(); await rejected;
  assert.equal(f.requests[0].detail.isCurrent(), false, 'The receiver can reject a late shared-save completion');
  f.requests[0].detail.respond(); await tick();
  assert.deepEqual(f.routes, []);
});

test('a successful Book handoff settles only once even if a stale receiver replies again', async () => {
  const f = fixture(); const opening = f.openBookingInPortablePos(appointment);
  const request = f.requests[0].detail;
  request.respond(); request.respond('Late error'); await opening;
  assert.deepEqual(f.routes, ['/pos/portable']);
  assert.equal(request.isCurrent(), false);
});
