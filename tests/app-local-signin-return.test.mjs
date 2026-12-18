import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// The prompt must not infer either a completed login or a visible return
// from the ordinary openOnline acknowledgement.
function hostFixture() {
  const window = new EventTarget();
  const calls = [];
  window.__reylumiAppLocalContext = { version: 1, scopeEpoch: 1, generation: 'original', nonce: 'fixture' };
  window.__reylumiAppLocalTransport = { request(message) {
    const pending = Promise.withResolvers();
    calls.push({ message, ...pending });
    return pending.promise;
  } };
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync('lib/app-local-host.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    window, exports, URL, crypto, clearTimeout, setTimeout,
    require: name => name === './app-local-availability' ? { nativeAvailable: () => true } : {},
  });
  return { host: exports.getAppLocalHost(), window, calls };
}

test('hosted sign-in acknowledges only the original local login path, without a context read or return event', async () => {
  const { host, calls, window } = hostFixture();
  let visible = 0;
  window.addEventListener('reylumi:app-local-return-visible', () => visible++);
  const path = '/login?next=%2Fstaff%2Ftoday%3Fday%3Dtoday';
  const opened = host.openOnline(path);
  assert.equal(calls[0].message.kind, 'online');
  assert.equal(calls[0].message.name, 'open');
  assert.equal(calls[0].message.args.path, path);
  calls[0].resolve({ ok: true });
  await opened;
  assert.equal(visible, 0);
  assert.equal(calls.length, 1);
  assert.equal(window.__reylumiHostedReturn, undefined);
  for (const external of ['//example.invalid/login', 'https://example.invalid/login', '/\\example.invalid']) {
    assert.throws(() => host.openOnline(external));
  }
  assert.equal(calls.length, 1);
});

test('a late opening acknowledgement after host rotation rejects without replaying the newer attempt', async () => {
  const { host, calls, window } = hostFixture();
  const first = host.openOnline('/login?next=%2Fstaff%2Ftoday');
  window.__reylumiAppLocalContext = { version: 1, scopeEpoch: 2, generation: 'guest', nonce: 'new' };
  const second = host.openOnline('/login?next=%2Fstaff%2Ftoday');
  calls[0].resolve({ ok: true });
  await assert.rejects(first, /account has changed/i);
  calls[1].resolve({ ok: true });
  await second;
  assert.deepEqual(calls.map(c => c.message.scopeEpoch), [1, 2]);
});
