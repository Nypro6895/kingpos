import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const token = 'a'.repeat(64), id = '00000000-0000-4000-8000-000000000123';
const returnPath = `/booking/manage/${token}?claim=1`;
const personal = `/beauty?booking=${id}&saved=1`;
const real = async path => ({ contents: await readFile(path, 'utf8'), loader: 'ts' });
const state = {};
globalThis.postBookingFixture = state;
const stubs = {
  '@/lib/request-origin': await real('lib/request-origin.ts'),
  '@/lib/post-booking-account': await real('lib/post-booking-account.ts'),
  '@/lib/auth-routing': await real('lib/auth-routing.ts'),
  '@/lib/signup-phone-routing': await real('lib/signup-phone-routing.ts'),
  '@/lib/phone-normalization': await real('lib/phone-normalization.ts'),
  '@/lib/supabase/auth-errors': await real('lib/supabase/auth-errors.ts'),
  '@/lib/signup-phone-policy': await real('lib/signup-phone-policy.ts'),
  '@/lib/public-booking': { contents: 'export const getGuestManageBooking=async token=>{globalThis.postBookingFixture.lookups.push(token);return globalThis.postBookingFixture.booking;};' },
  '@/lib/signup-phone-availability': { contents: 'export const isSignupPhoneAvailable=async()=>globalThis.postBookingFixture.phoneAvailable;' },
  '@/lib/advertising-attribution': { contents: 'export const recordAdvertisingSignup=async()=>{};' },
  '@/lib/abuse-server': { contents: 'export const createSignupTicket=async email=>{globalThis.postBookingFixture.abuse.push(email);if(globalThis.postBookingFixture.challenge)throw Error("challenge");return "fixture-ticket";};export const getAbuseErrorResponse=()=>({error:"Verify first",status:403,code:"security_check_required",challengeRequired:true});' },
  '@/lib/supabase/server': { contents: 'export const ACCESS_TOKEN_COOKIE="access";export const REFRESH_TOKEN_COOKIE="refresh";export const createSupabaseServerClient=()=>({auth:{signUp:async input=>{globalThis.postBookingFixture.signups.push(input);return globalThis.postBookingFixture.signupResult;}}});const rpc=identity=>({rpc:async(name,args)=>{globalThis.postBookingFixture.claims.push({identity,name,args});return globalThis.postBookingFixture.claimResult;}});export const createAuthenticatedSupabaseServerClient=async()=>globalThis.postBookingFixture.signedIn?rpc("existing-session"):null;export const createUserScopedSupabaseServerClient=access=>rpc(access);' },
  '@/lib/supabase/session-policy': { contents: 'export const sessionCookieOptions=()=>({httpOnly:true});export const writeLoginPolicy=()=>{};' },
  '@/lib/current-context': { contents: 'export const writeNormalizedWorkspaceContextCookies=()=>{};' },
  '@/lib/post-auth-routing': { contents: 'export const getPostAuthWorkspaceNavigation=async input=>({redirectTo:input.requestedPath,workspace:null});export const fallbackPostAuthWorkspaceNavigation=()=>({redirectTo:"/explore",workspace:null});' },
  'next/server': { contents: 'class Reply extends Response{cookies={set:(...args)=>globalThis.postBookingFixture.cookies.push(args)};static json(value,init){return new Reply(JSON.stringify(value),{...init,headers:{"Content-Type":"application/json",...init?.headers}})}static redirect(url,status){return new Reply(null,{status:status??303,headers:{location:String(url)}})}}export{Reply as NextResponse};' },
};
const compile = async entry => {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{ name: 'isolated', setup(b) {
    b.onResolve({ filter: /^@\/|^next\// }, args => { assert.ok(args.path in stubs, 'Unexpected import ' + args.path); return { path: args.path, namespace: 'stub' }; });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ loader: 'js', ...stubs[args.path] }));
  } }] });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
};
const { POST } = await compile('app/(app)/api/auth/signup/route.ts');
const routing = await compile('lib/signup-phone-routing.ts');
function reset() {
  Object.assign(state, { lookups: [], signups: [], claims: [], abuse: [], cookies: [], phoneAvailable: true, signedIn: false, challenge: false,
    booking: { ok: true, booking: { customer: { email: 'saved@example.invalid', name: 'Saved Customer', phone: '+14145550100' } } },
    signupResult: { data: { user: { id: 'auth-fixture' }, session: null }, error: null },
    claimResult: { data: { ok: true, booking_id: id }, error: null } });
}
async function post(fields, origin = 'https://audit.invalid') {
  const body = new FormData(); for (const [key, value] of Object.entries(fields)) body.set(key, value);
  const response = await POST(new Request('https://audit.invalid/api/auth/signup', { method: 'POST', headers: { Origin: origin, Accept: 'application/json' }, body }));
  return { response, result: await response.json() };
}

