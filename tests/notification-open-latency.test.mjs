import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = id(1), salon = id(2), notice = id(3), booking = id(4);
const fixture = globalThis.notificationOpenLatency = { context: null, notice: null, authReads: 0, writes: [], invalidations: [], reads: [], phaseErrors: [], destinationAllowed: true, holdPreview: false, finishPreview: null, previewSignal: null };
const auth = `import{memoizeReadValidation,getReadContextToken}from'@/lib/read-context-scope';const authKey=Symbol.for('notification-open-latency-auth');async function freshAuth(){await memoizeReadValidation(authKey,'same-session',async()=>{globalThis.notificationOpenLatency.authReads++;await Promise.resolve();return true;});}`;
const mocks = {
  'server-only': '',
  '@/lib/current-context': `${auth}
    export const getCurrentBusinessContext=async()=>{const f=globalThis.notificationOpenLatency;f.reads.push({name:'context',token:getReadContextToken()});await freshAuth();return f.context;};
    export const getManageWorkspaceId=id=>'manage:'+id;export const getStaffWorkspaceId=id=>'staff:'+id;
    export const getWorkspaceLandingHref=w=>w.defaultHref;
    export const isWorkspaceDestinationAllowed=()=>globalThis.notificationOpenLatency.destinationAllowed;
    export const setNormalizedWorkspaceContext=async w=>{const f=globalThis.notificationOpenLatency;if(getReadContextToken())f.phaseErrors.push('Cookie write inherited read cells');f.writes.push(w.id);};`,
  '@/lib/app-notifications': `${auth}
    export const getCurrentAppNotification=async()=>{const f=globalThis.notificationOpenLatency;f.reads.push({name:'notice',token:getReadContextToken()});await freshAuth();return f.notice;};
    export const markAppNotificationRead=async()=>{throw Error('Booking popup cannot acknowledge before presentation');};`,
  'next/cache': `export const revalidatePath=(path,kind)=>globalThis.notificationOpenLatency.invalidations.push({path,kind});`,
  'next/headers': `export const headers=async()=>new Headers();`,
  'next/server': `export const NextResponse={redirect:url=>({status:307,location:url.pathname+url.search+url.hash})};`,
};
async function moduleAt(entry, overrides = {}) {
  const boundaries = { ...mocks, ...overrides };
  const bundle = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'request-authority-boundaries', setup(api) {
    api.onResolve({ filter: /.*/ }, a => Object.hasOwn(boundaries, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
    api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: boundaries[a.path], loader: 'ts', resolveDir: process.cwd() }));
  } }] });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const route = await moduleAt('app/(app)/notifications/open/[notificationId]/route.ts');
const selector = await moduleAt('lib/workspace-selection.ts');
function reset(current = 'manage:' + salon) {
  const workspace = { id: 'manage:' + salon, type: 'salon', salonMode: 'manage', defaultHref: '/bookings' };
  Object.assign(fixture, { context: { user: { id: actor }, currentWorkspace: { id: current }, workspaceOptions: [workspace] }, notice: { id: notice, recipient_user_id: actor, salon_id: salon, recipient_kind: 'owner_manager', booking_id: booking, notification_type: 'public_booking_created', href: '/bookings?date=2026-12-16&focusBookingId=' + booking }, authReads: 0, writes: [], invalidations: [], reads: [], phaseErrors: [], destinationAllowed: true, holdPreview: false, finishPreview: null, previewSignal: null });
}
const open = (headers = {}, query = '') => route.GET(new Request('https://fixture.invalid/notifications/open/' + notice + query, { headers }), { params: Promise.resolve({ notificationId: notice }) });

