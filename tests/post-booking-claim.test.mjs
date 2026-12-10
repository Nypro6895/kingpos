import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

test('explicit booking save rejects account switch and refreshes personal booking views', async () => {
  const state = { user: { id: 'account-a' }, claims: [], paths: [] };
  globalThis.postBookingClaimFixture = state;
  const stubs = {
    '@/lib/public-booking': 'export const cancelGuestBooking=()=>{};export const createPublicBooking=()=>{};export const loadGuestManageSlots=()=>{};export const loadPublicBookingAvailabilityHints=()=>{};export const loadPublicBookingSlots=()=>{};export const rescheduleGuestBooking=()=>{};',
    '@/lib/customer-bookings': 'export const claimGuestBooking=async input=>{globalThis.postBookingClaimFixture.claims.push(input);return {ok:true,bookingId:"booking",message:"Saved"};};',
    '@/lib/users/current-user': 'export const getCurrentKingUser=async()=>globalThis.postBookingClaimFixture.user;',
    'next/cache': 'export const revalidatePath=path=>globalThis.postBookingClaimFixture.paths.push(path);',
  };
  const built = await build({ entryPoints: ['app/book/actions.ts'], bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /^@\/|^next\// }, args => { assert.ok(args.path in stubs); return { path: args.path, namespace: 'stub' }; });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path] }));
  } }] });
  const { claimGuestBookingAction } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
  try {
    assert.equal((await claimGuestBookingAction({ token: 'fixture', expectedAccountId: 'account-b' })).code, 'account_session_changed');
    assert.equal(state.claims.length, 0);
    state.user = null; assert.equal((await claimGuestBookingAction({ token: 'fixture', expectedAccountId: 'account-a' })).ok, false); assert.equal(state.claims.length, 0);
    state.user = { id: 'account-a' }; assert.equal((await claimGuestBookingAction({ token: 'fixture', expectedAccountId: 'account-a' })).ok, true);
    assert.equal(state.claims.length, 1); assert.ok(state.paths.includes('/beauty')); assert.ok(state.paths.includes('/my-bookings'));
  } finally { delete globalThis.postBookingClaimFixture; }
});
