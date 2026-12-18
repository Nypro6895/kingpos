import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(file, modules = {}) {
  const exports = {};
  const output = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'exports', output)(name => modules[name] ?? {}, exports);
  return exports;
}

test('signed Auth SMS validates the actual destination and fails closed on holds, stale calls and uncertain delivery', async t => {
  const previous = process.env.SUPABASE_SEND_SMS_HOOK_SECRET;
  t.after(() => {
    if (previous === undefined) delete process.env.SUPABASE_SEND_SMS_HOOK_SECRET;
    else process.env.SUPABASE_SEND_SMS_HOOK_SECRET = previous;
  });
  const key = crypto.randomBytes(32);
  process.env.SUPABASE_SEND_SMS_HOOK_SECRET = 'v1,whsec_' + key.toString('base64');
  const calls = [], sends = [], deliveries = new Map();
  let decision = {data:false};
  const settings = {
    rpc: async (name, args) => { calls.push({name,args}); return decision; },
    from: () => ({
      insert: async ({id}) => {
        if (deliveries.has(id)) return {error:{code:'23505'}};
        deliveries.set(id,'sending');
        return {error:null};
      },
      update: ({state}) => ({eq: async (_, id) => { deliveries.set(id,state); return {error:null}; }}),
      select: () => ({eq: (_, id) => ({single: async () => ({data:{state:deliveries.get(id)}})})}),
    }),
  };
  const { POST } = load('app/api/auth/sms-hook/route.ts', {
    '@/lib/auth-sms-hook': load('lib/auth-sms-hook.ts',{'node:crypto':crypto}),
    '@/lib/twilio-settings': {twilioSettingsClient: () => settings},
    '@/lib/system-sms': {sendSystemSms: async (kind,phone) => { sends.push({kind,phone}); }},
  });
  const actor = crypto.randomUUID();
  const post = (id, age = 0) => {
    const body = JSON.stringify({user:{id:actor,phone:'14695550101'},sms:{phone:'14695550102',otp:'123456'}});
    const timestamp = String(Math.floor(Date.now()/1000) - age);
    const signature = crypto.createHmac('sha256',key).update([id,timestamp,body].join('.')).digest('base64');
    return POST(new Request('https://fixture.invalid/api/auth/sms-hook',{method:'POST',body,headers:{
      'webhook-id':id,'webhook-timestamp':timestamp,'webhook-signature':'v1,'+signature,
    }}));
  };
  assert.equal((await post('stale',600)).status,401);
  assert.equal(calls.length,0);
  assert.equal((await post('held')).status,503);
  assert.deepEqual(calls[0],{name:'phone_auth_sms_allowed',args:{p_auth:actor,p_phone:'14695550102'}});
  decision = {data:true,error:{code:'fixture-offline'}};
  assert.equal((await post('offline')).status,503);
  decision = {data:true};
  assert.equal((await post('offline')).status,503);
  assert.equal(sends.length,0);
  assert.equal((await post('ok')).status,200);
  assert.equal((await post('ok')).status,200);
  assert.deepEqual(sends,[{kind:'authSms',phone:'+14695550102'}]);
});

test('login session survives a withheld, opted-out or unavailable SMS check and sends only with current approval', async () => {
  const state = { sessions: 0, sends: 0, optedOut: false, decision: {data:false} };
  const user = { id: 'actor', phone: '+14695550101' };
  const db = {
    auth: { getUser: async () => ({data:{ user }}) },
    rpc: async (name, params) => {
      if (name === 'record_account_login_session') {
        state.sessions++;
        return { data: { session_id: 'session' } };
      }
      assert.equal(name, 'my_login_sms_contact_safe');
      assert.equal(params.p_phone, user.phone);
      return state.decision;
    },
    from: table => {
      if (table === 'account_login_activity') return {insert: async () => ({ error: null })};
      assert.equal(table, 'account_security_preferences');
      return {select: () => ({eq: () => ({maybeSingle: async () => ({data: {sms_login_alerts_enabled: !state.optedOut}})})})};
    },
  };
  const security = load('lib/account-security.ts', {
    '@/lib/account-security-shared': { isAccountLoginSessionId: () => true, getLoginRequestSnapshot: () => ({}) },
    '@/lib/supabase/server': { createUserScopedSupabaseServerClient: () => db },
    '@/lib/users/current-user': { getKingUserForAuthUser: async () => user },
    '@/lib/login-sms-alerts': { sendLoginSmsAlert: async ({phone}) => { assert.equal(phone,user.phone); state.sends++; return {ok:true}; } },
  });
  const login = () => security.recordAccountLoginForSession({accessToken: 'fixture',sessionId:'session',requestHeaders:{}});
  await login();
  state.decision = { data: true, error: {message:'check unavailable'} };
  await login();
  state.decision = { data: true }; state.optedOut = true;
  await login();
  assert.equal(state.sends, 0);
  state.optedOut = false;
  await login();
  assert.equal(state.sessions, 4);
  assert.equal(state.sends, 1);
});

test('staff search and create both reject ambiguous rows and a second unmatched contact before any write or delivery', async () => {
  const phone = '+14695550101', email = 'two@example.invalid';
  const input = {phone,email,mode:'existing_account',account_user_id:'a'};
  const rows = [
    { account_user_id:'a',match_type:'phone' }, { account_user_id:'b',match_type:'email' },
  ];
  const db = {rpc: async () => ({data:rows}),from: () => { throw new Error('No invite should be written'); }};
  const staff = load('lib/staff-salon-connections.ts', {
    '@/lib/current-context': {
      getCurrentBusinessContext: async () => ({user:{ id:'owner' },currentSalon:{ id:'salon' },currentAccount:{id:'business'}}),
      isSalonManageContext: () => true,
    },
    '@/lib/permissions': { hasPermission: async () => true },
    '@/lib/supabase/server': { createAuthenticatedSupabaseServerClient: async () => db },
    '@/lib/staff-connection-normalization': load('lib/staff-connection-normalization.ts', {
      '@/lib/phone-normalization': load('lib/phone-normalization.ts'),
    }),
  });
  assert.deepEqual(await staff.searchStaffAccountExact(input), { status:'ambiguous' });
  await assert.rejects(staff.createSalonStaffInvite(input), /More than one account matched/);
  rows.pop();
  assert.deepEqual(await staff.searchStaffAccountExact(input), { status:'not_found' });
  await assert.rejects(staff.createSalonStaffInvite(input), /Account was not found/);
  assert.equal((await staff.searchStaffAccountExact({phone})).status, 'found');
  rows[0].match_type = 'email_phone';
  assert.equal((await staff.searchStaffAccountExact(input)).status, 'found');
});
