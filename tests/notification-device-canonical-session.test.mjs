import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require = createRequire(import.meta.url), ts = require('typescript');
const root = process.env.REYLUMI_SOURCE_ROOT || process.cwd();
const actor = '11111111-1111-4111-8111-111111111111', authSession = '22222222-2222-4222-8222-222222222222', canonicalLogin = '33333333-3333-4333-8333-333333333333', staleCookie = '44444444-4444-4444-8444-444444444444';
function load(file, dependencies = {}) {
  const exports = {}, code = ts.transpileModule(readFileSync(resolve(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, module: { exports }, require: name => { assert.ok(Object.hasOwn(dependencies, name), 'Unapproved fixture dependency ' + name); return dependencies[name]; }, Request, Response, Headers, URL, Buffer, AbortController, AbortSignal, TextDecoder, Uint8Array, setTimeout, clearTimeout, process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-never-sent' } } }, { filename: file });
  return exports;
}
const body = load('lib/request-body.ts'), origin = load('lib/request-origin.ts');
function fixture({ state = { allowed: true, registered: true, session_id: canonicalLogin }, stateError = null, claim = authSession } = {}) {
  const calls = [], admin = []; let authReads = 0;
  const client = { rpc: async (name, args, options) => {
    calls.push({ name, args, options });
    if (name === 'current_public_user_id') return { data: actor, error: null };
    if (name === 'reylumi_account_session_state') return { data: state, error: stateError };
    throw Error('Unexpected authenticated RPC ' + name);
  } };
  const route = load('app/api/notifications/devices/route.ts', {
    '@/lib/request-origin': origin, '@/lib/request-body': body,
    '@/lib/supabase/server': { createAuthenticatedSupabaseServerClient: async () => { authReads++; return client; }, getAccessTokenFromRequest: async () => 'fixture.' + Buffer.from(JSON.stringify({ session_id: claim })).toString('base64url') + '.signature' },
    '@supabase/supabase-js': { createClient: (url, key) => { assert.equal(url, 'https://fixture.invalid'); assert.equal(key, 'synthetic-never-sent'); return { rpc: async (name, args) => { admin.push({ name, args }); return { error: null }; } }; } }
  });
  const input = { installationId: '55555555-5555-4555-8555-555555555555', token: 'a'.repeat(64), environment: 'development', authorization: 'authorized', appVersion: 'fixture' };
  const post = patch => route.POST(new Request('https://fixture.test/api/notifications/devices', { method: 'POST', headers: { origin: 'https://fixture.test', 'content-type': 'application/json', cookie: 'kingpos-login-session-id=' + staleCookie }, body: JSON.stringify({ ...input, ...patch }) }));
  return { calls, admin, authReads: () => authReads, post };
}
test('device registration uses canonical verified login and verified-token Auth session; stale tracking cookie has no authority', async () => {
  const f = fixture(), response = await f.post();
  assert.equal(response.status, 200);
  assert.equal(f.admin.length, 1);
  assert.equal(f.admin[0].args.p_user, actor);
  assert.equal(f.admin[0].args.p_login_session, canonicalLogin);
  assert.equal(f.admin[0].args.p_auth_session, authSession);
  assert.equal(f.calls[1].name, 'reylumi_account_session_state');
  assert.equal(f.calls[1].options.get, true);
});
test('denied, unregistered or malformed canonical sessions never reach the service broker', async () => {
  for (const state of [{ allowed: false, registered: true, session_id: canonicalLogin }, { allowed: true, registered: false, session_id: authSession }, { allowed: true, registered: true, session_id: 'bad' }]) {
    const f = fixture({ state }); assert.equal((await f.post()).status, 401); assert.equal(f.admin.length, 0);
  }
  const malformedClaim = fixture({ claim: [authSession] });
  assert.equal((await malformedClaim.post()).status, 401); assert.equal(malformedClaim.admin.length, 0);
});
test('canonical session service unavailability remains503 without registering a partial identity', async () => {
  const f = fixture({ stateError: { code: 'upstream-unavailable' } });
  assert.equal((await f.post()).status, 503); assert.equal(f.admin.length, 0);
});
test('caller-supplied person/session IDs are rejected before authentication or service work', async () => {
  const f = fixture(); assert.equal((await f.post({ loginSessionId: staleCookie })).status, 400);
  assert.equal(f.authReads(), 0); assert.equal(f.admin.length, 0);
});
