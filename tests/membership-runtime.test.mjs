import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { AsyncLocalStorage } from 'node:async_hooks';

function load(file, modules = {}) {
  const exports = {};
  const output = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'exports', output)(name => modules[name] ?? {}, exports);
  return exports;
}
const now = Date.now(), future = new Date(now + 60_000).toISOString(), past = new Date(now - 60_000).toISOString();
const readScope=load('lib/read-context-scope.ts',{'node:async_hooks':{AsyncLocalStorage}});
function runtime(plugins = ['booking-policy', 'booking-deposit', 'checkin-receipt', 'tax-company', 'booksms', 'print-check', 'vietnamese-language']) {
  return { active: true, membership_id: 'member-a', ends_at: future, plugins, balances: [{ resource: 'sms', amount: 25, balance: 12, starts_at: past, ends_at: future }] };
}
function helperFixture() {
  const f = { data: runtime(), error: null, calls: [] };
  const helper = load('lib/reylumi-membership-runtime.ts', {
    react: { cache: fn => fn },
    '@/lib/read-context-scope':readScope,
    '@/lib/market-payments': { marketServiceClient: () => ({ rpc: async (name, args) => { f.calls.push({ name, args }); return { data: f.data, error: f.error }; } }) },
  });
  return { f, helper };
}
const access = load('lib/market-access.ts');
function serviceFixture(row = {}) {
  const f = { row, membership: runtime(), denied: false, decrypts: 0 };
  const service = { from() { const q = { select() { return q; }, eq() { return q; }, order() { return q; }, limit() { return q; }, async maybeSingle() { return { data: f.row, error: null }; } }; return q; } };
  const { helper } = helperFixture();
  const modules = {
    '@/lib/market-access': access,
    './check-writer-access': load('lib/check-writer-access.ts'),
    '@/lib/reylumi-membership-runtime': { ...helper, reylumiMembershipRuntime: async () => f.membership },
    '@/lib/market-payments': { marketServiceClient: () => service, marketPaymentSettings: async () => ({ booking_deposit_test_enabled: false }) },
    '@/lib/market-plugins': { marketPluginContext: async () => { if (f.denied) throw Error('Owner denied'); return { salonId: 'salon-a', userId: 'owner-a', client: { rpc: async () => ({ data: f.row }) } }; } },
    '@/lib/twilio-settings': { decryptTwilioSettings: () => { f.decrypts++; return { enabled: true, accountSid: 'ACfixture', authToken: 'secret', from: '+15550000000' }; } },
    '@/types/booksms': { EMPTY_BOOKSMS: { active: false, installed: false, monthlyLimit: 0 } },
    '@/types/booking-deposit': { EMPTY_BOOKING_DEPOSIT: {} },
    '@/types/vietnamese-plugin': { EMPTY_VIETNAMESE_PLUGIN: { installed: false, active: false } },
    '@/lib/supabase/server': { createAuthenticatedSupabaseServerClient: async () => ({ rpc: async () => ({ data: f.row }) }) },
    react: { cache: fn => fn },
  };
  return { f, service, modules };
}

test('membership read is salon-scoped and fails closed for missing, malformed, expired or unavailable service', async () => {
  const { f, helper } = helperFixture();
  assert.equal((await helper.reylumiMembershipRuntime('salon-a')).membership_id, 'member-a');
  assert.deepEqual(f.calls, [{ name: 'reylumi_membership_runtime', args: { p_salon: 'salon-a' } }]);
  for (const data of [null, {}, { ...runtime(), ends_at: past }, { ...runtime(), ends_at: 'invalid' }, { ...runtime(), active: false }, { ...runtime(), plugins: null }]) {
    f.data = data;
    assert.equal((await helper.reylumiMembershipRuntime('salon-a')).active, false);
  }
  f.data = runtime(); f.error = { code: 'PGRST202' };
  assert.equal((await helper.reylumiMembershipRuntime('salon-a')).active, false);
});

test('entitlement checks require the exact released plugin, current term and current positive bucket', () => {
  const { helper } = helperFixture(), state = runtime();
  assert.equal(helper.membershipPluginActive(state, 'booksms', now), true);
  assert.equal(helper.membershipPluginActive(state, 'third-party-preview', now), false);
  assert.equal(helper.membershipPluginActive({ ...state, ends_at: past }, 'booksms', now), false);
  assert.equal(helper.membershipResourceBalance(state, 'sms', now), 12);
  assert.equal(helper.membershipResourceBalance(state, 'campaign', now), 0);
  assert.equal(helper.membershipResourceBalance({ ...state, balances: [{ ...state.balances[0], ends_at: past }] }, 'sms', now), 0);
  assert.equal(helper.membershipResourceBalance({ ...state, balances: [{ ...state.balances[0], balance: -1 }] }, 'sms', now), 0);
});

