'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { rendererSessionRequest } = require('../policy.cjs');

const origin = 'https://fixture.invalid';
function rendererRequest({ target = origin, initiator = origin, method = 'POST', headers = {}, credentials = 'same-origin', signal } = {}) {
  const request = new Request(target + '/api/pos/workstation', {
    method, headers, credentials, signal,
    ...(!['GET', 'HEAD'].includes(method) ? { body: JSON.stringify({ action: 'customerAction', command: 'phone', input: { name: 'Synthetic Nguyễn', phone: '4145550102' } }) } : {}),
  });
  if (initiator !== undefined) Object.defineProperty(request, 'initiatorOrigin', { value: initiator });
  return request;
}

test('same-origin renderer mutations retain their body and headers and reach the origin guard', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const request = rendererRequest({ method, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'synthetic-request', 'Next-Action': 'synthetic-action' } });
    const body = await request.clone().text();
    const forwarded = rendererSessionRequest(request, origin);
    assert.equal(forwarded.url, request.url);
    assert.equal(forwarded.method, method);
    assert.equal(forwarded.credentials, 'include');
    assert.equal(forwarded.headers.get('Origin'), origin);
    assert.equal(forwarded.headers.get('Content-Type'), 'application/json');
    assert.equal(forwarded.headers.get('X-Request-Id'), 'synthetic-request');
    assert.equal(forwarded.headers.get('Next-Action'), 'synthetic-action');
    assert.equal(await forwarded.text(), body);
    assert.equal(request.headers.has('Origin'), false, 'input headers are not rewritten');
  }
});

test('GET and HEAD retain their normal origin-less request semantics', () => {
  for (const method of ['GET', 'HEAD']) {
    const forwarded = rendererSessionRequest(rendererRequest({ method }), origin);
    assert.equal(forwarded.method, method);
    assert.equal(forwarded.credentials, 'include');
    assert.equal(forwarded.headers.has('Origin'), false);
  }
});

test('explicit Origin values are preserved, including null, foreign and empty values', () => {
  for (const explicitOrigin of [origin, 'null', 'https://foreign.invalid', '']) {
    const forwarded = rendererSessionRequest(rendererRequest({ headers: { Origin: explicitOrigin } }), origin);
    assert.equal(forwarded.headers.has('Origin'), true);
    assert.equal(forwarded.headers.get('Origin'), explicitOrigin);
  }
});

test('unknown, opaque, foreign and lookalike initiators do not receive an Origin assertion', () => {
  for (const initiator of [undefined, null, 'null', '', 'https://foreign.invalid', origin + '.foreign.invalid', origin + '/', 'http://fixture.invalid']) {
    const request = rendererRequest({ initiator: initiator === undefined ? null : initiator });
    if (initiator === undefined) {
      const unannotated = new Request(origin + '/api/pos/workstation', { method: 'POST', body: '{}' });
      assert.equal(rendererSessionRequest(unannotated, origin).headers.has('Origin'), false);
    } else {
      assert.equal(rendererSessionRequest(request, origin).headers.has('Origin'), false, String(initiator));
    }
  }
});

test('foreign targets retain the original request, credentials and explicit headers', async () => {
  for (const target of ['https://foreign.invalid', 'https://fixture.invalid.foreign.invalid', 'http://fixture.invalid', 'https://fixture.invalid:8443']) {
    const request = rendererRequest({ target, credentials: 'omit', headers: { Origin: 'null', 'X-Request-Id': 'foreign-request' } });
    const body = await request.clone().text();
    const forwarded = rendererSessionRequest(request, origin);
    assert.equal(forwarded, request);
    assert.equal(forwarded.credentials, 'omit');
    assert.equal(forwarded.headers.get('Origin'), 'null');
    assert.equal(await forwarded.text(), body);
  }
});

test('forwarding introduces no staff/customer credential headers and preserves cancellation', () => {
  const controller = new AbortController();
  const forwarded = rendererSessionRequest(rendererRequest({ signal: controller.signal }), origin);
  assert.equal(forwarded.headers.has('Cookie'), false);
  assert.equal(forwarded.headers.has('Authorization'), false);
  assert.equal(forwarded.signal.aborted, false);
  controller.abort();
  assert.equal(forwarded.signal.aborted, true);
});
