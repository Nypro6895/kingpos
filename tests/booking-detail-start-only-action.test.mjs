import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const state = globalThis.bookingStartOnlyActionFixture = { calls: [], permission: true, loadError: false, rpcError: null, history: [] };
const source = readFileSync('app/bookings/actions.ts', 'utf8');
const start = source.indexOf('export async function saveOwnerWorkspaceBookingAction('), end = source.indexOf('\nfunction isValidTimeZone(', start);
assert.ok(start >= 0 && end > start);
const helpers = source.slice(source.indexOf('function failure('), source.indexOf('function cleanIdList('));
const dates = readFileSync('lib/bookings.ts', 'utf8');
const calendar = dates.slice(dates.indexOf('function isIsoDate('), dates.indexOf('\nfunction pad('));
const timeConversion = dates.slice(dates.indexOf('function timeZoneParts('), dates.indexOf('\nexport function formatDateInTimeZone('));
assert.ok(calendar && timeConversion.includes('export function localDateTimeToUtcIso('));
// Execute the actual action and actual timezone conversion. Only the database,
// authority, notifications and scheduling-provider boundaries are synthetic.
const fixture = `
 const state=globalThis.bookingStartOnlyActionFixture;
 ${helpers}
 ${calendar}
 ${timeConversion}
 const supabase={from(table){state.calls.push({operation:'from',table});const chain={select(){return chain},eq(){return chain},single:async()=>({data:state.loadError?null:{id:'${id(30)}',start_at:'2027-01-10T19:00:00Z',end_at:'2027-01-10T20:55:00Z',updated_at:'2026-12-01T12:00:00Z',staff_id:'${id(20)}'},error:state.loadError?{message:'Missing fixture'}:null}),order:async()=>({data:[{assigned_staff_id:'${id(20)}'}],error:null})};return chain},rpc:async(name,args)=>{state.calls.push({operation:'rpc',name,args});return{data:args.p_changes.command==='confirm'&&!args.p_changes.acknowledge_no_show&&state.history.length?{ok:false,code:'no_show_review_required',message:'Review previous no-shows before confirming.',noShowHistory:state.history}:{ok:true,booking_id:'${id(30)}',status:args.p_changes.command==='confirm'?'confirmed':'pending',confirmation_status:args.p_changes.command==='confirm'?'confirmed':'requested',updated_at:'2026-12-01T12:01:00Z'},error:state.rpcError}}};
 const requireBookingActionContext=async()=>state.permission?{ok:true,data:{salon:{id:'${id(10)}'},Account:{id:'${id(11)}'},supabase}}:{ok:false,error:failure('Not authorized.')};
 const loadBookingSettings=async()=>({timezone:'America/Chicago',cleanupBufferMinutes:15,ticketCreationMode:'manual'});
 const deriveBookingCreationSchedule=async()=>{state.calls.push({operation:'rebuild-services'});return{endAt:'2027-01-10T20:45:00Z',lines:[]}};
 const revalidateBookingChange=id=>state.calls.push({operation:'revalidate',id});
 const after=callback=>state.calls.push({operation:'background',callback});
 const broadcastPosStaffChange=()=>{};
 const convertBookingToTicketWithContext=async()=>{throw Error('No ticket mutation in this fixture')};
 ${source.slice(start, end)}
`;
const compiled = await build({ stdin: { contents: fixture, loader: 'ts', resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'esm' });
const { saveOwnerWorkspaceBookingAction: save } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const reset = () => { state.calls.length = 0; state.permission = true; state.loadError = false; state.rpcError = null; state.history = []; };
const input = { bookingId: id(30), expectedUpdatedAt: '2026-12-01T12:00:00Z' };
const writes = () => state.calls.filter(row => row.operation === 'rpc' && row.name === 'save_owner_workspace_booking');

test('start-only action sends only new UTC start, staff and changed notes to one atomic RPC', async () => {
  reset(); const result = await save({ ...input, shiftStartLocal: '2027-01-12T15:00', lineAssignments: [{ bookingLineId: id(40), staffId: id(21) }], publicNotes: '', internalNotes: ' Private fixture memo ', overbookingOverrideReason: 'Explicit owner reason' });
  assert.equal(result.ok, true); assert.equal(writes().length, 1);
  assert.deepEqual(writes()[0].args, { p_salon: id(10), p_booking: id(30), p_expected: input.expectedUpdatedAt, p_changes: { shift_start_at: '2027-01-12T21:00:00.000Z', assignments: [{ bookingLineId: id(40), staffId: id(21) }], public_notes: null, internal_notes: 'Private fixture memo', override_reason: 'Explicit owner reason' } });
  assert.equal(state.calls.filter(row => row.operation === 'notify').length, 0,'notifications share the booking transaction');
  assert.equal(state.calls.filter(row => row.operation === 'rebuild-services').length, 0);
  assert.ok(!JSON.stringify(state.calls.filter(row => row.operation === 'notify')).includes('Private fixture memo'));
});
test('actual timezone conversion resolves start on both DST sides and overnight without a client-derived end', async () => {
  for (const [local, utc] of [['2027-03-14T01:30', '2027-03-14T07:30:00.000Z'], ['2027-03-14T03:30', '2027-03-14T08:30:00.000Z'], ['2027-11-07T01:30', '2027-11-07T06:30:00.000Z'], ['2027-12-01T23:30', '2027-12-02T05:30:00.000Z']]) {
    reset(); assert.equal((await save({ ...input, shiftStartLocal: local })).ok, true);
    assert.equal(writes()[0].args.p_changes.shift_start_at, utc);
    assert.equal(Object.hasOwn(writes()[0].args.p_changes, 'start_at'), false); assert.equal(Object.hasOwn(writes()[0].args.p_changes, 'end_at'), false);
  }
});
test('malformed or mixed start-only contracts cannot reach any booking mutation', async () => {
  for (const values of [{ shiftStartLocal: null }, { shiftStartLocal: 5 }, { shiftStartLocal: '2027-01-12T15:00', startLocal: '2027-01-12T15:00' }, { shiftStartLocal: '2027-01-12T15:00', endLocal: '2027-01-12T16:00' }, { shiftStartLocal: '2027-01-12T15:00', serviceIds: [id(50)] }, { shiftStartLocal: 'invalid' }]) {
    reset(); const result = await save({ ...input, ...values }); assert.equal(result.ok, false); assert.equal(result.field, 'shiftStartLocal'); assert.equal(writes().length, 0); assert.equal(state.calls.filter(row => row.operation === 'notify').length, 0);
  }
});
test('old paired start/end callers preserve their explicit duration and notes-only remains quiet', async () => {
  reset(); assert.equal((await save({ ...input, startLocal: '2027-01-12T15:00', endLocal: '2027-01-12T16:00' })).ok, true);
  assert.deepEqual(writes()[0].args.p_changes, { start_at: '2027-01-12T21:00:00.000Z', end_at: '2027-01-12T22:00:00.000Z', override_reason: null });
  reset(); assert.equal((await save({ ...input, internalNotes: 'Private only' })).ok, true);
  assert.equal(Object.hasOwn(writes()[0].args.p_changes, 'shift_start_at'), false); assert.equal(state.calls.filter(row => row.operation === 'notify').length, 0);
});
test('authority, stale versions, no-show review and RPC rollback errors prevent follow-up side effects', async () => {
  reset(); state.permission = false; assert.equal((await save({ ...input, shiftStartLocal: '2027-01-12T15:00' })).ok, false); assert.deepEqual(state.calls, []);
  reset(); state.loadError = true; assert.equal((await save({ ...input, shiftStartLocal: '2027-01-12T15:00' })).ok, false); assert.equal(writes().length, 0);
  reset(); assert.equal((await save({ ...input, expectedUpdatedAt: '2020-01-01T00:00:00Z', shiftStartLocal: '2027-01-12T15:00' })).code, 'conflict'); assert.equal(writes().length, 0);
  reset(); state.history = [{ fixture: true }]; assert.equal((await save({ ...input, shiftStartLocal: '2027-01-12T15:00', command: 'confirm' })).code, 'no_show_review_required'); assert.equal(writes().length, 1);
  reset(); state.rpcError = { message: 'This appointment changed on another screen.' }; assert.equal((await save({ ...input, shiftStartLocal: '2027-01-12T15:00', publicNotes: 'Not saved' })).code, 'conflict');
  assert.ok(!state.calls.some(row => ['notify', 'resolve', 'revalidate', 'background'].includes(row.operation)));
});
