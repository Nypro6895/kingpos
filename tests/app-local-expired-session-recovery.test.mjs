import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const require = createRequire(import.meta.url), ts = require('typescript');
const origin = 'https://fixture.invalid', scope = 'v3:' + 'a'.repeat(64);
const requestId = '11111111-1111-4111-8111-111111111111';
const installation = '22222222-2222-4222-8222-222222222222';
function load(file, dependencies = {}) {
  const exports = {};
  const unavailable = new Proxy({}, { get: (_target, name) => { if (name === '__esModule') return false; return () => { throw Error('Unexpected dependency ' + String(name)); }; } });
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, Request, Response, Headers, URL, URLSearchParams, Uint8Array, TextDecoder, Buffer, console, process: { env: {} }, require: name => dependencies[name] ?? unavailable });
  return exports;
}
const originGuard = load('lib/request-origin.ts');
const timing = { measure: (_name, operation) => operation(), measureSync: (_name, operation) => operation(), finish: response => response };
function contextFixture({ token = null, user = null, unavailable = false, configured = true } = {}) {
  let leaseReads = 0;
  const business = { user, defaultRouteForCurrentContext: '/explore' };
  const api = load('app/api/app-local/context/route.ts', {
    'next/server': { connection: async () => {} },
    'next/headers': { headers: async () => new Headers() },
    '@/lib/read-request-timing': { createReadRequestTiming: () => timing },
    '@/lib/read-request-trace-protocol': { newReadRequestId: () => 'fixture' },
    '@/lib/read-context-scope': { runWithReadContext: operation => operation() },
    '@/lib/request-business-context': { getRequestBusinessContext: async () => { if (unavailable) throw Object.assign(Error('unavailable'), { status: 503 }); return business; } },
    '@/lib/supabase/server': { getAccessTokenFromRequest: async () => token, getSupabaseConfig: () => configured ? { supabaseUrl: 'https://backend.fixture.invalid', supabaseAnonKey: 'synthetic' } : null },
    '@/lib/experience-offline-policy': { getExperienceOfflinePath: path => path },
    '@/lib/app-local-portable-metadata': { APP_LOCAL_PORTABLE_ROUTES: [] },
    '@/lib/experience-context': { getExperienceContext: () => ({ authenticated: Boolean(user), viewerId: user?.id, scope }) },
    '@/app/api/experience/offline-context/route': { GET: async () => { leaseReads++; return Response.json({}); } },
    '@/lib/current-context': { isSalonManageContext: () => false },
  });
  return { read: () => api.GET(new Request(origin + '/api/app-local/context?path=/explore&generation=fixture-generation-123')), leaseReads: () => leaseReads };
}

