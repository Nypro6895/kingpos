// Supplemental checks against the already-running, disposable source fixture.
// Never loads env files, restarts other servers or accesses production data.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { chromium } from 'playwright-core';

const root = process.cwd(), output = path.join(root, 'artifacts/owner-web-portable-entry-20261210');
const metadata = JSON.parse(fs.readFileSync(path.join(output, 'preview-server.json'), 'utf8'));
assert.equal(metadata.source, root); assert.equal(metadata.productionCredentialsLoaded, false); assert.equal(metadata.dispatchDisabled, true);
const base = new URL(metadata.base), login = new URL(metadata.ownerLoginUrl);
for (const url of [base, login]) assert.equal(url.hostname, '127.0.0.1');
const accessId = 'entry.extra_id-' + randomUUID().slice(0, 8), pin = String(1000 + Math.floor(Math.random() * 8999));
const receipt = { startedAt: new Date().toISOString(), source: root, base: base.origin, kind: 'Supplemental actual Next browser checks; existing disposable fixture reused', checks: [], runtimeErrors: [], consoleErrors: [], limitations: ['Loopback fixture has no Realtime websocket server', 'Native user agent in browser is not native device acceptance'] };
const save = () => fs.writeFileSync(path.join(output, 'supplemental-browser-qa.json'), JSON.stringify(receipt, null, 2));
const redact = value => String(value).replaceAll(accessId, '[synthetic-id]').replaceAll(pin, '[synthetic-pin]').replace(/portable_handoff=[^&\s"']+/g, 'portable_handoff=[redacted]');
const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const contexts = [];
async function context(options = {}) {
  const result = await browser.newContext({ viewport: { width: 1440, height: 960 }, ...options }); contexts.push(result);
  await result.route('**/*', route => ['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort('blockedbyclient'));
  result.on('page', page => { page.setDefaultTimeout(20000); page.on('pageerror', error => receipt.runtimeErrors.push(redact(error.message))); page.on('console', message => { if (message.type() === 'error') receipt.consoleErrors.push(redact(message.text())); }); });
  return result;
}
async function stage(name, run) {
  try { const data = await run(); receipt.checks.push({ name, status: 'passed', ...data }); console.log('PASS ' + name); }
  catch (error) { receipt.checks.push({ name, status: 'failed', error: redact(error.message).slice(0, 1800) }); console.log('FAIL ' + name + ': ' + redact(error.message).split('\n')[0]); }
  save();
}
const owner = await context(), page = await owner.newPage();
try {
  await stage('Fixture owner remains authenticated', async () => {
    await page.goto(login.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByRole('heading', { name: 'More', exact: true }).waitFor();
    assert.equal(new URL(page.url()).origin, base.origin);
  });
  const ownerCookies = await owner.cookies();
  for (const [name, viewport] of [['desktop', { width: 1440, height: 960 }], ['mobile', { width: 390, height: 844 }]]) {
    await stage(`${name} actual More popover POS click`, async () => {
      await page.setViewportSize(viewport); await page.goto(base.origin + '/more', { waitUntil: 'domcontentloaded' });
      await page.locator('summary[data-more-menu-target]:visible').first().click();
      const region = page.getByRole('region', { name: 'More', exact: true }); await region.waitFor();
      const anchor = region.getByRole('link', { name: 'POS', exact: true }); assert.equal(await anchor.getAttribute('href'), '/pos');
      await page.screenshot({ path: path.join(output, `supplement-more-popover-${name}.png`), fullPage: true });
      await anchor.click(); await page.waitForURL(url => url.pathname === '/pos/portable', { timeout: 90000 });
      await page.getByLabel('4-digit passcode', { exact: true }).waitFor();
      assert.equal(await page.locator('[data-owner-workspace]').count(), 0);
    });
  }
  await stage('More popover Control-click opens Portable in new tab', async () => {
    await page.setViewportSize({ width: 1440, height: 960 }); await page.goto(base.origin + '/more', { waitUntil: 'domcontentloaded' });
    await page.locator('summary[data-more-menu-target]:visible').first().click();
    const newTab = owner.waitForEvent('page'); await page.getByRole('region', { name: 'More', exact: true }).getByRole('link', { name: 'POS', exact: true }).click({ modifiers: ['Control'] });
    const opened = await newTab; await opened.waitForURL(url => url.pathname === '/pos/portable', { timeout: 90000 }); await opened.getByLabel('4-digit passcode', { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/more'); await opened.close();
  });
  await stage('GET/HEAD query filters and untouched route boundaries', async () => {
    const routes = [['/pos/book?date=2026-12-10&q=QA%20entry&staffId=qa-staff','/pos/portable/book'], ['/pos/ticket?date=2026-12-10&q=QA&status=closed','/pos/portable/ticket'], ['/pos/report?date=2026-12-10','/pos/portable/report']];
    const results = [];
    for (const [from, destination] of routes) for (const method of ['GET','HEAD']) {
      const result = await owner.request.fetch(base.origin + from, { method, maxRedirects: 0 }); const location = new URL(result.headers().location, base);
      assert.equal(result.status(), 307); assert.equal(location.pathname, destination); assert.deepEqual([...location.searchParams], [...new URL(from, base).searchParams]);
      assert.match(result.headers()['cache-control'], /no-store/); assert.match(result.headers().vary, /User-Agent/i);
      results.push({ route: from, method, status: result.status(), destination });
    }
    for (const route of ['/pos/settings','/pos/customer-display','/pos/customer-display?token=nonexistent-isolated-token','/pos/portable']) for (const method of ['GET','HEAD']) {
      const result = await owner.request.fetch(base.origin + route, { method, maxRedirects: 0, timeout: 90000 });
      const location = result.headers().location; assert.notEqual(location ? new URL(location, base).pathname : '', '/pos/portable', `${route} bypasses entry redirect`);
      assert.ok(result.status() < 500, `${method} ${route} does not fail`); results.push({ route, method, status: result.status(), locationPath: location ? new URL(location, base).pathname : null });
    }
    return { routes: results };
  });
  for (const marker of ['ReylumiIOS/1.0','ReylumiAndroid/1.0']) await stage(`Authenticated ${marker.split('/')[0]} retains actual Owner UI`, async () => {
    const native = await context({ userAgent: 'Mozilla/5.0 ' + marker, viewport: { width: 390, height: 844 } }); await native.addCookies(ownerCookies);
    const app = await native.newPage(); await app.goto(base.origin + '/pos', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await app.locator('[data-owner-workspace]').waitFor({ timeout: 60000 }); await app.locator('[data-pos-owner-page]').waitFor({ timeout: 60000 }); assert.equal(new URL(app.url()).pathname, '/pos');
    assert.equal(await app.locator('[data-portable-login-page]').count(), 0);
    await app.screenshot({ path: path.join(output, `supplement-native-${marker.split('/')[0]}.png`), fullPage: true });
    await app.close();
  });
  let created = false;
  await stage('Create synthetic Portable ID through actual Owner settings action', async () => {
    await page.goto(base.origin + '/pos/settings#access', { waitUntil: 'domcontentloaded', timeout: 90000 });
    const access = page.locator('details#access'); if (!await access.getAttribute('open')) await access.locator('summary').click();
    await access.getByRole('button', { name: 'Create ID', exact: true }).waitFor(); await access.getByRole('button', { name: 'Create ID', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Create Portable ID', exact: true }); await dialog.waitFor();
    const idInput = dialog.getByLabel('ID', { exact: true });
    await idInput.evaluate(input => { new RegExp(input.pattern, 'v'); });
    for (const invalid of ['invalid space','invalid/slash']) {
      await idInput.fill(invalid); assert.equal(await idInput.evaluate(input => input.validity.patternMismatch), true, 'HTML pattern rejects invalid ID characters');
    }
    await idInput.fill(accessId); assert.equal(await idInput.evaluate(input => input.checkValidity()), true, 'HTML pattern accepts dot, underscore and hyphen');
    await dialog.getByLabel('4-digit passcode', { exact: true }).fill(pin); await dialog.getByRole('button', { name: 'Create ID', exact: true }).click();
    await access.getByRole('article', { name: 'Portable ID ' + accessId, exact: true }).waitFor(); created = true;
    return { patternValidation: ['browser RegExp v compiles','space and slash rejected','dot, underscore and hyphen accepted','valid real Server Action succeeds'] };
  });
  if (created) {
    await stage('Portable real ID/PIN admission and existing session return via Owner POS link', async () => {
      await page.goto(base.origin + '/pos', { waitUntil: 'domcontentloaded' }); await page.getByLabel('Pair ID', { exact: true }).fill(accessId); await page.getByLabel('4-digit passcode', { exact: true }).fill(pin); await page.getByRole('button', { name: 'Connect', exact: true }).click();
      await page.locator('[data-portable-pos-page="pos"]').waitFor({ timeout: 90000 });
      assert.equal(await page.locator('[data-owner-workspace]').count(), 0);
      const before = await page.evaluate(() => ({ pairCookie: document.cookie.includes('kingpos-portable'), href: location.pathname })); assert.equal(before.href, '/pos/portable');
      await page.screenshot({ path: path.join(output, 'supplement-portable-authenticated.png'), fullPage: true });
      await page.goto(base.origin + '/more', { waitUntil: 'domcontentloaded' }); await page.locator('summary[data-more-menu-target]:visible').first().click(); await page.getByRole('region', { name: 'More', exact: true }).getByRole('link', { name: 'POS', exact: true }).click();
      await page.waitForURL(url => url.pathname === '/pos/portable', { timeout: 90000 });
      // A fresh full browser document requires PIN again under the existing gate.
      const form = page.getByRole('form', { name: 'Connect POS', exact: true }); await form.waitFor();
      assert.equal(await page.locator('[data-owner-workspace]').count(), 0);
      return { admission: 'Actual Portable editor opened after valid ID/PIN', return: 'Existing browser document PIN boundary remains enforced' };
    });
  }
  receipt.status = receipt.checks.some(check => check.status === 'failed') ? 'failed' : 'passed';
  receipt.finishedAt = new Date().toISOString(); receipt.sourceHashes = Object.fromEntries(['proxy.ts','lib/owner-pos-entry.ts'].map(file => [file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')])); save();
} finally { for (const result of contexts) await result.close(); await browser.close(); }
console.log(`Supplemental QA ${receipt.status}: ${receipt.checks.filter(check=>check.status==='passed').length}/${receipt.checks.length} checks passed; ${receipt.runtimeErrors.length} runtime errors.`);
if (receipt.status !== 'passed') process.exitCode = 1;
