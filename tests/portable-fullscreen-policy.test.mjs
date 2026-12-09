import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const desktopUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36';
const ipadUA = 'Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1';
const macUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';
const desktop = { userAgent: desktopUA, platform: 'Win32', maxTouchPoints: 0, standalone: false, native: false, enabled: true, requestAvailable: true };
const browserPath = [process.env.TEST_BROWSER_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(path => path && existsSync(path));

async function loadActualModule(file) {
  const result = await build({ entryPoints: [file], bundle: true, write: false, format: 'esm', platform: 'node' });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}

test('fullscreen presentation policy distinguishes Apple touch devices, native hosts and desktop PWA capability', async t => {
  const { portableFullscreenMode, readPortableFullscreenMode, browserFullscreenSupported } = await loadActualModule('lib/portable-fullscreen.ts');
  const cases = [
    ['iPad Safari', { userAgent: ipadUA, platform: 'iPad', maxTouchPoints: 5 }, 'ios'],
    ['iPad requesting desktop website', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 5 }, 'ios'],
    ['Apple Home Screen', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 5, standalone: true }, 'standalone'],
    ['iPhone', { userAgent: 'Mozilla/5.0 iPhone Safari/605.1.15', platform: 'iPhone' }, 'ios'],
    ['physical Mac without multitouch', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 0 }, 'browser'],
    ['desktop Chrome', {}, 'browser'],
    ['installed desktop PWA', { standalone: true }, 'browser'],
    ['fullscreen denied by browser policy', { enabled: false }, 'unsupported'],
    ['missing request API', { requestAvailable: false }, 'unsupported'],
    ['native host', { native: true }, 'embedded'],
    ['native Apple host', { native: true, userAgent: ipadUA, standalone: true }, 'embedded'],
  ];
  for (const [name, patch, expected] of cases) {
    await t.test(name, () => assert.equal(portableFullscreenMode({ ...desktop, ...patch }), expected));
  }
  await t.test('server rendering has no browser capability', () => {
    assert.equal(readPortableFullscreenMode(), 'unsupported');
    assert.equal(browserFullscreenSupported(), false);
  });
});

test('shared Apple touch detection preserves existing installation availability', async t => {
  const { portableAppleTouchDevice, portableInstallEnvironment } = await loadActualModule('lib/portable-install-environment.ts');
  const cases = [
    ['Windows browser', {}, false, 'browser'],
    ['iPad UA', { userAgent: ipadUA, platform: 'iPad', maxTouchPoints: 5 }, true, 'ios'],
    ['iPad desktop UA', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 5 }, true, 'ios'],
    ['Mac without touch', { userAgent: macUA, platform: 'MacIntel' }, false, 'browser'],
    ['one touch point does not identify an iPad', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 1 }, false, 'browser'],
    ['iPhone UA', { userAgent: 'iPhone' }, true, 'ios'],
    ['Home Screen already installed', { userAgent: ipadUA, standalone: true }, true, 'hidden'],
    ['desktop already installed', { standalone: true }, false, 'hidden'],
    ['Windows native host', { native: true }, false, 'hidden'],
    ['Reylumi native UA', { userAgent: ipadUA + ' ReylumiIOS/1.0.1' }, true, 'hidden'],
  ];
  for (const [name, patch, apple, install] of cases) {
    await t.test(name, () => {
      const environment = { ...desktop, ...patch };
      assert.equal(portableAppleTouchDevice(environment), apple);
      assert.equal(portableInstallEnvironment(environment), install);
    });
  }
});