test('rejected existing identity reaches HTTP401 before a guest lease can hide the native sign-in reset', async () => {
  const f = contextFixture({ token: 'synthetic-rejected-token' }), response = await f.read();
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(f.leaseReads(), 0);
});
test('ordinary token-free Explore guest remains a guest, while verified identity remains admitted', async () => {
  for (const options of [{}, { token: 'synthetic-valid-token', user: { id: 'fixture-user' } }]) {
    const f = contextFixture(options), response = await f.read();
    assert.equal(response.status, 200); assert.equal(f.leaseReads(), 1);
    assert.equal((await response.json()).context.authenticated, Boolean(options.user));
  }
});
test('an unknown auth outage still returns503, preserving unverified authority', async () => {
  const f = contextFixture({ token: 'synthetic-token', unavailable: true });
  assert.equal((await f.read()).status, 503); assert.equal(f.leaseReads(), 0);
});
test('missing auth configuration with an existing token stays503 instead of clearing native identity', async () => {
  const f = contextFixture({ token: 'synthetic-token', configured: false }), response = await f.read();
  assert.equal(response.status, 503); assert.equal(f.leaseReads(), 0);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

function shellFixture({ headerInstallation = installation } = {}) {
  const calls = [], changes = [];
  const current = new Headers({ cookie: 'fixture=own-session', 'x-reylumi-auth-unavailable': '1', 'x-reylumi-notification-installation': headerInstallation });
  const api = load('lib/app-local-shell-server.ts', {
    'server-only': {}, '@/lib/request-origin': originGuard,
    'next/headers': { headers: async () => current, cookies: async () => ({ set: value => changes.push(value) }) },
    './request-business-context': { getRequestBusinessContext: async () => { throw Error('Business gate must not run for logout'); } },
    '@/app/(app)/api/auth/logout/route': { POST: async incoming => {
      calls.push(incoming);
      assert.equal(originGuard.isSameOriginMutation(incoming), true);
      const response = Response.json({ redirectTo: '/login?message=You have been logged out.' });
      response.cookies = { getAll: () => [{ name: 'fixture', value: '', maxAge: 0 }] };
      return response;
    } },
  });
  const request = new Request(origin + '/api/app-local/command', { method: 'POST', headers: { origin } });
  return { api, request, calls, changes };
}
test('empty-args shell logout forwards only current cookies and a fixed original handler despite a stale workspace', async () => {
  const f = shellFixture(), result = await f.api.runAppLocalShellCommand('shell.logout', {}, f.request, scope);
  assert.equal(result.handled, true); assert.equal(result.data.status, 200); assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, origin + '/api/auth/logout');
  assert.equal(f.calls[0].headers.get('cookie'), 'fixture=own-session');
  assert.equal(f.calls[0].headers.get('x-reylumi-notification-installation'), installation);
  assert.equal(f.changes[0].name, 'fixture');
});
test('shell logout rejects cross-origin and caller-supplied identities before invoking logout', async () => {
  const f = shellFixture();
  await assert.rejects(f.api.runAppLocalShellCommand('shell.logout', {}, new Request(origin + '/api/app-local/command', { method: 'POST', headers: { origin: 'https://attacker.invalid' } }), scope), error => error.status === 403);
  await assert.rejects(f.api.runAppLocalShellCommand('shell.logout', { installationId: installation }, f.request, scope), error => error.status === 400);
  assert.equal(f.calls.length, 0);
  const invalid = shellFixture({ headerInstallation: 'not-an-installation' });
  await invalid.api.runAppLocalShellCommand('shell.logout', {}, invalid.request, scope);
  assert.equal(invalid.calls[0].headers.get('x-reylumi-notification-installation'), null);
});

function commandFixture() {
  let authReads = 0, logoutCalls = 0;
  class AuthAvailabilityError extends Error {}
  class AppLocalUploadError extends Error {}
  const trace = { ...timing, run: operation => operation(), setCommand() {}, failure() {}, error() {}, thrown() {}, proxyUnavailable: true };
  const api = load('app/api/app-local/command/route.ts', {
    '@/lib/request-origin': originGuard,
    'next/server': { connection: async () => {} },
    'next/headers': { headers: async () => { authReads++; return new Headers({ 'x-reylumi-auth-unavailable': '1' }); } },
    '@/lib/app-local-scope-id': load('lib/app-local-scope-id.ts'),
    '@/lib/app-local-command-trace': { createAppLocalCommandTrace: () => trace },
    '@/lib/supabase/auth-rest': { AuthAvailabilityError },
    '@/lib/app-local-upload-server': { AppLocalUploadError },
    '@/lib/app-local-shell-server': { runAppLocalShellCommand: async name => { assert.equal(name, 'shell.logout'); logoutCalls++; return { handled: true, data: { status: 200, body: '{}' } }; } },
  });
  return { send: (patch = {}, headers = {}) => api.POST(new Request(origin + '/api/app-local/command', { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ name: 'shell.logout', scope, requestId, args: {}, ...patch }) })), authReads: () => authReads, logoutCalls: () => logoutCalls };
}
test('only the structurally valid explicit logout command skips unavailable account/workspace reads', async () => {
  const f = commandFixture();
  assert.equal((await f.send()).status, 200); assert.equal(f.authReads(), 0); assert.equal(f.logoutCalls(), 1);
  assert.equal((await f.send({ name: 'shell.switch-workspace' })).status, 503);
  assert.equal(f.authReads(), 1); assert.equal(f.logoutCalls(), 1);
});
test('logout escape retains request origin, JSON, request-id, scope and empty argument checks', async () => {
  const f = commandFixture();
  for (const [patch, headers, status] of [[{}, { origin: 'https://attacker.invalid' }, 403], [{}, { 'content-type': 'text/plain' }, 403], [{ requestId: 'bad' }, {}, 400], [{ scope: 'bad' }, {}, 400], [{ args: { cookie: 'forged' } }, {}, 400]]) {
    assert.equal((await f.send(patch, headers)).status, status);
  }
  assert.equal(f.authReads(), 0); assert.equal(f.logoutCalls(), 0);
});
