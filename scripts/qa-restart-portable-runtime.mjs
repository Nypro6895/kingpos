// Replace only this task's verified disposable Next server. Secrets are generated
// or read from its own network-none fixture in memory, never written or printed.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import net from 'node:net';

const output = path.resolve('artifacts/portable-completion-20261215/actual-next-final-r2');
const runtime = JSON.parse(fs.readFileSync(path.join(output, 'browser-qa.json')));
// The fixture's request counter updates browser-qa.json while serving. The
// separate server record is owned by this verified replacement process.
const metadata = JSON.parse(fs.readFileSync(path.join(output, 'preview-server.json')));
const buildDist = process.argv.find(value => value.startsWith('--build-dist='))?.slice(13);
if (buildDist) assert.match(buildDist, /^\.next-portable-completion-[a-z0-9-]+-qa$/);
const dist = buildDist || metadata.dist || '.next-portable-completion-final-r2-qa';
assert.equal(path.resolve(runtime.source), process.cwd());
assert.equal(metadata.productionCredentialsLoaded, false);
assert.equal(runtime.fixture.syntheticOnly, true);
assert.equal(new URL(metadata.base).hostname, '127.0.0.1');
const docker = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const auth = runtime.fixture.database.replace(/-db$/, '-auth');
assert.match(auth, /^portable-completion-[a-z0-9]+-auth$/);
const inspected = JSON.parse(execFileSync(docker, ['--context', 'desktop-linux', 'inspect', auth], { encoding: 'utf8', windowsHide: true }))[0];
assert.equal(inspected.Config.Labels['com.codex.task'], runtime.fixture.label);
assert.equal(Object.keys(inspected.HostConfig.PortBindings || {}).length, 0);
const fixtureEnv = Object.fromEntries(inspected.Config.Env.map(value => { const at = value.indexOf('='); return [value.slice(0, at), value.slice(at + 1)]; }));
const jwtSecret = fixtureEnv.GOTRUE_JWT_SECRET;
assert.ok(jwtSecret?.length >= 32);
const head = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const body = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase', exp: Math.floor(Date.now() / 1000) + 7200 })).toString('base64url');
const service = head + '.' + body + '.' + createHmac('sha256', jwtSecret).update(head + '.' + body).digest('base64url');
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const privateKey = Buffer.from(rsa.privateKey).toString('base64');
assert.ok(Number.isSafeInteger(metadata.pid) && Number.isSafeInteger(metadata.runnerPid));
const processInfo = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ProcessId=${metadata.pid}" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress`], { encoding: 'utf8', windowsHide: true }));
assert.equal(processInfo.ParentProcessId, metadata.runnerPid);
assert.ok(processInfo.CommandLine.includes(path.join(process.cwd(), 'node_modules/next/dist/bin/next')));
assert.ok(processInfo.CommandLine.includes('start'));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|Path|SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS)$/i.test(key)));
Object.assign(env, { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', KINGPOS_DISABLE_BACKGROUND_DISPATCH: '1', REYLUMI_DISABLE_BACKGROUND_DISPATCH: '1',
  KINGPOS_BUILD_OUTPUT: dist, KINGPOS_PORTABLE_DRAFT_OUTBOX: '1', NEXT_PUBLIC_SUPABASE_URL: metadata.isolatedSupabase,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'isolated-owner-anon', SUPABASE_SERVICE_ROLE_KEY: service, KINGPOS_OFFLINE_PRIVATE_KEY: privateKey,
  ANTISPAM_SIGNING_KEY: randomBytes(32).toString('hex'), NEXT_PUBLIC_APP_URL: metadata.base, NEXT_PUBLIC_SITE_URL: metadata.base });