test('explicit Details derives the current authorized booking and suppresses only the popup presentation', async () => {
  reset(); const result = await open({}, '?mode=destination&bookingId=' + id(99));
  const target = new URL(result.location, 'https://fixture.invalid');
  assert.equal(target.pathname, '/bookings'); assert.equal(target.searchParams.get('bookingId'), booking);
  assert.equal(target.searchParams.get('date'), '2026-12-16'); assert.equal(target.searchParams.has('notificationPreview'), false);
  assert.equal(target.searchParams.get('notificationReadId'), notice); assert.deepEqual(fixture.writes, []);
  for (const query of ['?mode=wrong', '?mode=destination&mode=destination']) {
    reset(); const legacy = await open({}, query); assert.equal(new URL(legacy.location, 'https://fixture.invalid').searchParams.get('notificationPreview'), notice);
  }
});
test('same-workspace booking tap has one authorized destination redirect and no selector write or layout reset', async () => {
  reset(); const result = await open(), destination = new URL(result.location, 'https://fixture.invalid');
  assert.equal(destination.pathname, '/bookings'); assert.equal(destination.searchParams.get('notificationPreview'), notice);
  assert.equal(destination.searchParams.get('date'), '2026-12-16'); assert.equal(destination.searchParams.get('focusBookingId'), booking);
  assert.deepEqual(fixture.writes, []); assert.deepEqual(fixture.invalidations, []); assert.deepEqual(fixture.phaseErrors, []);
});
test('different-workspace booking tap validates the existing target and writes once before the same direct destination', async () => {
  reset('staff:' + salon); const result = await open();
  assert.equal(new URL(result.location, 'https://fixture.invalid').pathname, '/bookings');
  assert.deepEqual(fixture.writes, ['manage:' + salon]); assert.deepEqual(fixture.invalidations, [{ path: '/', kind: 'layout' }]); assert.deepEqual(fixture.phaseErrors, []);
});
test('concurrent notice/context reads share one request-local auth gate but a subsequent request rechecks authority', async () => {
  reset(); await open();
  assert.equal(fixture.authReads, 1); assert.deepEqual(fixture.reads.map(read => read.name).sort(), ['context', 'notice']);
  assert.ok(fixture.reads.every(read => read.token)); assert.equal(fixture.reads[0].token, fixture.reads[1].token);
  const previous = fixture.reads[0].token; await open(); assert.equal(fixture.authReads, 2); assert.notEqual(fixture.reads[2].token, previous);
});
test('revoked target, forbidden destination and different actor cannot select a workspace or release a booking marker', async () => {
  for (const mutation of [() => { fixture.context.workspaceOptions = []; }, () => { fixture.destinationAllowed = false; }, () => { fixture.context.user = { id: id(9) }; }, () => { fixture.context.user = null; }]) {
    reset('staff:' + salon); mutation(); const result = await open();
    assert.equal(result.location.includes('notificationPreview'), false);
    assert.deepEqual(fixture.writes, []); assert.deepEqual(fixture.invalidations, []);
  }
});
test('only the opener opts out of an already-current write; existing workspace selectors retain their contract', async () => {
  reset(); const url = new URL('https://fixture.invalid/workspace/open?workspace_id=manage:' + salon + '&destination=/bookings');
  assert.equal((await selector.selectWorkspaceContext(fixture.context, url)).ok, true); assert.deepEqual(fixture.writes, ['manage:' + salon]);
  reset(); assert.equal((await selector.selectWorkspaceContext(fixture.context, url, { skipCurrentWrite: true })).ok, true); assert.deepEqual(fixture.writes, []);
});
test('a stale rendered hint gets a public document handoff before any cross-workspace cookie or ACK write', async () => {
  reset('staff:' + salon); const response = await open({ rsc: '1' });
  assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /^text\/html/);
  assert.equal(response.headers.get('cache-control'), 'private, no-store'); assert.match(response.headers.get('vary'), /RSC/); assert.match(response.headers.get('vary'), /Cookie/);
  const text = await response.text(); assert.equal(text.includes(booking), false); assert.equal(text.includes(actor), false);
  assert.deepEqual(fixture.writes, []); assert.deepEqual(fixture.invalidations, []);
  const destination = await open(); assert.equal(new URL(destination.location, 'https://fixture.invalid').pathname, '/bookings');
  assert.deepEqual(fixture.writes, ['manage:' + salon]); assert.equal(fixture.authReads, 2, 'The ordinary document performs its own fresh read phase.');
});
test('same-workspace RSC remains the fast redirect and a denied target never receives the document handoff', async () => {
  reset(); assert.equal((await open({ rsc: '1' })).status, 307); assert.deepEqual(fixture.writes, []);
  for (const change of [() => { fixture.context.workspaceOptions = []; }, () => { fixture.destinationAllowed = false; }]) {
    reset('staff:' + salon); change(); const response = await open({ rsc: '1' });
    assert.equal(response.status, 307); assert.equal(new URL(response.location, 'https://fixture.invalid').pathname, '/my-place'); assert.deepEqual(fixture.writes, []);
  }
});
test('validation-only selection uses the same membership and destination checks without writing', async () => {
  reset('staff:' + salon); const url = new URL('https://fixture.invalid/workspace/open?workspace_id=manage:' + salon + '&destination=/bookings');
  assert.equal((await selector.selectWorkspaceContext(fixture.context, url, { validateOnly: true })).ok, true); assert.deepEqual(fixture.writes, []);
  fixture.destinationAllowed = false; assert.equal((await selector.selectWorkspaceContext(fixture.context, url, { validateOnly: true })).ok, false); assert.deepEqual(fixture.writes, []);
});
test('a complex notification RSC mismatch cannot acknowledge an unseen destination before document navigation', async () => {
  reset('staff:' + salon); fixture.notice = { ...fixture.notice, notification_type: 'financial_input_updated', booking_id: null, href: '/pos-tickets/' + id(5) };
  const response = await open({ rsc: '1' }); assert.equal(response.status, 200); assert.deepEqual(fixture.writes, []);
});
test('the installed Next response handler turns non-flight opener HTML into a clean document URL', async () => {
  const installed = readFileSync('node_modules/next/dist/client/components/router-reducer/fetch-server-response.js', 'utf8');
  const start = installed.indexOf('async function fetchServerResponse('), end = installed.indexOf('\nasync function processFetch(', start);
  const mpaStart = installed.indexOf('function doMpaNavigation('), mpaEnd = installed.indexOf('\nlet isPageUnloading', mpaStart);
  assert.ok(start >= 0 && end > start && mpaStart >= 0 && mpaEnd > mpaStart, 'Use installed Next MPA handling, without recreating its decision.');
  const module = { exports: {} }, errors = [], requests = [], target = 'https://fixture.invalid/notifications/open/' + notice;
  const response = new Response('<!doctype html><title>Opening notification</title>', { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', vary: 'RSC, Cookie' } });
  Object.defineProperty(response, 'url', { value: target + '?_rsc=synthetic-flight-key' });
  vm.runInNewContext(installed.slice(mpaStart, mpaEnd) + '\nlet isPageUnloading=false;\n' + installed.slice(start, end) + '\nmodule.exports={fetchServerResponse};', {
    module, URL, location: { origin: 'https://fixture.invalid' }, process: { env: { NODE_ENV: 'production' } }, console: { error: (...args) => errors.push(args) },
    createFetch: async (url, headers) => { requests.push({ url: url.href, headers }); return response; },
    _routeparams: require('next/dist/client/route-params'), _approuterheaders: require('next/dist/client/components/app-router-headers'),
    _flightdatahelpers: { prepareFlightRouterStateForRequest: JSON.stringify },
  });
  assert.equal(await module.exports.fetchServerResponse(new URL(target + '#calendar'), { flightRouterState: ['', {}] }), target + '#calendar');
  assert.equal(requests.length, 1); assert.equal(new Headers(requests[0].headers).get('rsc'), '1'); assert.deepEqual(errors, []);
});

const previewRoute = await moduleAt('app/api/notifications/preview/route.ts', {
  '@/lib/notification-preview-server': `${auth}
    export class NotificationWorkspaceMismatchError extends Error{};export class NotificationWorkspacePresentationError extends Error{};export const loadRetainedNotificationPreview=async()=>{throw Error('Unexpected v2 preview');};
    import{getReadAbortSignal}from'@/lib/read-context-scope';export const loadNotificationPreview=async(id,context)=>{const f=globalThis.notificationOpenLatency;f.reads.push({name:'preview',token:getReadContextToken()});f.previewSignal=getReadAbortSignal();await freshAuth();if(f.holdPreview)await new Promise(resolve=>{f.finishPreview=resolve;});return{scopeKey:context.user.id+':'+context.currentWorkspace.id,presentation:'popup',item:{id:'app:'+id,title:'Private synthetic notification'}};};`,
});
test('preview context and RPC authority reuse only their current GET read envelope', async () => {
  reset(); const response = await previewRoute.GET(new Request('https://fixture.invalid/api/notifications/preview?id=' + notice));
  assert.equal(response.status, 200); assert.equal(fixture.authReads, 1); assert.deepEqual(fixture.reads.map(read => read.name), ['context', 'preview']);
  assert.ok(fixture.reads[0].token); assert.equal(fixture.reads[0].token, fixture.reads[1].token);
  await previewRoute.GET(new Request('https://fixture.invalid/api/notifications/preview?id=' + notice)); assert.equal(fixture.authReads, 2);
});
test('a pre-aborted preview never reads identity or notification data', async () => {
  reset(); const controller = new AbortController(); controller.abort();
  const response = await previewRoute.GET(new Request('https://fixture.invalid/api/notifications/preview?id=' + notice, { signal: controller.signal }));
  assert.equal(response.status, 499); assert.equal(fixture.authReads, 0); assert.deepEqual(fixture.reads, []);
});
test('closing the popup aborts only safe read work and a late ignored-abort result releases no private payload', async () => {
  reset(); fixture.holdPreview = true; const controller = new AbortController();
  const result = previewRoute.GET(new Request('https://fixture.invalid/api/notifications/preview?id=' + notice, { signal: controller.signal }));
  while (!fixture.finishPreview) await new Promise(resolve => setImmediate(resolve));
  assert.equal(fixture.previewSignal.aborted, false); controller.abort(); assert.equal(fixture.previewSignal.aborted, true);
  fixture.finishPreview(); const response = await result;
  assert.equal(response.status, 499); assert.equal((await response.text()).includes('Private synthetic'), false); assert.deepEqual(fixture.writes, []);
});
