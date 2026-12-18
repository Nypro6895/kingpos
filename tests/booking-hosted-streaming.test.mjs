import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { transformSync } from 'esbuild';

const require = createRequire(import.meta.url);
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const context = { currentSalon: { id: 'salon-1', name: 'Salon' }, currentAccount: { name: 'Owner' } };
const setupModule = { exports: {} };
new Function('module', 'exports', transformSync(readFileSync('lib/salon-setup-navigation.ts', 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2022' }).code)(setupModule, setupModule.exports);
function fixture({ allowed = true } = {}) {
  const full = deferred(), preview = deferred(), calls = [];
  const Body = () => null, Glance = () => null;
  let pendingFallback;
  const module = { exports: {} };
  const code = transformSync(readFileSync('app/(app)/bookings/page.tsx', 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'cjs', target: 'es2022' }).code;
  new Function('module', 'exports', 'require', code)(module, module.exports, name => {
    if (name === 'react' || name === 'react/jsx-runtime') return require(name);
    if (name === 'next/navigation') return { redirect: href => { throw Object.assign(new Error('Expected Settings redirect'), { href }); } };
    if (name === '@/lib/salon-setup-navigation') return setupModule.exports;
    if (name === '@/components/experience-page') return { withExperiencePage: (value, options) => { pendingFallback = options.pendingFallback; return value; } };
    if (name === '@/components/workspace-language') return { WorkspaceText: ({ text }) => text };
    if (name === '@/app/bookings/owner-live-booking-workspace') return { OwnerLiveBookingWorkspace: Body };
    if (name === '@/app/bookings/booking-glance') return { BookingAgendaFallback: Glance };
    if (name === '@/lib/permissions') return { hasPermission: async () => allowed };
    if (name === '@/lib/route-context-guards') return { requireSalonManagePageContext: async path => { calls.push(['context', path]); return context; } };
    if (name === '@/lib/bookings') return {
      BOOKING_PERMISSIONS: { view: 'booking.view' },
      getCurrentSalonBookingWorkspace: (params, scope) => { calls.push(['full', params, scope]); return full.promise; },
      getCurrentSalonBookingGlance: (params, scope) => { calls.push(['glance', params, scope]); return preview.promise; },
    };
    throw new Error('Unexpected dependency ' + name);
  });
  return { Page: module.exports.default, full, preview, calls, Body, Glance, pendingFallback };
}

test('authorized hosted page returns Suspense before full data; independent schedule is renderable while full waits', async () => {
  const f = fixture(), params = { date: '2026-12-08', q: 'kim' };
  const page = await f.Page({ searchParams: Promise.resolve(params) });
  assert.equal(f.calls.filter(([kind]) => kind === 'full').length, 0, 'The parent does not start request work outside its Suspense child');
  assert.equal(f.calls.filter(([kind]) => kind === 'glance').length, 0);
  assert.equal(page.type, require('react').Suspense);
  const previewElement = page.props.fallback.props.children;
  let fullSettled = false;
  const fullElement = page.props.children;
  const fullOutput = fullElement.type(fullElement.props).then(value => { fullSettled = true; return value; });
  assert.equal(f.calls.filter(([kind]) => kind === 'full').length, 1, 'The rendered child starts exactly one complete read');
  const previewOutput = previewElement.type(previewElement.props);
  const glance = { range: { label: 'December 8' }, filters: { tab: 'calendar' }, rows: [{ id: 'booking-1' }] };
  f.preview.resolve(glance);
  const shown = await previewOutput;
  assert.equal(fullSettled, false);
  assert.equal(f.pendingFallback.type, f.Glance);
  assert.deepEqual(f.pendingFallback.props, { hosted: true, feedback: { checking: true } }, 'access revalidation gets only the public frame');
  assert.equal(page.props.fallback.props.fallback.type, f.Glance);
  assert.equal(page.props.fallback.props.fallback.props.feedback.checking, true);
  assert.equal(shown.type, f.Glance);
  assert.equal(shown.props.hosted, true);
  assert.equal(shown.props.feedback.preview, glance);
  assert.equal(shown.props.query, 'q=1', 'the shell gets only the presence of a filter, never its customer query');
  assert.deepEqual(f.calls.find(([kind]) => kind === 'glance').slice(1), [params, context]);
  const workspace = Object.fromEntries(['bookings', 'canManageBookings', 'canViewBookings', 'filters', 'options', 'range', 'requests', 'setupPermissions', 'settings', 'timezone', 'warnings'].map(key => [key, key]));
  f.full.resolve(workspace);
  const complete = await fullOutput;
  assert.equal(complete.type, f.Body);
  for (const [key, value] of Object.entries(workspace)) assert.equal(complete.props[key], value);
  assert.equal(complete.props.salonId, context.currentSalon.id);
  assert.equal(complete.props.accountName, context.currentAccount.name);
  assert.equal(complete.props.publicBookingHref, '/book/salon-1');
  assert.equal(f.calls.filter(([kind]) => kind === 'full').length, 1, 'fallback never restarts full read');
});

test('preview failure is isolated and cannot turn into an empty day or hide full results', async () => {
  const f = fixture();
  const page = await f.Page({ searchParams: Promise.resolve({}) });
  const element = page.props.fallback.props.children;
  const pending = element.type(element.props);
  f.preview.reject(new Error('synthetic slow source failure'));
  const output = await pending;
  assert.equal(output.type, f.Glance);
  assert.equal(output.props.hosted, true);
  assert.equal(output.props.feedback.error, 'unavailable');
  assert.equal(output.props.feedback.preview, undefined);
  assert.equal(output.props.feedback.checking, true);
});

test('denied page never starts either private reader', async () => {
  const f = fixture({ allowed: false });
  await f.Page({ searchParams: Promise.resolve({ date: '2026-12-08' }) });
  assert.deepEqual(f.calls, [['context', '/bookings']]);
});

test('an abandoned parent render leaves no unobserved private workspace read running', async () => {
  const f = fixture();
  const page = await f.Page({ searchParams: Promise.resolve({ date: '2026-12-08' }) });
  assert.equal(page.type, require('react').Suspense);
  // Navigation can discard this element before React renders either child.
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls, [['context', '/bookings']]);
  assert.equal(page.props.children.props.work, undefined, 'No already-started request promise crosses the component boundary');
});

test('legacy settings and availability entries use the real central Settings route before either private schedule read', async () => {
  for (const params of [{ tab: 'settings' }, { section: 'availability', staffId: 'staff-1' }]) {
    const f = fixture();
    const expected = setupModule.exports.salonSetupHref('salon-1', 'booking', params.tab === 'settings' ? 'booking-access' : 'booking-hours', params.staffId);
    await assert.rejects(f.Page({ searchParams: Promise.resolve(params) }), error => error.href === expected);
    assert.deepEqual(f.calls, [['context', '/bookings']]);
  }
});
