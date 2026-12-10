import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {GiftPosControl} from './components/gift-card/pos-gift-card';
import {VisitRewards} from './components/rewardlumi/visit-rewards';
import {installPopoverDismissal} from './lib/dismissible-popovers';
import {notifyPortableBenefitsChanged} from './lib/portable-benefits-events';
const clone=value=>JSON.parse(JSON.stringify(value));
const receipt={id:'fixture-receipt',total:50};
const gift={id:'fixture-gift',revision:1,prompt:0,mode:'buy',entry:'code',status:'open',amount:0,total:5000,purchase:2500,card:null,approved:false,qrVisible:false,mobile:'a'.repeat(64),expires:new Date(Date.now()+3600000).toISOString()};
let reward={enabled:true,salonId:'fixture-salon',salonName:'Fixture',visitId:'fixture-visit',available:150,reserved:0,pending:0,offers:[{id:'five-off',title:'$5 off',points:100,valueCents:500,minimumCents:4000}],request:null};
const fixture=window.fixture={giftCalls:[],rewardCalls:[],checkoutRegistrations:0,delivery:[],failGiftRead:false,failRewardRead:new URLSearchParams(location.search).has('rewardError'),failRewardAction:false,setRewardRequest(status){reward.request={id:'fixture-request',status,title:'$5 off',points:100,valueCents:500,expires:new Date(Date.now()+3600000).toISOString(),quote:'fixture-quote',revision:1};notifyPortableBenefitsChanged({domain:'rewards'});}};
const giftTransport=async(op,args={})=>{fixture.giftCalls.push({op,args:clone(args)});if(op==='read'&&fixture.failGiftRead){fixture.failGiftRead=false;throw Error('Fixture delivery read failed');}if(op==='appearance')return {};if(op==='open'){Object.assign(gift,{mode:args.mode,entry:args.entry,revision:gift.revision+1,prompt:gift.prompt+1,purchase:args.mode==='buy'?gift.purchase:0,dismissed:false});}if(op==='submit'){Object.assign(gift,{status:'completed',revision:gift.revision+1,delivery:'b'.repeat(64),completedAt:new Date().toISOString()});}if(op==='dismiss')gift.dismissed=true;return {installed:true,session:clone(gift)};};
const rewardTransport=async(op,args={})=>{fixture.rewardCalls.push({op,args:clone(args)});if((op==='quote'||op==='load')&&fixture.failRewardRead){fixture.failRewardRead=false;throw Error('Fixture rewards read failed');}if(!['quote','load'].includes(op)&&fixture.failRewardAction){fixture.failRewardAction=false;throw Error('Fixture suggestion failed');}if(op==='suggest'||op==='request')reward.request={id:'fixture-request',status:op==='suggest'?'suggested':'requested',title:'$5 off',points:100,valueCents:500,expires:new Date(Date.now()+3600000).toISOString(),quote:null,revision:1};if(op==='quote'&&reward.request)reward.request.quote='fixture-quote';if(op==='cancel'&&reward.request)reward.request.status='cancelled';return {view:clone(reward)};};
const onCheckout=fn=>{fixture.checkout=fn;fixture.checkoutRegistrations++;};
const onDelivery=value=>fixture.delivery.push(value.id);
function App(){const [compact,setCompact]=useState(true),[scope,setScope]=useState('pos');fixture.setCompact=setCompact;fixture.setScope=setScope;return <main><div data-fixture-tray style={{position:'fixed',right:24,bottom:24,display:'flex',gap:12,alignItems:'end'}}><GiftPosControl compact={compact} token='fixture-token' receipt={receipt} transport={giftTransport} onCheckout={onCheckout} onDelivery={onDelivery}/><VisitRewards compact={compact} scope={scope} token='fixture-token' receipt={receipt} transport={rewardTransport}/></div><button id='outside' style={{position:'fixed',top:16,left:16}}>Outside</button></main>}
const interval=window.setInterval.bind(window);window.setInterval=(fn,delay,...args)=>interval(fn,delay===1200||delay===2500?60000:delay,...args);
installPopoverDismissal(document);createRoot(document.getElementById('root')).render(<App/>);
` },
  bundle: true, write: false, outfile: 'fixture.js', format: 'iife', platform: 'browser', jsx: 'automatic',
  define: { 'process.env': '{}' },
  plugins: [{ name: 'next-route-boundary', setup(builder) {
    builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const usePathname=()=>"/pos/portable";export const useSearchParams=()=>new URLSearchParams();', loader: 'js' }));
  } }],
});
const assets = new Map(bundle.outputFiles.map(file => ['/' + file.path.split(/[\\/]/).at(-1), file.text]));

async function ui(run, query = '') {
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    if (assets.has(url.pathname)) { response.setHeader('Content-Type', url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'); response.end(assets.get(url.pathname)); }
    else if (url.pathname === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>Local fake-data benefits presentation</title><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'); }
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } }), errors = [];
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort('blockedbyclient'));
  const page = await context.newPage(); page.setDefaultTimeout(6000); page.on('pageerror', error => errors.push(error.message));
  try { await page.goto(origin + '/' + query); await page.locator('[data-pos-gift-launcher] summary').waitFor(); await page.locator('[data-pos-rewards-launcher] summary').waitFor(); await run(page); assert.deepEqual(errors, []); }
  catch (error) { const dir = 'artifacts/pos-benefits-compact-20261209'; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dir + '/failure.json', JSON.stringify({ error: error.message, body: await page.locator('body').innerText(), calls: await page.evaluate(() => ({ gift: window.fixture.giftCalls, rewards: window.fixture.rewardCalls })), errors }, null, 2)); await page.screenshot({ path: dir + '/failure.png' }); throw error; }
  finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}

test('compact Gift keeps existing payment and checkout state across closing and layout toggles', { timeout: 25000 }, async () => {
  await ui(async page => {
    const root = page.locator('[data-pos-gift-launcher]');
    assert.equal(await root.getByRole('button', { name: 'Buy a card' }).isVisible(), false);
    const before = await page.evaluate(() => ({ registrations: window.fixture.checkoutRegistrations, calls: window.fixture.giftCalls.length }));
    await root.locator('summary').click();
    const panel = root.getByRole('region', { name: 'Gift cards', exact: true }); await panel.waitFor();
    const bounds = await panel.boundingBox(), trigger = await root.locator('summary').boundingBox();
    assert.ok(trigger.height >= 44 && bounds.y + bounds.height <= trigger.y, JSON.stringify({ bounds, trigger }));
    await root.getByRole('button', { name: 'Card', exact: true }).click();
    await page.locator('#outside').click(); assert.equal(await panel.isVisible(), false);
    await page.evaluate(() => window.fixture.setCompact(false));
    await page.locator('[data-gift-pos]').getByRole('button', { name: 'Card', exact: true }).waitFor();
    assert.equal(await page.locator('[data-gift-pos]').getByRole('button', { name: 'Card', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-pos-gift-launcher]').count(), 0);
    await page.evaluate(() => window.fixture.setCompact(true)); await root.locator('summary').waitFor();
    const after = await page.evaluate(() => ({ registrations: window.fixture.checkoutRegistrations, calls: window.fixture.giftCalls.length }));
    assert.deepEqual(after, before, 'presentation changes must not recreate Gift state, reload its session or register checkout again');
    await page.evaluate(() => window.fixture.checkout());
    const submit = await page.evaluate(() => window.fixture.giftCalls.find(call => call.op === 'submit'));
    assert.equal(submit.args.sessionId, 'fixture-gift'); assert.equal(submit.args.paymentMethod, 'credit_card'); assert.equal(submit.args.revision, 1);
    assert.deepEqual(await page.evaluate(() => window.fixture.delivery), ['fixture-gift']);
    await root.locator('summary').click();
    await page.evaluate(() => window.fixture.failGiftRead = true);
    await root.getByRole('button', { name: 'View last gift card · $25.00', exact: true }).click();
    await root.getByRole('alert').waitFor(); assert.match(await root.getByRole('alert').innerText(), /Fixture delivery read failed/);
    await root.getByRole('button', { name: 'View last gift card · $25.00', exact: true }).click();
    const delivery = page.getByRole('dialog', { name: 'Gift card', exact: true }); await delivery.waitFor();
    assert.equal(await delivery.evaluate(element => Boolean(element.closest('details'))), false);
    await delivery.getByRole('button', { name: 'Done', exact: true }).click(); await delivery.waitFor({ state: 'hidden' });
  });
});

test('Gift modal stays outside the compact popup and keeps typed fields across layout changes', { timeout: 25000 }, async () => {
  await ui(async page => {
    const root = page.locator('[data-pos-gift-launcher]'); await root.locator('summary').click();
    await root.getByRole('button', { name: 'Use a card', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Gift card', exact: true }); await dialog.waitFor();
    assert.equal(await dialog.evaluate(element => Boolean(element.closest('details'))), false);
    assert.equal(await dialog.evaluate(element => element.closest('dialog').matches(':modal')), true);
    await dialog.getByLabel('Card code', { exact: true }).fill('FAKE LOCAL CARD');
    await page.evaluate(() => window.fixture.setCompact(false));
    assert.equal(await dialog.getByLabel('Card code', { exact: true }).inputValue(), 'FAKE LOCAL CARD');
    await page.evaluate(() => window.fixture.setCompact(true));
    assert.equal(await dialog.getByLabel('Card code', { exact: true }).inputValue(), 'FAKE LOCAL CARD');
    await dialog.getByRole('button', { name: 'Close gift card', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.fixture.giftCalls.filter(call => call.op === 'open').length), 1);
    assert.equal(await page.evaluate(() => window.fixture.giftCalls.some(call => call.op === 'code' || call.op === 'submit')), false);
  });
});

test('compact POS Rewards preserves suggest then quote, cancellation, retry and redeemed status', { timeout: 25000 }, async () => {
  await ui(async page => {
    const root = page.locator('[data-pos-rewards-launcher]'); await root.locator('summary').click();
    await root.getByRole('button', { name: 'Ask customer', exact: true }).click();
    await root.getByText('Waiting for customer confirmation', { exact: false }).waitFor();
    const ops = await page.evaluate(() => window.fixture.rewardCalls.map(call => call.op));
    assert.deepEqual(ops.slice(0, 3), ['quote', 'suggest', 'quote']);
    assert.ok(ops.slice(3).every(op => op === 'quote'), 'the existing benefits hint may refresh a quote, never issue another mutation');
    assert.equal(await page.evaluate(() => window.fixture.rewardCalls.some(call => call.op === 'request' || call.args.consent === true)), false);
    await page.locator('#outside').click(); await page.evaluate(() => window.fixture.setCompact(false));
    await page.getByRole('button', { name: 'Remove suggestion', exact: true }).waitFor();
    assert.equal(await page.locator('[data-pos-rewards-launcher]').count(), 0);
    await page.evaluate(() => window.fixture.setCompact(true)); await root.locator('summary').click();
    await root.getByRole('button', { name: 'Remove suggestion', exact: true }).click();
    await root.getByText('Reward declined for this visit. You may choose again.', { exact: true }).waitFor();
    await page.evaluate(() => window.fixture.failRewardAction = true);
    await root.getByRole('button', { name: 'Ask customer', exact: true }).click(); await root.getByRole('alert').waitFor();
    assert.match(await root.getByRole('alert').innerText(), /Fixture suggestion failed/);
    await root.getByRole('button', { name: 'Refresh', exact: true }).click(); await root.getByRole('alert').waitFor({ state: 'hidden' });
    await page.evaluate(() => window.fixture.setRewardRequest('redeemed')); await root.getByText('Reward redeemed.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.fixture.rewardCalls.filter(call => call.op === 'cancel').length), 1);
  });
});

test('compact flag does not replace the existing customer request/consent panel', { timeout: 25000 }, async () => {
  await ui(async page => {
    await page.evaluate(() => window.fixture.setScope('display'));
    await page.getByRole('button', { name: 'Use reward', exact: true }).waitFor();
    assert.equal(await page.locator('[data-pos-rewards-launcher]').count(), 0);
    await page.getByRole('button', { name: 'Use reward', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm 100 points', exact: true }).click();
    await page.getByRole('button', { name: 'Not now', exact: true }).waitFor();
    const request = await page.evaluate(() => window.fixture.rewardCalls.find(call => call.op === 'request'));
    assert.equal(request.args.consent, true); assert.equal(request.args.offerId, 'five-off');
  });
});

test('initial POS Rewards read failure stays inside its launcher and explicit retry restores the original offers', { timeout: 25000 }, async () => {
  await ui(async page => {
    const root = page.locator('[data-pos-rewards-launcher]'); await root.locator('summary').click();
    await root.getByText('Fixture rewards read failed', { exact: true }).waitFor();
    await root.getByRole('button', { name: 'Retry rewards', exact: true }).click();
    await root.getByRole('button', { name: 'Ask customer', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.fixture.rewardCalls.map(call => call.op)), ['quote', 'quote']);
  }, '?rewardError=1');
});
