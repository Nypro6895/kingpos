import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const fixture = globalThis.notificationBookingBoundary = { writes: [], auth: [], result: null, rpcError: null, authError: null };
const mocks = {
  '@/lib/app-notifications': `export const getCurrentAppNotification=async()=>{throw Error('No pre-read write capability');};export const markAppNotificationRead=async()=>true;export const markAppNotificationsRead=async()=>true;`,
  '@/lib/current-context': `export const getCurrentBusinessContext=async()=>{throw Error('No business graph or global workspace switch');};`,
  '@/lib/supabase/server': `export const createAuthenticatedSupabaseServerClient=async options=>{const f=globalThis.notificationBookingBoundary;f.auth.push(options);if(f.authError)throw f.authError;return {rpc:async(name,args)=>{f.writes.push({name,args});return {data:f.result,error:f.rpcError};}};};`,
  '@/lib/workspace-pending': `export const getAppNotificationScopeForContext=()=>({});`,
  'next/cache': `export const revalidatePath=()=>{throw Error('No global invalidation after a notification command');};`,
  'next/navigation': `export const redirect=url=>{throw Error('Unexpected redirect '+url);};`,
};
const bundle = await build({ entryPoints: ['app/notifications/actions.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'verified-boundaries', setup(api) {
  api.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
  api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'ts' }));
} }] });
const module = { exports: {} }; new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, require);
const input = { notificationId: id(1), command: 'confirm', expectedUpdatedAt: '2026-12-15T20:00:00.123456Z' };
function reset() { Object.assign(fixture, { writes: [], auth: [], result: { ok: true, viewerId: id(3), salonId: id(2), committedBooking: { id: id(4), status: 'confirmed', confirmationStatus: 'confirmed', updatedAt: '2026-12-15T20:01:00.123457Z', privateNotes: 'DO NOT RELEASE' } }, rpcError: null, authError: null }); }

test('fresh notification gateway confirms without global workspace selection, graph reads or cache invalidation', async () => {
  reset(); const result = await module.exports.runNotificationBookingAction(input);
  assert.equal(result.ok, true); assert.equal(result.viewerId, id(3)); assert.equal(result.salonId, id(2));
  assert.equal(result.committedBooking.updatedAt, fixture.result.committedBooking.updatedAt); assert.equal(result.committedBooking.privateNotes, undefined);
  assert.deepEqual(fixture.auth, [{ throwOnUnavailable: true, throwOnRejected: true }]);
  assert.deepEqual(fixture.writes, [{ name: 'respond_notification_booking_request', args: { p_notification_id: id(1), p_command: 'confirm', p_expected_updated_at: input.expectedUpdatedAt, p_acknowledge_no_show: false } }]);
});
test('cancel and explicit no-show acknowledgement use the same gateway and reviewed microsecond revision', async () => {
  reset(); fixture.result.committedBooking.status = 'cancelled';
  assert.equal((await module.exports.runNotificationBookingAction({ ...input, command: 'cancel', acknowledgeNoShow: true })).ok, true);
  assert.equal(fixture.writes[0].args.p_command, 'cancel'); assert.equal(fixture.writes[0].args.p_acknowledge_no_show, true);
  assert.equal(fixture.writes[0].args.p_expected_updated_at, input.expectedUpdatedAt);
});
test('malformed commands/identifiers/versions never start authentication or a write', async () => {
  for (const patch of [{ notificationId: 'bad' }, { command: 'start_service' }, { expectedUpdatedAt: 'bad' }]) {
    reset(); assert.equal((await module.exports.runNotificationBookingAction({ ...input, ...patch })).ok, false); assert.deepEqual(fixture.writes, []); assert.deepEqual(fixture.auth, []);
  }
});
test('no-show review, conflicts and unverified outcomes cannot become committed success or be replayed', async () => {
  reset(); fixture.result = { ok: false, code: 'no_show_review_required', message: 'Review previous no-shows.', noShowHistory: [{ id: id(5) }] };
  assert.deepEqual(await module.exports.runNotificationBookingAction(input), fixture.result); assert.equal(fixture.writes.length, 1);
  reset(); fixture.result = { ok: false, code: 'conflict', message: 'Appointment changed.' }; assert.equal((await module.exports.runNotificationBookingAction(input)).code, 'conflict');
  reset(); fixture.rpcError = { message: 'Uncertain network outcome' }; assert.equal((await module.exports.runNotificationBookingAction(input)).code, 'outcome_unverified'); assert.equal(fixture.writes.length, 1);
  reset(); delete fixture.result.committedBooking.updatedAt; assert.equal((await module.exports.runNotificationBookingAction(input)).code, 'outcome_unverified'); assert.equal(fixture.writes.length, 1);
  reset(); fixture.authError = Error('Session revoked'); await assert.rejects(module.exports.runNotificationBookingAction(input), /Session revoked/); assert.deepEqual(fixture.writes, []);
});