test('parallel plugin reads join only while pending in one read request and recheck the next request',async()=>{
  const {f,helper}=helperFixture();
  await readScope.runWithReadContext(()=>Promise.all([helper.reylumiMembershipRuntime('salon-a'),helper.reylumiMembershipRuntime('salon-a')]));
  assert.equal(f.calls.length,1);
  f.data={...runtime(),active:false};
  await readScope.runWithReadContext(async()=>{
    assert.equal((await helper.reylumiMembershipRuntime('salon-a')).active,false);
    await helper.reylumiMembershipRuntime('salon-b');
  });
  assert.equal(f.calls.length,3);
});

test('official plugin state opens with membership while payment and provider subscription facts stay separate', async () => {
  const { f, modules, service } = serviceFixture();
  for (const [file, name] of [
    ['lib/booking-policy-subscription.ts', 'bookingPolicySubscription'],
    ['lib/checkin-receipt-subscription.ts', 'checkinReceiptSubscription'],
    ['lib/tax-company-subscription.ts', 'taxCompanySubscription'],
    ['lib/booking-deposit-market.ts', 'bookingDepositPurchaseState'],
  ]) {
    const module = load(file, modules);
    let state = await module[name]('salon-a');
    assert.equal(state.active, true, name); assert.equal(state.paid, false, name);
    if ('subscribed' in state) assert.equal(state.subscribed, false, name);
    f.membership = { ...runtime(), active: false };
    assert.equal((await module[name]('salon-a')).active, false, name);
    f.row = { paid_until: future };
    state = await module[name]('salon-a');
    assert.equal(state.active, true, name); assert.equal(state.paid, true, name);
    f.row = {}; f.membership = runtime();
  }
  const writer = load('lib/check-writer-subscription.ts', modules);
  const state = await writer.checkWriterSubscription(service, 'salon-a', 'owner-a');
  assert.equal(state.active, true); assert.equal(state.paid, false); assert.equal(state.paidUntil, null); assert.equal(state.subscribed, false);
  f.denied = true;
  await assert.rejects(load('lib/tax-company-subscription.ts', modules).taxCompanySubscription('salon-a'), /Owner denied/);
});

test('BookSMS membership activates installation but still requires sender, consent and quota', async () => {
  const { f, modules } = serviceFixture({ installed: true, encrypted_config: 'encrypted', monthly_limit: 0 });
  const sms = load('lib/booksms.ts', modules);
  assert.ok(await sms.bookSmsConfig('salon-a'));
  const state = await sms.bookSmsState();
  assert.equal(state.active, true); assert.equal(state.paid, false); assert.equal(state.membershipBalance, 12);
  f.row.installed = false;
  assert.ok(await sms.bookSmsConfig('salon-a'));
  f.row.installed = true; f.row.encrypted_config = null;
  assert.equal(await sms.bookSmsConfig('salon-a'), null);
  f.row.encrypted_config = 'encrypted'; f.membership = { ...runtime(), balances: [] };
  assert.equal(await sms.bookSmsConfig('salon-a'), null);
  f.row.paid_until = future; f.row.monthly_limit = 10;
  assert.ok(await sms.bookSmsConfig('salon-a'));
  f.row.paid_until = past; f.row.monthly_limit = 0;
  assert.equal(await sms.bookSmsConfig('salon-a'), null);
});

test('language membership activates installation while preserving audience controls and expiry', async () => {
  const { f, modules } = serviceFixture({ installed: true, active: false, staff_enabled: false, portable_enabled: false, paid_until: null });
  const language = load('lib/vietnamese-plugin.ts', modules);
  const state = await language.vietnamesePluginState('salon-a');
  assert.equal(state.active, true); assert.equal(state.paid, false); assert.equal(state.paid_until, null);
  assert.equal(state.membership_until, future); assert.equal(state.staff_enabled, false); assert.equal(state.portable_enabled, false);
  f.row.installed = false;
  assert.equal((await language.vietnamesePluginState('salon-a')).active, true);
});

test('SMS segment counts include GSM extensions, concatenated boundaries and UTF-16 emoji', () => {
  const { smsSegments } = load('lib/sms-segments.ts');
  for (const [message, count] of [['a'.repeat(160), 1], ['a'.repeat(161), 2], ['^'.repeat(80), 1], ['^'.repeat(81), 2], ['ê'.repeat(70), 1], ['ê'.repeat(71), 2], ['😀'.repeat(35), 1], ['😀'.repeat(36), 2], ['€'.repeat(80), 1]]) assert.equal(smsSegments(message), count);
});