// Actual component and helpers; only translation is replaced. The fixture owns
// browser Fullscreen/MediaQuery APIs to observe every request deterministically.
// This checks application policy, not physical Safari keyboard/security UI.
async function fullscreenBrowserFixture() {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React,{useEffect} from 'react';
      import {createRoot} from 'react-dom/client';
      import {PortableFullscreenButton} from './app/pos/portable/portable-fullscreen-button';
      import {readPortableFullscreenMode,browserFullscreenSupported} from './lib/portable-fullscreen';
      function App(){
        useEffect(()=>{window.fixture.readMode=readPortableFullscreenMode;window.fixture.supported=browserFullscreenSupported;setTimeout(()=>{window.fixture.ready=true},0)},[]);
        return <section data-portable-pos-shell><PortableFullscreenButton cornerExit={location.search.includes('corner')}/></section>;
      }
      const root=createRoot(document.getElementById('root'));window.fixture.unmount=()=>root.unmount();root.render(<App/>);
    ` },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    plugins: [{ name: 'fullscreen-translation-only', setup(builder) {
      builder.onResolve({ filter: /^@\/components\/workspace-language$/ }, () => ({ path: 'translation', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const useWorkspaceTranslation=()=>text=>text;' }));
    } }],
  });
  const script = result.outputFiles[0].text;
  const server = createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(script); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

async function openFixture(browser, origin, patch = {}, path = '/') {
  const environment = { ...desktop, mediaStandalone: false, legacyStandalone: false, nativeDesktop: false, ...patch };
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  await context.addInitScript(environment => {
    const current = { ...environment };
    const calls = { requests: [], exits: 0, native: [], subscriptions: 0, unsubscriptions: 0 };
    const media = new EventTarget();
    Object.defineProperty(media, 'matches', { get: () => current.mediaStandalone });
    const originalMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(display-mode: standalone)' ? media : originalMatchMedia(query);
    for (const property of ['userAgent', 'platform', 'maxTouchPoints']) {
      Object.defineProperty(navigator, property, { configurable: true, get: () => current[property] });
    }
    Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => current.legacyStandalone });
    let fullscreenElement = null;
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => current.enabled });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
    Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, get() {
      return current.requestAvailable ? function () {
        calls.requests.push(this.hasAttribute('data-portable-pos-shell') ? 'portable-shell' : this.tagName);
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- The browser stores the element receiving requestFullscreen.
        fullscreenElement = this;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      } : undefined;
    } });
    document.exitFullscreen = () => {
      calls.exits++;
      fullscreenElement = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
    let nativeFullscreen = false;
    let nativeListener;
    if (current.nativeDesktop) window.kingposDesktop = { windowControls: {
      fullscreen(toggle) {
        calls.native.push(toggle === true ? 'toggle' : 'query');
        if (toggle === true) nativeFullscreen = !nativeFullscreen;
        return Promise.resolve(nativeFullscreen);
      },
      onFullscreen(callback) { calls.subscriptions++; nativeListener = callback; return () => { calls.unsubscriptions++; nativeListener = undefined; }; },
    } };
    window.fixture = {
      calls,
      ready: false,
      setEnvironment(patch) { Object.assign(current, patch); media.dispatchEvent(new Event('change')); },
      browserFullscreen(active) { fullscreenElement = active ? document.querySelector('[data-portable-pos-shell]') : null; document.dispatchEvent(new Event('fullscreenchange')); },
      nativeFullscreen(active) { nativeFullscreen = active; nativeListener?.(active); },
    };
  }, environment);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origin + path);
    await page.waitForFunction(() => window.fixture.ready);
    return { context, page, errors, read: () => page.evaluate(() => ({ mode: window.fixture.readMode(), supported: window.fixture.supported(), calls: window.fixture.calls })) };
  } catch (error) { await context.close(); throw error; }
}

test('actual fullscreen control respects iPad policy and preserves desktop/native operations', { timeout: 90000 }, async t => {
  assert.ok(browserPath, 'A Chrome/Edge executable or TEST_BROWSER_PATH is required');
  const fixture = await fullscreenBrowserFixture();
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    const hiddenCases = [
      ['iPad Safari', { userAgent: ipadUA, platform: 'iPad', maxTouchPoints: 5 }, 'ios'],
      ['iPad desktop UA', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 5 }, 'ios'],
      ['iPad standalone media query', { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 5, mediaStandalone: true }, 'standalone'],
      ['iPad legacy standalone signal', { userAgent: ipadUA, platform: 'iPad', maxTouchPoints: 5, legacyStandalone: true }, 'standalone'],
      ['native Reylumi iOS', { userAgent: ipadUA + ' ReylumiIOS/1.0.1', platform: 'iPad', maxTouchPoints: 5 }, 'embedded'],
      ['fullscreen disabled', { enabled: false }, 'unsupported'],
      ['request API absent', { requestAvailable: false }, 'unsupported'],
    ];
    for (const [name, environment, expectedMode] of hiddenCases) {
      await t.test(name + ' never exposes or automatically requests DOM fullscreen', async () => {
        const f = await openFixture(browser, fixture.origin, environment);
        try {
          assert.equal(await f.page.locator('[data-portable-fullscreen-button]').count(), 0);
          assert.equal((await f.read()).mode, expectedMode);
          await f.page.evaluate(() => { document.dispatchEvent(new Event('fullscreenchange')); window.dispatchEvent(new Event('resize')); });
          assert.deepEqual((await f.read()).calls.requests, []);
          assert.deepEqual((await f.read()).calls.native, []);
          assert.deepEqual(f.errors, []);
        } finally { await f.context.close(); }
      });
    }

    for (const [name, environment] of [['desktop Chrome', {}], ['installed desktop Chrome PWA', { mediaStandalone: true }]]) {
      await t.test(name + ' enters only on click and exits normally', async () => {
        const f = await openFixture(browser, fixture.origin, environment);
        try {
          assert.deepEqual((await f.read()).calls.requests, []);
          assert.equal((await f.read()).mode, 'browser');
          await f.page.getByRole('button', { name: 'Enter full view', exact: true }).click();
          await f.page.getByRole('button', { name: 'Exit full view', exact: true }).waitFor();
          assert.deepEqual((await f.read()).calls.requests, ['portable-shell']);
          await f.page.getByRole('button', { name: 'Exit full view', exact: true }).click();
          await f.page.getByRole('button', { name: 'Enter full view', exact: true }).waitFor();
          assert.equal((await f.read()).calls.exits, 1);
          assert.deepEqual((await f.read()).calls.requests, ['portable-shell']);
          assert.deepEqual(f.errors, []);
        } finally { await f.context.close(); }
      });
    }

    await t.test('a stale rendered click handler cannot enter after the environment stops allowing it', async () => {
      const f = await openFixture(browser, fixture.origin);
      try {
        const button = f.page.getByRole('button', { name: 'Enter full view', exact: true });
        await button.waitFor();
        const blocked = [
          { userAgent: ipadUA, platform: 'iPad', maxTouchPoints: 5 },
          { userAgent: macUA, platform: 'MacIntel', maxTouchPoints: 5 },
          { mediaStandalone: true },
          { userAgent: ipadUA + ' ReylumiIOS/1.0.1' },
          { ...desktop, mediaStandalone: false, enabled: false },
          { enabled: true, requestAvailable: false },
        ];
        for (const environment of blocked) {
          await f.page.evaluate(patch => window.fixture.setEnvironment(patch), environment);
          // The old rendered node remains present. Its original React callback
          // must recheck live capability rather than rely on its mount result.
          assert.equal(await button.count(), 1);
          await button.click();
          assert.deepEqual((await f.read()).calls.requests, []);
        }
        await f.page.evaluate(patch => window.fixture.setEnvironment(patch), { ...desktop, mediaStandalone: false });
        await button.click();
        assert.deepEqual((await f.read()).calls.requests, ['portable-shell']);
        assert.deepEqual(f.errors, []);
      } finally { await f.context.close(); }
    });

    await t.test('native Windows uses its own query/toggle/event contract without DOM APIs', async () => {
      const f = await openFixture(browser, fixture.origin, { nativeDesktop: true, enabled: false, requestAvailable: false });
      try {
        await f.page.getByRole('button', { name: 'Enter full view', exact: true }).waitFor();
        assert.deepEqual((await f.read()).calls.native, ['query']);
        assert.equal((await f.read()).calls.subscriptions, 1);
        await f.page.getByRole('button', { name: 'Enter full view', exact: true }).click();
        await f.page.getByRole('button', { name: 'Exit full view', exact: true }).waitFor();
        assert.deepEqual((await f.read()).calls.native, ['query', 'toggle']);
        await f.page.getByRole('button', { name: 'Exit full view', exact: true }).click();
        await f.page.getByRole('button', { name: 'Enter full view', exact: true }).waitFor();
        await f.page.evaluate(() => window.fixture.nativeFullscreen(true));
        await f.page.getByRole('button', { name: 'Exit full view', exact: true }).waitFor();
        assert.deepEqual((await f.read()).calls.native, ['query', 'toggle', 'toggle']);
        assert.deepEqual((await f.read()).calls.requests, []);
        assert.equal((await f.read()).calls.exits, 0);
        await f.page.evaluate(() => window.fixture.unmount());
        assert.equal((await f.read()).calls.unsubscriptions, 1);
        assert.deepEqual(f.errors, []);
      } finally { await f.context.close(); }
    });

    await t.test('corner exit follows external fullscreen state without entering automatically', async () => {
      const f = await openFixture(browser, fixture.origin, {}, '/?corner');
      try {
        assert.equal(await f.page.locator('[data-portable-fullscreen-button]').count(), 0);
        assert.deepEqual((await f.read()).calls.requests, []);
        await f.page.evaluate(() => window.fixture.browserFullscreen(true));
        await f.page.getByRole('button', { name: 'Exit full view', exact: true }).click();
        await f.page.locator('[data-portable-fullscreen-button]').waitFor({ state: 'detached' });
        assert.equal((await f.read()).calls.exits, 1);
        assert.deepEqual((await f.read()).calls.requests, []);
        assert.deepEqual(f.errors, []);
      } finally { await f.context.close(); }
    });
  } finally { await browser.close(); await fixture.close(); }
});
