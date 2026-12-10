import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

test('real no-show modal keeps normal decisions and removes private history on identity reset', { timeout: 30000 }, async t => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
    import {confirmNoShowHistory} from './components/booking-ui/no-show-confirmation';
    const names=['reylumi:experience-reset','reylumi:app-local-reset','reylumi:experience-scope-changed'];
    const listeners=new Map(names.map(name=>[name,new Set()]));
    const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window);
    window.addEventListener=(name,listener,...args)=>{listeners.get(name)?.add(listener);return add(name,listener,...args);};
    window.removeEventListener=(name,listener,...args)=>{listeners.get(name)?.delete(listener);return remove(name,listener,...args);};
    window.activeResetListeners=()=>[...listeners.values()].reduce((count,items)=>count+items.size,0);
    window.results=[];
    window.openWarning=()=>{window.result='pending';window.abortController=new AbortController();const signal=window.abortController.signal,registered=new Set(),addSignal=signal.addEventListener.bind(signal),removeSignal=signal.removeEventListener.bind(signal);signal.addEventListener=(name,listener,...args)=>{if(name==='abort')registered.add(listener);return addSignal(name,listener,...args);};signal.removeEventListener=(name,listener,...args)=>{if(name==='abort')registered.delete(listener);return removeSignal(name,listener,...args);};window.activeAbortListeners=()=>registered.size;if(window.preAborted)window.abortController.abort();confirmNoShowHistory([{startAt:'2026-12-08T19:00:00Z',timezone:'America/Chicago',services:['Fixture Full Set'],note:'Synthetic private customer history'}],signal).then(value=>{window.result=value;window.results.push(value);});};
  ` }, bundle: true, write: false, format: 'iife' });
  const script = bundle.outputFiles[0].text;
  const server = createServer((request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><button id="opener" onclick="window.openWarning()">Open fixture warning</button><script>${script}</script></body></html>`); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_PATH, channel: process.env.TEST_BROWSER_PATH ? undefined : 'chrome' });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const errors = [], external = [];
  async function fresh(preAborted = false) {
    const page = await browser.newPage(); page.setDefaultTimeout(5000); page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : (external.push(route.request().url()), route.abort()));
    await page.goto(origin); if (preAborted) await page.evaluate(() => window.preAborted = true); await page.getByRole('button', { name: 'Open fixture warning' }).click();
    if (preAborted) return page;
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.getByText('Synthetic private customer history', { exact: true }).count(), 1); assert.equal(await page.evaluate(() => window.activeResetListeners()), 3); return page;
  }
  async function closed(page, expected) {
    await page.waitForFunction(() => window.result !== 'pending'); assert.equal(await page.evaluate(() => window.result), expected);
    assert.equal(await page.locator('dialog').count(), 0); assert.equal(await page.getByText('Synthetic private customer history', { exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.activeResetListeners()), 0, 'every completion path unregisters reset listeners');
    assert.equal(await page.evaluate(() => window.activeAbortListeners()), 0, 'every completion path releases its owner abort listener');
  }
  try {
    await t.test('normal confirm returns true and releases listeners', async () => { const page = await fresh(); await page.getByRole('button', { name: 'Confirm anyway', exact: true }).click(); await closed(page, true); await page.close(); });
    await t.test('normal Back returns false and releases listeners', async () => { const page = await fresh(); await page.getByRole('button', { name: 'Go back', exact: true }).click(); await closed(page, false); await page.close(); });
    await t.test('native Escape returns false and removes the warning', async () => { const page = await fresh(); await page.keyboard.press('Escape'); await closed(page, false); await page.close(); });
    for (const [name, detail] of [['reylumi:experience-reset', { reason: 'logout' }], ['reylumi:app-local-reset', { reason: 'context' }], ['reylumi:experience-scope-changed', {}]]) {
      await t.test(`${name} cancels the real native modal before a stale confirm can succeed`, async () => {
        const page = await fresh(); const staleConfirm = await page.getByRole('button', { name: 'Confirm anyway', exact: true }).elementHandle();
        await page.evaluate(({ name, detail }) => window.dispatchEvent(new CustomEvent(name, { detail })), { name, detail }); await closed(page, false);
        await staleConfirm.evaluate(button => button.click()); assert.deepEqual(await page.evaluate(() => window.results), [false], 'detached old controls cannot resolve or confirm twice');
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('reylumi:experience-reset', { detail: { reason: 'logout' } }))); assert.deepEqual(await page.evaluate(() => window.results), [false]); await page.close();
      });
    }
    await t.test('already-aborted owner signal never exposes any private warning DOM', async () => { const page = await fresh(true); await closed(page, false); assert.deepEqual(await page.evaluate(() => window.results), [false]); await page.close(); });
    await t.test('aborting an open warning removes private DOM and resolves false once', async () => { const page = await fresh(); await page.evaluate(() => window.abortController.abort()); await closed(page, false); await page.evaluate(() => window.abortController.abort()); assert.deepEqual(await page.evaluate(() => window.results), [false]); await page.close(); });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
