import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const bundle = await build({ stdin: { loader: 'ts', resolveDir: process.cwd(), contents: `
import {notifyPortableBenefitsChanged,subscribePortableBenefitsChanged} from './lib/portable-benefits-events';
const fixture={events:[],wire:[],stop:undefined,listen(token){this.stop?.();this.stop=subscribePortableBenefitsChanged(change=>this.events.push(change),token)},emit(change,token){notifyPortableBenefitsChanged(change,token)}};
window.fixture=fixture;
const BrowserChannel=BroadcastChannel;
window.BroadcastChannel=class extends BrowserChannel{postMessage(value){fixture.wire.push({name:this.name,value});super.postMessage(value)}};
` }, bundle: true, write: false, format: 'iife', platform: 'browser' });

async function withTabs(run) {
  const server = createServer((request, response) => { response.setHeader('Content-Type', request.url === '/fixture.js' ? 'text/javascript' : 'text/html'); response.end(request.url === '/fixture.js' ? bundle.outputFiles[0].text : '<!doctype html><title>Local benefit hint contract</title><script src="/fixture.js"></script>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const context = await browser.newContext(), errors = [];
  const page = async token => { const value = await context.newPage(); value.on('pageerror', error => errors.push(error.message)); await value.goto(`http://127.0.0.1:${server.address().port}`); await value.evaluate(token => window.fixture.listen(token), token); return value; };
  try { await run(page); assert.deepEqual(errors, []); }
  finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}

test('legacy same-PC windows receive one token-scoped refresh hint without wallet, visit or receipt data', { timeout: 15000 }, async () => {
  await withTabs(async page => {
    const staff = await page('synthetic-display-a'), guest = await page('synthetic-display-a'), other = await page('synthetic-display-b');
    await staff.evaluate(() => window.fixture.emit({ domain: 'rewards', visitId: 'synthetic-visit-never-broadcast' }, 'synthetic-display-a'));
    await guest.waitForFunction(() => window.fixture.events.length === 1);
    assert.deepEqual(await guest.evaluate(() => window.fixture.events), [{ domain: 'rewards', remote: true }]);
    assert.equal(await staff.evaluate(() => window.fixture.events.length), 1, 'own DOM notification and own BroadcastChannel must not cause duplicate refresh');
    assert.equal(await other.evaluate(() => window.fixture.events.length), 0, 'a different display token must receive no refresh');
    const wire = await staff.evaluate(() => window.fixture.wire);
    assert.equal(wire.length, 1); assert.deepEqual(Object.keys(wire[0].value).sort(), ['domain', 'remote', 'sender']);
    assert.equal(JSON.stringify(wire).includes('synthetic-visit-never-broadcast'), false);
    await guest.evaluate(() => window.fixture.emit({ domain: 'gift' }, 'synthetic-display-a'));
    await staff.waitForFunction(() => window.fixture.events.some(event => event.remote && event.domain === 'gift'));
    assert.equal(await guest.evaluate(() => window.fixture.events.length), 2);
  });
});

test('paired and unbound hints stay in the current window, and unsubscribed legacy windows stop receiving', { timeout: 15000 }, async () => {
  await withTabs(async page => {
    const first = await page('synthetic-display-a'), closed = await page('synthetic-display-a'), active = await page('synthetic-display-a');
    await closed.evaluate(() => window.fixture.stop());
    await first.evaluate(() => window.fixture.emit({ domain: 'rewards' }, 'synthetic-display-a'));
    await active.waitForFunction(() => window.fixture.events.length === 1);
    assert.equal(await closed.evaluate(() => window.fixture.events.length), 0);
    await first.evaluate(() => { window.fixture.wire.length = 0; window.fixture.emit({ domain: 'gift' }, 'workstation:synthetic-paired-id'); window.fixture.emit({ domain: 'rewards' }); });
    assert.equal(await first.evaluate(() => window.fixture.wire.length), 0, 'paired channels must retain their signed transport rather than use an unscoped browser channel');
    assert.equal(await active.evaluate(() => window.fixture.events.length), 1);
  });
});
