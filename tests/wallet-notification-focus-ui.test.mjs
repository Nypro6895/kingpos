import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const firstCard = id(101), targetCard = id(102), firstSalon = id(201), targetSalon = id(202), targetLedger = id(302), missing = id(999);
const directory = 'artifacts/wallet-notification-focus-20261209/ui';

test('actual Gift Cards and Rewards reveal only authorized loaded URL targets without financial side effects', { timeout: 120000 }, async t => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useMemo,useState}from'react';import{createRoot}from'react-dom/client';
    import{CustomerGiftCards}from'./components/gift-card/customer-gift-cards';
    import{RewardWallet}from'./components/rewardlumi/reward-workspaces';
    import{FixtureExperienceContext}from'@/components/experience-scope';
    window.fixture={viewer:'person-a',scope:'person-a:personal',revision:0,hold:new URLSearchParams(location.search).has('hold')};
    window.calls=[];window.scrolls=[];window.pending=[];
    const scroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){window.scrolls.push({card:this.dataset.walletCard,salon:this.dataset.rewardSalon,ledger:this.dataset.rewardLedger,options});scroll.call(this,options)};
    const gift=(id,salonId,salonName)=>({id,salonId,salonName,balance:5000,last4:id.slice(-4),status:'active',generation:1,design:{background:'#fff0e8',color:'#262626',image:'',logo:'',elements:[]}});
    const rewards=(salonId,salonName,history)=>({salonId,salonName,enabled:true,available:400,pending:0,reserved:0,offers:[],history,joinedAt:'2026-12-01T12:00:00Z'});
    const history=[{id:'${id(301)}',reason:'Earlier paid visit',delta:20,at:'2026-12-08T12:00:00Z'},{id:'${targetLedger}',reason:'Selected paid visit',delta:40,at:'2026-12-09T12:00:00Z'}];
    const giftCards=[gift('${firstCard}','${firstSalon}','First fixture salon'),gift('${targetCard}','${targetSalon}','Selected fixture salon')];
    const rewardCards=[rewards('${firstSalon}','First fixture salon',[]),rewards('${targetSalon}','Selected fixture salon',history)];
    function response(kind,person){return{cards:person==='person-a'?(kind==='gift'?giftCards:rewardCards):[]}}
    async function send(kind,op,args){const person=window.fixture.viewer;window.calls.push({kind,op,args,person});if(op!==(kind==='gift'?'list':'wallet'))throw Error('Fixture forbids automatic financial operation '+op);if(window.fixture.hold)return new Promise(resolve=>window.pending.push({kind,person,resolve}));return response(kind,person)}
    window.release=index=>{const pending=window.pending[index];pending.resolve(response(pending.kind,pending.person))};
    function Fixture(){const[state,setState]=useState(window.fixture);window.update=patch=>{Object.assign(window.fixture,patch);setState({...window.fixture})};
      const experience=useMemo(()=>({context:{viewerId:state.viewer,scope:state.scope,authenticated:true},validate:async()=>true}),[state.viewer,state.scope]);
      const giftSend=useMemo(()=>(op,args)=>send('gift',op,args),[state.revision]);const rewardSend=useMemo(()=>(op,args)=>send('reward',op,args),[state.revision]);
      const values=new URLSearchParams(location.search).getAll('card'),focus=values.length>1?values:values[0];
      return<FixtureExperienceContext.Provider value={experience}>{location.pathname==='/gift-cards'?<CustomerGiftCards focusCardId={focus} transport={giftSend}/>:<RewardWallet viewerId={state.viewer} transport={rewardSend}/>}</FixtureExperienceContext.Provider>}
    createRoot(document.getElementById('root')).render(<Fixture/>);
  ` }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', plugins: [{ name: 'io-and-neighbor-boundaries', setup(builder) {
    builder.onResolve({ filter: /(?:^next\/link$|components\/(?:experience-scope|workspace-language|qr-code-tile)$|components\/gift-card\/(?:gift-api|card-design|gift-qr|gift-modal-layer|pos-gift-card)$|^\.\/(?:gift-api|card-design|gift-qr|gift-modal-layer|pos-gift-card|reward-owner-setup|booking-reward-pending)$|lib\/rewardlumi-client$)/ }, args => ({ path: args.path, namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
      path === 'next/link' ? `import React from'react';export default function Link({children,...props}){return<a {...props}>{children}</a>}` :
      path.endsWith('experience-scope') ? `import React,{useContext}from'react';export const FixtureExperienceContext=React.createContext(null);export const useExperienceScope=()=>useContext(FixtureExperienceContext);` :
      path.endsWith('workspace-language') ? `import React from'react';export const WorkspaceText=({text})=><span>{text}</span>;` :
      path.endsWith('card-design') ? `import React from'react';export const CardArtwork=()=> <div style={{background:'#fff0e8',height:80}} aria-label='Synthetic card artwork'/>;` :
      path.endsWith('gift-qr') ? `export const GiftQr=()=>null;` :
      path.endsWith('qr-code-tile') ? `export const createQrCode=()=>null;` :
      path.endsWith('gift-modal-layer') ? `import React from'react';export const GiftModalLayer=({children})=><>{children}</>;` :
      path.endsWith('pos-gift-card') ? `export const giftLink=(kind,token)=>'/gift-cards#'+kind+'='+token;` :
      path.endsWith('gift-api') ? `export const giftApi=()=>async()=>{throw Error('Uninjected private gift API forbidden')};` :
      path.endsWith('rewardlumi-client') ? `export const rewardTransport=()=>async()=>{throw Error('Uninjected private reward API forbidden')};` :
      path.endsWith('reward-owner-setup') ? `export const RewardOwnerSetup=()=>null;` :
      `export const BookingRewardEstimate=()=>null;`
    }));
  } }] });
  const script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text, css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = createServer((request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif}${css}</style></head><body><div id="root"></div><script>${script}</script></body></html>`); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_PATH, channel: process.env.TEST_BROWSER_PATH ? undefined : 'chrome' });
  const origin = `http://127.0.0.1:${server.address().port}`, errors = [], external = [], passed = [];
  mkdirSync(directory, { recursive: true });
  async function settle(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); }
  async function open(path) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : (external.push(route.request().url()), route.abort()));
    await page.goto(origin + path); await page.locator('main').waitFor(); await settle(page); return page;
  }
  async function loaded(page, kind) { await page.locator(kind === 'gift' ? '[data-wallet-card]' : '[data-reward-salon]').last().waitFor(); await settle(page); }
  async function state(page) { return page.evaluate(() => ({ scrolls: window.scrolls, focused: [...document.querySelectorAll('[data-notification-focus="true"]')].map(row => row.dataset.walletCard ?? row.dataset.rewardLedger ?? row.dataset.rewardSalon), dialogs: document.querySelectorAll('[role="dialog"],dialog[open]').length, calls: window.calls, url: location.pathname + location.search + location.hash })); }
  async function update(page, patch) { await page.evaluate(value => window.update(value), patch); await settle(page); }
  async function check(name, run) { await t.test(name, async () => { await run(); passed.push(name); }); }
  try {
    await check('Gift query selects exact second authorized card and leaves Use/Transfer/Claim untouched', async () => {
      const page = await open(`/gift-cards?card=${targetCard}&notificationReadId=${id(401)}#kept`); await loaded(page, 'gift');
      const result = await state(page); assert.deepEqual(result.focused, [targetCard]); assert.equal(result.scrolls.length, 1); assert.equal(result.dialogs, 0);
      assert.ok(result.calls.every(call => call.op === 'list')); assert.equal(await page.getByRole('button', { name: 'Use at salon', exact: true }).count(), 2);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-wallet-card')), targetCard);
      assert.equal(result.url, `/gift-cards?card=${targetCard}&notificationReadId=${id(401)}#kept`);
      await page.evaluate(() => window.dispatchEvent(new Event('reylumi:screen-ready'))); await settle(page); assert.equal((await state(page)).scrolls.length, 1);
      await page.screenshot({ path: `${directory}/gift-exact-card.png`, fullPage: true }); await page.close();
    });
    await check('Gift missing, foreign and malformed hints never select a substitute or start a card action', async () => {
      for (const [query, notice] of [['', false], [`?card=${missing}`, true], ['?card=bad', false], [`?card=${targetCard}&card=${targetCard}`, false]]) {
        const page = await open('/gift-cards' + query); await loaded(page, 'gift'); const result = await state(page);
        assert.deepEqual(result.focused, []); assert.deepEqual(result.scrolls, []); assert.equal(result.dialogs, 0); assert.ok(result.calls.every(call => call.op === 'list'));
        assert.equal(await page.getByText('This gift card is unavailable in your wallet.', { exact: true }).count(), notice ? 1 : 0); await page.close();
      }
    });
    await check('Gift awaits the successful wallet read before focusing or declaring an unavailable target', async () => {
      const page = await open(`/gift-cards?card=${targetCard}&hold=1`);
      await page.waitForFunction(() => window.pending.length > 0); assert.deepEqual((await state(page)).focused, []); assert.equal(await page.getByText('This gift card is unavailable in your wallet.', { exact: true }).count(), 0);
      await page.locator('main').evaluate(node => { node.inert = true; });
      await page.evaluate(() => window.release(0)); await loaded(page, 'gift'); assert.deepEqual((await state(page)).focused, []);
      await page.locator('main').evaluate(node => { node.inert = false; }); await page.evaluate(() => window.dispatchEvent(new Event('reylumi:screen-ready'))); await settle(page);
      assert.deepEqual((await state(page)).focused, [targetCard]); await page.close();
    });
    await check('Gift live read preserves scroll; a new explicit card target focuses once and clears the previous marker', async () => {
      const page = await open(`/gift-cards?card=${targetCard}`); await loaded(page, 'gift');
      await update(page, { revision: 1 }); await loaded(page, 'gift'); assert.equal((await state(page)).scrolls.length, 1);
      await page.evaluate(card => { history.replaceState(null, '', '/gift-cards?card=' + card); window.update({ revision: 2 }); }, firstCard); await loaded(page, 'gift');
      assert.deepEqual((await state(page)).focused, [firstCard]); assert.equal((await state(page)).scrolls.length, 2); await page.close();
    });
    await check('Gift account switch and reset reject late old-account reads and markers', async () => {
      const page = await open(`/gift-cards?card=${targetCard}&hold=1`); await page.waitForFunction(() => window.pending.length > 0);
      await update(page, { viewer: 'person-b', scope: 'person-b:personal', hold: false }); await page.waitForFunction(() => window.calls.some(call => call.person === 'person-b'));
      await page.evaluate(() => window.release(0)); await settle(page);
      assert.equal(await page.locator('[data-wallet-card]').count(), 0); assert.deepEqual((await state(page)).focused, []); assert.deepEqual((await state(page)).scrolls, []);
      await page.close();
      const ready = await open(`/gift-cards?card=${targetCard}`); await loaded(ready, 'gift');
      await ready.evaluate(() => window.dispatchEvent(new CustomEvent('reylumi:experience-reset', { detail: { reason: 'logout' } }))); await settle(ready);
      assert.deepEqual((await state(ready)).focused, []); assert.equal(await ready.locator('[data-wallet-card]').count(), 0); await ready.close();
    });
    await check('Rewards salon query works with read receipt and other query params, without repeat live-refresh scrolling', async () => {
      const page = await open(`/rewards?salon=${targetSalon}&notificationReadId=${id(401)}&from=beauty`); await loaded(page, 'reward');
      assert.deepEqual((await state(page)).focused, [targetSalon]); assert.equal(await page.locator(`[data-reward-salon="${targetSalon}"] > details`).getAttribute('open'), '');
      await page.evaluate(() => window.dispatchEvent(new Event('reylumi:rewards-changed'))); await settle(page);
      assert.equal((await state(page)).scrolls.length, 1); assert.ok((await state(page)).calls.every(call => call.op === 'wallet'));
      await page.screenshot({ path: `${directory}/rewards-exact-salon.png`, fullPage: true }); await page.close();
    });
    await check('Rewards exact ledger opens only its authorized salon/history ancestors and focuses the correct row', async () => {
      const page = await open(`/rewards?salon=${targetSalon}&ledger=${targetLedger}`); await loaded(page, 'reward');
      const result = await state(page); assert.deepEqual(result.focused, [targetLedger]); assert.equal(result.scrolls.length, 1);
      assert.equal(await page.locator(`[data-reward-salon="${firstSalon}"] details[open]`).count(), 0);
      const target = page.locator(`[data-reward-ledger="${targetLedger}"]`); assert.equal(await target.isVisible(), true); assert.match(await target.innerText(), /Selected paid visit/);
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-reward-ledger')), targetLedger); assert.ok(result.calls.every(call => call.op === 'wallet'));
      await page.screenshot({ path: `${directory}/rewards-exact-ledger.png`, fullPage: true }); await page.close();
    });
    await check('Rewards foreign salon/ledger and malformed or conflicting hints cannot select another card/history row', async () => {
      for (const [query, notice] of [[`?salon=${missing}`, true], [`?salon=${firstSalon}&ledger=${targetLedger}`, true], [`?salon=${targetSalon}&ledger=${missing}`, true], ['?salon=bad', false], [`?salon=${targetSalon}&salon=${targetSalon}`, false], [`?salon=${targetSalon}#salon-${firstSalon}`, false]]) {
        const page = await open('/rewards' + query); await loaded(page, 'reward'); const result = await state(page);
        assert.deepEqual(result.focused, []); assert.deepEqual(result.scrolls, []); assert.equal(await page.locator('[data-reward-salon] details[open]').count(), 0);
        assert.equal(await page.getByText('This update is unavailable in your wallet.', { exact: true }).count(), notice ? 1 : 0); assert.ok(result.calls.every(call => call.op === 'wallet')); await page.close();
      }
    });
    await check('Existing Rewards hash links focus the right card and a new explicit hash changes focus once', async () => {
      const page = await open(`/rewards?from=beauty#salon-${targetSalon}`); await loaded(page, 'reward'); assert.deepEqual((await state(page)).focused, [targetSalon]);
      await page.evaluate(salon => { location.hash = 'salon-' + salon; }, firstSalon); await settle(page); assert.deepEqual((await state(page)).focused, [firstSalon]); assert.equal((await state(page)).scrolls.length, 2); await page.close();
    });
    await check('Rewards pending/late previous-account data and an experience reset cannot focus stale private rows', async () => {
      const page = await open(`/rewards?salon=${targetSalon}&hold=1`); await page.waitForFunction(() => window.pending.length > 0);
      assert.deepEqual((await state(page)).focused, []); assert.equal(await page.getByText('This update is unavailable in your wallet.', { exact: true }).count(), 0);
      await update(page, { viewer: 'person-b', scope: 'person-b:personal', hold: false }); await page.waitForFunction(() => window.calls.some(call => call.person === 'person-b'));
      await page.evaluate(() => window.release(0)); await settle(page); assert.equal(await page.locator('[data-reward-salon]').count(), 0); assert.deepEqual((await state(page)).focused, []); assert.deepEqual((await state(page)).scrolls, []); await page.close();
      const ready = await open(`/rewards?salon=${targetSalon}`); await loaded(ready, 'reward'); await ready.evaluate(() => window.dispatchEvent(new Event('reylumi:experience-reset'))); await settle(ready);
      assert.equal(await ready.locator('[data-reward-salon]').count(), 0); assert.deepEqual((await state(ready)).focused, []); await ready.close();
    });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    writeFileSync(`${directory}/verification.json`, JSON.stringify({ checkedAt: new Date().toISOString(), environment: 'Local Chromium actual React components, synthetic wallet transports only', tests: passed, browserErrors: errors, externalRequests: external, screenshots: ['gift-exact-card.png', 'rewards-exact-salon.png', 'rewards-exact-ledger.png'] }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
