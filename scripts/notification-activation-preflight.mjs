// Read-only checks. Never invoke the delivery worker with authentication,
// decrypt environment values, register a device, or contact APNs.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProductionAlias } from './verify-production-base.mjs';

const execute = promisify(execFile);
const projectId = 'prj_uSpz8UyPabmgQkqDN65EDqnqBKs5';
export const requiredEnvironmentNames = Object.freeze([
  'REYLUMI_APNS_ENABLED', 'APNS_KEY_ID', 'APNS_TEAM_ID',
  'APNS_PRIVATE_KEY', 'APNS_BUNDLE_ID', 'APNS_ENVIRONMENT',
  'NOTIFICATION_WORKER_SECRET',
]);

export function summarizeNotificationActivation(alias, deployment, environment, workerStatus) {
  const deploymentId = alias?.deploymentId ?? alias?.deployment?.id;
  if (alias?.alias !== 'reylumi.com' || !/^dpl_[A-Za-z0-9]+$/.test(deploymentId ?? '') ||
      (alias?.deployment?.id && alias.deployment.id !== deploymentId) ||
      deployment?.id !== deploymentId || deployment?.projectId !== projectId ||
      deployment?.readyState !== 'READY') throw Error('The current Reylumi production deployment was not verified.');
  if (!Array.isArray(environment?.envs)) throw Error('Production configuration names were not available.');
  const names = new Set(environment.envs.filter(row =>
    typeof row?.key === 'string' && Array.isArray(row.target) && row.target.includes('production')
  ).map(row => row.key));
  const missing = requiredEnvironmentNames.filter(name => !names.has(name));
  const frozenCommit = deployment.meta?.codexFrozenCommit ?? deployment.meta?.codexReleaseCommit;
  return {
    checkedAt: new Date().toISOString(),
    production: {
      alias: 'reylumi.com', deploymentId,
      declaredSourceCommit: /^[a-f0-9]{40}$/i.test(frozenCommit ?? '') ? frozenCommit : null,
    },
    configuration: {
      status: missing.length ? 'missing-configuration' : 'names-present-values-unverified',
      presentNames: requiredEnvironmentNames.filter(name => names.has(name)), missingNames: missing,
      cronSecretPresent: names.has('CRON_SECRET'),
      valuesInspected: false, valuesOutput: false, decryptionRequested: false,
      activationVerified: false,
    },
    anonymousWorker: { status: workerStatus, denied: workerStatus === 401 },
    acceptance: {
      provider: 'not-tested', lockScreen: 'not-tested', sound: 'not-tested',
      vibration: 'not-tested', destination: 'not-tested',
    },
    canEnableGlobalDelivery: false,
    nextStep: missing.length
      ? 'Configure an Apple production APNs key securely, then run an isolated one-device test with global delivery still off.'
      : 'Verify the key, registered device and isolated delivery before enabling global delivery. Presence alone is not acceptance.',
    effects: { configurationWrites: false, databaseCalls: false, pushRequests: 0 },
  };
}

async function vercelApi(path) {
  // Paths contain only verified IDs or constants; never put a key in arguments.
  if (!/^\/[a-zA-Z0-9_./-]+$/.test(path)) throw Error('Invalid read-only API path.');
  const executable = process.platform === 'win32' ? 'powershell.exe' : 'npx';
  const args = process.platform === 'win32'
    ? ['-NoProfile', '-NonInteractive', '-Command', `npx.cmd vercel api '${path}' --method GET --raw`]
    : ['vercel', 'api', path, '--method', 'GET', '--raw'];
  try {
    const { stdout } = await execute(executable, args, {
      windowsHide: true, timeout: 25_000, maxBuffer: 4_000_000,
    });
    return JSON.parse(stdout.replace(/^\uFEFF/, ''));
  } catch { throw Error('A read-only Vercel configuration check failed. No values or provider diagnostics were logged.'); }
}

export async function collectNotificationActivation({ readAlias = readProductionAlias, readApi = vercelApi, readWorker } = {}) {
  const alias = await readAlias();
  const id = alias?.deploymentId ?? alias?.deployment?.id;
  if (alias?.alias !== 'reylumi.com' || !/^dpl_[A-Za-z0-9]+$/.test(id ?? '') ||
      (alias?.deployment?.id && alias.deployment.id !== id)) throw Error('Invalid production alias.');
  const deployment = await readApi(`/v13/deployments/${id}`);
  // Validate the deployment before reading any project's configuration.
  summarizeNotificationActivation(alias, deployment, { envs: [] }, null);
  const environment = await readApi(`/v10/projects/${projectId}/env`);
  const status = readWorker ? await readWorker() : await (async () => {
    try {
      const response = await fetch('https://reylumi.com/api/internal/notification-delivery', {
        method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
      });
      await response.body?.cancel();
      return response.status;
    } catch { return null; }
  })();
  return summarizeNotificationActivation(alias, deployment, environment, status);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw Error('This checker takes no credentials or send arguments.');
    const report = await collectNotificationActivation();
    console.log(JSON.stringify(report, null, 2));
    if (!report.anonymousWorker.denied) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ checked: false, error: error.message }));
    process.exitCode = 1;
  }
}