const sanitize = bytes => { let value = bytes.toString(); for (const secret of [jwtSecret, service, privateKey, rsa.privateKey]) value = value.replaceAll(secret, '[fixture-redacted]'); return value; };
if (buildDist) {
  const buildLog = fs.createWriteStream(path.join(output, dist + '-build.log'));
  async function build(args) {
    const child = spawn(process.execPath, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => buildLog.write(sanitize(bytes)));
    const code = await new Promise(resolve => child.on('exit', resolve));
    assert.equal(code, 0, 'Exact production build must pass before replacing its owned server');
  }
  await build([path.join(process.cwd(), 'node_modules/next/dist/bin/next'), 'build', '--webpack']);
  await build(['scripts/build-offline-assets.mjs']);
  await new Promise(resolve => buildLog.end(resolve));
  const candidates = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8', windowsHide: true }).split('\0');
  const files = [...new Set(candidates)].filter(file => /^(app|lib|components|public)\//.test(file) || /^(next\.config\.ts|package(?:-lock)?\.json|proxy\.ts)$/.test(file)).sort();
  const sourceHashes = Object.fromEntries(files.filter(file => fs.existsSync(file)).map(file => [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  fs.writeFileSync(path.join(output, dist + '-build.json'), JSON.stringify({ passed: true, source: process.cwd(), dist, sourceHashes, productionCredentialsLoaded: false, dispatchDisabled: true, fixtureRsaConfigured: true }, null, 2));
}
// Recheck process ownership after a build before touching any running process.
const current = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter "ProcessId=${metadata.pid}" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress`], { encoding: 'utf8', windowsHide: true }));
assert.equal(current.ParentProcessId, metadata.runnerPid);
assert.equal(current.CommandLine, processInfo.CommandLine);
process.kill(metadata.pid);
await new Promise(resolve => setTimeout(resolve, 800));
const log = fs.createWriteStream(path.join(output, dist + '-server.log'));
const server = spawn(process.execPath, [path.join(process.cwd(), 'node_modules/next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', new URL(metadata.base).port], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
for (const stream of [server.stdout, server.stderr]) stream.on('data', bytes => log.write(sanitize(bytes)));
let ready = false;
for (let attempt = 0; attempt < 30; attempt++) {
  try { const response = await fetch(metadata.base + '/api/pos/connection', { signal: AbortSignal.timeout(1000) }); if (response.ok) { ready = true; break; } } catch {}
  await new Promise(resolve => setTimeout(resolve, 500));
}
assert.equal(ready, true, 'The same owned production source restarts');
runtime.server = { ...metadata, dist, priorPid: metadata.pid, fixtureRunnerPid: metadata.fixtureRunnerPid || metadata.runnerPid, runnerPid: process.pid, pid: server.pid, fixtureRsaConfigured: true, keysPersisted: false };
fs.writeFileSync(path.join(output, 'browser-qa.json'), JSON.stringify(runtime, null, 2));
fs.writeFileSync(path.join(output, 'preview-server.json'), JSON.stringify(runtime.server, null, 2));
console.log(JSON.stringify({ ready, base: metadata.base, fixtureRsaConfigured: true, productionCredentialsLoaded: false, keysPersisted: false }));
let tlsServer;
if (process.argv.includes('--direct-https')) {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  tlsServer = spawn(process.execPath, ['scripts/qa-portable-next-https.mjs'], { env: { ...env, PORTABLE_QA_RUNTIME: output, PORTABLE_QA_HTTPS_PORT: String(port), NEXT_PUBLIC_APP_URL: 'https://127.0.0.1:' + port, NEXT_PUBLIC_SITE_URL: 'https://127.0.0.1:' + port }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [tlsServer.stdout, tlsServer.stderr]) stream.on('data', bytes => { const value = sanitize(bytes); log.write(value); process.stdout.write(value); });
}
await new Promise(resolve => { const timer = setInterval(() => { if (fs.existsSync(path.join(output, 'stop-owned-runtime'))) { clearInterval(timer); resolve(); } }, 1000); });
server.kill(); tlsServer?.kill(); log.end();
