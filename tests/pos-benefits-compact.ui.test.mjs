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
const gift={id:'fixture-gift',revision:1,prompt:0,mode:'buy',entry:'code',status:'open',amount:0,total:5000,purchase:new URLSearchParams(location.search).has('stagedGift')?2500:new URLSearchParams(location.search).has('emptyGift')||new URLSearchParams(location.search).has('portable')?0:2500,dismissed:new URLSearchParams(location.search).has('stagedGift'),card:null,approved:false,qrVisible:false,mobile:'a'.repeat(64),expires:new Date(Date.now()+3600000).toISOString()};
let reward={enabled:true,salonId:'fixture-salon',salonName:'Fixture',visitId:'fixture-visit',available:150,reserved:0,pending:0,offers:[{id:'five-off',title:'$5 off',points:100,valueCents:500,minimumCents:4000}],request:null};
const fixture=window.fixture={giftCalls:[],rewardCalls:[],checkoutRegistrations:0,delivery:[],failGiftRead:false,failRewardRead:new URLSearchParams(location.search).has('rewardError'),failRewardAction:false,setRewardRequest(status){reward.request={id:'fixture-request',status,title:'$5 off',points:100,valueCents:500,expires:new Date(Date.now()+3600000).toISOString(),quote:'fixture-quote',revision:1};notifyPortableBenefitsChanged({domain:'rewards'});}};
fixture.expandRewardOffers=()=>{reward.request=null;reward.offers=Array.from({length:40},(_,i)=>({id:'offer-'+i,title:'Reward '+i,points:1,valueCents:100,minimumCents:0}));notifyPortableBenefitsChanged({domain:'rewards'});};
const giftTransport=async(op,args={})=>{fixture.giftCalls.push({op,args:clone(args)});if(op==='read'&&fixture.failGiftRead){fixture.failGiftRead=false;throw Error('Fixture delivery read failed');}if(op==='read'&&args.sessionId==='delivered-gift')return {installed:true,session:{...clone(gift),id:'delivered-gift',status:'completed',purchase:5000,delivery:'b'.repeat(64),completedAt:new Date().toISOString(),collected:false}};if(op==='appearance')return {};if(op==='open'){Object.assign(gift,{mode:args.mode,entry:args.entry,revision:gift.revision+1,prompt:gift.prompt+1,purchase:args.mode==='buy'?gift.purchase:0,dismissed:false});}if(op==='buy'){Object.assign(gift,{mode:'buy',purchase:args.amount,amount:0,card:null,approved:false,qrVisible:false,dismissed:true,revision:gift.revision+1});}if(op==='cancel'){Object.assign(gift,{purchase:0,amount:0,card:null,approved:false,qrVisible:false,revision:gift.revision+1});}if(op==='submit'){Object.assign(gift,{status:'completed',revision:gift.revision+1,delivery:'b'.repeat(64),completedAt:new Date().toISOString()});}if(op==='dismiss')gift.dismissed=true;return {installed:true,session:clone(gift)};};
fixture.giftSnapshot=()=>clone(gift);fixture.changeGiftSilently=change=>{Object.assign(gift,change,{revision:gift.revision+1});};fixture.refreshGift=change=>{Object.assign(gift,change);notifyPortableBenefitsChanged({domain:'gift'},'fixture-token');};
const rewardTransport=async(op,args={})=>{fixture.rewardCalls.push({op,args:clone(args)});if((op==='quote'||op==='load')&&fixture.failRewardRead){fixture.failRewardRead=false;throw Error('Fixture rewards read failed');}if(!['quote','load'].includes(op)&&fixture.failRewardAction){fixture.failRewardAction=false;throw Error('Fixture suggestion failed');}if(op==='suggest'||op==='request')reward.request={id:'fixture-request',status:op==='suggest'?'suggested':'requested',title:'$5 off',points:100,valueCents:500,expires:new Date(Date.now()+3600000).toISOString(),quote:null,revision:1};if(op==='quote'&&reward.request)reward.request.quote='fixture-quote';if(op==='cancel'&&reward.request)reward.request.status='cancelled';return {view:clone(reward)};};
const onCheckout=fn=>{fixture.checkout=fn;fixture.checkoutRegistrations++;};
const onDelivery=value=>fixture.delivery.push(value.id);
const portable=new URLSearchParams(location.search).has('portable');
if(new URLSearchParams(location.search).has('lastDelivery'))sessionStorage.setItem('kingpos:last-gift-sale','delivered-gift');
function App(){const [compact,setCompact]=useState(true),[scope,setScope]=useState('pos');fixture.setCompact=setCompact;fixture.setScope=setScope;return <main><div data-fixture-tray style={{position:'fixed',right:24,bottom:24,display:'flex',gap:12,alignItems:'end'}}><GiftPosControl compact={compact} presentation={portable?'portable':undefined} token='fixture-token' receipt={receipt} transport={giftTransport} onCheckout={onCheckout} onDelivery={onDelivery}/><VisitRewards compact={compact} presentation={portable?'portable':undefined} scope={scope} token='fixture-token' receipt={receipt} transport={rewardTransport}/></div><button id='outside' style={{position:'fixed',top:16,left:16}}>Outside</button></main>}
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
    else if(['/gift-cards/shared-default.webp','/pos/reward-card-background.svg'].includes(url.pathname)){response.setHeader('Content-Type',url.pathname.endsWith('.svg')?'image/svg+xml':'image/webp');response.end(fs.readFileSync('public'+url.pathname));}
    else if (url.pathname === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>Local fake-data benefits presentation</title><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'); }
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } }), errors = [];
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort('blockedbyclient'));
  const page = await context.newPage(); page.setDefaultTimeout(6000); page.on('pageerror', error => errors.push(error.message));
  try { await page.goto(origin + '/' + query); await page.locator(query.includes('portable')?'[data-pos-gift-entry]':'[data-pos-gift-launcher] summary').waitFor(); await page.locator('[data-pos-rewards-launcher] summary').waitFor(); await run(page); assert.deepEqual(errors, []); }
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

