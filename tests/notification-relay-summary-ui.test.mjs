import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const salon = id(10), offer = id(30), staff = id(20), otherStaff = id(21), service = id(40);
const artifacts = 'artifacts/notification-relay-summary/ui';

test('actual Staff relay notification summary keeps authorized presentation and response lifecycle fenced', { timeout: 120000 }, async t => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useMemo,useState}from'react';import{createRoot}from'react-dom/client';
    import{NotificationRelaySummary}from'./app/service-relay/notification-relay-summary';
    import{FixtureExperienceContext}from'@/components/experience-scope';
    window.fixture={viewer:'person-a',scope:'person-a:staff',loadMode:'hold',respondMode:'ok',allowed:true,hidden:false,status:'offered',expired:false,noLine:false,foreign:false,workspace:'staff:${salon}',revision:0};
    window.calls=[];window.presented=[];window.resolved=[];window.pendingReads=[];window.pendingResponses=[];
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.fixture.hidden?'hidden':'visible'});
    window.reply=(person=window.fixture.viewer)=>({data:{installed:true,staffId:person==='person-a'?'${staff}':'${otherStaff}',tickets:[{visitId:'foreign-visit',queueNumber:1,customerName:'Unrelated private customer',status:'waiting',revision:1,lines:[],requestedServices:[],offers:[{id:'${id(31)}',staffId:'${otherStaff}',staffName:'Other professional',serviceId:'${id(41)}',serviceName:'Unrelated private service',status:'offered',expiresAt:new Date(Date.now()+60000).toISOString()}]},{visitId:'own-visit',queueNumber:2,customerName:'David Example',status:'waiting',revision:7,requestedServices:[],lines:window.fixture.noLine?[]:[{id:'foreign-line',offerId:'${id(31)}',staffId:'${otherStaff}',staffName:'Other professional',serviceId:'${id(41)}',serviceName:'Wrong first line',amount:999},{id:'own-line',offerId:'${offer}',staffId:'${staff}',staffName:'Nene',serviceId:'${service}',serviceName:'Luxury Pedicure',amount:65}],offers:[{id:'${offer}',staffId:window.fixture.foreign?'${otherStaff}':'${staff}',staffName:'Nene',serviceId:'${service}',serviceName:'Luxury Pedicure',status:window.fixture.status,expiresAt:new Date(Date.now()+(window.fixture.expired?-1000:60000)).toISOString()}]}],services:[{id:'${service}',name:'Luxury Pedicure',price:50},{id:'${id(41)}',name:'Unrelated private service',price:999}]}});
    window.load=async()=>{const person=window.fixture.viewer;window.calls.push({type:'read',person});if(window.fixture.loadMode==='fail')return{error:'Fixture read unavailable'};if(window.fixture.loadMode==='hold')return new Promise(resolve=>window.pendingReads.push({person,resolve}));return window.reply(person)};
    window.respond=async(offerId,accept)=>{const person=window.fixture.viewer;window.calls.push({type:'respond',person,offerId,accept});if(window.fixture.respondMode==='hold')return new Promise(resolve=>window.pendingResponses.push({person,accept,resolve}));if(window.fixture.respondMode==='error')return{error:'Old private offer response rejected'};window.fixture.status=accept?'working':'declined';return{ok:true}};
    window.releaseRead=index=>{const pending=window.pendingReads[index];pending.resolve(window.reply(pending.person))};
    window.validate=async(force,background)=>{window.calls.push({type:'validate',force,background,person:window.fixture.viewer});return window.fixture.allowed};
    function Fixture(){const[state,setState]=useState(window.fixture);window.update=patch=>{Object.assign(window.fixture,patch);setState({...window.fixture})};const experience=useMemo(()=>({context:{viewerId:state.viewer,scope:state.scope,authenticated:true,salonId:'${salon}',workspaceId:state.workspace},validate:window.validate}),[state.viewer,state.scope,state.workspace]);return<FixtureExperienceContext.Provider value={experience}><NotificationRelaySummary offerId='${offer}' salonId='${salon}' onPresented={()=>window.presented.push(window.fixture.viewer)} onResolved={()=>window.resolved.push(window.fixture.viewer)}/></FixtureExperienceContext.Provider>}
    createRoot(document.getElementById('root')).render(<Fixture/>);
  ` }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', plugins: [{ name: 'authority-and-action-boundaries', setup(builder) {
    builder.onResolve({ filter: /(?:components\/(?:experience-scope|workspace-language)$|lib\/pos-workspace-sync$|^\.\/actions$)/ }, args => ({ path: args.path, namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
      path.endsWith('experience-scope') ? `import React,{useContext}from'react';export const FixtureExperienceContext=React.createContext(null);export const useExperienceScope=()=>useContext(FixtureExperienceContext);` :
      path.endsWith('workspace-language') ? `import React from'react';export const WorkspaceText=({text})=><span>{text}</span>;` :
      path.endsWith('pos-workspace-sync') ? `export const subscribePosChanges=()=>()=>{};` :
      `export const loadServiceRelay=(...args)=>window.load(...args);export const respondServiceRelay=(...args)=>window.respond(...args);`
    }));
  } }] });
  const script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text, css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = createServer((request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:16px;font:14px Arial,sans-serif}${css}</style></head><body><div id="root"></div><script>${script}</script></body></html>`); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_PATH, channel: process.env.TEST_BROWSER_PATH ? undefined : 'chrome' });
  const origin = `http://127.0.0.1:${server.address().port}`, errors = [], external = [], passed = [];
  mkdirSync(artifacts, { recursive: true });
  async function settle(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); }
  async function open() {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : (external.push(route.request().url()), route.abort()));
    await page.goto(origin); await page.waitForFunction(() => window.pendingReads.length === 1); return page;
  }
  async function show(page, patch = {}) { await page.evaluate(values => { Object.assign(window.fixture, values); window.releaseRead(0); }, patch); await settle(page); }
  async function update(page, patch) { await page.evaluate(values => window.update(values), patch); await settle(page); }
  async function check(name, run) { await t.test(name, async () => { await run(); passed.push(name); }); }
  async function noOtherStaff(page) { assert.equal(await page.getByText('Unrelated private customer', { exact: true }).count(), 0); assert.equal(await page.getByText('Unrelated private service', { exact: true }).count(), 0); assert.equal(await page.getByText('$999.00', { exact: true }).count(), 0); }
  try {
    await check('delayed authoritative load and foreground are required before presentation; exact own offer/line price is shown', async () => {
      const page = await open(); assert.equal(await page.getByRole('button').count(), 0); assert.deepEqual(await page.evaluate(() => window.presented), []);
      await show(page, { hidden: true }); await page.getByText('David Example', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.presented), []); assert.equal(await page.getByText('Luxury Pedicure', { exact: true }).count(), 1); assert.equal(await page.getByText('$65.00', { exact: true }).count(), 1); await noOtherStaff(page);
      await page.evaluate(() => { window.fixture.hidden = false; document.dispatchEvent(new Event('visibilitychange')); }); await settle(page);
      assert.deepEqual(await page.evaluate(() => window.presented), ['person-a']);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await settle(page); assert.deepEqual(await page.evaluate(() => window.presented), ['person-a']);
      await page.screenshot({ path: `${artifacts}/offered-own-customer.png`, fullPage: true }); await page.close();
      const unknown = await open(); await show(unknown, { noLine: true }); await unknown.getByText('David Example', { exact: true }).waitFor();
      assert.equal(await unknown.getByText('$50.00', { exact: true }).count(), 0, 'Mutable menu price is not a committed customer offer quote');
      assert.equal(await unknown.getByText('$65.00', { exact: true }).count(), 0); await noOtherStaff(unknown); await unknown.close();
    });
    await check('Accept sends exact existing offer once while pending, then shows authoritative accepted state', async () => {
      const page = await open(); await show(page, { loadMode: 'ok', respondMode: 'hold' });
      await page.getByRole('button', { name: 'Accept', exact: true }).evaluate(button => { button.click(); button.click(); });
      await page.waitForFunction(() => window.pendingResponses.length === 1);
      assert.equal(await page.getByRole('button', { name: 'Saving…', exact: true }).isDisabled(), true); assert.equal(await page.getByRole('button', { name: 'Decline', exact: true }).isDisabled(), true);
      assert.deepEqual(await page.evaluate(() => window.calls.filter(call => call.type === 'respond')), [{ type: 'respond', person: 'person-a', offerId: offer, accept: true }]);
      await page.evaluate(() => { window.fixture.status = 'working'; window.pendingResponses[0].resolve({ ok: true }); }); await page.getByText('Customer accepted.', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.resolved), ['person-a']); assert.equal(await page.getByRole('button', { name: 'Accept', exact: true }).count(), 0);
      assert.ok((await page.evaluate(() => window.calls.filter(call => call.type === 'validate'))).every(call => call.force && call.background)); await page.close();
    });
    await check('Decline reuses the same existing response action and removes repeat response controls after fresh handled state', async () => {
      const page = await open(); await show(page, { loadMode: 'ok' }); await page.getByRole('button', { name: 'Decline', exact: true }).click();
      await page.getByText('This customer offer has already been handled.', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.calls.filter(call => call.type === 'respond')), [{ type: 'respond', person: 'person-a', offerId: offer, accept: false }]);
      assert.deepEqual(await page.evaluate(() => window.resolved), ['person-a']); assert.equal(await page.getByRole('button', { name: 'Decline', exact: true }).count(), 0); await page.close();
    });
    await check('expired, foreign-staff and wrong-workspace offers never show response controls or another staff customer', async () => {
      for (const patch of [{ expired: true }, { foreign: true }]) {
        const page = await open(); await show(page, patch); assert.equal(await page.getByRole('button').count(), 0); await noOtherStaff(page); assert.equal(await page.evaluate(() => window.calls.filter(call => call.type === 'respond').length), 0); await page.close();
      }
      const page = await open(); await update(page, { workspace: `manage:${salon}` }); await page.evaluate(() => window.releaseRead(0)); await settle(page);
      assert.equal(await page.getByText('David Example', { exact: true }).count(), 0); assert.deepEqual(await page.evaluate(() => window.presented), []); assert.equal(await page.getByRole('button').count(), 0); await page.close();
    });
    await check('failed read offers Retry without presentation; retry loads fresh already-handled state', async () => {
      const page = await open(); await page.evaluate(() => window.pendingReads[0].resolve({ error: 'Fixture outage' })); await page.getByRole('button', { name: 'Retry', exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.presented), []); assert.equal(await page.getByRole('button', { name: 'Accept', exact: true }).count(), 0);
      await page.evaluate(() => { window.fixture.loadMode = 'ok'; window.fixture.status = 'working'; }); await page.getByRole('button', { name: 'Retry', exact: true }).click(); await page.getByText('Customer accepted.', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.presented), ['person-a']); assert.equal(await page.evaluate(() => window.calls.filter(call => call.type === 'respond').length), 0); await page.close();
    });
    await check('late old-scope and reset initial reads cannot restore private UI or call presentation', async () => {
      for (const reset of [false, true]) {
        const page = await open();
        if (reset) await page.evaluate(() => window.dispatchEvent(new Event('reylumi:experience-reset')));
        else await update(page, { viewer: 'person-b', scope: 'person-b:staff' });
        await page.evaluate(() => window.releaseRead(0)); await settle(page);
        assert.equal(await page.getByText('David Example', { exact: true }).count(), 0); assert.deepEqual(await page.evaluate(() => window.presented), []); assert.deepEqual(await page.evaluate(() => window.resolved), []); await page.close();
      }
    });
    await check('a displayed old-scope card and late response cannot remain actionable after scope change or reset', async () => {
      for (const reset of [false, true]) {
        const page = await open(); await show(page, { respondMode: 'hold' }); await page.getByRole('button', { name: 'Accept', exact: true }).click(); await page.waitForFunction(() => window.pendingResponses.length === 1);
        if (reset) await page.evaluate(() => window.dispatchEvent(new Event('reylumi:experience-reset')));
        else await update(page, { viewer: 'person-b', scope: 'person-b:staff' });
        await page.evaluate(() => window.pendingResponses[0].resolve({ error: 'Old private offer response rejected' })); await settle(page);
        assert.equal(await page.getByText('David Example', { exact: true }).count(), 0); assert.equal(await page.getByText('Old private offer response rejected', { exact: true }).count(), 0); assert.equal(await page.getByRole('button', { name: 'Accept', exact: true }).count(), 0); assert.deepEqual(await page.evaluate(() => window.resolved), []); await page.close();
      }
    });
    await check('scope change during post-response authoritative refresh cannot leak old response errors or callbacks', async () => {
      const page = await open(); await show(page, { respondMode: 'error', loadMode: 'hold' }); await page.getByRole('button', { name: 'Accept', exact: true }).click(); await page.waitForFunction(() => window.pendingReads.length === 2);
      await update(page, { viewer: 'person-b', scope: 'person-b:staff' }); await page.evaluate(() => window.releaseRead(1)); await settle(page);
      assert.equal(await page.getByText('Old private offer response rejected', { exact: true }).count(), 0); assert.equal(await page.getByText('David Example', { exact: true }).count(), 0); assert.deepEqual(await page.evaluate(() => window.resolved), []); assert.deepEqual(await page.evaluate(() => window.presented), ['person-a']); await page.close();
    });
    await check('an old operation finally cannot unlock a new scoped response still pending', async () => {
      const page = await open(); await show(page, { respondMode: 'hold', loadMode: 'ok' }); await page.getByRole('button', { name: 'Accept', exact: true }).click(); await page.waitForFunction(() => window.pendingResponses.length === 1);
      await update(page, { scope: 'person-a:staff:new-permission-revision' }); await page.getByRole('button', { name: 'Accept', exact: true }).waitFor(); await page.getByRole('button', { name: 'Accept', exact: true }).click(); await page.waitForFunction(() => window.pendingResponses.length === 2);
      await page.evaluate(() => window.pendingResponses[0].resolve({ error: 'Old private offer response rejected' })); await settle(page);
      assert.equal(await page.getByRole('button', { name: 'Saving…', exact: true }).isDisabled(), true); assert.equal(await page.getByRole('button', { name: 'Decline', exact: true }).isDisabled(), true); assert.equal(await page.getByText('Old private offer response rejected', { exact: true }).count(), 0);
      assert.equal(await page.evaluate(() => window.calls.filter(call => call.type === 'respond').length), 2);
      await page.evaluate(() => { window.fixture.status = 'working'; window.pendingResponses[1].resolve({ ok: true }); }); await page.getByText('Customer accepted.', { exact: true }).waitFor(); assert.deepEqual(await page.evaluate(() => window.resolved), ['person-a']); await page.close();
    });
    await check('failed fresh authority after a response hides stale controls until an explicit authorized retry', async () => {
      const page = await open(); await show(page, { respondMode: 'hold', loadMode: 'ok' }); await page.getByRole('button', { name: 'Accept', exact: true }).click(); await page.waitForFunction(() => window.pendingResponses.length === 1);
      await page.evaluate(() => { window.fixture.allowed = false; window.fixture.status = 'working'; window.pendingResponses[0].resolve({ ok: true }); }); await settle(page);
      assert.equal(await page.getByRole('button', { name: 'Accept', exact: true }).count(), 0); assert.equal(await page.getByRole('button', { name: 'Decline', exact: true }).count(), 0); assert.deepEqual(await page.evaluate(() => window.resolved), []);
      await page.getByRole('button', { name: 'Retry', exact: true }).waitFor(); await page.evaluate(() => { window.fixture.allowed = true; }); await page.getByRole('button', { name: 'Retry', exact: true }).click(); await page.getByText('Customer accepted.', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.calls.filter(call => call.type === 'respond').length), 1); await page.close();
    });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    const runtimeSha256 = createHash('sha256').update(readFileSync('app/service-relay/notification-relay-summary.tsx')).digest('hex');
    const testSha256 = createHash('sha256').update(readFileSync(import.meta.filename)).digest('hex');
    writeFileSync(`${artifacts}/verification.json`, JSON.stringify({ checkedAt: new Date().toISOString(), environment: 'Local Chromium actual React summary; synthetic action/authority boundaries; no private API/provider', tests: passed, browserErrors: errors, externalRequests: external, runtimeSha256, testSha256 }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
