// Actual Next pages/actions + disposable PostgreSQL/Auth. No provider calls.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

const output = path.resolve(process.env.PORTABLE_QA_RUNTIME || 'artifacts/portable-completion-20261215/actual-next');
const runtime = JSON.parse(fs.readFileSync(path.join(output, 'browser-qa.json')));
assert.equal(path.resolve(runtime.source), process.cwd());
assert.equal(runtime.fixture.syntheticOnly, true);
const base = process.env.PORTABLE_QA_BASE || runtime.server.base;
assert.equal(new URL(base).hostname, '127.0.0.1');
const docker = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const container = runtime.fixture.database;
assert.match(container, /^portable-completion-[a-z0-9]+-db$/);
const label = execFileSync(docker, ['--context', 'desktop-linux', 'inspect', container, '--format', '{{index .Config.Labels "com.codex.task"}}'], { encoding: 'utf8', windowsHide: true }).trim();
assert.equal(label, runtime.fixture.label);
const sql = value => execFileSync(docker, ['--context', 'desktop-linux', 'exec', '-i', container, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'supabase_admin', '-d', 'postgres', '-At'], { input: value, encoding: 'utf8', windowsHide: true }).trim();
// The source may be refined after this owned runtime was bootstrapped. Refresh
// only these new read/trigger bodies in its verified disposable database.
const attentionSource = fs.readFileSync('supabase/migrations/20261215010000_portable_counter_attention.sql', 'utf8');
const refreshedFunctions = ['record_portable_counter_booking_event', 'get_pos_portable_counter_attention'];
const definitions = refreshedFunctions.map(name => {
  const definition = attentionSource.match(new RegExp('create function public\\.' + name + '\\b[\\s\\S]*?\\$\\$;'))?.[0];
  assert.ok(definition, name + ' source exists');
  return definition.replace('create function', 'create or replace function');
});
sql('begin;\n' + definitions.join('\n') + '\ncommit;');
const pairId = 'browser-qa-' + randomUUID().slice(0, 8);
if (sql("select count(*) from pos_portable_access_keys where access_id='" + pairId + "'") === '0') {
  sql(`begin;select set_config('request.jwt.claim.sub',(select u.auth_user_id::text from public.users u join public.salon_memberships m on m.user_id=u.id where m.salon_id='${runtime.fixture.salonId}' limit 1),true);
    select set_config('request.jwt.claim.role','authenticated',true);set local role authenticated;
    select manage_portable_id('create','${runtime.fixture.salonId}',null,'${pairId}','1234',gen_random_uuid());commit;`);
}
function state() {
  return JSON.parse(sql(`select jsonb_build_object('staffGeneration',e.generation,'staffActive',e.revoked_at is null,'station',w.id,'customer',(select c.id from portable_customer_connections c where c.workstation_id=w.id limit 1))
    from pos_portable_access_keys k join portable_device_enrollments e on e.key_id=k.id left join portable_workstations w on w.key_id=k.id and w.authority_retired_at is null
    where k.access_id='${pairId}';`));
}
const result = { startedAt: new Date().toISOString(), source: process.cwd(), runtime: base, pairId, refreshedFunctions, attentionSourceSha256: createHash('sha256').update(attentionSource).digest('hex'), checks: [], sizes: [], pageErrors: [], apiFailures: [], readPayloads: [], excluded: ['physical monitors/DPI/touch keyboard', 'provider payments or messages', 'installed user app profile'] };
let phase = 'initial-pos';
const identities = new WeakMap();
const record = name => { result.checks.push(name); console.log(name); };
const save = () => fs.writeFileSync(path.join(output, 'actual-flows.json'), JSON.stringify(result, null, 2));
const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const contexts = [];
async function screen() {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, ignoreHTTPSErrors: base.startsWith('https://127.0.0.1:') });
  contexts.push(context);
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort('blockedbyclient'));
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', error => result.pageErrors.push(error.message));
  const requestPhases = new WeakMap();
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname;
    if (!pathname.startsWith('/api/pos/')) return;
    const identity = request.headers()['x-reylumi-portable-identity'];
    if (identity) identities.set(page, identity);
    let action;
    try { action = request.postDataJSON()?.action; } catch { /* No request content is recorded. */ }
    requestPhases.set(request, { phase, method: request.method(), ...(typeof action === 'string' && /^[a-zA-Z]{1,40}$/.test(action) ? { action } : {}) });
  });
  page.on('response', response => {
    if (response.status() < 400 || !new URL(response.url()).pathname.startsWith('/api/pos/')) return;
    void response.json().then(body => { result.apiFailures.push({ route: new URL(response.url()).pathname, status: response.status(), code: body.code, error: body.error, ...requestPhases.get(response.request()) }); save(); }).catch(() => {});
  });
  return page;
}
async function login(page, role, transfer = false) {
  await page.goto(base + (role === 'customer' ? '/pos/portable/display' : '/pos/portable'), { waitUntil: 'domcontentloaded', timeout: 180000 });
  if (role === 'customer') {
    const choice = page.getByRole('button', { name: 'Customer screen', exact: true });
    if (await choice.count()) await choice.first().click();
  }
  const id = page.getByRole('textbox', { name: 'Pair ID', exact: true });
  await id.waitFor();
  if (await id.getAttribute('readonly') === null) await id.fill(pairId);
  await page.locator('input[name="passcode"]:visible').fill('1234');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const body = page.locator(role === 'customer' ? '[data-portable-customer-shell]:visible' : '[data-portable-pos-page="pos"]:visible');
  const confirmation = page.getByRole('alertdialog');
  try { await Promise.any([body.waitFor({ state: 'visible', timeout: 60000 }), confirmation.waitFor({ state: 'visible', timeout: 60000 })]); }
  catch { throw Error(role + ': admission did not reach checkout or transfer: ' + (await page.locator('body').innerText()).slice(0, 800)); }
  if (await confirmation.isVisible()) {
    await page.getByRole('button', { name: 'Transfer here', exact: true }).click();
    record(role + ': occupied-role transfer completed through the actual confirmation');
  } else if (transfer) throw Error(role + ': expected an explicit occupied-role transfer');
  await body.waitFor({ state: 'visible', timeout: 90000 });
  await page.waitForTimeout(1000);
}
async function logoutPos(page) {
  await page.getByRole('button', { name: 'Device settings', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out this POS', exact: true }).click();
  await page.locator('input[name="passcode"]:visible').waitFor({ timeout: 90000 });
  assert.equal(await page.locator('[data-portable-pos-page="pos"]:visible').count(), 0);
}
const sizes = [
  ...[320, 360, 375, 390, 414, 430].flatMap(width => [{ width, height: 844 }, { width: 844, height: width }]),
  ...[768, 820, 1024].flatMap(width => [{ width, height: width === 1024 ? 1366 : 1180 }, { width: width === 1024 ? 1366 : 1180, height: width }]),
  ...[1280, 1366, 1440, 1920].map(width => ({ width, height: 960 })), { width: 900, height: 650 },
];
async function measure(page, surface) {
  for (const size of sizes) {
    await page.setViewportSize(size); await page.waitForTimeout(60);
    const value = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth + 1 }));
    assert.equal(value.overflow, false, surface + ' horizontal overflow at ' + size.width + 'x' + size.height);
    result.sizes.push({ surface, ...value });
  }
  await page.setViewportSize({ width: 900, height: 650 });
  await page.screenshot({ path: path.join(output, surface + '-900x650.png'), fullPage: true });
}
try {
  const pos = await screen();
  await login(pos, 'staff'); record('POS ID/PIN reaches the actual authorized checkout');
  assert.equal(await pos.getByRole('button', { name: /POS notifications,/ }).count(), 1);
  assert.equal(await pos.getByRole('button', { name: /Device pair|Device connections/i }).count(), 0);
  record('Header has one unified bell and no device-pair shortcut');
  await measure(pos, 'pos');
  phase = 'initial-customer';
  const customer = await screen();
  await login(customer, 'customer'); record('Independent Customer PIN admission reaches the actual customer screen');
  await measure(customer, 'customer');
  const paired = state(); assert.ok(paired.customer); assert.equal(paired.staffActive, true);
  phase = 'logout-pos';
  await logoutPos(pos);
  const exited = state();
  assert.equal(exited.staffActive, false); assert.equal(exited.customer, paired.customer);
  assert.equal(await customer.locator('[data-portable-customer-shell]').isVisible(), true);
  record('Actual Settings logout revokes only POS and preserves the Customer database grant');
  phase = 'reentry-pos';
  await login(pos, 'staff');
  const returned = state(); assert.equal(returned.staffActive, true); assert.equal(returned.customer, paired.customer);
  assert.notEqual(returned.staffGeneration, paired.staffGeneration);
  record('PIN reentry creates a new staff generation without reconnecting Customer');
  phase = 'transfer-pos';
  const movedPos = await screen(); await login(movedPos, 'staff', true);
  const transferredPos = state(); assert.equal(transferredPos.customer, paired.customer);
  assert.notEqual(transferredPos.staffGeneration, returned.staffGeneration);
  record('POS Transfer keeps Customer and fences the previous staff generation');
  phase = 'transfer-customer';
  const movedCustomer = await screen(); await login(movedCustomer, 'customer', true);
  const transferredCustomer = state(); assert.equal(transferredCustomer.staffGeneration, transferredPos.staffGeneration);
  assert.notEqual(transferredCustomer.customer, paired.customer);
  record('Customer Transfer keeps POS and replaces only the previous Customer grant');
  phase = 'current-pos';
  await movedPos.getByRole('button', { name: /POS notifications,/ }).click();
  await movedPos.getByRole('heading', { name: 'POS notifications', exact: true }).waitFor();
  await movedPos.getByRole('heading', { name: 'Appointments', exact: true }).waitFor();
  record('Unified operational notification panel opens on the authenticated source');
  const identity = identities.get(movedPos);
  assert.ok(identity, 'Current document carries its exact authorized reader identity');
  result.readPayloads = await movedPos.evaluate(async identity => {
    const entries = [];
    for (const resource of ['catalog', 'settings']) {
      const url = '/api/pos/portable/workspace?resource=' + resource;
      const first = await fetch(url, { cache: 'no-store', headers: { 'X-Reylumi-Portable-Identity': identity } });
      const bytes = new TextEncoder().encode(await first.text()).byteLength;
      const next = await fetch(url, { cache: 'no-store', headers: { 'X-Reylumi-Portable-Identity': identity, 'If-None-Match': first.headers.get('etag') } });
      entries.push({ resource, initialStatus: first.status, initialBytes: bytes, conditionalStatus: next.status, conditionalBytes: new TextEncoder().encode(await next.text()).byteLength, cacheControl: next.headers.get('cache-control') });
    }
    return entries;
  }, identity);
  for (const entry of result.readPayloads) { assert.equal(entry.initialStatus, 200); assert.ok(entry.initialBytes > 0); assert.equal(entry.conditionalStatus, 304); assert.equal(entry.conditionalBytes, 0); assert.equal(entry.cacheControl, 'private, no-store'); }
  record('Real authenticated catalog/settings refresh transfers zero JSON body on unchanged references');
  assert.deepEqual(result.pageErrors, []);
  assert.deepEqual(result.apiFailures.filter(item => item.status >= 500 || item.route !== '/api/pos/workstation' || ![401, 409].includes(item.status)), [], 'Only expected workstation retirement/disconnected rejections are permitted');
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.error = error.stack || String(error); console.error(result.error); process.exitCode = 1;
} finally {
  result.finishedAt = new Date().toISOString(); save();
  for (const context of contexts) await context.close();
  await browser.close();
}
