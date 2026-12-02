import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Execute the actual helper and existing worker; only the external service and
// mail boundaries are replaced. There is no live project, credential or fetch.
const built = await build({ stdin: { contents: "export * from './lib/account-erasure-worker'; export * from './lib/portable-workstation-retention';", resolveDir: process.cwd(), sourcefile: 'retention-worker-fixture.ts' }, bundle: true, platform: 'node', format: 'esm', write: false, plugins: [{ name: 'no-provider-access', setup(build) {
  build.onResolve({ filter: /^(server-only|@supabase\/supabase-js)$/ }, args => ({ path: args.path, namespace: 'test-boundary' }));
  build.onResolve({ filter: /^\.\/support-email$/ }, () => ({ path: 'mail', namespace: 'test-boundary' }));
  build.onLoad({ filter: /.*/, namespace: 'test-boundary' }, ({ path }) => ({ contents: path === 'server-only' ? '' : path === 'mail' ? 'export function getSupportEmailConfig(){throw Error("unexpected mail")} export function sendSupportEmail(){throw Error("unexpected mail")}' : 'export function createClient(){return globalThis.__retentionWorkerClient}' }));
} }] });
const { cleanupPortableWorkstationTransients, runAccountErasures } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

test('retention helper accepts only sanitized versioned counts and never leaks service error data', async () => {
  const calls = [];
  const client = result => ({ rpc(name, args) { calls.push({ name, args }); return Promise.resolve(result); } });
  assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data: { maintenanceVersion: 1, expiredPairLimitsRemoved: 2, expiredSelectionsCleared: 3, acknowledgedPayloadsScrubbed: 4, unexpectedRawCustomer: 'must-not-return' }, error: null })), { status: 'completed', expiredPairLimitsRemoved: 2, expiredSelectionsCleared: 3, acknowledgedPayloadsScrubbed: 4 });
  assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data: { maintenanceVersion: 1, expiredPairLimitsRemoved: 2, expiredSelectionsCleared: 3, acknowledgedPayloadsScrubbed: 4, pendingPayloadsScrubbed: 5, expiredClosedPreviewsCleared: 6 }, error: null })), { status: 'completed', expiredPairLimitsRemoved: 2, expiredSelectionsCleared: 3, acknowledgedPayloadsScrubbed: 4, pendingPayloadsScrubbed: 5, expiredClosedPreviewsCleared: 6 });
  assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data: { maintenanceVersion: 1, expiredPairLimitsRemoved: 0, expiredSelectionsCleared: 0, acknowledgedPayloadsScrubbed: 0, pendingPayloadsScrubbed: -1 }, error: null })), { status: 'failed' });
  for (const code of ['42883', 'PGRST202']) assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data: null, error: { code, message: 'must-not-return' } })), { status: 'unavailable' });
  for (const status of [400, 401]) assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data: { status, error: 'legacy action unknown' }, error: null })), { status: 'unavailable' });
  for (const data of [null, {}, { maintenanceVersion: 2 }, { maintenanceVersion: 1, expiredPairLimitsRemoved: -1, expiredSelectionsCleared: 0, acknowledgedPayloadsScrubbed: 0 }, { maintenanceVersion: 1, expiredPairLimitsRemoved: 0, expiredSelectionsCleared: 0.5, acknowledgedPayloadsScrubbed: 0 }]) assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data, error: null })), { status: 'failed' });
  assert.deepEqual(await cleanupPortableWorkstationTransients(client({ data: null, error: { code: '42501', message: 'must-not-return' } })), { status: 'failed' });
  assert.deepEqual(await cleanupPortableWorkstationTransients({ rpc() { throw Error('must-not-return'); } }), { status: 'failed' });
  assert.ok(calls.every(call => call.name === 'portable_workstation_command' && JSON.stringify(call.args) === JSON.stringify({ p_action: 'maintenance', p_actor: { role: 'maintenance' }, p_input: {} })));
});

test('existing erasure worker continues its normal queue when optional old-schema cleanup is unavailable or fails', async () => {
  const priorUrl = process.env.NEXT_PUBLIC_SUPABASE_URL, priorKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'isolated-fixture-not-a-key';
  try {
    for (const maintenance of [{ data: { status: 400, error: 'Unsupported action.' }, error: null }, { data: null, error: { code: '42501' } }, { data: { maintenanceVersion: 1, expiredPairLimitsRemoved: 0, expiredSelectionsCleared: 0, acknowledgedPayloadsScrubbed: 0 }, error: null }]) {
      const calls = [];
      globalThis.__retentionWorkerClient = {
        async rpc(name) { calls.push(name); if (name === 'portable_workstation_command') return maintenance; if (name === 'finalize_due_account_deletions') return { data: { skipped_count: 0 }, error: null }; if (name === 'claim_account_erasure') return { data: null, error: null }; throw Error('unexpected RPC'); },
        from(table) { assert.equal(table, 'account_erasure_jobs'); const chain = { select() { return chain; }, eq() { return chain; }, is() { return chain; }, not() { return chain; }, limit() { calls.push('notifications'); return Promise.resolve({ data: [], error: null }); } }; return chain; },
      };
      const result = await runAccountErasures();
      assert.equal(result.completed, 0); assert.equal(result.failed, 0);
      assert.deepEqual(calls, ['portable_workstation_command', 'finalize_due_account_deletions', 'claim_account_erasure', 'notifications']);
      assert.equal(result.portableTransientCleanup.status, maintenance.error ? 'failed' : maintenance.data.maintenanceVersion ? 'completed' : 'unavailable');
    }
  } finally {
    if (priorUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = priorUrl;
    if (priorKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = priorKey;
    delete globalThis.__retentionWorkerClient;
  }
});
