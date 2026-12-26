import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chromium, webkit } from 'playwright-core';

// The release process generates this directory. Never silently exercise a
// stale checked-in app.js instead of the candidate being validated.
const bundle = process.env.REYLUMI_TEST_APP_LOCAL_BUNDLE;
const origin = 'https://my-place.invalid';
const salonA = '20000000-0000-4000-8000-000000000001';
const salonB = '20000000-0000-4000-8000-000000000002';

function installBridge({ salonA, salonB, candidates, setup }) {
  const host = window.__reylumiAppLocalContext = { version: 1, generation: crypto.randomUUID(), nonce: crypto.randomUUID(), scopeEpoch: 1 };
  const state = window.navigationTest = { contexts: [], switches: [], online: [], panels: [], recoveries: 0, errors: [] };
  const viewerId = '10000000-0000-4000-8000-000000000001';
  const user = { id: viewerId, display_name: 'Test Owner', email: 'test@example.invalid', status: 'active', language: 'en' };
  const actions = ['today', 'salon-settings', 'book', 'profile', 'services', 'staff', 'pos', 'schedule', 'payroll']
    .map(id => ({ id, label: id, href: '/staff/today' }));
  const workspace = (salonId, label, mode = 'manage') => ({
    id: mode + ':' + salonId, salonId, type: 'salon', salonMode: mode, label, description: label,
    roleCode: mode === 'staff' ? 'STAFF' : 'OWNER', roleLabel: mode === 'staff' ? 'Staff' : 'Owner',
    primaryAction: actions[0], quickActions: actions, menuActions: [], defaultHref: '/staff/today',
  });
  const options = [workspace(salonA, 'Salon A'), workspace(salonB, 'Salon B'), workspace(salonB, 'Work B', 'staff')];
  const salons = options.slice(0, 2).map(w => ({ id: w.salonId, name: w.label, city: 'Omaha', state: 'NE', status: 'active' }));
  let selected = options[0];
  const scope = () => 'v3:' + ['a', 'b', 'c'][options.indexOf(selected)].repeat(64);
  const dto = path => ({
    schemaVersion: 1, host: { ...host }, contextPath: path.split(/[?#]/)[0], workspaceHandoffVersion: 2,
    context: { scope: scope(), viewerId, salonId: selected.salonId, workspaceId: selected.id, authenticated: true, permissionRevision: '1' },
    access: { ownerWorkspace: selected.salonMode === 'manage', staffWorkspace: selected.salonMode === 'staff' },
    display: { role: selected.roleCode, name: user.display_name, language: 'en' },
    home: '/staff/today', grantStatus: 503, grant: null, offline: false, onlineValidatedAt: Date.now(),
  });
  state.contextEvent = (override = {}) => window.dispatchEvent(new CustomEvent('reylumi:app-local-context', {
    detail: { ...dto(location.pathname), ...override },
  }));
  window.addEventListener('reylumi:app-local-page-resolve', () => state.recoveries++);
  window.__reylumiAppLocalTransport = { async request({ kind, name, args }) {
    if (kind === 'context') {
      state.contexts.push(args.path);
      return dto(args.path);
    }
    if (kind === 'online') { state.online.push(args.path); return { ok: true }; }
    if (kind === 'cache') return null;
    if (kind === 'command') {
      if (name === candidates) return { value: { ok: true, data: [] } };
      if (name === setup) return new Promise(() => {});
      if (name !== 'shell.switch-workspace') { state.errors.push(name); throw new Error('Unexpected command'); }
      state.switches.push([args.workspaceId, args.destination]);
      if (state.failure !== 'before') selected = options.find(w => w.id === args.workspaceId);
      if (state.failure) throw new Error('Workspace response lost');
      return { path: args.destination };
    }
    const read = data => ({ schemaVersion: 1, status: 200, scope: scope(), etag: 'test-' + name, updatedAt: Date.now(), data });
    const navigation = {
      accountAvatarUrl: null, accountEmail: user.email, accountLabel: user.display_name,
      canManageStaff: true, canSwitchManageSalon: true, currentManageSalonId: selected.salonId,
      currentManageSalonName: selected.label, currentAccountName: 'Test', currentUserId: viewerId,
      currentStaffSalonId: salonB, currentStaffSalonName: 'Work B', currentWorkspace: selected,
      manageSalons: salons, staffSalons: [salons[1]], notificationSummary: { unreadCount: 0, previewItems: [], reviewHref: '/notifications', total: 0 },
      salonMode: selected.salonMode, workspaceOptions: options, workspaceSections: [], workspaceType: 'salon',
    };
    if (name === 'shell.navigation') return read({ scope: scope(), authenticated: true, ownerQueueScope: null, audience: 'owner', navigation });
    if (name === 'page.my-place') return read({ user, currentWorkspace: selected, workspaceOptions: options, salons, requests: { ok: true, data: [] }, ownerInvites: [], phoneVerified: true });
    if (name === 'page.settings') return read({ user, createdAtLabel: '', index: {
      managed: salons.map(s => ({ ...s, role: 'Owner', owner: true, permissions: {}, owners: [], address: '' })),
      staff: [salons[1]], accounts: [], hasBusinessWorkspace: true, activeWorkspace: { salonId: selected.salonId, mode: selected.salonMode },
    } });
    if (name === 'settings.personal' && args.kind === 'security') return read({ kind: 'security', user, overview: {
      account: { email: user.email, phone: null }, sessions: [], trustedDevices: [], activity: [], recoveryRequests: [],
      preferences: { loginAlertsEnabled: true, smsLoginAlertsEnabled: false }, smsLoginAlerts: { configured: false },
      recoveryCodes: { total: 0, unused: 0, used: 0, lastGeneratedAt: null }, mfa: { factors: [] },
    } });
    if (name === 'settings.direct') state.panels.push([args.salonId, args.kind]);
    // Intentionally stagger the hours read. Selecting the right URL is not sufficient
    // if the panel fails to expand once its nested reader finishes.
    if (name === 'settings.direct' && state.loadHours) {
      const base = { salonId: args.salonId, kind: args.kind, canManage: true, canViewSalonInformation: true };
      if (args.kind === 'booking') return read({ ...base, settings: {
        booking_enabled: true, online_booking_visible: true, guest_booking_enabled: true,
        minimum_lead_time_minutes: 60, maximum_advance_window_days: 30, slot_interval_minutes: 15,
        cancellation_window_minutes: 60, timezone_iana: 'America/Chicago',
      }, setup: { staff: [], services: [], assignments: [], availabilityRules: [], timeBlocks: [],
        timezone: 'America/Chicago', readinessByStaffId: {}, permissions: {} } });
      if (args.kind === 'salon-profile') {
        await new Promise(resolve => setTimeout(resolve, 60));
        return read({ ...base, setting: { business_name: 'Test Salon' }, hours: {
          timeZone: 'America/Chicago', weeklyHours: [{ dayOfWeek: 1, opensAtLocal: '09:00', closesAtLocal: '17:00', sortOrder: 0 }], specialHours: [],
        } });
      }
    }
    // All other private screens stop at the scoped read boundary.
    return new Promise(() => {});
  } };
}

test('installed My Place navigation, public pages and workspace recovery', {
  skip: bundle ? false : 'Set REYLUMI_TEST_APP_LOCAL_BUNDLE to the freshly generated LocalAppBundle directory',
}, async t => {
  const root = path.resolve(bundle);
  const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const assets = new Map(manifest.files.map(file => ['/' + file.path, file]));
  const browser = process.env.TEST_BROWSER_PATH
    ? await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH })
    : await webkit.launch();
  t.after(() => browser.close());
  const action = key => 'action.' + createHash('sha256').update(key).digest('hex').slice(0, 24);
  const candidates = action('app/staff/staff-link-code-actions.ts#listStaffLinkCodeCandidates');
  const setup = action('app/salon-setup/actions.ts#loadSalonSetupStatus');
  async function open(child, route = '/my-place') {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.routeWebSocket(/.*/, ws => { errors.push('websocket'); return ws.close(); });
    await page.route('**/*', intercept => {
      const req = intercept.request(), url = new URL(req.url());
      const file = assets.get(req.isNavigationRequest() && url.pathname === route ? '/index.html' : url.pathname);
      if (url.origin !== origin || req.method() !== 'GET' || !file) { errors.push('unlisted request'); return intercept.abort(); }
      const filename = path.resolve(root, file.path);
      assert.ok(filename.startsWith(root + path.sep));
      const body = readFileSync(filename);
      assert.equal(createHash('sha256').update(body).digest('hex'), file.sha256);
      return intercept.fulfill({ body, contentType: file.mime });
    });
    await page.addInitScript(installBridge, { salonA, salonB, candidates, setup });
    await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
    child.after(async () => {
      const state = await page.evaluate(() => window.navigationTest);
      await page.close();
      assert.deepEqual([...errors, ...state.errors, ...state.online], []);
    });
    if (route === '/my-place') await page.locator('[data-place-shortcuts]').first().waitFor();
    return page;
  }
  const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))));
  const shortcut = (page, row, title) => page.locator('[data-place-shortcuts]').nth(row).getByRole('link', { name: title, exact: true });
  await t.test('all current salon and personal links use local pages and support Back', async child => {
    const page = await open(child);
    const settings = '/settings?section=salon-' + salonA;
    const targets = [
      ['Working hours', settings + '-booking#opening-hours'],
      ['Booking settings', '/settings?bookingAccess=booking-page&section=salon-' + salonA + '-booking#booking-access'],
      ['View salon profile', '/salon-profile'],
      ['Business settings', settings],
      ['Services', settings + '-services'],
      ['Staff', settings + '-staff-team'],
      ['POS settings', settings + '-pos-display'],
      ['Details', settings + '-salon-profile'],
      ['Account settings', '/settings?section=personal-profile'],
      ['Security', '/settings?section=login-security'],
    ];
    for (const [label, target] of targets) {
      const link = target.includes('section=personal-') || target.endsWith('login-security')
        ? page.getByRole('link', { name: label, exact: true }) : shortcut(page, 0, label);
      await link.click();
      await page.waitForURL(origin + target);
      if (target.startsWith('/settings')) await page.locator('.settings-hub.compact-settings:visible').waitFor();
      await settle(page);
      assert.equal(page.url(), origin + target, label);
      await page.goBack();
      await page.waitForURL(origin + '/my-place');
    }
    assert.deepEqual(await page.evaluate(() => window.navigationTest.switches), []);
  });
  for (const [label, target] of [
    ['My profile', '/settings?section=staff-' + salonB + '-profile'],
    ['My appointments', '/staff/appointments'],
    ['My payroll', '/staff/my-work?tab=payroll'],
  ]) await t.test('staff shortcut ' + label + ' uses the selected staff workspace', async child => {
    const page = await open(child);
    await shortcut(page, 2, label).click();
    await page.waitForURL(origin + target);
    await settle(page);
    const { switches, contexts } = await page.evaluate(() => window.navigationTest);
    assert.deepEqual(switches, [['staff:' + salonB, target]]);
    assert.equal(contexts.at(-1), target);
    assert.equal(page.url(), origin + target);
    if (label === 'My profile') await page.waitForFunction(id => window.navigationTest.panels.some(([salon, kind]) => salon === id && kind === 'staff-workspace'), salonB);
  });
  await t.test('Help tap and native foreground refresh leave public content in place', async child => {
    const page = await open(child);
    await page.locator('button[aria-controls="customer-context-sheet"]').click();
    await page.locator('#customer-context-sheet a[href="/help"]').click();
    await page.getByRole('heading', { name: 'Help', exact: true, level: 1 }).waitFor();
    const paths = ['/help', '/help/' + manifest.help.slugs[0] + '?lang=vi', '/legal', '/privacy', '/terms', '/community', '/business-terms'];
    for (const target of paths) {
      if (target !== '/help') await page.evaluate(path => window.dispatchEvent(new CustomEvent('reylumi:app-local-navigate', { detail: { path } })), target);
      await page.waitForURL(origin + target);
      await settle(page);
      await page.evaluate(() => {
        window.dispatchEvent(new Event('reylumi:foreground'));
        window.navigationTest.contextEvent({ grantStatus: 200 });
        window.navigationTest.contextEvent({ grantStatus: 403 });
      });
      await settle(page);
      assert.equal(page.url(), origin + target);
    }
    const { recoveries, contexts } = await page.evaluate(() => window.navigationTest);
    assert.equal(recoveries, 0);
    assert.deepEqual(contexts, ['/my-place']);
  });
  await t.test('active salon opens All Settings directly, other salon preserves panel and hash through one switch', async child => {
    const page = await open(child);
    await page.evaluate(() => { window.navigationTest.loadHours = true; });
    await shortcut(page, 0, 'Working hours').click();
    await page.waitForURL(origin + '/settings?section=salon-' + salonA + '-booking#opening-hours');
    await page.locator('#opening-hours-body:visible').waitFor();
    assert.equal(await page.locator('#booking-access-body:visible').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.navigationTest.panels[0]), [salonA, 'booking']);
    assert.deepEqual(await page.evaluate(() => window.navigationTest.switches), []);
    await page.goBack();
    const target = '/settings?bookingAccess=booking-page&section=salon-' + salonB + '-booking#booking-access';
    await shortcut(page, 1, 'Booking settings').click();
    await page.waitForURL(origin + target);
    await page.waitForFunction(id => window.navigationTest.panels.some(([salon, kind]) => salon === id && kind === 'booking'), salonB);
    await page.locator('#booking-access-body:visible').waitFor();
    assert.equal(await page.locator('#opening-hours-body:visible').count(), 0);
    const { switches, contexts } = await page.evaluate(() => window.navigationTest);
    assert.deepEqual(switches, [['manage:' + salonB, target]]);
    assert.equal(contexts.at(-1), target);
  });
  for (const failure of ['before', 'after']) await t.test('lost switch response ' + failure + ' cookie change stays in My Place', async child => {
    const page = await open(child);
    await page.evaluate(failure => { window.navigationTest.failure = failure; }, failure);
    await shortcut(page, 1, 'Services').click();
    await page.getByText(/Check the current workspace in My Place/).waitFor();
    assert.equal(page.url(), origin + '/my-place');
    const { contexts, switches } = await page.evaluate(() => window.navigationTest);
    assert.equal(switches.length, 1);
    assert.deepEqual(contexts, ['/my-place', '/', '/my-place']);
    const expected = failure === 'before' ? salonA : salonB;
    await page.locator('[data-place-salon="manage:' + expected + '"]').getByText('Current workspace').waitFor();
  });
  await t.test('unconfirmed private access withdraws the page and retries without a role switch', async child => {
    const page = await open(child);
    await page.evaluate(() => window.navigationTest.contextEvent({ offlineState: 'unconfirmed' }));
    await page.locator('[data-context-failure="verification"]').getByRole('button', { name: 'Try again' }).click();
    await page.locator('[data-place-shortcuts]').first().waitFor();
    assert.equal(page.url(), origin + '/my-place');
    assert.deepEqual(await page.evaluate(() => window.navigationTest.contexts), ['/my-place', '/my-place']);
  });
  await t.test('a stale event does not redirect but a current private denial still resolves the selected home', async child => {
    const page = await open(child);
    await page.evaluate(() => {
      const test = window.navigationTest;
      test.contextEvent({ grantStatus: 403, host: { ...window.__reylumiAppLocalContext, scopeEpoch: 0 } });
      test.contextEvent({ grantStatus: 403, contextPath: '/help' });
    });
    await settle(page);
    assert.equal(page.url(), origin + '/my-place');
    await page.evaluate(() => window.navigationTest.contextEvent({ grantStatus: 403 }));
    await page.waitForURL(origin + '/staff/today');
    assert.equal(await page.evaluate(() => window.navigationTest.recoveries), 1);
    assert.deepEqual(await page.evaluate(() => window.navigationTest.contexts), ['/my-place', '/', '/staff/today']);
  });
  await t.test('security, salon media and staff invitations use their exact installed anchors', async child => {
    const page = await open(child);
    for (const path of ['/settings?section=login-security#sessions', '/settings?section=login-security#trusted-devices',
      '/settings?section=salon-' + salonA + '-salon-profile#salon-media', '/my-place?staff=' + salonB + '#staff']) {
      await page.evaluate(path => window.dispatchEvent(new CustomEvent('reylumi:app-local-navigate', { detail: { path } })), path);
      await page.waitForURL(origin + path);
      await settle(page);
      if (path.startsWith('/settings')) await page.locator('.settings-hub.compact-settings:visible').waitFor();
      if (path.includes('login-security')) {
        await page.locator(path.substring(path.indexOf('#')) + '[data-settings-in-path="true"]:visible').waitFor();
        await page.goBack();
        await page.waitForURL(origin + '/my-place');
      }
    }
    await page.getByText('This staff profile is no longer available to connect.').waitFor();
    const staffVisible = () => page.waitForFunction(() => Array.from(document.querySelectorAll('section#staff')).some(section => {
      const bounds = section.getBoundingClientRect();
      return section.getClientRects().length && bounds.top < innerHeight && bounds.bottom > 0;
    }));
    await staffVisible();
    await page.goBack();
    await page.waitForURL(origin + '/settings?section=salon-' + salonA + '-salon-profile#salon-media');
    await page.goForward();
    await page.waitForURL(origin + '/my-place?staff=' + salonB + '#staff');
    await staffVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('reylumi:app-local-navigate', { detail: { path: '/my-place#staff' } })));
    await page.waitForURL(origin + '/my-place#staff');
    await staffVisible();
    await page.goBack();
    await page.waitForURL(origin + '/my-place?staff=' + salonB + '#staff');
    await staffVisible();
  });
});
