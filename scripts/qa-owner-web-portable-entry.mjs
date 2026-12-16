// Actual Next source + disposable Supabase/Auth. No production credentials or writes.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright-core';
import { startIsolatedSupabase } from '../tests/helpers/isolated-supabase-fixture.mjs';

const root = process.cwd();
const completion = process.argv.includes('--portable-completion');
const finalRuntime = process.argv.includes('--final-runtime');
const runtimeLabelIndex = process.argv.indexOf('--runtime-label');
const runtimeLabel = runtimeLabelIndex >= 0 ? process.argv[runtimeLabelIndex + 1] : 'final';
assert.match(runtimeLabel, /^[a-z0-9-]{1,32}$/, 'Use a local QA runtime label');
const productionQA = process.argv.includes('--production-qa');
const output = path.join(root, completion ? 'artifacts/portable-completion-20261215/' + (finalRuntime ? 'actual-next-' + runtimeLabel : 'actual-next') : 'artifacts/owner-web-portable-entry-20261210');
const serve = process.argv.includes('--serve');
const engines = process.argv.includes('--chromium-only') ? ['chromium'] : ['chromium', 'webkit'];
fs.mkdirSync(output, { recursive: true });
const envFiles = fs.readdirSync(root).filter(name => /^\.env(?:\.|$)/.test(name) && name !== '.env.example');
assert.deepEqual(envFiles, [], 'QA requires a source checkout without local environment files; never load production credentials.');
process.env.BOOKING_TEST_OUTPUT_DIR = path.join(output, 'isolated-fixture');
const receipt = { startedAt: new Date().toISOString(), source: root, scope: 'Actual Next development server and real disposable Supabase/Auth; synthetic owner; no production providers.', checks: [], routes: [], engines: [], exclusions: ['production data/provider delivery', 'physical Safari/iOS', 'installed Windows binary', 'actual virtual keyboard and device safe areas'] };
const record = (name, data = {}) => receipt.checks.push({ name, ...data });
const save = () => fs.writeFileSync(path.join(output, 'browser-qa.json'), JSON.stringify(receipt, null, 2));
let fixture, backend, server, base, backendUrl, closing = false;
const docker = process.env.TEST_DOCKER_PATH || 'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const dockerContext = process.env.TEST_DOCKER_CONTEXT || 'desktop-linux';
const logFile = path.join(output, 'next-development.log');
const log = fs.createWriteStream(logFile, { flags: 'w' });

