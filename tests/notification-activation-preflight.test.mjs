import test from 'node:test';
import assert from 'node:assert/strict';
import { collectNotificationActivation, requiredEnvironmentNames, summarizeNotificationActivation } from '../scripts/notification-activation-preflight.mjs';

const alias = { alias: 'reylumi.com', deploymentId: 'dpl_fixture' };
const deployment = { id: 'dpl_fixture', projectId: 'prj_uSpz8UyPabmgQkqDN65EDqnqBKs5', readyState: 'READY', meta: { codexFrozenCommit: 'a'.repeat(40) } };
const environment = keys => ({ envs: keys.map(key => ({ key, target: ['production'], value: 'NEVER-OUTPUT-THIS-SECRET' })) });

test('missing configuration remains unverified; no physical acceptance is inferred', () => {
  const r = summarizeNotificationActivation(alias, deployment, environment(['CRON_SECRET']), 401);
  assert.equal(r.configuration.status, 'missing-configuration');
  assert.deepEqual(r.configuration.missingNames, requiredEnvironmentNames);
  assert.equal(r.configuration.cronSecretPresent, true);
  assert.equal(r.canEnableGlobalDelivery, false);
  assert.equal(r.acceptance.sound, 'not-tested');
  assert.deepEqual(r.effects, { configurationWrites: false, databaseCalls: false, pushRequests: 0 });
});

test('all names present still does not establish valid credentials, activation or delivery', () => {
  const r = summarizeNotificationActivation(alias, deployment, environment(requiredEnvironmentNames), 401);
  assert.equal(r.configuration.status, 'names-present-values-unverified');
  assert.equal(r.configuration.activationVerified, false);
  assert.equal(r.configuration.valuesInspected, false);
  assert.equal(r.configuration.valuesOutput, false);
  assert.equal(r.configuration.decryptionRequested, false);
  assert.equal(r.canEnableGlobalDelivery, false);
  assert.equal(r.acceptance.provider, 'not-tested');
  assert(!JSON.stringify(r).includes('NEVER-OUTPUT-THIS-SECRET'));
});

test('preview and development configuration do not satisfy production prerequisites', () => {
  const envs = requiredEnvironmentNames.map(key => ({ key, target: ['preview', 'development'] }));
  const r = summarizeNotificationActivation(alias, deployment, { envs }, 401);
  assert.equal(r.configuration.missingNames.length, 7);
});

test('wrong alias, project, deployment and incomplete responses fail closed', () => {
  for (const [a, d, e] of [
    [{ ...alias, alias: 'other.example' }, deployment, environment([])],
    [{ ...alias, deployment: { id: 'dpl_other' } }, deployment, environment([])],
    [alias, { ...deployment, id: 'dpl_other' }, environment([])],
    [alias, { ...deployment, projectId: 'prj_other' }, environment([])],
    [alias, { ...deployment, readyState: 'BUILDING' }, environment([])],
    [alias, deployment, {}],
  ]) assert.throws(() => summarizeNotificationActivation(a, d, e, 401));
});

test('collection only reads the verified alias, deployment and configuration names plus unauthenticated worker', async () => {
  const calls = [];
  const r = await collectNotificationActivation({
    readAlias: async () => alias,
    readApi: async path => { calls.push(path); return path.startsWith('/v13/') ? deployment : environment([]); },
    readWorker: async () => { calls.push('anonymous-worker'); return 401; },
  });
  assert.deepEqual(calls, ['/v13/deployments/dpl_fixture', '/v10/projects/prj_uSpz8UyPabmgQkqDN65EDqnqBKs5/env', 'anonymous-worker']);
  assert.equal(r.anonymousWorker.denied, true);
});

test('an unrelated deployment is rejected before any environment or worker read', async () => {
  let calls = 0;
  await assert.rejects(collectNotificationActivation({
    readAlias: async () => alias,
    readApi: async () => { calls++; return { ...deployment, projectId: 'prj_other' }; },
    readWorker: async () => { throw Error('Must not be reached'); },
  }));
  assert.equal(calls, 1);
});

test('conflicting alias deployment identities are rejected before any API request', async () => {
  let calls = 0;
  await assert.rejects(collectNotificationActivation({
    readAlias: async () => ({ ...alias, deployment: { id: 'dpl_other' } }),
    readApi: async () => { calls++; throw Error('Must not be reached'); },
    readWorker: async () => { calls++; throw Error('Must not be reached'); },
  }));
  assert.equal(calls, 0);
});

test('unexpected anonymous worker success never becomes a passing security check', () => {
  for (const status of [null, 200, 302, 403, 503]) {
    const r = summarizeNotificationActivation(alias, deployment, environment([]), status);
    assert.equal(r.anonymousWorker.denied, false);
    assert.equal(r.canEnableGlobalDelivery, false);
  }
});
