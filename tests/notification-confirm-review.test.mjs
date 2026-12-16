import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';

const roleBundle = await build({
  entryPoints: ['lib/app-local-role-http-client.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm', plugins: [{name: 'injected-native-host', setup(api) {
    api.onResolve({filter: /app-local-host$/}, () => ({path: 'host', namespace: 'fixture'}));
    api.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export const getAppLocalHost=()=>{throw Error("Use injected native host")};'}));
  }}],
});
const {createAppLocalRoleHttpFetch} = await import('data:text/javascript;base64,' + Buffer.from(roleBundle.outputFiles[0].text).toString('base64'));
const bookingId = '10000000-0000-4000-8000-000000000001';
const expectedUpdatedAt = '2026-12-15T18:00:00Z';

function harness(reply) {
  const calls = [];
  let scope = 'verified-person:staff';
  const host = {isNative: true, command: async (name, args, options) => {
    calls.push({name, args, options});
    return reply();
  }};
  const fetch = createAppLocalRoleHttpFetch({host: () => host, scope: () => scope, fetch: () => {throw Error('External transport is forbidden');}});
  return {calls, fetch, switchAccount() {scope = 'different-person:staff';}};
}
const wire = (value, status = 200) => ({status, headers: {'content-type': 'application/json'}, body: JSON.stringify(value)});
const request = extra => ({method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({bookingId, expectedUpdatedAt, acknowledgeNoShow: false}), ...extra});

test('native Confirm preserves the booking revision and exact success or explicit no-show review result', async () => {
  for (const payload of [
    {ok: true, message: 'Appointment confirmed.'},
    {ok: false, message: 'Review previous no-shows.', noShowHistory: [{id: bookingId, startAt: '2026-12-08T18:00:00Z', timezone: 'America/Chicago', services: ['Synthetic service']}]},
  ]) {
    const fixture = harness(() => wire(payload));
    const response = await fixture.fetch('/api/staff/confirm-booking', request());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), payload);
    assert.deepEqual(fixture.calls, [{name: 'http.staff.confirm-booking', args: {input: {bookingId, expectedUpdatedAt, acknowledgeNoShow: false}}, options: {scope: 'verified-person:staff'}}]);
  }
});

test('native Confirm preserves retryable HTTP failure without replaying an uncertain write', async () => {
  const fixture = harness(() => wire({ok: false, message: 'Please reconnect and try again.'}, 503));
  const response = await fixture.fetch('/api/staff/confirm-booking', request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).ok, false);
  assert.equal(fixture.calls.length, 1);
});

test('a switched account cannot consume a completed Confirm response or replay it', async () => {
  let finish;
  const fixture = harness(() => new Promise(resolve => {finish = resolve;}));
  const pending = fixture.fetch('/api/staff/confirm-booking', request());
  fixture.switchAccount();
  finish(wire({ok: true}));
  await assert.rejects(pending, /account has changed/);
  assert.equal(fixture.calls.length, 1);
});

test('aborting a pending native Confirm dismisses the response without retrying the possibly committed command', async () => {
  let finish;
  const fixture = harness(() => new Promise(resolve => {finish = resolve;}));
  const controller = new AbortController();
  const pending = fixture.fetch('/api/staff/confirm-booking', request({signal: controller.signal}));
  controller.abort(new DOMException('Cancelled', 'AbortError'));
  await assert.rejects(pending, error => error.name === 'AbortError');
  finish(wire({ok: true}));
  await Promise.resolve();
  assert.equal(fixture.calls.length, 1);
});

const commandBundle = await build({
  entryPoints: ['lib/app-local-command-client.ts'], bundle: true, write: false,
  platform: 'node', format: 'esm', plugins: [{name: 'notification-native-boundaries', setup(api) {
    api.onResolve({filter: /(?:app-local-(?:host|upload-client|shell-workspace-navigation)|notification-read-sync)$/}, args => ({path: args.path, namespace: 'fixture'}));
    api.onLoad({filter: /.*/, namespace: 'fixture'}, ({path}) => ({contents:
      path.endsWith('app-local-host') ? 'export const getAppLocalHost=()=>globalThis.nativeConfirmReview.host;export const appLocalPath=value=>value;' :
      path.endsWith('app-local-upload-client') ? 'export const handlesAppLocalFileCommand=async()=>({handled:false});' :
      path.endsWith('notification-read-sync') ? 'export const notificationReadState={identity:()=>({scope:"verified-person:owner"}),status:()=>globalThis.nativeConfirmReview.readStatus};' :
      'export const completeWorkspaceHandoff=path=>globalThis.nativeConfirmReview.handoffs.push(path);export const navigateToWorkspace=()=>{throw Error("Unexpected workspace redirect")};export const requestWorkspaceResolution=()=>{throw Error("Unexpected failed workspace resolution")};',
    }));
  }}],
});
const commandAdapter = await import('data:text/javascript;base64,' + Buffer.from(commandBundle.outputFiles[0].text).toString('base64'));

test('native notification Confirm strips only its matching preview, preserves date/focus/hash and reconciles the committed read', async () => {
  const previousWindow = globalThis.window, previousLocation = globalThis.location;
  const calls = [], events = [], handoffs = [], value = {ok: true, message: 'Appointment confirmed.'};
  globalThis.nativeConfirmReview = {handoffs, readStatus: 'confirmed', host: {command: async (...args) => {calls.push(args); return {value};}}};
  globalThis.window = {__reylumiAppLocalContext: {generation: 'current-generation'}, dispatchEvent: event => events.push(event.type)};
  globalThis.location = {href: `https://reylumi.com/bookings?date=2026-12-16&focusBookingId=${bookingId}&notificationPreview=${bookingId}#calendar`};
  try {
    commandAdapter.setAppLocalCommandScope('verified-person:owner');
    const input = {notificationId: bookingId, command: 'confirm', expectedUpdatedAt};
    const result = await commandAdapter.invokeAppLocalCommand('action.review-confirm', [input], true, 'app/notifications/actions.ts', true);
    assert.deepEqual(result, value);
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])), {values: [input]});
    assert.deepEqual(handoffs, [`/bookings?date=2026-12-16&focusBookingId=${bookingId}#calendar`]);
    assert.deepEqual(events, ['reylumi:app-local-command-complete']);
    globalThis.nativeConfirmReview.readStatus = 'failed';
    await commandAdapter.invokeAppLocalCommand('action.review-confirm', [input], true, 'app/notifications/actions.ts', true);
    assert.deepEqual(handoffs.slice(1), [`/bookings?date=2026-12-16&focusBookingId=${bookingId}&notificationReadId=${bookingId}#calendar`]);
    for (const result of [{ok: false, message: 'Please retry.'}, {ok: false, noShowHistory: [{id: 'synthetic'}]}]) {
      globalThis.nativeConfirmReview.host.command = async () => ({value: result});
      assert.deepEqual(await commandAdapter.invokeAppLocalCommand('action.review-confirm', [input], true, 'app/notifications/actions.ts', true), result);
    }
    assert.equal(handoffs.length, 2, 'Failed and no-show review responses retain the current popup');
    assert.equal(events.length, 2, 'Failed and no-show review responses cannot invalidate a successful booking read');
  } finally {
    commandAdapter.setAppLocalCommandScope(undefined);
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousLocation === undefined) delete globalThis.location; else globalThis.location = previousLocation;
    delete globalThis.nativeConfirmReview;
  }
});