test('approved Portable Gift text actions keep the sale payment guard and checkout acknowledgment', { timeout: 25000 }, async () => {
  await ui(async page => {
    const entry=page.locator('[data-pos-gift-entry]');
    assert.equal(await page.locator('[data-gift-pos]').count(),1);
    assert.equal(await entry.locator('button').count(),2);
    const sizes=await entry.evaluate(element=>({height:element.getBoundingClientRect().height,buttons:[...element.querySelectorAll('button')].map(button=>{const style=getComputedStyle(button),box=button.getBoundingClientRect();return{height:box.height,width:box.width,border:style.borderTopWidth,background:style.backgroundColor,radius:style.borderRadius};})}));
    assert.equal(sizes.height,84);
    assert.ok(sizes.buttons.every(button=>button.height>=44&&button.width>=44&&button.border==='0px'&&button.background==='rgba(0, 0, 0, 0)'&&button.radius==='0px'));
    await entry.getByRole('button',{name:'Sell gift card',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Gift card',exact:true});await dialog.waitFor();
    await dialog.getByLabel('Gift card amount',{exact:true}).fill('25');await dialog.getByRole('button',{name:'Add $25 to purchase',exact:true}).click();await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
    const guard=await page.evaluate(async()=>{try{await window.fixture.checkout();return null;}catch(error){return error.message;}});
    assert.match(guard,/Choose how the Gift sale was paid/);
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.some(call=>call.op==='submit')),false);
    await dialog.getByRole('button',{name:'Card',exact:true}).click();
    await page.evaluate(()=>window.fixture.setCompact(false));
    assert.equal(await page.locator('[data-gift-pos]').count(),1);
    assert.equal(await dialog.getByRole('button',{name:'Card',exact:true}).getAttribute('aria-pressed'),'true');
    await page.evaluate(()=>window.fixture.checkout());
    await dialog.waitFor({state:'hidden'});
    const submit=await page.evaluate(()=>window.fixture.giftCalls.find(call=>call.op==='submit'));
    assert.equal(submit.args.paymentMethod,'credit_card');assert.equal(submit.args.sessionId,'fixture-gift');assert.equal(submit.args.revision,3);
    assert.deepEqual(await page.evaluate(()=>window.fixture.delivery),['fixture-gift']);
  },'?portable=1');
});

