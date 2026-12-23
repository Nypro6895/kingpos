import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

function load(path, deps = {}, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, { exports, require: name => {
    if (!(name in deps)) throw Error(`Unexpected dependency: ${name}`);
    return deps[name];
  }, Error, Object, Set, WeakSet, Response, Request, Headers, console, ...globals });
  return exports;
}
const id = '349e4a31-7879-4bd0-b858-818c7f17ec6d';
const diagnostics = load('lib/explore-error-diagnostics.ts');

test('reports preserve correlation and code locations without raw private error text', () => {
  const error = Object.assign(new TypeError('Cannot read properties of private@example.com?token=secret'), {
    digest: `explore:${id}`, stack: 'TypeError: secret\n at https://private.example/_next/static/chunks/abc-123.js:34:56?token=secret',
  });
  const summary = diagnostics.summarizeExploreError(error);
  assert.equal(summary.kind, 'property-access');
  assert.equal(summary.frame, '_next/static/chunks/abc-123.js:34:56');
  const report = diagnostics.parseExploreBrowserReport({ ...summary, digest: error.digest, reportId: id,
    message: error.message, cookie: 'secret', requestId: 'forged' });
  assert.equal(report.requestId, id);
  assert.equal(report.digest, `explore:${id}`);
  assert.doesNotMatch(JSON.stringify(report), /secret|private|cookie|message|forged/);
  assert.equal(diagnostics.summarizeExploreError(new TypeError('undefined is not an object')).kind, 'property-access');
  assert.equal(diagnostics.exploreErrorDigest({ digest: '<script>secret</script>' }), null);
  assert.equal(diagnostics.parseExploreBrowserReport({ reportId: 'invalid', name: 'Error', kind: 'render' }), null);
  assert.equal(diagnostics.parseExploreBrowserReport({ reportId: id, name: 'Error', kind: 'render', digest: '123456' }).requestId, null);
});

test('server read errors keep digest/request correlation through nested reads and redirects remain redirects', async () => {
  const logs = [], redirect = Object.assign(new Error('NEXT_REDIRECT'), { control: true });
  const runtime = load('lib/explore-error-server.ts', {
    'server-only': {}, 'next/navigation': { unstable_rethrow: error => { if (error.control) throw error; } },
    './explore-error-diagnostics': diagnostics,
  }, { console: { error: text => logs.push(JSON.parse(text)) } });
  const failure = Object.assign(new Error('private query'), { name: 'ReadConnectionError', kind: 'timeout' });
  await assert.rejects(runtime.traceExploreRead('startup', id, () => runtime.traceExploreRead('routing', id, async () => { throw failure; })),
    error => error === failure && error.digest === `explore:${id}`);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].phase, 'routing');
  assert.equal(logs[0].kind, 'timeout');
  assert.equal(logs[0].requestId, id);
  assert.doesNotMatch(JSON.stringify(logs), /private query/);
  await assert.rejects(runtime.traceExploreRead('startup', id, async () => { throw redirect; }), error => error === redirect);
  assert.equal(logs.length, 1);
  assert.equal(await runtime.traceExploreRead('startup', id, async () => 42), 42);
});

test('framework error hook correlates errors and excludes unrelated routes and private values', () => {
  const logs = [];
  const hook = load('instrumentation.ts', { '@/lib/explore-error-diagnostics': diagnostics }, {
    console: { error: text => logs.push(JSON.parse(text)) },
  }).onRequestError;
  const error = Object.assign(new Error('customer secret'), { digest: `explore:${id}` });
  hook(error, { path: '/explore?q=secret', headers: { cookie: 'secret' } }, { routeType: 'render' });
  assert.equal(logs[0].requestId, id);
  assert.equal(logs[0].digest, error.digest);
  assert.doesNotMatch(JSON.stringify(logs), /secret|cookie|\?q=/);
  hook(error, { path: '/other', headers: {} }, { routeType: 'render' });
  assert.equal(logs.length, 1);
});

