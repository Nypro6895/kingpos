import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright-core';

const browserPath = [process.env.TEST_BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(path => path && existsSync(path));
const baseline = process.env.PORTABLE_PANEL_BASELINE_REF;
if (baseline && !/^[a-f0-9]{40}$/.test(baseline)) throw Error('PORTABLE_PANEL_BASELINE_REF must be an exact full commit');
const changedPaths = new Set(['app/pos/portable/portable-panels.tsx', 'lib/portable-browser-entry.ts', 'app/pos/portable/portable-reentry-marker.tsx', 'lib/portable-session-reentry.ts']);
const boundPaths = new Set([...changedPaths, 'app/pos/portable/portable-workspace-window.tsx', 'app/pos/single-workspace-window.tsx', 'lib/portable-session-lifecycle.ts']);
const sha256 = value => createHash('sha256').update(value).digest('hex');

// Use the installed Next history functions, including their __NA/_N bypass,
// rather than recreate that decision in a navigation mock. Only restore's
// delivery to hook subscribers is adapted; this is not full Next/RSC E2E.
function installedNextHistory() {
  const file = 'node_modules/next/dist/client/components/app-router.js';
  const source = readFileSync(file, 'utf8');
  const copy = source.match(/function copyNextJsInternalHistoryState\(data\) \{[\s\S]*?\n\}/)?.[0];
  const push = source.match(/window\.history\.pushState = function pushState\(data, _unused, url\) \{[\s\S]*?\n        \};/)?.[0];
  const replace = source.match(/window\.history\.replaceState = function replaceState\(data, _unused, url\) \{[\s\S]*?\n        \};/)?.[0];
  assert.ok(copy && push && replace, 'Installed Next history wrappers must be found; do not silently substitute a mock');
  return { copy, push, replace, version: JSON.parse(readFileSync('node_modules/next/package.json', 'utf8')).version, file, sha256: sha256(source) };
}

async function browserFixture() {
  const sourceBindings = {};
  const script = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React,{useEffect,useState} from 'react';import {createRoot} from 'react-dom/client';
      import {PortablePanels} from './app/pos/portable/portable-panels';
      import {PortableWorkspaceWindow} from './app/pos/portable/portable-workspace-window';
      import {PortableReentryMarker} from './app/pos/portable/portable-reentry-marker';
      import {clearPortableEntryQuery} from './lib/portable-browser-entry';
      import {usePathname,useSearchParams} from 'next/navigation';
      function Editor({origin}){
        const [id]=useState(()=>++window.fixture.editorSequence);const [draft,setDraft]=useState('Initial saved draft');
        useEffect(()=>{window.fixture.editorMounts++;return()=>{window.fixture.editorUnmounts++}},[]);
        return <label>Draft contents<input data-proof-editor={id} data-proof-origin={origin} value={draft} onChange={e=>setDraft(e.target.value)}/></label>;
      }
      function Desk({origin}){return <div data-proof-writer={origin}><PortableWorkspaceWindow><Editor origin={origin}/></PortableWorkspaceWindow></div>}
      function App(){
        const [marker,setMarker]=useState(false);const path=usePathname(),search=useSearchParams();
        window.fixture.mountMarker=()=>setMarker(true);
        useEffect(()=>{window.fixture.ready=true},[]);
        const panels=window.fixture.options.preload?{'/pos/portable':<Desk origin="preloaded"/>,'/pos/portable/ticket':<p data-base-panel="ticket">Base ticket panel</p>,'/pos/portable/report':<p data-base-panel="report">Base report panel</p>}:{};
        const children=window.fixture.options.serverView==='pos'?<Desk origin="server-child"/>:<p data-server-fallback>{window.fixture.options.serverView}</p>;
        return <><button onClick={clearPortableEntryQuery}>Finish entry</button><button onClick={()=>setMarker(true)}>Mount reentry marker</button>
          <output data-hook-path>{path}</output><output data-hook-query>{search.toString()}</output>{marker&&<PortableReentryMarker/>}
          <PortablePanels allowedPaths={['/pos/portable','/pos/portable/ticket','/pos/portable/report']} panels={panels}>{children}</PortablePanels></>;
      }
      createRoot(document.getElementById('root')).render(<App/>);
    ` },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    plugins: [{ name: 'source-bound-panel-journey', setup(builder) {
      builder.onResolve({ filter: /^next\/navigation$|^@\/components\/workspace-language$|^@\/app\/pos\/pos-tab-placeholder$|(?:^|\/)portable-workspace-state$|^\.\/load-panel$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
        path === 'next/navigation' ? `import {useSyncExternalStore} from 'react';const subscribe=cb=>{window.addEventListener('fixture-route',cb);return()=>window.removeEventListener('fixture-route',cb)};const href=()=>window.fixture.routerHref;export const usePathname=()=>new URL(useSyncExternalStore(subscribe,href)).pathname;export const useSearchParams=()=>new URL(useSyncExternalStore(subscribe,href)).searchParams;`
          : path.includes('portable-workspace-state') ? `export const usePortableWorkspaceState=()=>({scope:'qa-salon:qa-key',enrollmentGeneration:'qa-generation',deviceId:'qa-device'});`
          : path === '@/components/workspace-language' ? `export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;`
          : path === './load-panel' ? `import React from 'react';export async function loadPortablePanel(path){window.fixture.panelReads.push(path);return <p data-lazy-panel={path}>Lazy panel {path}</p>}`
          : `export const PosTabPlaceholder=()=>null;` }));
      builder.onLoad({ filter: /\.[cm]?[jt]sx?$/, namespace: 'file' }, args => {
        const path = relative(process.cwd(), args.path).replaceAll('\\', '/');
        if (!boundPaths.has(path)) return;
        const contents = baseline && changedPaths.has(path)
          ? execFileSync('git', ['show', baseline + ':' + path], { encoding: 'utf8', maxBuffer: 2_000_000 })
          : readFileSync(args.path, 'utf8');
        sourceBindings[path] = { sha256: sha256(contents), source: baseline && changedPaths.has(path) ? baseline : 'worktree' };
        return { contents, loader: path.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: dirname(args.path) };
      });
    } }],
  });
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/bundle.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/bundle.js' ? script.outputFiles[0].text : '<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, sourceBindings, close: () => new Promise(resolve => server.close(resolve)) };
}

async function newContext(browser, history) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  await context.addInitScript(history => {
    const originalPushState = window.history.pushState.bind(window.history);
    const originalReplaceState = window.history.replaceState.bind(window.history);
    originalReplaceState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { fixture: true } }, '', location.href);
    window.fixture = { routerHref: location.href, ready: false, options: { preload: true, serverView: 'pos' }, editorSequence: 0, editorMounts: 0, editorUnmounts: 0, panelReads: [], historyRestores: [] };
    const applyUrlFromHistoryPushReplace = url => {
      window.fixture.routerHref = new URL(url, location.href).href;
      window.fixture.historyRestores.push({ path: new URL(window.fixture.routerHref).pathname, keys: [...new URL(window.fixture.routerHref).searchParams.keys()] });
      window.dispatchEvent(new Event('fixture-route'));
    };
    const copy = new Function('return (' + history.copy + ')')();
    new Function('copyNextJsInternalHistoryState', 'applyUrlFromHistoryPushReplace', 'originalPushState', history.push)(copy, applyUrlFromHistoryPushReplace, originalPushState);
    new Function('copyNextJsInternalHistoryState', 'applyUrlFromHistoryPushReplace', 'originalReplaceState', history.replace)(copy, applyUrlFromHistoryPushReplace, originalReplaceState);
    window.fixture.go = path => historyPush(path);
    function historyPush(path) { window.history.pushState(null, '', path); }
  }, history);
  return context;
}

async function openPage(context, origin, { path = '/pos/portable?portable_reentry=qa&portable_handoff=' + 'a'.repeat(64), preload = true, serverView = 'pos' } = {}) {
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(options => { window.fixture.options = options; }, { preload, serverView });
  await page.goto(origin + path);
  await page.waitForFunction(() => window.fixture.ready);
  return { page, errors };
}

async function snapshot(page, stage) {
  return page.evaluate(async stage => {
    const locks = await navigator.locks.query();
    return {
      stage, addressPath: location.pathname, addressQuery: location.search, hookPath: document.querySelector('[data-hook-path]')?.textContent,
      hookQuery: document.querySelector('[data-hook-query]')?.textContent,
      writerCount: document.querySelectorAll('[data-proof-writer]').length,
      editors: [...document.querySelectorAll('[data-proof-editor]')].map(node => ({ id: node.dataset.proofEditor, origin: node.dataset.proofOrigin, value: node.value, inHiddenPanel: Boolean(node.closest('[data-portable-panel][hidden]')) })),
      workspaceLocks: { held: locks.held.filter(lock => lock.name.startsWith('kingpos:workspace-window:portable-pos:')).length, pending: locks.pending.filter(lock => lock.name.startsWith('kingpos:workspace-window:portable-pos:')).length },
      editorMounts: window.fixture.editorMounts, editorUnmounts: window.fixture.editorUnmounts, panelReads: window.fixture.panelReads,
    };
  }, stage);
}

test('Portable panel routing keeps one scoped POS writer through browser entry and retained navigation', { timeout: 120000 }, async t => {
  const history = installedNextHistory();
  const fixture = await browserFixture();
  const engine = process.env.TEST_BROWSER_ENGINE === 'webkit' ? 'webkit' : 'chromium';
  if (engine === 'chromium') assert.ok(browserPath, 'Chrome/Edge or TEST_BROWSER_PATH is required');
  const browser = await (engine === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ executablePath: browserPath, headless: true }));
  const records = [];
  try {
    await t.test('installed Next wrappers retain the internal-state bypass and synchronize normal external history changes', async () => {
      const context = await newContext(browser, history);
      try {
        const { page, errors } = await openPage(context, fixture.origin, { path: '/pos/portable/ticket', serverView: 'ticket-view' });
        await page.evaluate(() => history.replaceState(history.state, '', '/pos/portable/ticket?date=qa-old'));
        assert.equal(new URL(page.url()).searchParams.get('date'), 'qa-old');
        assert.equal(await page.locator('[data-hook-query]').textContent(), '', '__NA passing changes the address but bypasses hook restoration in the actual installed wrapper');
        await page.evaluate(() => history.replaceState(null, '', '/pos/portable/ticket?date=qa-synced'));
        await page.waitForFunction(() => document.querySelector('[data-hook-query]').textContent === 'date=qa-synced');
        assert.equal(await page.evaluate(() => history.state.__NA), true, 'Next copies its own internal state for normal external updates');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });

    for (const preload of [true, false]) await t.test(`${preload ? 'preloaded' : 'lazy'} POS handoff mounts one writer and query cleanup preserves the same draft node`, async () => {
      const context = await newContext(browser, history);
      let page;
      let errors;
      try {
        ({ page, errors } = await openPage(context, fixture.origin, { preload }));
        assert.equal(await page.locator('[data-proof-writer]').count(), 1, 'handoff markers must not mount a hidden preloaded POS plus a second fallback POS');
        const editor = page.getByLabel('Draft contents', { exact: true });
        await editor.waitFor({ state: 'visible' });
        await editor.fill('Unsynced QA draft stays in this editor');
        await page.evaluate(() => { window.fixture.originalEditor = document.querySelector('[data-proof-editor]'); });
        records.push(await snapshot(page, `${preload ? 'preloaded' : 'lazy'}-before-cleanup`));
        await page.getByRole('button', { name: 'Finish entry', exact: true }).click();
        await page.waitForFunction(() => !location.search && document.querySelector('[data-hook-query]').textContent === '');
        assert.equal(await page.evaluate(() => window.fixture.originalEditor === document.querySelector('[data-proof-editor]')), true);
        assert.equal(await editor.inputValue(), 'Unsynced QA draft stays in this editor');
        assert.equal(await page.locator('[data-proof-writer]').count(), 1);
        const state = await snapshot(page, `${preload ? 'preloaded' : 'lazy'}-after-cleanup`);
        assert.equal(state.editorMounts, 1);
        assert.equal(state.editorUnmounts, 0);
        assert.deepEqual(state.workspaceLocks, { held: 1, pending: 0 });
        assert.deepEqual(state.panelReads, [], 'entry cleanup must not lazy-read or remount the same POS');
        assert.deepEqual(errors, []);
        records.push(state);
      } finally { if (page) records.push(await snapshot(page, `${preload ? 'preloaded' : 'lazy'}-final`).catch(() => ({ stage: 'page-unavailable' }))); await context.close(); }
    });

    await t.test('actual reentry marker clears the router query without remounting a preloaded POS', async () => {
      const context = await newContext(browser, history);
      try {
        const { page, errors } = await openPage(context, fixture.origin);
        const editor = page.getByLabel('Draft contents', { exact: true });
        await editor.waitFor({ state: 'visible' });
        await editor.fill('Marker preserves this draft');
        await page.evaluate(() => { window.fixture.originalEditor = document.querySelector('[data-proof-editor]'); });
        await page.getByRole('button', { name: 'Mount reentry marker', exact: true }).click();
        await page.waitForFunction(() => !location.search && document.querySelector('[data-hook-query]').textContent === '');
        assert.equal(await page.evaluate(() => window.fixture.originalEditor === document.querySelector('[data-proof-editor]')), true);
        assert.equal(await editor.inputValue(), 'Marker preserves this draft');
        assert.equal(await page.locator('[data-proof-writer]').count(), 1);
        assert.deepEqual(errors, []);
        records.push(await snapshot(page, 'marker-cleanup'));
      } finally { await context.close(); }
    });

    await t.test('Tickets to POS retains the same writer/draft and a real second tab remains blocked', async () => {
      const context = await newContext(browser, history);
      try {
        const { page, errors } = await openPage(context, fixture.origin);
        const editor = page.getByLabel('Draft contents', { exact: true });
        await editor.waitFor({ state: 'visible' });
        await editor.fill('Existing ticket before Tickets navigation');
        await page.evaluate(() => { window.fixture.originalEditor = document.querySelector('[data-proof-editor]'); });
        await page.evaluate(() => window.fixture.go('/pos/portable/ticket'));
        await page.getByText('Base ticket panel', { exact: true }).waitFor();
        assert.equal(await editor.isVisible(), false);
        records.push(await snapshot(page, 'ticket-retains-hidden-writer'));
        await page.evaluate(() => window.fixture.go('/pos/portable'));
        await editor.waitFor({ state: 'visible' });
        assert.equal(await page.evaluate(() => window.fixture.originalEditor === document.querySelector('[data-proof-editor]')), true);
        assert.equal(await editor.inputValue(), 'Existing ticket before Tickets navigation');
        const other = await openPage(context, fixture.origin);
        await other.page.getByText('Another POS window responded', { exact: true }).waitFor();
        assert.equal(await other.page.locator('[data-proof-writer]').count(), 1);
        assert.equal(await other.page.locator('[data-proof-editor]').count(), 0);
        assert.equal(await other.page.getByRole('button', { name: 'Use POS here', exact: true }).count(), 0);
        await other.page.getByRole('button', { name: 'Finish entry', exact: true }).click();
        await other.page.getByRole('button', { name: 'Check again', exact: true }).click();
        await other.page.getByText('Another POS window responded', { exact: true }).waitFor();
        assert.equal(await other.page.locator('[data-proof-editor]').count(), 0, 'route/query cleanup must not bypass an actual competing writer');
        assert.equal(await editor.inputValue(), 'Existing ticket before Tickets navigation');
        assert.deepEqual(errors, []); assert.deepEqual(other.errors, []);
        records.push(await snapshot(page, 'primary-after-other-tab'));
        records.push(await snapshot(other.page, 'real-other-tab-blocked'));
      } finally { await context.close(); }
    });

    for (const scenario of [
      { name: 'report business query', path: '/pos/portable/report?date=2026-12-09&portable_reentry=qa&portable_handoff=' + 'a'.repeat(64), view: 'Date-specific report server view', business: 'date=2026-12-09', base: 'report' },
      { name: 'ticket business query', path: '/pos/portable/ticket?status=held&portable_reentry=qa&portable_handoff=' + 'a'.repeat(64), view: 'Held ticket server view', business: 'status=held', base: 'ticket' },
      { name: 'non-panel detail route', path: '/pos/portable/ticket/qa-detail?portable_reentry=qa&portable_handoff=' + 'a'.repeat(64), view: 'Ticket detail server view', business: '', base: null },
    ]) await t.test(scenario.name + ' keeps its server fallback and the retained POS instance', async () => {
      const context = await newContext(browser, history);
      try {
        const { page, errors } = await openPage(context, fixture.origin, { path: scenario.path, serverView: scenario.view });
        await page.getByText(scenario.view, { exact: true }).waitFor();
        if (scenario.base) assert.equal(await page.locator(`[data-base-panel=${scenario.base}]`).isVisible(), false);
        await page.getByLabel('Draft contents', { exact: true }).waitFor({ state: 'attached' });
        assert.equal(await page.getByLabel('Draft contents', { exact: true }).isVisible(), false);
        await page.evaluate(() => { window.fixture.originalEditor = document.querySelector('[data-proof-editor]'); });
        await page.getByRole('button', { name: 'Finish entry', exact: true }).click();
        await page.waitForFunction(expected => document.querySelector('[data-hook-query]').textContent === expected, scenario.business);
        assert.equal(new URL(page.url()).search.slice(1), scenario.business);
        await page.getByText(scenario.view, { exact: true }).waitFor();
        assert.equal(await page.locator('[data-proof-writer]').count(), 1);
        assert.equal(await page.evaluate(() => window.fixture.originalEditor === document.querySelector('[data-proof-editor]')), true);
        assert.deepEqual(errors, []);
        records.push(await snapshot(page, scenario.name));
      } finally { await context.close(); }
    });

    await t.test('a query-independent POS URL never mounts a second fallback writer', async () => {
      const context = await newContext(browser, history);
      try {
        const { page, errors } = await openPage(context, fixture.origin, { path: '/pos/portable?unused=qa-business-query' });
        assert.equal(await page.locator('[data-proof-writer]').count(), 1);
        await page.getByLabel('Draft contents', { exact: true }).waitFor({ state: 'visible' });
        assert.equal(await page.locator('h2').count(), 0);
        assert.equal(new URL(page.url()).searchParams.get('unused'), 'qa-business-query');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  } finally {
    await browser.close(); await fixture.close();
    if (process.env.PORTABLE_PANEL_QA_DIR) {
      const directory = resolve(process.env.PORTABLE_PANEL_QA_DIR);
      await mkdir(directory, { recursive: true });
      await writeFile(resolve(directory, 'source-and-journey-evidence.json'), JSON.stringify({
        kind: 'portable-panel-window-regression', recordedAt: new Date().toISOString(), engine, baselineOverride: baseline ?? null,
        sourceBindings: fixture.sourceBindings, nextHistory: { version: history.version, file: history.file, sha256: history.sha256 },
        boundary: 'Actual Panels/WorkspaceWindow/Single/lifecycle/query-cleanup/Marker and installed Next history wrappers; synthetic post-admission provider, restore-to-hooks adapter, translation, panel loader, editor. No full Next/RSC/Safari/native/financial acceptance.',
        records,
      }, null, 2) + '\n');
    }
  }
});
