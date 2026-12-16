import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as crypto from 'node:crypto';

function load(file, require = () => ({}), globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require, Response, Request, Headers, URL, URLSearchParams, AbortSignal, AbortController, DOMException, TextEncoder, Map, Set, Promise, setTimeout, clearTimeout, ...globals });
  return exports;
}
const { createPortableWorkspaceReader } = load('lib/portable-workspace-read.ts');
const { portableWorkspaceResponse } = load('lib/portable-workspace-response.ts', name => name === 'node:crypto' ? crypto : {});
const tick = () => new Promise(resolve => setImmediate(resolve));

test('reference refresh and logout cancellation work without AbortSignal.any or timeout', async () => {
  const { createPortableWorkspaceReader: create } = load('lib/portable-workspace-read.ts', undefined, { AbortSignal: {} });
  let pending = false;
  const reader = create('older-browser', async (_url, options) => {
    if (!pending) return Response.json({ services: [] });
    return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await reader.read('catalog'))), { services: [] });
  pending = true;
  const request = reader.read('staff');
  const rejection = assert.rejects(request, { name: 'AbortError' });
  await tick(); reader.dispose(); await rejection;
  assert.equal(reader.snapshot().pending, 0);
});

test('conditional references transfer zero JSON bytes while rechecking server authority on every read', async () => {
  let authorized = true, checks = 0, label = 'Service';
  const transport = async (url, options) => {
    checks++;
    if (!authorized) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    return portableWorkspaceResponse(new Request('http://127.0.0.1' + url, options), { services: Array.from({ length: 100 }, (_, id) => ({ id, name: label + id })) }, true);
  };
  const reader = createPortableWorkspaceReader('salon:pos:generation:device', transport);
  const first = await reader.read('catalog');
  const bytes = reader.snapshot().receivedBytes;
  assert.equal(first.services.length, 100);
  assert.ok(bytes > 2000);
  assert.deepEqual(await reader.read('catalog'), first);
  assert.equal(checks, 2, 'a 304 is still authorized on the server');
  assert.equal(reader.snapshot().receivedBytes, bytes);
  assert.equal(reader.snapshot().notModified, 1);
  label = 'Updated';
  assert.equal((await reader.read('catalog')).services[0].name, 'Updated0');
  authorized = false;
  await assert.rejects(reader.read('catalog'), error => error.status === 401);
  assert.equal(checks, 4, 'cached references cannot bypass revocation');
  reader.dispose();
});

test('simultaneous identical targeted reads join, but later operational reads always reach the server', async () => {
  let resolve, calls = 0;
  const reader = createPortableWorkspaceReader('identity-a', async () => {
    calls++; return new Promise(done => { resolve = () => done(Response.json({ staff: [{ id: 'one' }] })); });
  });
  const one = reader.read('staff', { ids: ['b', 'a', 'a'] });
  const two = reader.read('staff', { ids: ['a', 'b'] });
  await tick(); assert.equal(calls, 1); resolve();
  assert.deepEqual(await one, await two);
  assert.equal(reader.snapshot().joined, 1);
  const later = reader.read('staff', { ids: ['b', 'a'] });
  await tick(); assert.equal(calls, 2); resolve(); await later;
  reader.dispose();
});

test('financial snapshots are never reused or sent conditional reference headers', async () => {
  let calls = 0;
  const reader = createPortableWorkspaceReader('identity-a', async (_url, options) => {
    assert.deepEqual(Object.keys(options.headers), ['X-Reylumi-Portable-Identity']);
    return Response.json({ total: ++calls }, { headers: { ETag: '"same"' } });
  });
  assert.equal((await reader.read('report', { date: '2026-12-15' })).total, 1);
  assert.equal((await reader.read('report', { date: '2026-12-15' })).total, 2);
  reader.dispose();
});

test('logout fences an ignored-abort reply, including effect reattachment for the same identity', async () => {
  let complete;
  const reader = createPortableWorkspaceReader('old-identity', async () => new Promise(resolve => { complete = resolve; }));
  const request = reader.read('settings');
  const rejection = assert.rejects(request, { name: 'AbortError' });
  await tick(); reader.dispose(); reader.resume();
  complete(Response.json({ privateSettings: 'old-session' }));
  await rejection;
  assert.equal(reader.snapshot().pending, 0);
  reader.dispose();
});

