import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

// Point at a freshly generated ios/Reylumi/LocalAppBundle. The checked-in
// bundle can be older than entry.tsx, so it is never selected implicitly.
const input = process.env.REYLUMI_TEST_APP_LOCAL_BUNDLE;
const origin = 'https://explore-denial.invalid';

// Stand in for WKScriptMessageHandler only. The page, React entry point,
// nativeRequest cancellation, shell and Explore registry all come from app.js.
function installBridge(scenario) {
  const state = window.__denialTest = {
    action: 'initial', contexts: [], resets: 0, rejected: 0, admitted: false,
    reads: [], signIns: 0, unexpected: [], privateDOM: false,
  };
  const host = scopeEpoch => ({ version: 1, scopeEpoch, nonce: crypto.randomUUID(), generation: crypto.randomUUID() });
  window.__reylumiAppLocalContext = host(1);
  const scope = 'v3:' + 'a'.repeat(64);
  const wire = body => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // Public guest fixture based on InstalledExploreRecoveryHTTP.exploreCore.
  const data = {
    'shell.navigation': { scope, authenticated: false, navigation: null, ownerQueueScope: null, audience: 'guest' },
    'shell.auxiliary': {
      scope, notice: { data: { scope, mode: null } }, summary: { data: null },
      configuration: { data: { scope, language: { enabled: false, portableEnabled: false, expiresAt: null }, campaign: { installed: false, runtime: null } } },
    },
    'http.shell.advertising': wire({ campaigns: [], limits: { sessionMinutes: 30 } }),
    'http.shell.campaigns': wire(null),
    'page.explore': {
      commentViewer: { identity: { name: 'Guest', role: 'personal', salonId: null, avatarUrl: null }, canModerate: false, canReplyAsSalon: false, isAuthenticated: false, userId: null },
      discoveryContent: { shortcuts: [] }, hasUrlLocation: true,
      homeContent: { error: null, inspiration: { error: null, hasMore: false, items: [], nextCursor: null }, newSalons: [], popularServices: [], recommendedSalons: [] },
      initialFeed: { items: [], hasMore: false, nextCursor: null, sessionCursor: null },
      initialLocationSource: 'manual', initialSearchMode: true, quickActions: [], workspaceLocation: { label: 'Chicago', source: 'manual' },
      initialResponse: {
        query: 'fixture-recovery', displayQuery: 'fixture-recovery', category: '', location: 'Chicago', locationSource: 'manual', locationOrigin: 'manual',
        page: 1, pageSize: 12, results: [], sections: { bestMatches: [], nearby: [], recommended: [] }, totalCount: 0, totalPages: 1,
        hasMore: false, nextCursor: null, groupCounts: { bestMatches: 0, nearby: 0, recommended: 0 }, target: 'salons', sort: 'relevance',
      },
      deferred: { extras: false, feed: false, showcase: false },
    },
  };
  const privateSelector = '[data-owner-workspace],[data-staff-workspace],[aria-label="Open account menu"],[aria-label="Open account switcher"],a[href^="/pos"],a[href^="/staff/"],a[href^="/payroll"]';
  new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === 1 && (node.matches(privateSelector) || node.querySelector(privateSelector))) state.privateDOM = true;
    }
  }).observe(document, { childList: true, subtree: true });
  function deny(kind) { state.unexpected.push(kind); throw new Error('Unexpected fixture request'); }
  window.__reylumiAppLocalTransport = { async request({ kind, name, args, nonce, scopeEpoch }) {
    if (kind === 'cache') return null;
    const current = window.__reylumiAppLocalContext;
    if (current.scopeEpoch !== scopeEpoch || current.nonce !== nonce) return deny('stale authority');
    if (kind === 'context') {
      state.contexts.push({ path: args.path, fresh: args.fresh === true, scopeEpoch });
      if (state.contexts.length > 4) return deny('context loop');
      // Let React install its listeners. Native reset is delivered before the
      // pending read rejects, causing its AbortSignal to fire first.
      await new Promise(resolve => setTimeout(resolve, 25));
      if (state.action === 'guest' || (scenario === 'automatic' && state.contexts.length === 2)) {
        if (args.path !== '/explore') return deny('wrong guest destination');
        state.admitted = true;
        return {
          schemaVersion: 1, context: { scope, viewerId: null, salonId: null, workspaceId: 'public', permissionRevision: '', authenticated: false },
          grant: null, display: { name: '', language: 'en', role: 'guest' }, access: { ownerWorkspace: false, staffWorkspace: false },
          offline: false, onlineValidatedAt: Date.now(), host: { ...current },
        };
      }
      const detail = { ...host(scopeEpoch + 1), reason: 'unauthenticated', status: 401 };
      window.__reylumiAppLocalContext = detail;
      state.resets++;
      window.dispatchEvent(new CustomEvent('reylumi:app-local-reset', { detail }));
      await new Promise(resolve => setTimeout(resolve, 5));
      state.rejected++;
      throw Object.assign(new Error('Please reconnect and sign in.'), { status: 401 });
    }
    if (kind === 'read') {
      if (!state.admitted || args.scope !== scope || !Object.hasOwn(data, name)) return deny('unexpected read');
      state.reads.push(name);
      return { schemaVersion: 1, status: 200, scope, updatedAt: Date.now(), etag: 'fixture-' + name, data: data[name] };
    }
    if (kind === 'online' && name === 'open' && state.action === 'signin') {
      const url = new URL(args.path, location.origin);
      if (!args.path.startsWith('/login?') || url.origin !== location.origin || url.pathname !== '/login' || url.hash ||
          [...url.searchParams].length !== 1 || url.searchParams.get('next') !== '/explore') return deny('unsafe login');
      state.signIns++;
      return { ok: true };
    }
    return deny(kind);
  } };
}

