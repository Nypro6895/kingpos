import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), notice = '00000000-0000-4000-8000-000000000001', actor = '00000000-0000-4000-8000-000000000002', scope = 'v3:retained-staff';
const fixture = globalThis.retainedNativeServer = { calls: [], response: null, scope, user: { id: actor } };
const unused = 'export const GET=async()=>{throw Error("Unexpected endpoint")};export const POST=GET;export const DELETE=GET;';
const mocks = {
  'server-only': '',
  '@/app/qr/actions': 'export const loadPersonalQr=async()=>{throw Error("Unexpected QR")};',
  './account-social': 'export const getAccountSavedPosts=async()=>[];', './customer-reviews': 'export const getMyReviewsData=async()=>{};',
  'next/headers': 'export const headers=async()=>new Headers();',
  './request-business-context': 'export const getRequestBusinessContext=async()=>({user:globalThis.retainedNativeServer.user});',
  './experience-context': 'export const getExperienceContext=()=>({scope:globalThis.retainedNativeServer.scope});',
  './beauty': 'export const getSelfBeautyProfilePage=async()=>{};', './post-comments': 'export const getPostCommentViewer=async()=>{};',
  './customer-bookings': 'export const getCustomerBookingDetail=async()=>{};export const listCustomerBookings=async()=>{};',
  './supabase/server': 'export const getSupabaseAuthUser=async()=>{};', './post-booking-account': 'export const postBookingSelection=()=>true;',
  './notification-center': 'export const loadNotificationPage=async()=>{};export const loadNotificationDigest=async()=>{};',
  './workspace-pending': 'export const getWorkspacePendingSummary=async()=>{};',
  '@/app/api/notifications/route': unused, '@/app/api/notifications/preferences/route': unused, '@/app/api/notifications/devices/route': unused,
  '@/app/api/notifications/preview/route': 'export const GET=async request=>{globalThis.retainedNativeServer.calls.push(request);return globalThis.retainedNativeServer.response;};',
};
const bundle = await build({ entryPoints: ['lib/app-local-personal-resources-server.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'authority-transport-boundaries', setup(api) {
  api.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
  api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'ts' }));
} }] });
const module = { exports: {} }; new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, require);
const args = { id: notice, v: '2', requestId: 'request-0001', originScope: scope };
function reset(status = 200) { Object.assign(fixture, { calls: [], scope, user: { id: actor }, response: new Response(status === 304 ? null : '{"closed":"payload"}', { status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', etag: '"current-proof"', vary: 'Cookie', 'x-reylumi-notification-viewer': actor, 'x-reylumi-notification-request': args.requestId, 'x-reylumi-notification-origin-scope': scope, 'set-cookie': 'never=forward' } }) }); }
const read = (values = args, options = {}) => module.exports.readAppLocalPersonalResource('http.notifications.preview', values, { scope, ...options });

test('native named preview preserves fresh 200/304 proof inside an always-200 envelope', async () => {
  for (const status of [200, 304]) {
    reset(status); const response = await read({ ...args, ifNoneMatch: '"previous-proof"' }, { etag: '"outer-etag-must-not-hide-inner-proof"' });
    assert.equal(response.status, 200); assert.equal(response.scope, scope); assert.equal(response.data.status, status);
    assert.equal(response.data.headers.etag, '"current-proof"'); assert.equal(response.data.headers['x-reylumi-notification-viewer'], actor);
    assert.equal(response.data.headers['x-reylumi-notification-request'], args.requestId); assert.equal(response.data.headers['x-reylumi-notification-origin-scope'], scope);
    assert.equal(response.data.headers['cache-control'], 'private, no-store'); assert.equal(response.data.headers['set-cookie'], undefined);
    assert.equal(response.data.body, status === 304 ? '' : '{"closed":"payload"}');
    const request = fixture.calls[0]; assert.equal(new URL(request.url).searchParams.get('v'), '2');
    assert.equal(request.headers.get('if-none-match'), '"previous-proof"'); assert.equal(request.headers.get('x-reylumi-notification-request'), args.requestId);
    assert.equal(request.headers.get('x-reylumi-notification-origin-scope'), scope);
  }
});
test('current native transport authority and exact origin scope are required before preview data', async () => {
  reset(); fixture.scope = 'v3:other'; await assert.rejects(read(), error => error.status === 409); assert.equal(fixture.calls.length, 0);
  reset(); fixture.user = null; await assert.rejects(read(), error => error.status === 401); assert.equal(fixture.calls.length, 0);
  for (const patch of [{ originScope: 'v3:other' }, { v: '1' }, { requestId: '' }, { id: 'bad' }, { ifNoneMatch: '* authorization-bypass' }, { extra: 'bad' }]) {
    reset(); await assert.rejects(read({ ...args, ...patch }), error => error.status === 400); assert.equal(fixture.calls.length, 0);
  }
});