test('approved Portable Rewards artwork opens the existing quote and cancellation controls', { timeout: 25000 }, async () => {
  await ui(async page => {
    const root=page.locator('[data-pos-rewards-launcher]'),entry=root.locator('[data-pos-rewards-entry]');
    const popup=page.locator('[data-pos-portable-rewards-popup]');
    const initial=await entry.evaluate(element=>({height:element.getBoundingClientRect().height,background:getComputedStyle(element).backgroundImage}));
    assert.equal(initial.height,84);assert.match(initial.background,/reward-card-background.svg/);
    await entry.click();await popup.getByRole('button',{name:'Ask customer',exact:true}).click();
    await popup.getByText('Waiting for customer confirmation',{exact:false}).waitFor();
    await page.locator('#outside').click();await page.evaluate(()=>window.fixture.setCompact(false));
    assert.equal(await page.locator('[data-pos-rewards-launcher]').count(),1);
    await entry.click();await popup.getByRole('button',{name:'Remove suggestion',exact:true}).click();
    await popup.getByText('Reward declined for this visit. You may choose again.',{exact:true}).waitFor();
    const calls=await page.evaluate(()=>window.fixture.rewardCalls);
    assert.equal(calls.filter(call=>call.op==='suggest').length,1);assert.equal(calls.filter(call=>call.op==='cancel').length,1);
    assert.equal(calls.some(call=>call.args.consent===true),false);
    await page.evaluate(()=>window.fixture.setScope('display'));
    await page.getByRole('button',{name:'Use reward',exact:true}).waitFor();
    assert.equal(await page.locator('[data-pos-rewards-launcher]').count(),0);
  },'?portable=1');
});

test('approved Portable Use keeps typed card details and last delivery review remains reachable', { timeout: 25000 }, async () => {
  await ui(async page => {
    await page.locator('[data-pos-gift-entry]').getByRole('button',{name:'Use gift card',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Gift card',exact:true});await dialog.waitFor();
    await dialog.getByLabel('Card code',{exact:true}).fill('FAKE LOCAL CARD');
    await page.evaluate(()=>window.fixture.setCompact(false));
    assert.equal(await dialog.getByLabel('Card code',{exact:true}).inputValue(),'FAKE LOCAL CARD');
    const open=await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open'));
    assert.equal(open.length,1);assert.equal(open[0].args.mode,'use');
    await dialog.getByRole('button',{name:'View last gift card · $50.00',exact:true}).click();
    const review=page.getByRole('dialog',{name:'Gift card',exact:true}).last();
    await review.getByRole('button',{name:'Done',exact:true}).click();
    assert.equal(await page.getByRole('dialog',{name:'Gift card',exact:true}).count(),1);
    assert.equal(await dialog.getByLabel('Card code',{exact:true}).inputValue(),'FAKE LOCAL CARD');
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.some(call=>call.op==='submit'||call.op==='code')),false);
  },'?portable=1&lastDelivery=1');
});

test('Portable Rewards body portal fits long lists outside a clipped POS container and keeps dismissal and actions', { timeout: 30000 }, async () => {
  await ui(async page => {
    const root=page.locator('[data-pos-rewards-launcher]'),entry=root.locator('[data-pos-rewards-entry]'),popup=page.locator('[data-pos-portable-rewards-popup]');
    for(const viewport of [{width:320,height:568},{width:900,height:650},{width:1440,height:900}]){
      await page.setViewportSize(viewport);
      await page.locator('[data-fixture-tray]').evaluate(element=>{element.style.overflow='hidden';element.style.transform='translateZ(0)';element.style.width=Math.min(300,innerWidth-48)+'px';element.style.height='100px';});
      await page.evaluate(()=>window.fixture.expandRewardOffers());
      await entry.click();await popup.getByRole('button',{name:'Ask customer',exact:true}).first().waitFor();
      const expand=popup.getByRole('button',{name:'View all rewards',exact:true});
      if(await expand.count())await expand.click();else await popup.getByRole('button',{name:'Show fewer rewards',exact:true}).waitFor();
      await page.waitForFunction(()=>document.querySelectorAll('[data-pos-portable-rewards-popup] button').length>=40);
      const bounds=await popup.evaluate(element=>{const box=element.getBoundingClientRect();return{x:box.x,y:box.y,right:box.right,bottom:box.bottom,height:box.height,scrollHeight:element.scrollHeight,clientHeight:element.clientHeight,clippedAncestor:!!element.closest('[data-fixture-tray]')};});
      assert.equal(bounds.clippedAncestor,false);assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.right<=viewport.width+1&&bounds.bottom<=viewport.height+1,JSON.stringify({viewport,bounds}));
      assert.ok(bounds.scrollHeight>bounds.clientHeight);
      await popup.evaluate(element=>{element.scrollTop=element.scrollHeight;});assert.ok(await popup.evaluate(element=>element.scrollTop>0));
      await popup.getByRole('button',{name:'Ask customer',exact:true}).last().click();
      await popup.getByRole('button',{name:'Remove suggestion',exact:true}).waitFor();
      assert.equal(await root.locator('details').getAttribute('open'),'');
      await popup.getByRole('button',{name:'Remove suggestion',exact:true}).press('Escape');await popup.waitFor({state:'hidden'});
      assert.equal(await entry.evaluate(element=>document.activeElement===element),true);
      await entry.click();await popup.waitFor();await page.locator('#outside').click();await popup.waitFor({state:'hidden'});
    }
  },'?portable=1');
});

