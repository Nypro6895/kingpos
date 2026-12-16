import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = id(1), notice = id(10), salon = id(20), booking = id(30);
const fixture = globalThis.retainedPreviewRoute = { record: null, calls: [], auth: true, denied: null, unavailable: false, hold: false, finish: null, contextReads: 0 };
const mocks = {
  'server-only': '',
  '@/lib/current-context': `export const getCurrentBusinessContext=async()=>{globalThis.retainedPreviewRoute.contextReads++;throw Error('Retained preview must not read the business graph');};export const getManageWorkspaceId=id=>'manage:'+id;export const getStaffWorkspaceId=id=>'staff:'+id;`,
  '@/lib/supabase/server': `import {AuthRejectionError} from '@/lib/supabase/auth-rejection';export const createAuthenticatedSupabaseServerClient=async options=>{const f=globalThis.retainedPreviewRoute;f.calls.push({name:'auth',options});if(f.denied)throw new AuthRejectionError(f.denied);if(!f.auth)return null;return{rpc:async(name,args)=>{f.calls.push({name,args});if(f.hold)await new Promise(resolve=>{f.finish=resolve;});return {data:f.record,error:null};}};};`,
  'next/headers': `export const headers=async()=>new Headers(globalThis.retainedPreviewRoute.unavailable?{'x-reylumi-auth-unavailable':'1'}:{});`,
};
const bundle = await build({ entryPoints: ['app/api/notifications/preview/route.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'read-boundaries', setup(api) {
  api.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
  api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'ts', resolveDir: process.cwd() }));
} }] });
const module = { exports: {} }; new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, require);
function reset() {
  Object.assign(fixture, { record: { id: notice, recipient_user_id: actor, salon_id: salon, booking_id: booking, recipient_kind: 'owner_manager', notification_type: 'public_booking_created', title: 'Synthetic booking', body: 'Synthetic description', appointment_summary: 'Closed appointment summary', booking_updated_at: '2026-12-16T02:00:00.123456Z', booking_actionable: true, href: '/bookings?date=2026-12-17', created_at: '2026-12-16T02:00:00Z', read_at: null, internal_notes: 'MUST NOT ESCAPE' }, calls: [], auth: true, denied: null, unavailable: false, hold: false, finish: null, contextReads: 0 });
}
function request(headers = {}, signal) {
  return new Request(`https://fixture.invalid/api/notifications/preview?id=${notice}&v=2`, { signal, headers: { 'x-reylumi-notification-request': 'request-0001', 'x-reylumi-notification-origin-scope': 'v3:retained-staff', ...headers } });
}

test('v2 reads fresh target authority without a business graph, workspace cookie write or read ACK', async () => {
  reset(); const response = await module.exports.GET(request()), data = await response.json();
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(fixture.contextReads, 0); assert.deepEqual(fixture.calls.map(call => call.name), ['auth', 'notification_preview']);
  assert.deepEqual(fixture.calls[0].options, { throwOnUnavailable: true, throwOnRejected: true });
  assert.equal(data.schemaVersion, 2); assert.equal(data.viewerId, actor);
  assert.deepEqual(data.requestBinding, { id: 'request-0001', originScope: 'v3:retained-staff' });
  assert.deepEqual(data.target, { workspaceId: 'manage:' + salon, salonId: salon, recipientKind: 'owner_manager' });
  assert.equal(data.item.booking.updatedAt, fixture.record.booking_updated_at); assert.equal(data.internal_notes, undefined);
  assert.equal(JSON.stringify(data).includes('MUST NOT ESCAPE'), false); assert.equal(response.headers.get('set-cookie'), null);
});
test('304 is emitted only after a new fresh grant/data query and binds the current actor and nonce', async () => {
  reset(); const first = await module.exports.GET(request()), etag = first.headers.get('etag'); assert.match(etag, /^"[A-Za-z0-9_-]+"$/);
  const second = await module.exports.GET(request({ 'if-none-match': etag, 'x-reylumi-notification-request': 'request-0002' }));
  assert.equal(second.status, 304); assert.equal(await second.text(), '');
  assert.equal(second.headers.get('x-reylumi-notification-viewer'), actor); assert.equal(second.headers.get('x-reylumi-notification-request'), 'request-0002');
  assert.equal(second.headers.get('x-reylumi-notification-origin-scope'), 'v3:retained-staff');
  assert.deepEqual(fixture.calls.map(call => call.name), ['auth', 'notification_preview', 'auth', 'notification_preview']);
  fixture.record.booking_updated_at = '2026-12-16T02:01:00.123457Z'; fixture.record.booking_actionable = false;
  const changed = await module.exports.GET(request({ 'if-none-match': etag })); assert.equal(changed.status, 200); assert.notEqual(changed.headers.get('etag'), etag);
  fixture.record = null; const denied = await module.exports.GET(request({ 'if-none-match': etag }));
  assert.equal(denied.status, 404); assert.equal(denied.headers.get('etag'), null); assert.equal((await denied.text()).includes('Synthetic booking'), false);
});
test('cached validation cannot survive account session rejection or become a bearer grant', async () => {
  reset(); const etag = (await module.exports.GET(request())).headers.get('etag');
  for (const denied of [401, 403]) {
    fixture.calls = []; fixture.denied = denied; const response = await module.exports.GET(request({ 'if-none-match': etag }));
    assert.equal(response.status, denied); assert.equal(response.headers.get('etag'), null); assert.deepEqual(fixture.calls.map(call => call.name), ['auth']);
  }
  fixture.denied = null; fixture.auth = false; assert.equal((await module.exports.GET(request())).status, 401);
});
test('malformed correlation and unavailable proxy auth stop before reading private data', async () => {
  for (const patch of [{ 'x-reylumi-notification-request': '' }, { 'x-reylumi-notification-origin-scope': '' }, { 'x-reylumi-notification-request': 'a'.repeat(129) }]) {
    reset(); assert.equal((await module.exports.GET(request(patch))).status, 400); assert.deepEqual(fixture.calls, []);
  }
  reset(); fixture.unavailable = true; assert.equal((await module.exports.GET(request())).status, 503); assert.deepEqual(fixture.calls, []);
});
test('relay keeps its existing Staff admission path and never yields a blank retained child', async () => {
  reset(); fixture.record = { ...fixture.record, recipient_kind: 'staff', notification_type: 'service_relay_offer', event_key: 'service-relay:' + id(50) };
  const response = await module.exports.GET(request()); assert.equal(response.status, 409);
  const body = await response.json(); assert.equal(body.code, 'workspace_presentation_required'); assert.equal(body.reopenHref, '/notifications/open/' + notice);
  assert.equal(body.item, undefined); assert.equal(response.headers.get('etag'), null);
});
test('late safe read completion after closing returns no private body or validator', async () => {
  reset(); const controller = new AbortController(); fixture.hold = true;
  const pending = module.exports.GET(request({}, controller.signal));
  while (!fixture.finish) await new Promise(resolve => setImmediate(resolve)); controller.abort(); fixture.finish();
  const response = await pending; assert.equal(response.status, 499); assert.equal(response.headers.get('etag'), null); assert.equal((await response.text()).includes('Synthetic booking'), false);
});
