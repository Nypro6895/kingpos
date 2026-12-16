import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright-core';

const browserPath = [process.env.TEST_BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(path => path && existsSync(path));
const layoutKey = 'reylumi:portable-pos-layout:v1';
const keyboardKey = 'kingpos:device-input:v1:supplemental-keyboard';
const twoKeyboardHint = 'Choose POS keyboard for touch entry, or use a Bluetooth or USB keyboard.';
const twoKeyboardHintVi = 'Bật bàn phím POS để nhập bằng cảm ứng, hoặc dùng bàn phím Bluetooth hay USB.';
const iPadUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/17.7 Safari/605.1.15';

test('layout preference normalization and server snapshot keep Current as the safe default', async () => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';import {renderToString} from 'react-dom/server';
    import {usePortablePosLayoutPreferences,normalizePortablePosLayoutPreferences} from './lib/portable-pos-layout-preference';
    function Reader(){return <span>{JSON.stringify(usePortablePosLayoutPreferences())}</span>}
    export const render=()=>renderToString(<Reader/>);export const normalize=normalizePortablePosLayoutPreferences;
  ` }, bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic' });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  assert.match(module.exports.render(), /current/);
  assert.match(module.exports.render(), /true/);
  for (const value of [null, false, 'two', [], { layout: 'unknown', showCategories: 'false' }]) {
    assert.deepEqual(module.exports.normalize(value), { layout: 'current', showCategories: true });
  }
  assert.deepEqual(module.exports.normalize({ layout: 'two', showCategories: false }), { layout: 'two', showCategories: false });
});

async function settingsFixture() {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React,{useEffect} from 'react';import {createRoot} from 'react-dom/client';
      import {PortableGlassTheme} from './components/portable-glass-theme';
      import {DeviceInputSettingsButton} from './app/pos/portable/device-settings-panel';
      import {usePortablePosLayoutPreferences,savePortablePosLayoutPreferences} from './lib/portable-pos-layout-preference';
      function App(){const value=usePortablePosLayoutPreferences();useEffect(()=>{window.fixture.ready=true;window.fixture.saveLayout=savePortablePosLayoutPreferences},[]);return <><PortableGlassTheme/><output data-layout-reader>{JSON.stringify(value)}</output><DeviceInputSettingsButton/></>}
      createRoot(document.getElementById('root')).render(<App/>);
    ` },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', outdir: 'out', loader: { '.css': 'css', '.svg': 'dataurl' },
    plugins: [{ name: 'settings-only-boundaries', setup(builder) {
      builder.onResolve({ filter: /^next\/navigation$|^@\/components\/workspace-language$|^@\/components\/overlay-dismissal$|^@\/lib\/portable-device-storage$|^\.\/portable-native-mode-settings$|^\.\/desktop-update$|^\.\/portable-browser-pin-gate$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
        path === 'next/navigation' ? `export const usePathname=()=>'/pos/portable';`
          : path.endsWith('workspace-language') ? `import copy from './lib/vietnamese-settings-copy.json';const translate=text=>window.fixture.language==='vi'?(copy[text]??text):text;export const WorkspaceText=({text})=>translate(text);export const useWorkspaceTranslation=()=>translate;`
          : path.endsWith('overlay-dismissal') ? `export const useTransientOverlay=()=>{};export const useNativeDialogNavigation=()=>{};`
          : path.endsWith('portable-device-storage') ? `export const desktopDevice=()=>window.fixture.desktop;export const nativePortableDevice=()=>window.fixture.native;export const iosPortableDevice=()=>window.fixture.native?.platform==='ios'?window.fixture.native:undefined;`
          : path === './portable-native-mode-settings' ? `export const PortableNativeModeSettings=()=>window.fixture.native?<section data-native-settings>Existing native POS controls</section>:null;`
          : path === './desktop-update' ? `export const DesktopUpdate=({onClose})=><section data-update-panel>Existing Windows update panel<button onClick={onClose}>Close update</button></section>;`
          : `export const PortableOwnRoleExit=()=>window.fixture.browserRole?<div className="device-list-row"><span>This session</span><button onClick={()=>window.fixture.signouts++}>Sign out this POS</button></div>:null;` }));
    } }],
  });
  const js = result.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = result.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/bundle.js' ? 'text/javascript' : req.url === '/bundle.css' ? 'text/css' : 'text/html');
    res.end(req.url === '/bundle.js' ? js : req.url === '/bundle.css' ? css : '<!doctype html><meta charset="utf-8"><style>body{margin:20px;font-family:Arial}</style><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

async function contextFor(browser, { viewport = { width: 1024, height: 768 }, iPad = false, standalone = false, desktop = false, native = false, blocked = false, malformed = false } = {}) {
  const context = await browser.newContext({ viewport, ...(iPad ? { userAgent: iPadUA } : native ? { userAgent: 'Mozilla/5.0 iPad ReylumiIOS/1.0.1 Safari/605.1.15' } : {}) });
  await context.addInitScript(({ iPad, standalone, desktop, native, blocked, malformed, layoutKey }) => {
    window.fixture = { ready: false, browserRole: !desktop && !native, signouts: 0, opens: 0, help: 0, fullscreen:false,fullscreenCalls:[] };
    if (iPad) { Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }); Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }); }
    if (standalone) Object.defineProperty(navigator, 'standalone', { value: true });
    if (native) window.fixture.native = { platform: 'ios' };
    if (desktop) window.fixture.desktop = {
      display: { open: async () => { window.fixture.opens++; } },
      updates: { state: async () => ({ phase: 'idle', currentVersion: '0.7.10', version: '', message: '' }), now: async () => ({}) },
      offline: { prepareUpdate: async () => ({}) },
      windowControls: { fullscreen:async toggle=>{if(toggle===true){window.fixture.fullscreenCalls.push(true);window.fixture.fullscreen=!window.fixture.fullscreen}return window.fixture.fullscreen},onFullscreen:()=>()=>{}, action: async action => { if (action === 'help') window.fixture.help++; } },
    };
    if (malformed) localStorage.setItem(layoutKey, '{not-json');
    if (blocked) {
      const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (key) { if (key === layoutKey) throw Error('QA unavailable storage'); return get.call(this, key); };
      Storage.prototype.setItem = function (key, value) { if (key === layoutKey) throw Error('QA unavailable storage'); return set.call(this, key, value); };
    }
  }, { iPad, standalone, desktop, native, blocked, malformed, layoutKey });
  return context;
}