test('the real proxy replaces forged request IDs, forwards correlation and does not retain IDs on unrelated routes', async () => {
  let generated = 0;
  class NextResponse {
    constructor(options) { this.forwarded = options?.request?.headers; this.headers = new Headers(); this.cookies = { set() {} }; }
    static next(options) { return new NextResponse(options); }
  }
  const runtime = load('proxy.ts', {
    'next/server': { NextResponse },
    '@/lib/browser-security-headers': { privateCapabilityResponseHeaders: () => [] },
    '@/lib/ios-client': { isReylumiIOSClient: () => false },
    '@/lib/owner-pos-entry': { ownerPosBrowserDestination: () => null },
    '@/lib/abuse-signals': { abuseSigningKey: () => null },
    '@/lib/supabase/refresh-session': { refreshRequestSession: async () => ({ unavailable: false, updates: [] }) },
    '@/lib/supabase/session-policy': {},
    '@/lib/app-local-command-trace-protocol': { stripAppLocalCommandTraceHeaders() {} },
    '@/lib/explore-error-diagnostics': diagnostics,
  }, { crypto: { randomUUID: () => `349e4a31-7879-4bd0-b858-${String(++generated).padStart(12, '0')}` } });
  const request = path => ({ nextUrl: { pathname: path }, method: 'GET', headers: new Headers({
    [diagnostics.EXPLORE_REQUEST_ID_HEADER]: 'forged', cookie: 'not logged',
  }), cookies: { get: () => undefined, toString: () => 'not logged' } });
  const first = await runtime.proxy(request('/explore'));
  const second = await runtime.proxy(request('/explore'));
  const key = diagnostics.EXPLORE_REQUEST_ID_HEADER;
  assert.equal(first.headers.get(key), first.forwarded.get(key));
  assert.ok(diagnostics.exploreRequestId(first.headers.get(key)));
  assert.notEqual(first.headers.get(key), second.headers.get(key));
  const other = await runtime.proxy(request('/help'));
  assert.equal(other.headers.get(key), null);
  assert.equal(other.forwarded.get(key), null);
});

test('retry uses the actual Next 16.4 callback, with a full reload fallback and once-per-error reporting', () => {
  let retryCalls = 0, reloadCalls = 0, reports = 0;
  const effects = [], ref = { current: null };
  const runtime = load('app/(app)/explore/error.tsx', {
    'react': { useEffect: fn => effects.push(fn), useRef: () => ref },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    '@/lib/explore-error-diagnostics': diagnostics,
    '@/lib/explore-error-client': { reportExploreBrowserError: () => reports++ },
  }, { crypto: { randomUUID: () => id }, window: { location: { reload: () => reloadCalls++ } } });
  const error = Object.assign(new Error('fixture'), { digest: `explore:${id}` });
  const tree = runtime.default({ error, retry: () => retryCalls++ });
  tree.props.children.find(child => child?.type === 'button').props.onClick();
  assert.equal(retryCalls, 1);
  effects[0](); effects[0](); assert.equal(reports, 1);
  runtime.default({ error }).props.children.find(child => child?.type === 'button').props.onClick();
  assert.equal(reloadCalls, 1);
});

test('anonymous browser endpoint bounds input, checks origin, drops arbitrary fields and tolerates logger failure', async () => {
  const body = load('lib/request-body.ts', {}, { TextDecoder, Uint8Array, setTimeout, clearTimeout });
  let admitted = 0;
  const logs = [];
  const api = load('app/api/explore/errors/route.ts', {
    '@/lib/csp-report': { createCspReportBudget: () => () => ++admitted <= 10 },
    '@/lib/explore-error-diagnostics': diagnostics, '@/lib/request-body': body,
    '@/lib/request-origin': { effectiveRequestOrigin: () => 'https://fixture.test' },
  }, { console: { warn: text => logs.push(JSON.parse(text)) } });
  const report = { reportId: id, digest: `explore:${id}`, name: 'Error', kind: 'render', message: 'private' };
  const request = (value = report, headers = {}) => new Request('https://fixture.test/api/explore/errors', {
    method: 'POST', headers: { origin: 'https://fixture.test', 'content-type': 'application/json', ...headers }, body: JSON.stringify(value),
  });
  assert.equal((await api.POST(request())).status, 204);
  assert.equal(logs[0].requestId, id);
  assert.doesNotMatch(JSON.stringify(logs), /private|message/);
  assert.equal((await api.POST(request(report, { origin: 'https://other.test' }))).status, 403);
  assert.equal((await api.POST(request(report, { 'sec-fetch-site': 'cross-site' }))).status, 403);
  assert.equal((await api.POST(request(report, { 'content-type': 'text/plain' }))).status, 415);
  assert.equal((await api.POST(request({}))).status, 400);
  assert.equal((await api.POST(request({ ...report, extra: 'x'.repeat(2048) }))).status, 413);
  const client = load('lib/explore-error-client.ts', { './explore-error-diagnostics': diagnostics }, {
    fetch: () => Promise.reject(new TypeError('offline')),
  });
  assert.doesNotThrow(() => client.reportExploreBrowserError(new Error('secret'), id));
  await new Promise(resolve => setImmediate(resolve));
});