test('booking SMS reserves each encoded message before sending and refunds definite rejections only', async () => {
  const previousFetch = globalThis.fetch;
  const previousEnv = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic';
  const f = { manageReads: 0, config: { enabled: true, accountSid: 'ACtest', authToken: 'test-token', from: '+15550000000' }, reserved: true, status: 200, throw: false, calls: [], sends: 0 };
  const notifications = load('lib/booking-notifications.ts', {
    '@supabase/supabase-js': { createClient: () => ({ rpc: async (name, args) => {
      if (name === 'booking_message_manage_path') {
        f.manageReads++;
        if (f.manageReads % 2 === 0 && f.recheck) return f.recheck();
        return { data: '/booking/manage/' + 'a'.repeat(64), error: null };
      }
      f.calls.push({ name, args });
      return { data: name === 'booksms_reserve_send' ? f.reserved : !f.releaseFailed, error: null };
    } }) },
    '@/lib/booksms': { bookSmsConfig: async () => f.config },
    '@/lib/sms-segments': load('lib/sms-segments.ts'),
    '@/lib/phone-normalization': load('lib/phone-normalization.ts'),
    '@/lib/booking-message-body': load('lib/booking-message-body.ts'),
    '@/lib/support-email': { getNotificationEmailConfig: async () => null },
  });
  globalThis.fetch = async () => { f.sends++; if (f.throw) throw Error('Unknown delivery outcome'); return new Response(JSON.stringify({ sid: 'SMtest' }), { status: f.status }); };
  const message = { id: 'message-a', salon_id: 'salon-a', channel: 'sms', recipient: '+15551234567', event_key: 'reminder:2026-11-24', message: 'ê'.repeat(71) };
  try {
    assert.equal((await notifications.sendBookingMessage(message)).state, 'accepted');
    assert.deepEqual(f.calls, [{ name: 'booksms_reserve_send', args: { p_salon: 'salon-a', p_reminder: true, p_reference: 'message-a', p_segments: load('lib/sms-segments.ts').smsSegments(load('lib/booking-message-body.ts').bookingMessageBody(message.message, '/booking/manage/' + 'a'.repeat(64))) } }]);
    assert.equal(f.manageReads, 2, 'the same private link must be valid before and after reserving the SMS allowance');
    for (const recheck of [() => ({ data: null }), () => ({ data: '/booking/manage/' + 'b'.repeat(64) }), () => { throw Error('offline'); }]) {
      f.calls = []; f.recheck = recheck;
      assert.equal((await notifications.sendBookingMessage(message)).state, 'failed');
      assert.deepEqual(f.calls.map(row => row.name), ['booksms_reserve_send', 'booksms_release_send']);
      assert.equal(f.sends, 1, 'no SMS sent after revocation, replacement or lookup failure');
    }
    f.releaseFailed = true;
    assert.match((await notifications.sendBookingMessage(message)).detail, /original SMS allowance reservation/);
    assert.equal(f.sends, 1);
    f.releaseFailed = false; f.recheck = null;
    f.calls = []; f.status = 400;
    assert.equal((await notifications.sendBookingMessage(message)).state, 'failed');
    assert.equal(f.calls[1].name, 'booksms_release_send'); assert.equal(f.calls[1].args.p_reference, 'message-a');
    f.calls = []; f.status = 503;
    assert.equal((await notifications.sendBookingMessage(message)).state, 'unknown'); assert.equal(f.calls.length, 1);
    f.calls = []; f.throw = true;
    assert.equal((await notifications.sendBookingMessage(message)).state, 'unknown'); assert.equal(f.calls.length, 1);
    f.calls = []; f.throw = false; f.reserved = false; const previousSends = f.sends;
    assert.equal((await notifications.sendBookingMessage(message)).state, 'unconfigured'); assert.equal(f.sends, previousSends);
    f.calls = []; f.config = null;
    assert.equal((await notifications.sendBookingMessage(message)).state, 'unconfigured'); assert.equal(f.calls.length, 0);
  } finally { globalThis.fetch = previousFetch; for (const [key,value] of [['NEXT_PUBLIC_SUPABASE_URL',previousEnv.url],['SUPABASE_SERVICE_ROLE_KEY',previousEnv.key]]) { if(value===undefined)delete process.env[key];else process.env[key]=value; } }
});


test('membership-managed activation overrides old installs/paid trials and remains inactive after cancellation', async()=>{
 const {f,modules}=serviceFixture({installed:true,active:true,paid_until:future,encrypted_config:'encrypted',monthly_limit:20});
 f.membership={...runtime(),managed:true};
 const language=load('lib/vietnamese-plugin.ts',modules),sms=load('lib/booksms.ts',modules);
 assert.equal((await language.vietnamesePluginState('salon-a')).active,true);
 f.membership={...runtime(),managed:true,active:false};
 assert.equal((await language.vietnamesePluginState('salon-a')).active,false);
 assert.equal((await language.vietnamesePluginState('salon-a')).installed,false);
 assert.equal((await sms.bookSmsState()).active,false);
 assert.equal(await sms.bookSmsConfig('salon-a'),null);
 for(const [file,name] of [['lib/checkin-receipt-subscription.ts','checkinReceiptSubscription'],['lib/tax-company-subscription.ts','taxCompanySubscription'],['lib/booking-policy-subscription.ts','bookingPolicySubscription'],['lib/booking-deposit-market.ts','bookingDepositPurchaseState']])
  assert.equal((await load(file,modules)[name]('salon-a')).active,false,name);
 f.membership={...runtime(),managed:false,active:false};
 assert.equal((await sms.bookSmsState()).active,true,'never-enrolled legacy paid access unchanged');
});