async function addPortableGift(page,expectedOpenCalls=1){
  await page.locator('[data-pos-gift-entry]').getByRole('button',{name:'Sell gift card',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Gift card',exact:true});await dialog.waitFor();
  await dialog.getByLabel('Gift card amount',{exact:true}).fill('25');
  await dialog.getByRole('button',{name:'Add $25 to purchase',exact:true}).click();
  await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.giftSnapshot().dismissed),true,'real SQL buy acknowledges the selection and dismisses the shared Customer prompt');
  assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),expectedOpenCalls,'local cashier review must not issue another Customer prompt');
  return dialog;
}

test('Portable Buy keeps one local payment review after SQL-style Customer dismissal, then Card Close Submit acknowledges delivery', { timeout: 25000 }, async()=>{
  await ui(async page=>{
    const dialog=await addPortableGift(page);assert.equal(await page.getByRole('dialog',{name:'Gift card',exact:true}).count(),1);
    await dialog.getByRole('button',{name:'Remove gift card selection',exact:true}).waitFor();
    const error=await page.evaluate(async()=>{try{await window.fixture.checkout();return null;}catch(error){return error.message;}});
    assert.match(error,/Choose how the Gift sale was paid/);assert.equal(await page.evaluate(()=>window.fixture.giftCalls.some(call=>call.op==='submit')),false);
    await dialog.getByRole('button',{name:'Card',exact:true}).click();
    await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);assert.equal(await page.getByRole('dialog',{name:'Gift card',exact:true}).count(),0,'a later read cannot reopen explicitly closed review');
    await page.evaluate(()=>window.fixture.checkout());
    const submit=await page.evaluate(()=>window.fixture.giftCalls.find(call=>call.op==='submit'));
    assert.equal(submit.args.paymentMethod,'credit_card');assert.equal(submit.args.sessionId,'fixture-gift');assert.deepEqual(await page.evaluate(()=>window.fixture.delivery),['fixture-gift']);
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),1);
  },'?portable=1&emptyGift=1');
});

test('Portable local Gift payment review clears on cancel, expiry, completed or changed empty sessions without reopening on polls', { timeout: 30000 }, async()=>{
  for(const ending of ['cancel','expiry','completed','changed'])await ui(async page=>{
    const dialog=await addPortableGift(page);
    if(ending==='cancel')await dialog.getByRole('button',{name:'Remove gift card selection',exact:true}).click();
    else await page.evaluate(ending=>window.fixture.refreshGift(ending==='expiry'?{expires:new Date(Date.now()-1000).toISOString()}:ending==='completed'?{status:'completed',completedAt:new Date().toISOString(),delivery:'b'.repeat(64)}:{id:'different-gift-session',prompt:0,purchase:0}),ending);
    await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);
    assert.equal(await page.getByRole('dialog',{name:'Gift card',exact:true}).count(),0,ending+' must clear session-bound local payment review');
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),1);
  },'?portable=1&emptyGift=1');
});

test('Portable restored dismissed purchase and Customer purchase updates get local review while stable polling respects Close', { timeout: 30000 }, async()=>{
  await ui(async page=>{
    const dialog=page.getByRole('dialog',{name:'Gift card',exact:true});await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),0,'restoring a staged sale must not prompt Customer again');
    await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);assert.equal(await dialog.count(),0);
    await page.evaluate(()=>window.fixture.refreshGift({purchase:5000,dismissed:true}));await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),0,'changed Customer purchase uses only local review');
    await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);assert.equal(await dialog.count(),0);
    await page.evaluate(()=>window.fixture.refreshGift({id:'another-staged-session',purchase:2500,dismissed:true,prompt:0}));await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),0);
  },'?portable=1&stagedGift=1');
  await ui(async page=>{
    await page.evaluate(()=>window.fixture.refreshGift({purchase:2500,dismissed:true}));
    const dialog=page.getByRole('dialog',{name:'Gift card',exact:true});await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.filter(call=>call.op==='open').length),0,'Customer initiated sale receives cashier review without a POS open command');
    await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);assert.equal(await dialog.count(),0);
  },'?portable=1&emptyGift=1');
});