test('a different identity never inherits a reference validator or value', async () => {
  const transport = async (_url, options) => {
    assert.deepEqual(Object.keys(options.headers), ['X-Reylumi-Portable-Identity']);
    return Response.json({ settings: {} }, { headers: { ETag: '"validator"' } });
  };
  const first = createPortableWorkspaceReader('one', transport);
  await first.read('settings'); first.dispose();
  const next = createPortableWorkspaceReader('two', transport);
  await next.read('settings'); next.dispose();
});

test('failed reads preserve no stale success and all HTTP responses prohibit shared caching', async () => {
  let fail = false;
  const reader = createPortableWorkspaceReader('one', async (url, options) => fail ? Response.json({}, { status: 503 }) : portableWorkspaceResponse(new Request('http://localhost' + url, options), { settings: {} }, true));
  await reader.read('settings'); fail = true;
  await assert.rejects(reader.read('settings'), error => error.status === 503);
  const response = portableWorkspaceResponse(new Request('http://localhost'), { staff: [] });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('vary'), 'Cookie');
  assert.equal(response.headers.get('etag'), null);
  reader.dispose();
});

test('workspace HTTP route authorizes before conditional responses and rejects malformed targeted roster requests', async () => {
  let calls = 0, permitted = true;
  const actions = {
    async getPortableWorkspaceCatalog() { calls++; if (!permitted) throw Error('denied'); return [{ id: 'one' }]; },
    async getPortableWorkspaceStaff(ids) { calls++; return { staff: ids ?? ['whole-roster'] }; },
  };
  const route = load('app/api/pos/portable/workspace/route.ts', name => name === 'next/server' ? { NextResponse: Response }
    : name.endsWith('/actions') ? actions : name.endsWith('portable-workspace-response') ? { portableWorkspaceResponse } : {});
  const first = await route.GET(new Request('http://localhost/api/pos/portable/workspace?resource=catalog'));
  assert.equal(first.status, 200);
  const second = await route.GET(new Request('http://localhost/api/pos/portable/workspace?resource=catalog', { headers: { 'If-None-Match': first.headers.get('etag') } }));
  assert.equal(second.status, 304); assert.equal(calls, 2);
  permitted = false;
  const denied = await route.GET(new Request('http://localhost/api/pos/portable/workspace?resource=catalog', { headers: { 'If-None-Match': first.headers.get('etag') } }));
  assert.equal(denied.status, 503); assert.equal(calls, 3);
  const malformed = await route.GET(new Request('http://localhost/api/pos/portable/workspace?resource=staff&ids=broken'));
  assert.equal(malformed.status, 400); assert.equal(calls, 3, 'invalid subset cannot expand into a full read');
  const unknown = await route.GET(new Request('http://localhost/api/pos/portable/workspace?resource=unknown'));
  assert.equal(unknown.status, 400); assert.equal(calls, 3);
});

test('a retained document cannot consume a different POS identity after shared cookies change', async () => {
  const original = JSON.stringify(['salon-a:key-a', 'generation-a', 'device-a']);
  let current = original, catalogReads = 0;
  const actions = {
    async getPortableWorkspaceReadIdentity() { return current; },
    async getPortableWorkspaceCatalog() { catalogReads++; return [{ name: current === original ? 'Original salon' : 'Other salon' }]; },
  };
  const route = load('app/api/pos/portable/workspace/route.ts', name => name === 'next/server' ? { NextResponse: Response }
    : name.endsWith('/actions') ? actions : name.endsWith('portable-workspace-response') ? { portableWorkspaceResponse } : {});
  const reader = createPortableWorkspaceReader(original, (url, options) => route.GET(new Request('http://localhost' + url, options)));
  assert.equal((await reader.read('catalog')).services[0].name, 'Original salon');
  current = JSON.stringify(['salon-b:key-b', 'generation-b', 'device-b']);
  await assert.rejects(reader.read('catalog'), error => error.status === 409);
  assert.equal(catalogReads, 1, 'reject the identity switch before reading or returning a conditional reference');
  reader.dispose();
});