test('installed Explore recovers from a native 401 before context rejection', {
  skip: input ? false : 'Set REYLUMI_TEST_APP_LOCAL_BUNDLE to the freshly generated LocalAppBundle directory',
}, async t => {
  const { chromium } = createRequire(path.resolve('package.json'))('playwright-core');
  const base = path.resolve(input);
  const manifest = JSON.parse(readFileSync(path.join(base, 'manifest.json'), 'utf8'));
  const assets = new Map();
  for (const file of manifest.files) {
    const filename = path.resolve(base, file.path);
    assert.ok(filename.startsWith(base + path.sep));
    const body = readFileSync(filename);
    assert.equal(createHash('sha256').update(body).digest('hex'), file.sha256, file.path);
    assets.set('/' + file.path, { body, contentType: file.mime, status: 200 });
  }
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || undefined, args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const cases = [['/', 'automatic'], ['/', 'guest'], ['/explore', 'guest'], ['/explore', 'repeat'], ['/explore', 'signin']];
  for (const [route, scenario] of cases) await t.test(route + ' ' + scenario, async child => {
    const errors = [];
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', locale: 'en-US' });
    child.after(() => context.close());
    await context.route('**/*', requestRoute => {
      const req = requestRoute.request(), url = new URL(req.url());
      const key = req.isNavigationRequest() && url.pathname === route ? '/index.html' : url.pathname;
      if (url.origin === origin && req.method() === 'GET' && assets.has(key)) return requestRoute.fulfill(assets.get(key));
      errors.push('external or unlisted request');
      return requestRoute.abort();
    });
    await context.routeWebSocket(/.*/, ws => { errors.push('websocket'); return ws.close(); });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', () => errors.push('uncaught error'));
    page.on('console', message => { if (message.type() === 'error') errors.push('console error'); });
    await page.addInitScript(installBridge, scenario);
    await page.clock.install();
    await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
    const recovery = page.locator('.app-local-body [data-context-failure="sign-in"]');
    const guest = recovery.getByRole('button', { name: 'Continue as guest', exact: true });
    const signIn = recovery.getByRole('button', { name: 'Sign in', exact: true });
    const inspect = () => page.evaluate(() => window.__denialTest);
    const expected = route === '/' ? ['/', '/explore'] : ['/explore'];
    async function checkDenial() {
      await page.waitForFunction(count => window.__denialTest.rejected >= count, expected.length);
      await guest.waitFor({ state: 'visible' });
      await signIn.waitFor({ state: 'visible' });
      await page.clock.fastForward(30_000);
      const state = await inspect();
      assert.equal(new URL(page.url()).pathname, '/explore');
      assert.deepEqual(state.contexts.map(c => c.path), expected);
      assert.equal(state.signIns, 0);
      assert.equal(state.admitted, false);
      assert.deepEqual(state.reads, []);
      assert.equal(await recovery.locator('[data-lumi-loading-mark]').count(), 0);
      assert.ok(await guest.isEnabled() && await signIn.isEnabled());
    }
    if (scenario !== 'automatic') {
      await checkDenial();
      if (scenario === 'repeat') {
        await page.evaluate(() => { window.__denialTest.action = 'repeat'; });
        await guest.click();
        expected.push('/explore');
        await checkDenial();
      }
      if (scenario === 'signin') {
        await page.evaluate(() => { window.__denialTest.action = 'signin'; });
        await signIn.click();
        await page.waitForFunction(() => window.__denialTest.signIns === 1);
      } else {
        await page.evaluate(() => { window.__denialTest.action = 'guest'; });
        await guest.click();
        expected.push('/explore');
      }
    }
    if (scenario !== 'signin') {
      await page.waitForFunction(() => !document.querySelector('[data-explore-startup]') &&
        [...document.querySelectorAll('input')].some(el => el.value === 'fixture-recovery' && el.getClientRects().length));
      assert.equal(await recovery.count(), 0);
    }
    const state = await inspect();
    assert.deepEqual(state.contexts.map(c => c.path), expected);
    assert.deepEqual(state.contexts.map(c => c.scopeEpoch), expected.map((_, i) => i + 1));
    if (scenario === 'guest' || scenario === 'repeat') assert.equal(state.contexts.at(-1).fresh, true);
    assert.equal(state.signIns, Number(scenario === 'signin'));
    assert.equal(state.reads.filter(name => name === 'page.explore').length, Number(scenario !== 'signin'));
    assert.equal(state.rejected, state.resets);
    assert.equal(state.privateDOM, false);
    assert.deepEqual(state.unexpected, []);
    assert.deepEqual(errors, []);
  });
});