test('post-booking signup uses one validated booking and preserves authentication boundaries', async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Error('Network forbidden in isolated test'); };
  try {
    await t.test('invalid and unavailable tokens cannot create or claim accounts', async () => {
      reset(); assert.equal((await post({ booking_token: 'bad', password: 'fixture' })).response.status, 400); assert.equal(state.lookups.length, 0); assert.equal(state.signups.length, 0);
      reset(); state.booking = { ok: false }; assert.equal((await post({ booking_token: token, password: 'fixture' })).response.status, 400); assert.equal(state.signups.length, 0); assert.equal(state.claims.length, 0);
    });
    await t.test('posted contacts and redirect are ignored; confirmation retains exact appointment', async () => {
      reset(); const { result } = await post({ booking_token: token, password: 'fixture', email: 'attacker@example.invalid', phone: '+19995550123', display_name: 'Wrong', next: '/pos' });
      const input = state.signups[0]; assert.equal(input.email, 'saved@example.invalid'); assert.equal(input.options.data.display_name, 'Saved Customer'); assert.equal(input.options.data.signup_phone, '+14145550100');
      assert.equal(input.options.data.signup_phone_complete, false); assert.equal(input.options.data.signup_context, 'post_booking'); assert.equal('booking_token' in input.options.data, false);
      assert.equal(new URL(result.redirectTo, 'https://audit.invalid').searchParams.get('next'), returnPath); assert.equal(state.claims.length, 0); assert.equal(state.cookies.length, 0);
    });
    await t.test('missing saved contact cannot use arbitrary posted contact as fallback', async () => {
      reset(); state.booking.booking.customer.email = null; const { response } = await post({ booking_token: token, password: 'fixture', email: 'posted@example.invalid' }); assert.equal(response.status, 400); assert.equal(state.signups.length, 0);
    });
    await t.test('existing authenticated session saves exactly once without another signup', async () => {
      reset(); state.signedIn = true; const { result } = await post({ booking_token: token }); assert.equal(result.redirectTo, personal); assert.equal(state.signups.length, 0); assert.deepEqual(state.claims, [{ identity: 'existing-session', name: 'claim_guest_booking_by_manage_token', args: { raw_token: token } }]);
    });
    await t.test('new session claims with its own identity and opens the exact Personal appointment', async () => {
      reset(); state.signupResult.data.session = { access_token: 'new-fixture-session', refresh_token: 'fixture-refresh' };
      const { result } = await post({ booking_token: token, password: 'fixture' }); assert.equal(result.redirectTo, personal); assert.equal(state.claims[0].identity, 'new-fixture-session'); assert.equal(state.claims[0].args.raw_token, token); assert.equal(state.signups.length, 1); assert.equal(state.cookies.length, 2);
    });
    await t.test('temporary linking failure preserves session and authenticated retry path', async () => {
      reset(); state.signupResult.data.session = { access_token: 'new-fixture-session', refresh_token: 'fixture-refresh' }; state.claimResult = { error: { message: 'fixture unavailable' }, data: null };
      const { result } = await post({ booking_token: token, password: 'fixture' }); assert.equal(result.redirectTo, returnPath); assert.equal(state.signups.length, 1); assert.equal(state.cookies.length, 2);
    });
    await t.test('phone uniqueness and security challenge remain before signup', async () => {
      reset(); state.phoneAvailable = false; const duplicate = await post({ booking_token: token, password: 'fixture' }); assert.equal(duplicate.response.status, 409); assert.equal(duplicate.result.accountExists, true); assert.match(duplicate.result.error, /Sign in/); assert.doesNotMatch(duplicate.result.error, /Contact support/); assert.equal(state.signups.length, 0);
      reset(); state.challenge = true; const { result } = await post({ booking_token: token, password: 'fixture' }); assert.equal(result.challengeRequired, true); assert.equal(state.signups.length, 0);
    });
    await t.test('ordinary signup still requires phone onboarding', async () => {
      reset(); const { result } = await post({ email: 'normal@example.invalid', phone: '+14145550100', display_name: 'Normal', password: 'fixture', next: '/beauty' });
      const next = new URL(result.redirectTo, 'https://audit.invalid').searchParams.get('next'); assert.equal(next, '/welcome/phone?next=%2Fbeauty'); assert.equal(state.signups[0].options.data.signup_context, undefined);
    });
    await t.test('quick booking keeps optional phone onboarding on later personal logins without changing other signup gates', () => {
      const user = { user_metadata: { signup_phone: '+14145550100', signup_phone_complete: false, signup_context: 'post_booking' } };
      assert.equal(routing.resumeSignupPhonePath(user, returnPath), returnPath);
      for (const next of ['/beauty', '/explore', '/my-bookings', '/activity', personal]) assert.equal(routing.resumeSignupPhonePath(user, next), next);
      assert.equal(routing.resumeSignupPhonePath(user, '/pos'), '/welcome/phone?next=%2Fpos');
      assert.equal(routing.resumeSignupPhonePath(user, '/staff/my-work'), '/welcome/phone?next=%2Fstaff%2Fmy-work');
      assert.equal(routing.resumeSignupPhonePath({ user_metadata: { ...user.user_metadata, signup_context: undefined } }, returnPath), '/welcome/phone?next=' + encodeURIComponent(returnPath));
      assert.notEqual(routing.resumeSignupPhonePath(user, returnPath + '&other=1'), returnPath + '&other=1');
    });
    await t.test('known duplicate email feedback offers sign-in only for this booking path', async () => {
      reset(); state.signupResult = { data: {}, error: { code: 'email_exists', message: 'Already registered' } };
      assert.equal((await post({ booking_token: token, password: 'fixture' })).result.accountExists, true);
      reset(); state.phoneAvailable = false;
      const ordinary = await post({ email: 'normal@example.invalid', phone: '+14145550100', password: 'fixture' }); assert.equal(ordinary.result.accountExists, undefined); assert.match(ordinary.result.error, /Contact support/);
    });
  } finally { globalThis.fetch = originalFetch; delete globalThis.postBookingFixture; }
});