async function close() {
  if (closing) return;
  closing = true;
  if (server && server.exitCode === null) {
    server.kill();
    await Promise.race([new Promise(resolve => server.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  if (backend) { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)); }
  if (fixture) fixture.close();
  log.end();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void close().finally(() => process.exit()); });
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
async function freePort() { const probe = http.createServer(); await listen(probe); const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port; }

function transport(request, response) {
  void (async () => {
    const url = new URL(request.url, backendUrl);
    if (request.method === 'OPTIONS') { response.writeHead(204, { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' }); response.end(); return; }
    if (url.pathname === '/qa-owner-login') {
      response.writeHead(302, { 'Set-Cookie': ownerCookies.map(cookie => `${cookie.name}=${cookie.value}; Path=/; SameSite=Lax${cookie.httpOnly ? '; HttpOnly' : ''}`), Location: base + '/more' }); response.end(); return;
    }
    const auth = url.pathname.startsWith('/auth/v1/'), rest = url.pathname.startsWith('/rest/v1/');
    if (!auth && !rest) { response.writeHead(404); response.end('{}'); return; }
    if (completion && rest) {
      receipt.readRequests ??= {};
      receipt.readRequests[url.pathname] = (receipt.readRequests[url.pathname] ?? 0) + 1;
      save();
    }
    const port = auth ? 9999 : 3000, suffix = request.url.slice((auth ? '/auth/v1' : '/rest/v1').length);
    const parts = []; for await (const part of request) parts.push(part); const raw = Buffer.concat(parts).toString();
    const bearer = String(request.headers.authorization ?? '').replace(/^Bearer /i, '');
    const quote = value => JSON.stringify(String(value));
    const config = [`url = ${quote(`http://127.0.0.1:${port}${suffix}`)}`, `request = ${quote(request.method)}`, 'silent', 'show-error', 'include', 'max-time = 25', 'header = "Content-Type: application/json"',
      ...['prefer', 'accept', 'range', 'range-unit'].filter(key => request.headers[key]).map(key => `header = ${quote(`${key}: ${request.headers[key]}`)}`),
      bearer && bearer !== 'isolated-owner-anon' ? `header = ${quote('Authorization: Bearer ' + bearer)}` : '', raw ? `data = ${quote(raw)}` : ''].filter(Boolean).join('\n');
    const child = spawn(docker, ['--context', dockerContext, 'exec', '-i', fixture.evidence.containers.db, 'curl', '--config', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let result = ''; child.stdout.on('data', bytes => result += bytes); child.stderr.resume(); child.stdin.end(config);
    child.on('error', () => { if (!response.headersSent) { response.writeHead(503); response.end('{}'); } });
    child.on('close', code => {
      if (response.headersSent) return;
      if (code) { response.writeHead(503); response.end('{"message":"Isolated fixture transport unavailable"}'); return; }
      // curl can prepend HTTP 100 Continue before the final response.
      result = result.replace(/^HTTP\/\S+ 100[^\r\n]*\r?\n\r?\n/, '');
      const separator = result.includes('\r\n\r\n') ? '\r\n\r\n' : '\n\n', at = result.indexOf(separator);
      const head = result.slice(0, at), body = result.slice(at + separator.length), headers = { 'Access-Control-Allow-Origin': base };
      for (const line of head.split(/\r?\n/).slice(1)) { const index = line.indexOf(':'); const key = line.slice(0, index).toLowerCase(); if (index > 0 && ['content-type', 'content-range', 'range-unit', 'preference-applied'].includes(key)) headers[key] = line.slice(index + 1).trim(); }
      response.writeHead(Number(head.match(/^HTTP\/\S+ (\d+)/)?.[1] ?? 502), headers); response.end(body);
    });
  })().catch(() => { if (!response.headersSent) response.writeHead(500); response.end('{"message":"Isolated fixture request failed"}'); });
}
let ownerCookies = [];

const sizes = [
  ...[320,360,375,390,414,430].flatMap(width => [{ width, height: 844, label: `mobile-${width}-portrait` }, { width: 844, height: width, label: `mobile-${width}-landscape` }]),
  ...[768,820,1024].flatMap(width => [{ width, height: width === 1024 ? 1366 : 1180, label: `tablet-${width}-portrait` }, { width: width === 1024 ? 1366 : 1180, height: width, label: `tablet-${width}-landscape` }]),
  ...[1280,1366,1440,1920].map(width => ({ width, height: 960, label: `desktop-${width}` })),
  { width: 900, height: 650, label: 'windows-minimum-900x650' },
];
async function layout(page, engine, route, size) {
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.waitForTimeout(70);
  const measured = await page.evaluate(() => ({ horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1, width: innerWidth, height: innerHeight,
    controls: Array.from(document.querySelectorAll('main[data-portable-login-page] input:not([type="hidden"]),main[data-portable-login-page] button')).filter(element => element.getBoundingClientRect().width && element.getBoundingClientRect().height).map(element => { const r = element.getBoundingClientRect(); return { tag: element.tagName, label: element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 50), width: Math.round(r.width), height: Math.round(r.height), withinHorizontalViewport: r.left >= -1 && r.right <= innerWidth + 1 }; }) }));
  assert.equal(measured.horizontalOverflow, false, `${engine} ${route} ${size.label} horizontal overflow`);
  assert.ok(measured.controls.every(control => control.withinHorizontalViewport), `${engine} ${route} ${size.label} controls fit`);
  if (['mobile-320-portrait','mobile-390-portrait','tablet-820-portrait','desktop-1440','windows-minimum-900x650'].includes(size.label)) await page.screenshot({ path: path.join(output, `${engine}-${route}-${size.label}.png`), fullPage: true });
  return { route, size: size.label, ...measured };
}

try {
  console.log('Starting disposable offline-network Supabase fixture; no production environment loaded.');
  const images = JSON.parse(process.env.TEST_SUPABASE_IMAGES || '{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  receipt.cachedFixtureImages = images;
  fixture = await startIsolatedSupabase(completion ? 'portable-completion' : 'owner-web-entry', images, { allowConcurrentFixtureCleanup: true });
  fixture.sql('update public.abuse_system_settings set enforce_signup_tickets=false where id;');
  const owner = fixture.person('owner-web-entry'), account = randomUUID(), salon = randomUUID();
  fixture.sql(`begin; insert into accounts(id,name,status) values('${account}','Owner web entry QA','active');
    insert into locations(id,account_id,name,status) values('${salon}','${account}','Isolated Owner QA Salon','active');
    insert into salon_settings(salon_id,business_name,public_discovery_enabled) values('${salon}','Isolated Owner QA Salon',true);
    insert into roles(account_id,name,code,is_system) values('${account}','Owner','OWNER',true);
    insert into salon_memberships(account_id,salon_id,user_id,role_id,status) select '${account}','${salon}','${owner.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='OWNER' limit 1;
    insert into account_memberships(account_id,user_id,role_id,status) select '${account}','${owner.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='OWNER' limit 1; commit;`);
  if (completion) {
    fixture.sql(`insert into pos_settings(salon_id,staff_check_in_enabled) values('${salon}',false) on conflict(salon_id) do update set staff_check_in_enabled=false;
      insert into services(salon_id,name,category,base_price,duration_minutes) values
      ('${salon}','Classic Manicure','Nails',25,30),('${salon}','Spa Pedicure','Pedicure',40,45),('${salon}','Long service description for layout verification','Nails',55,60);
      insert into staff(id,salon_id,display_name,job_title,pos_enabled,passcode_salt,passcode_digest)
      select s.id,'${salon}',s.name,'Nail technician',true,'local-fixture-salt',encode(extensions.digest('${salon}'||':'||s.id::text||':1234:local-fixture-salt','sha256'),'hex')
      from (values(gen_random_uuid(),'Alex'),(gen_random_uuid(),'Taylor'),(gen_random_uuid(),'A longer staff display name')) s(id,name);`);
    const pair = fixture.rpc(owner, 'manage_portable_id', { p_action: 'create', p_salon: salon, p_key: null, p_access_id: 'local-portable-qa', p_passcode: '1234', p_request: randomUUID() });
    assert.ok(pair.pairs?.some(item => item.accessId === 'local-portable-qa'), 'A real isolated POS pair ID was created');
    receipt.fixture = { database: fixture.evidence.containers.db, label: fixture.evidence.label, salonId: salon, pairId: 'local-portable-qa', syntheticOnly: true };
  }
  ownerCookies = [{ name: 'sb-access-token', value: owner.token, httpOnly: true }, { name: 'kingpos-current-account-id', value: account }, { name: 'kingpos-current-manage-salon-id', value: salon }, { name: 'kingpos-selected-workspace', value: `manage:${salon}` }];
  backend = http.createServer(transport); await listen(backend); backendUrl = `http://127.0.0.1:${backend.address().port}`;
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|Path|SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS)$/i.test(key)));
  Object.assign(env, { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', KINGPOS_DISABLE_BACKGROUND_DISPATCH: '1', REYLUMI_DISABLE_BACKGROUND_DISPATCH: '1', NEXT_PUBLIC_SUPABASE_URL: backendUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'isolated-owner-anon', SUPABASE_SERVICE_ROLE_KEY: fixture.serviceToken, ANTISPAM_SIGNING_KEY: randomBytes(32).toString('hex'), KINGPOS_BUILD_OUTPUT: '.next-owner-web-entry-qa', NEXT_PUBLIC_APP_URL: base, NEXT_PUBLIC_SITE_URL: base });
  if (completion) env.KINGPOS_PORTABLE_DRAFT_OUTBOX = '1';
  if (finalRuntime) env.KINGPOS_BUILD_OUTPUT = '.next-portable-completion-' + runtimeLabel + '-qa';
  if (productionQA) {
    env.NODE_ENV = 'production';
    for (const args of [[path.join(root, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], ['scripts/build-offline-assets.mjs']]) {
      const build = spawn(process.execPath, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      for (const stream of [build.stdout, build.stderr]) stream.on('data', bytes => log.write(fixture.redact(bytes.toString())));
      const code = await new Promise(resolve => build.on('exit', resolve));
      assert.equal(code, 0, 'Exact production QA source builds');
    }
  }
  server = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), ...(productionQA ? ['start'] : ['dev', '--webpack']), '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', bytes => log.write(fixture.redact(bytes.toString())));
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) { try { const response = await fetch(base + '/robots.txt', { signal: AbortSignal.timeout(3000) }); if (response.ok) { ready = true; break; } } catch {} if (server.exitCode !== null) break; await new Promise(resolve => setTimeout(resolve, 1000)); }
  assert.ok(ready, 'Exact source dev server starts');
  receipt.server = { base, ownerLoginUrl: backendUrl + '/qa-owner-login', pid: server.pid, runnerPid: process.pid, source: root, isolatedSupabase: backendUrl, productionCredentialsLoaded: false, dispatchDisabled: true, productionQA, offlineQueueEnabled: completion };
  fs.writeFileSync(path.join(output, 'preview-server.json'), JSON.stringify(receipt.server, null, 2));
  console.log(`Verified source server ready: ${base}; owner fixture login: ${backendUrl}/qa-owner-login`);
  if (process.argv.includes('--serve-only')) {
    receipt.status = 'serving'; save();
    console.log('Serving exact Next source with disposable SQL/Auth. Synthetic POS ID local-portable-qa; fixture-only PIN 1234. No production credentials.');
    await new Promise(resolve => {
      const timer = setInterval(() => {
        if (!fs.existsSync(path.join(output, 'stop-owned-runtime'))) return;
        clearInterval(timer); resolve();
      }, 1000);
    });
    await close(); process.exit(0);
  }
  const routeMap = [['/pos','/pos/portable'],['/pos/book','/pos/portable/book'],['/pos/check-in','/pos/portable/check-in'],['/pos/ticket','/pos/portable/ticket'],['/pos/report','/pos/portable/report'],['/pos/more','/more'],['/pos/ticket/00000000-0000-4000-8000-000000000099','/pos-tickets/00000000-0000-4000-8000-000000000099']];
  for (const [from, to] of routeMap) for (const method of ['GET','HEAD']) {
    const response = await fetch(base + from, { method, redirect: 'manual', signal: AbortSignal.timeout(90000) });
    const location = response.headers.get('location'); assert.equal(response.status, 307, `${method} ${from}`); assert.equal(new URL(location, base).pathname, to);
    receipt.routes.push({ from, to, method, status: response.status }); await response.body?.cancel();
  }
  for (const headers of [{ RSC: '1', 'Next-Router-Prefetch': '1', purpose: 'prefetch' }, { RSC: '1' }]) {
    const response = await fetch(base + '/pos', { headers, redirect: 'manual' }); assert.equal(response.status, 307); assert.equal(new URL(response.headers.get('location'), base).pathname, '/pos/portable'); await response.body?.cancel();
  }
  record('Actual GET/HEAD redirects plus RSC and prefetch');
  const query = await fetch(base + '/pos/book?date=2026-12-10&q=QA%20entry', { redirect: 'manual' });
  const queryLocation = new URL(query.headers.get('location'), base); assert.equal(queryLocation.pathname, '/pos/portable/book'); assert.equal(queryLocation.searchParams.get('date'), '2026-12-10'); assert.equal(queryLocation.searchParams.get('q'), 'QA entry'); await query.body?.cancel(); record('Legitimate date and search query are preserved');
  const native = await fetch(base + '/pos', { headers: { 'User-Agent': 'Mozilla/5.0 ReylumiIOS/1.0' }, redirect: 'manual', signal: AbortSignal.timeout(180000) });
  assert.notEqual(new URL(native.headers.get('location') || '/pos', base).pathname, '/pos/portable'); await native.body?.cancel(); record('Explicit native Owner UA retains Owner entry', { status: native.status });

  for (const engine of engines) {
    const browser = await (engine === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true }));
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
      await context.addCookies(ownerCookies.map(cookie => ({ ...cookie, url: base, sameSite: 'Lax' })));
      await context.route('**/*', route => { const url = new URL(route.request().url()); return ['127.0.0.1','localhost'].includes(url.hostname) ? route.continue() : route.abort('blockedbyclient'); });
      const page = await context.newPage(), errors = [], metrics = [];
      page.setDefaultTimeout(30000); page.on('pageerror', error => errors.push(error.message));
      await page.goto(base + '/more', { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.getByRole('heading', { name: 'More', exact: true }).waitFor({ timeout: 90000 });
      const pos = page.locator('main a[href="/pos"]'); await pos.waitFor();
      assert.equal(await pos.count(), 1, 'Actual Owner More exposes existing POS entry');
      for (const size of sizes) metrics.push(await layout(page, engine, 'more', size));
      await page.setViewportSize({ width: 1440, height: 960 });
      await pos.click(); await page.waitForURL(url => url.pathname === '/pos/portable', { timeout: 180000 });
      await page.locator('[data-portable-login-page]').waitFor({ timeout: 90000 });
      await page.getByLabel('Pair ID', { exact: true }).waitFor(); await page.getByLabel('4-digit passcode', { exact: true }).waitFor();
      assert.equal(await page.locator('[data-portable-session-editor]').count(), 0, 'Owner cookie never bypasses Portable ID/PIN');
      record(`${engine}: actual Owner More click opens existing Portable ID/PIN`);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByLabel('4-digit passcode', { exact: true }).waitFor();
      await page.goBack({ waitUntil: 'domcontentloaded' }); await page.getByRole('heading', { name: 'More', exact: true }).waitFor();
      await page.goForward({ waitUntil: 'domcontentloaded' }); await page.getByLabel('4-digit passcode', { exact: true }).waitFor();
      record(`${engine}: reload and browser Back/Forward preserve destination and auth boundary`);
      for (const size of sizes) metrics.push(await layout(page, engine, 'portable-login', size));
      await page.getByLabel('Pair ID', { exact: true }).fill('nonexistent-isolated-id');
      await page.getByLabel('4-digit passcode', { exact: true }).fill('0012');
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: /ID|passcode|sign.in|access|connect/i }).first().waitFor();
      assert.equal(await page.locator('[data-portable-session-editor]').count(), 0);
      record(`${engine}: invalid isolated Portable credentials remain denied`);
      assert.deepEqual(errors, [], `${engine} browser page errors`);
      receipt.engines.push({ engine, viewportChecks: metrics, pageErrors: errors }); save();
      await context.close();
    } finally { await browser.close(); }
  }
  receipt.status = 'passed'; receipt.finishedAt = new Date().toISOString(); receipt.sourceHashes = Object.fromEntries(['proxy.ts','lib/owner-pos-entry.ts'].filter(file => fs.existsSync(file)).map(file => [file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')])); save();
  console.log(`Actual Next QA passed; evidence ${path.join(output, 'browser-qa.json')}`);
  if (serve) { console.log('Keeping owned isolated source preview running; terminate this runner to remove its disposable fixture.'); await new Promise(() => {}); }
} catch (error) {
  receipt.status = 'failed'; receipt.error = fixture ? fixture.redact(error.stack || error.message) : error.message; save(); console.error(receipt.error); process.exitCode = 1;
} finally { await close(); }