async function openSettings(context, origin) {
  const page = await context.newPage(); page.setDefaultTimeout(7000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/pos/portable'); await page.waitForFunction(() => window.fixture.ready);
  await page.getByRole('button', { name: 'Device settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Device settings', exact: true }); await dialog.waitFor();
  return { page, dialog, errors };
}

async function screenshot(page, name) {
  if (!process.env.PORTABLE_SETTINGS_QA_DIR) return;
  await mkdir(process.env.PORTABLE_SETTINGS_QA_DIR, { recursive: true });
  await page.screenshot({ path: resolve(process.env.PORTABLE_SETTINGS_QA_DIR, name + '.png') });
}

test('actual POS Settings regroup controls while preserving preference, platform and theme boundaries', { timeout: 90000 }, async t => {
  const fixture = await settingsFixture();
  const browser = await (process.env.TEST_BROWSER_ENGINE === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ executablePath: browserPath, headless: true }));
  try {
    await t.test('iPad settings saves Current/Two, retains optional touch input and keeps customer flags independent', async () => {
      const context = await contextFor(browser, { iPad: true });
      try {
        const { page, dialog, errors } = await openSettings(context, fixture.origin);
        const nav = dialog.getByRole('navigation', { name: 'Settings groups' });
        assert.deepEqual(await nav.getByRole('button').allTextContents(), ['POS workspace', 'Customer display', 'Appearance']);
        assert.equal(await dialog.getByLabel('POS layout', { exact: true }).inputValue(), 'current');
        assert.equal(await dialog.getByRole('switch', { name: 'Show POS service categories' }).count(), 0);
        assert.equal(await dialog.getByText(twoKeyboardHint, { exact: true }).count(), 0);
        await dialog.getByRole('switch', { name: 'POS keyboard', exact: true }).click();
        assert.equal(await page.evaluate(key => localStorage.getItem(key), keyboardKey), 'true');
        assert.equal(await dialog.getByText('Full view', { exact: true }).count(), 1);
        await screenshot(page, 'ipad-current-pos');
        await dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
        await page.waitForFunction(() => document.querySelector('[data-layout-reader]').textContent.includes('"layout":"two"'));
        assert.equal(await dialog.getByText(twoKeyboardHint, { exact: true }).isVisible(), true);
        assert.equal(await dialog.getByRole('switch', { name: 'POS keyboard', exact: true }).isVisible(), true);
        const categories = dialog.getByRole('switch', { name: 'Show POS service categories', exact: true });
        await categories.click(); assert.equal(await categories.getAttribute('aria-checked'), 'false');
        await screenshot(page, 'ipad-two-pos');
        await dialog.getByLabel('POS layout', { exact: true }).selectOption('current');
        assert.equal(await dialog.getByText(twoKeyboardHint, { exact: true }).count(), 0);
        assert.equal(await dialog.getByRole('switch', { name: 'POS keyboard', exact: true }).isVisible(), true);
        assert.equal(await page.evaluate(key => localStorage.getItem(key), keyboardKey), 'true');
        await dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
        assert.equal(await categories.getAttribute('aria-checked'), 'false');
        await nav.getByRole('button', { name: 'Customer display', exact: true }).click();
        await dialog.getByRole('switch', { name: 'Show service categories', exact: true }).click();
        await dialog.getByRole('switch', { name: 'Include add-ons', exact: true }).click();
        assert.equal(await dialog.getByRole('group', { name: 'Promotion layout', exact: true }).count(), 1);
        await dialog.getByRole('button', { name: 'Full screen promotion', exact: true }).click();
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('kingpos:device:customer-display:v1')).layout), 'full');
        const image = await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2; const context = canvas.getContext('2d'); context.fillStyle = '#087c72'; context.fillRect(0, 0, 2, 2); return canvas.toDataURL('image/png').split(',')[1]; });
        await dialog.getByLabel('Upload promotion images', { exact: true }).setInputFiles({ name: 'qa-promotion.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('kingpos:device:promotion-images:v1') ?? '[]').length === 1);
        await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('kingpos:device:promotion-images:v1'))), []);
        await nav.getByRole('button', { name: 'POS workspace', exact: true }).click();
        assert.equal(await categories.getAttribute('aria-checked'), 'false', 'customer check-in settings do not overwrite the distinct POS layout flag');
        await nav.getByRole('button', { name: 'Appearance', exact: true }).click();
        assert.equal(await dialog.getByText('Full view', { exact: true }).isVisible(), false);
        await dialog.getByRole('button', { name: 'Ocean mist', exact: true }).click();
        await dialog.getByLabel('Glass clarity', { exact: true }).selectOption('readable');
        assert.equal(await page.locator('html').getAttribute('data-portable-glass-clarity'), 'readable');
        await screenshot(page, 'ipad-appearance');
        assert.equal(await dialog.getByRole('button', { name: 'Sign out this POS', exact: true }).count(), 1);
        assert.equal(await dialog.locator('[data-portable-settings-session]').getByText('This session', { exact: true }).count(), 1);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });

    await t.test('same-app readers and a real second tab observe layout changes without remount loops', async () => {
      const context = await contextFor(browser, { iPad: true });
      try {
        const first = await openSettings(context, fixture.origin), second = await openSettings(context, fixture.origin);
        await first.dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
        await second.page.waitForFunction(() => document.querySelector('[data-layout-reader]').textContent.includes('"layout":"two"'));
        assert.equal(await second.dialog.getByLabel('POS layout', { exact: true }).inputValue(), 'two');
        await second.dialog.getByRole('switch', { name: 'Show POS service categories' }).click();
        await first.page.waitForFunction(() => document.querySelector('[data-layout-reader]').textContent.includes('"showCategories":false'));
        await first.page.reload(); await first.page.waitForFunction(() => window.fixture.ready);
        assert.match(await first.page.locator('[data-layout-reader]').textContent(), /"layout":"two"/);
        assert.match(await first.page.locator('[data-layout-reader]').textContent(), /"showCategories":false/);
        assert.deepEqual([...first.errors, ...second.errors], []);
      } finally { await context.close(); }
    });

    await t.test('iPad Home Screen keeps the standalone guidance and the same optional layout control', async () => {
      const context = await contextFor(browser, { iPad: true, standalone: true });
      try {
        const { page, dialog, errors } = await openSettings(context, fixture.origin);
        await dialog.getByText("Opened from Home Screen. Safari's toolbar is already hidden.", { exact: true }).waitFor();
        await page.evaluate(() => { window.fixture.language = 'vi'; });
        await dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
        assert.equal(await dialog.getByRole('switch', { name: 'Hiện menu danh mục trên POS' }).isVisible(), true);
        assert.equal(await dialog.getByText(twoKeyboardHintVi, { exact: true }).isVisible(), true);
        assert.equal(await dialog.getByText(twoKeyboardHint, { exact: true }).count(), 0);
        await dialog.getByLabel('Bố cục POS', { exact: true }).selectOption('current');
        assert.equal(await dialog.getByText(twoKeyboardHintVi, { exact: true }).count(), 0);
        assert.equal(await dialog.getByRole('button', { name: 'Application', exact: true }).count(), 0);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });

    await t.test('narrow settings uses list, detail and Back while retaining existing controls and footer', async () => {
      const context = await contextFor(browser, { iPad: true, viewport: { width: 600, height: 844 } });
      try {
        const { page, dialog, errors } = await openSettings(context, fixture.origin);
        const nav = dialog.getByRole('navigation', { name: 'Settings groups' });
        assert.equal(await nav.isVisible(), true);
        assert.equal(await dialog.getByLabel('POS layout', { exact: true }).isVisible(), false);
        await nav.getByRole('button', { name: 'POS workspace', exact: true }).click();
        assert.equal(await nav.isVisible(), false);
        await dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
        await screenshot(page, 'narrow-pos-detail');
        await dialog.getByRole('button', { name: 'Back to Settings', exact: true }).click();
        assert.equal(await nav.isVisible(), true);
        await nav.getByRole('button', { name: 'Customer display', exact: true }).click();
        await dialog.getByText('Promotion images', { exact: true }).waitFor();
        await screenshot(page, 'narrow-customer-detail');
        assert.equal(await dialog.getByRole('button', { name: 'Sign out this POS', exact: true }).count(), 1);
        assert.equal(await dialog.evaluate(node => node.scrollWidth > node.clientWidth + 1), false);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });

    await t.test('Windows Electron keeps layout, Open customer screen, update and Help actions', async () => {
      const context = await contextFor(browser, { desktop: true, viewport: { width: 1440, height: 900 } });
      try {
        const { page, dialog, errors } = await openSettings(context, fixture.origin);
        const nav = dialog.getByRole('navigation', { name: 'Settings groups' });
        assert.deepEqual(await nav.getByRole('button').allTextContents(), ['POS workspace', 'Customer display', 'Appearance', 'Application']);
        await dialog.getByRole('button',{name:'Enter full view',exact:true}).click();await dialog.getByRole('button',{name:'Exit full view',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.fixture.fullscreenCalls),[true,true]);
        await dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
        await nav.getByRole('button', { name: 'Customer display', exact: true }).click();
        await dialog.getByRole('button', { name: 'Open', exact: true }).click(); assert.equal(await page.evaluate(() => window.fixture.opens), 1);
        await nav.getByRole('button', { name: 'Application', exact: true }).click();
        await dialog.getByText('Windows app update', { exact: true }).waitFor();
        await dialog.getByRole('link', { name: 'Open help website', exact: true }).click(); assert.equal(await page.evaluate(() => window.fixture.help), 1);
        await dialog.getByRole('button', { name: 'Check & update', exact: true }).click();
        await dialog.locator('[data-update-panel]').waitFor();
        assert.equal(await dialog.getByRole('button', { name: 'Sign out this POS', exact: true }).count(), 0);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });

    await t.test('native iOS retains its old controls without new browser layout or Windows settings', async () => {
      const context = await contextFor(browser, { native: true });
      try {
        const { dialog, errors } = await openSettings(context, fixture.origin);
        const nav = dialog.getByRole('navigation', { name: 'Settings groups' });
        assert.deepEqual(await nav.getByRole('button').allTextContents(), ['POS workspace', 'Customer display']);
        await nav.getByRole('button', { name: 'POS workspace', exact: true }).click();
        assert.equal(await dialog.locator('[data-portable-pos-layout-settings]').count(), 0);
        await dialog.locator('[data-native-settings]').waitFor();
        assert.equal(await dialog.getByRole('switch', { name: 'POS keyboard', exact: true }).isVisible(), true);
        assert.equal(await dialog.getByRole('switch', { name: 'Show service categories', exact: true }).count(), 0);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });

    for (const blocked of [false, true]) await t.test(blocked ? 'unavailable preference storage reports failed saves and keeps Current' : 'malformed preference storage safely defaults to Current', async () => {
      const context = await contextFor(browser, { iPad: true, blocked, malformed: !blocked });
      try {
        const { page, dialog, errors } = await openSettings(context, fixture.origin);
        assert.equal(await dialog.getByLabel('POS layout', { exact: true }).inputValue(), 'current');
        if (blocked) {
          await dialog.getByLabel('POS layout', { exact: true }).selectOption('two');
          await dialog.getByRole('alert').waitFor();
          assert.equal(await dialog.getByLabel('POS layout', { exact: true }).inputValue(), 'current');
          assert.match(await page.locator('[data-layout-reader]').textContent(), /"layout":"current"/);
          assert.equal(await dialog.getByRole('switch', { name: 'Show POS service categories' }).count(), 0);
        }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  } finally { await browser.close(); await fixture.close(); }
});
