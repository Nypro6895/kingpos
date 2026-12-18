import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

// Exercise the real resource cache, scheduler, privacy events and hook effects.
// Control only the native boundary and when a retained reader attaches/detaches.
const adapters = {
  './app-local-host': 'export const getAppLocalHost = () => window.host;',
  react: `
    export const useEffect = effect => { window.release = effect(); };
    export const useCallback = callback => callback;
    export const useSyncExternalStore = (_, snapshot) => snapshot();
  `,
};
const compiled = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export * from './lib/app-local-resource';
      export * from './lib/staff-customer-contact-privacy';
    `,
  },
  bundle: true, platform: 'browser', format: 'cjs', write: false, define: { 'process.env': '{}' },
  alias: { '@': process.cwd() },
  plugins: [{ name: 'local-reader', setup(api) {
    api.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(adapters, path) ? { path, namespace: 'fixture' } : undefined);
    api.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: adapters[path] }));
  } }],
});
const turn = () => new Promise(resolve => setImmediate(resolve));
const scope = 'staff-scope', schedule = 'staff.schedule', work = 'staff.my-work';
const data = { customerName: 'Fixture', customerPhone: 'synthetic', customerContactVisible: true, total: 50 };
function fixture() {
  const window = new EventTarget(), document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const navigator = { onLine: true }, requests = [];
  window.host = {
    isNative: true, cache: async () => null,
    read(name, args, options) {
      const { promise, resolve } = Promise.withResolvers();
      requests.push({ name, args, ...options, reply(patch = {}) {
        resolve({ schemaVersion: 1, status: 200, scope: options.scope, updatedAt: Date.now(), etag: 'projection', data, ...patch });
      } });
      return promise; // Deliberately allow a late response after abort.
    },
  };
  const module = { exports: {} };
  new Function('module', 'window', 'document', 'navigator', compiled.outputFiles[0].text)(module, window, document, navigator);
  const api = module.exports;
  const event = (type, owner) => window.dispatchEvent(new CustomEvent(type, { detail: { scope: owner } }));
  return {
    api, requests, navigator, document,
    attach(name = schedule, owner = scope) {
      api.useAppLocalResource(owner, name);
      return window.release;
    },
    state: (name = schedule, owner = scope) => api.peekAppLocalResource(owner, name),
    off() { api.withdrawStaffCustomerContacts(scope); event(api.STAFF_CONTACTS_WITHDRAWN_EVENT, scope); },
    verify(owner = scope) { api.verifyStaffCustomerContacts(owner); event(api.STAFF_CONTACTS_VERIFIED_EVENT, owner); },
  };
}

for (const name of [schedule, work]) {
  test(name + ' coalesces policy hints, fences an older read and keeps the newly authorized projection', async () => {
    const f = fixture();
    f.off();
    f.attach(name);
    await turn();
    assert.equal(f.requests.length, 1);
    f.verify('other-scope');
    assert.equal(f.requests[0].signal.aborted, false);
    f.verify();
    f.verify();
    await turn();
    assert.equal(f.requests[0].signal.aborted, true);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[1].etag, undefined);
    f.requests[1].reply();
    await turn();
    f.requests[0].reply({ updatedAt: Date.now() + 1000, data: { customerPhone: 'late' } });
    await turn();
    assert.deepEqual(f.state(name).data, data);
    assert.equal(f.requests.length, 2);
  });
}

test('a masked early response cannot cause a conditional 304 when access is verified', async () => {
  const f = fixture();
  f.off();
  f.attach();
  await turn();
  f.requests[0].reply();
  await turn();
  assert.deepEqual(f.state().data, { ...data, customerPhone: null, customerContactVisible: false });
  f.verify();
  await turn();
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].etag, undefined);
  f.requests[1].reply();
  await turn();
  assert.deepEqual(f.state().data, data);
});

test('a retained masked schedule waits until active, then rechecks without its old validator', async () => {
  const f = fixture();
  f.off();
  const hide = f.attach();
  await turn();
  f.requests[0].reply();
  await turn();
  hide();
  f.verify();
  await turn();
  assert.equal(f.requests.length, 1);
  assert.equal(f.state().data.customerName, data.customerName);
  f.attach();
  await turn();
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].etag, undefined);
  f.requests[1].reply();
  await turn();
  assert.deepEqual(f.state().data, data);
});

for (const outcome of ['withdraw', 'offline', 'hidden', 'detached', 'reset']) {
  test('a pending policy-only refresh does not restart after ' + outcome, async () => {
    const f = fixture();
    f.off();
    const detach = f.attach();
    await turn();
    f.verify();
    if (outcome === 'withdraw') f.off();
    if (outcome === 'offline') f.navigator.onLine = false;
    if (outcome === 'hidden') f.document.visibilityState = 'hidden';
    if (outcome === 'detached') detach();
    if (outcome === 'reset') f.api.resetAppLocalResources(scope);
    f.requests[0].reply();
    await turn();
    assert.equal(f.requests.length, 1);
    assert.equal(f.state()?.data, undefined);
  });
}

test('an independent invalidation survives policy withdrawal and still redacts the result', async () => {
  const f = fixture();
  f.off();
  f.attach();
  await turn();
  const invalidation = f.api.invalidateAppLocalResource(scope, schedule);
  f.verify();
  f.off();
  await turn();
  assert.equal(f.requests.length, 2);
  f.requests[1].reply();
  await invalidation;
  assert.deepEqual(f.state().data, { ...data, customerPhone: null, customerContactVisible: false });
});

test('verification leaves other scopes and unrelated readers alone', async () => {
  const f = fixture();
  f.attach(schedule, 'other-scope');
  f.attach('staff.workday');
  await turn();
  assert.equal(f.requests.length, 2);
  f.verify();
  await turn();
  assert.equal(f.requests.length, 2);
  for (const request of f.requests) {
    assert.equal(request.signal.aborted, false);
    request.reply();
  }
});

test('a second withdrawal prevents an already restarted read restoring contacts', async () => {
  const f = fixture();
  f.off();
  f.attach();
  await turn();
  f.requests[0].reply();
  await turn();
  f.verify();
  await turn();
  f.off();
  f.requests[1].reply();
  await turn();
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.state().data, { ...data, customerPhone: null, customerContactVisible: false });
});