test('Gift payment acknowledgment follows the exact purchase across stable polling, amount changes, cancellation and session changes', { timeout: 25000 }, async()=>{
  await ui(async page=>{
    let dialog=await addPortableGift(page);await dialog.getByRole('button',{name:'Cash',exact:true}).click();
    await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);assert.equal(await dialog.getByRole('button',{name:'Cash',exact:true}).getAttribute('aria-pressed'),'true');
    await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>window.fixture.refreshGift({purchase:5000,dismissed:true}));await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();
    assert.equal(await dialog.locator('.gc-sale-payment [aria-pressed="true"]').count(),0,'a$50 purchase cannot reuse the$25 Cash acknowledgment');
    const blocked=await page.evaluate(async()=>{try{await window.fixture.checkout();return null;}catch(error){return error.message;}});assert.match(blocked,/Choose how the Gift sale was paid/);
    await dialog.getByRole('button',{name:'Card',exact:true}).click();await page.evaluate(()=>window.fixture.refreshGift({}));await page.waitForTimeout(100);assert.equal(await dialog.getByRole('button',{name:'Card',exact:true}).getAttribute('aria-pressed'),'true');
    await page.evaluate(()=>window.fixture.refreshGift({purchase:2500,dismissed:true}));await page.waitForTimeout(100);assert.equal(await dialog.locator('.gc-sale-payment [aria-pressed="true"]').count(),0,'returning to the earlier amount still requires a fresh acknowledgment');
    await dialog.getByRole('button',{name:'Other',exact:true}).click();await dialog.getByRole('button',{name:'Remove gift card selection',exact:true}).click();await dialog.waitFor({state:'hidden'});
    dialog=await addPortableGift(page,2);assert.equal(await dialog.locator('.gc-sale-payment [aria-pressed="true"]').count(),0,'cancel and re-add of the same amount must clear acknowledgment');
    await dialog.getByRole('button',{name:'Cash',exact:true}).click();await page.evaluate(()=>window.fixture.refreshGift({id:'fresh-staged-sale',purchase:2500,prompt:0,dismissed:true}));await page.waitForTimeout(100);
    assert.equal(await dialog.locator('.gc-sale-payment [aria-pressed="true"]').count(),0,'another session cannot inherit acknowledgment');
    assert.equal(await page.evaluate(()=>window.fixture.giftCalls.some(call=>call.op==='submit')),false);
    await dialog.getByRole('button',{name:'Card',exact:true}).click();await page.evaluate(()=>window.fixture.setCompact(false));assert.equal(await dialog.getByRole('button',{name:'Card',exact:true}).getAttribute('aria-pressed'),'true');
    await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await page.evaluate(()=>window.fixture.checkout());
    const submit=await page.evaluate(()=>window.fixture.giftCalls.find(call=>call.op==='submit'));assert.equal(submit.args.sessionId,'fresh-staged-sale');assert.equal(submit.args.paymentMethod,'credit_card');
  },'?portable=1&emptyGift=1');
});

test('Gift checkout rejects a changed purchase from its final sync before React can commit payment controls', { timeout: 25000 }, async()=>{
  await ui(async page=>{
    const dialog=await addPortableGift(page);await dialog.getByRole('button',{name:'Cash',exact:true}).click();await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await dialog.waitFor({state:'hidden'});
    const error=await page.evaluate(async()=>{window.fixture.changeGiftSilently({purchase:5000,dismissed:true});try{await window.fixture.checkout();return null;}catch(error){return error.message;}});
    assert.match(error,/Choose how the Gift sale was paid/);assert.equal(await page.evaluate(()=>window.fixture.giftCalls.some(call=>call.op==='submit')),false);
    await dialog.getByRole('group',{name:'Payment received',exact:true}).waitFor();assert.equal(await dialog.locator('.gc-sale-payment [aria-pressed="true"]').count(),0);
    await dialog.getByRole('button',{name:'Card',exact:true}).click();await dialog.getByRole('button',{name:'Close gift card',exact:true}).click();await page.evaluate(()=>window.fixture.checkout());
    const submit=await page.evaluate(()=>window.fixture.giftCalls.find(call=>call.op==='submit'));assert.equal(submit.args.paymentMethod,'credit_card');assert.equal(await page.evaluate(()=>window.fixture.giftSnapshot().purchase),5000);
  },'?portable=1&emptyGift=1');
});
