import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

// Production Book read/preview components + real scoped cache with native-shaped
// synthetic transport. No authentication shortcuts, real data or business writes.
const browserPath = process.env.TEST_BROWSER_PATH ?? ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
const options = { skip: !browserPath, timeout: 30_000 }, scopeA = 'v3:' + 'a'.repeat(64), scopeB = 'v3:' + 'b'.repeat(64);
let browser, server, base;
before(async () => {
  if (!browserPath) return;
  const bundle = await build({ stdin: { loader: 'tsx', resolveDir: resolve('.'), contents: `
    import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import{OwnerBookingRead}from'./app/bookings/owner-booking-read';
    import{BookingGlance,BookingReadStatus}from'./app/bookings/booking-glance';
    import{useAppLocalResource,seedAppLocalResource,resetAppLocalResources,peekAppLocalResource,refreshAppLocalResource}from'./lib/app-local-resource';
    const h=window.h={reads:[],pending:new Map(),rules:[],commands:0};
    window.__reylumiAppLocalContext={generation:'generation-0000000001',scopeEpoch:1,nonce:'fixture'};
    const filters={date:'2026-12-08',dateRange:'day',query:'',selectedBookingId:null,selectedRequestId:null,serviceId:null,source:null,staffId:null,status:null,tab:'calendar',view:'list'};
    const preview=()=>({salonId:'salon-a',timezone:'America/Chicago',filters,range:{label:'Dec 8',days:[{date:'2026-12-08',label:'Tue'}],startIso:'2026-12-08T06:00:00Z',endIso:'2026-12-09T06:00:00Z'},rows:[{id:'booking-a',startAt:'2026-12-08T16:30:00Z',endAt:'2026-12-08T17:00:00Z',customerName:'Synthetic appointment',staffNames:['Synthetic Staff'],serviceNames:['Manicure'],status:'confirmed'}],hasMore:false,verifiedAt:Date.now()});
    const full=(date=filters.date)=>({view:'bookings',props:{salonId:'salon-a',bookings:window.fullRows??[],filters:{...filters,date},timezone:'America/Chicago'}});
    const response=row=>{
      const date=new URLSearchParams(row.args.query).get('date')||filters.date;
      const data=row.glance?{view:'booking-glance',props:{...preview(),filters:{...filters,date},...(row.rule?.data??{})}}:full(date);
      return {schemaVersion:1,status:200,scope:row.scope,etag:'r'+row.id,updatedAt:Date.now(),offline:Boolean(row.rule?.offline),data};
    };
    window.hold=(kind,extra={})=>h.rules.push({kind,remaining:1,...extra});window.release=id=>{const p=h.pending.get(id);h.pending.delete(id);p.resolve(response(p.row));};
    window.host={isNative:true,read(name,args={},options={}){const glance=new URLSearchParams(args.query).get('resource')==='glance',kind=glance?'glance':'full',rule=h.rules.find(rule=>rule.kind===kind&&rule.remaining>0);if(rule)rule.remaining--;const row={id:h.reads.length+1,name,args,scope:options.scope,glance,rule};h.reads.push(row);return new Promise((resolve,reject)=>{options.signal?.addEventListener('abort',()=>{if(!rule?.ignoreAbort)reject(new DOMException('cancelled','AbortError'));},{once:true});if(rule?.status)reject(Object.assign(new Error('Synthetic read failed'),{status:rule.status}));else if(rule?.hold!==false&&rule)h.pending.set(row.id,{row,resolve});else resolve(response(row));});},cache:async()=>null,command(){h.commands++;throw Error('No writes');},openOnline(){throw Error('No external navigation');}};
    window.seed=(scope,age=0,query='date=2026-12-08')=>seedAppLocalResource(scope,'owner.bookings',{query},{schemaVersion:1,status:200,scope,etag:'saved',updatedAt:Date.now()-age,offline:false,data:full()});
    window.warm=scope=>refreshAppLocalResource(scope,'owner.bookings',{query:'date=2026-12-08'});
    window.peek=row=>peekAppLocalResource(row.scope,row.name,row.args);
    window.reset=resetAppLocalResources;
    function App(){
      const[cfg,set]=useState({scope:null,query:'date=2026-12-08'});window.configure=next=>set(old=>({...old,...next}));
      const resource=useAppLocalResource(cfg.scope,'owner.bookings',{query:cfg.query},{enabled:Boolean(cfg.scope),refreshAfterMs:5000,priority:20});
      return cfg.scope?<OwnerBookingRead scope={cfg.scope} salonId='salon-a' query={cfg.query} active resource={resource}>{feedback=>
        <section data-complete><BookingReadStatus {...feedback}/><input aria-label='Retained draft' defaultValue=''/>
          {feedback.preview?<div data-preview-count={feedback.preview.rows.length}><BookingGlance data={feedback.preview}/></div>
            :<p data-full={resource.data.props.filters.date}>Complete workspace</p>}
        </section>}</OwnerBookingRead>:null;
    }
    createRoot(document.getElementById('root')).render(<App/>);window.fixtureReady=true;
  ` }, bundle: true, write: false, format: 'iife', jsx: 'automatic', plugins: [{ name: 'synthetic-boundaries', setup(b) {
    const boundaries = {
      'app-local-host': 'export const getAppLocalHost=()=>window.host;',
      'workspace-language': 'export const WorkspaceText=({text})=>text,useWorkspaceTranslation=()=>s=>s;',
      'contextual-support': 'export const ContextualSupport=()=>null;',
      'experience-persistent-cache': 'export const getExperienceOfflineGrant=()=>null,isExperienceSnapshotAuthorized=()=>false,readExperienceSnapshot=async()=>null,writeExperienceSnapshot=async()=>{},removeExperienceSnapshot=async()=>{},redactStaffContactSnapshots=async()=>{};',
    };
    b.onResolve({ filter: /\/(app-local-host|experience-persistent-cache|workspace-language|contextual-support)$/ }, a => ({ path: a.path.split('/').at(-1), namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ loader: 'js', contents: boundaries[a.path] }));
  } }] });
  server = createServer((req, res) => { res.setHeader('Content-Type', req.url === '/bundle.js' ? 'application/javascript' : 'text/html'); res.end(req.url === '/bundle.js' ? bundle.outputFiles[0].text : '<div id="root"></div><script src="/bundle.js"></script>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });
async function fixture(t, setup) {
  const page = await browser.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { try { assert.deepEqual(errors, []); assert.equal(await page.evaluate(() => h.commands), 0); } finally { await page.close(); } });
  await page.addInitScript(() => { const now = Date.now; window.clockOffset = 0; Date.now = () => now() + window.clockOffset; });
  await page.goto(base + '/pos/book?date=2026-12-08'); await page.waitForFunction(() => window.fixtureReady);
  if (setup) await setup(page);
  await page.evaluate(scope => window.configure({ scope }), scopeA); return page;
}

// Wait for the actual resource delivery and the subsequent React paint. A
// timer alone can pass before a slow browser has applied the late response.
async function deliver(page, glance) {
  const row = await page.evaluate(glance => {
    const {row} = [...h.pending.values()].find(p => p.row.glance === glance);
    window.clockOffset += 100;
    window.release(row.id);
    return row;
  }, glance);
  await page.waitForFunction(row => window.peek(row)?.etag === 'r' + row.id, row);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test('cold Book renders a real schedule while the full editable workspace remains pending', options, async t => {
  const started = performance.now();
  const page = await fixture(t, page => page.evaluate(() => window.hold('full')));
  await page.locator('[data-booking-glance]').waitFor();
  const previewAt = performance.now() - started;
  assert.match(await page.locator('[data-booking-glance]').textContent(), /Synthetic Staff.*Manicure.*Synthetic appointment/s);
  assert.equal(await page.locator('[data-booking-glance] .owner-agenda-columns').count(), 1);
  assert.equal(await page.locator('[data-booking-glance] .owner-agenda-row').count(), 1);
  assert.equal(await page.locator('[data-booking-glance] :is(button,a,input,summary)').count(), 0);
  assert.equal(await page.locator('[data-complete]').count(), 0);
  const counts = await page.evaluate(() => ({ pending: h.pending.size, full: h.reads.filter(row => !row.glance).length, glance: h.reads.filter(row => row.glance).length }));
  assert.deepEqual(counts, { pending: 1, full: 1, glance: 1 });
  mkdirSync('artifacts/priority-live-reads-20261208', { recursive: true });
  await page.screenshot({ path: 'artifacts/priority-live-reads-20261208/book-preview-synthetic.png', fullPage: true });
  writeFileSync('artifacts/priority-live-reads-20261208/book-preview-synthetic.json', JSON.stringify({ source: 'actual OwnerBookingRead and BookingGlance components', transport: 'synthetic native-shaped read host', previewVisibleAfterMsIncludingFixtureSetup: previewAt, fullStillHeldWhenPreviewVisible: true, counts, productionLatencyMeasured: false }, null, 2));
  await page.evaluate(() => { window.clockOffset = 100; window.release([...h.pending.keys()][0]); });
  await page.locator('[data-full]').waitFor(); assert.equal(await page.locator('[data-booking-glance]').count(), 0);
});

test('pending reads never announce an empty schedule; a truncated filtered zero remains inconclusive', options, async t => {
  const page = await fixture(t, page => page.evaluate(() => { window.hold('full'); window.hold('glance'); }));
  await page.waitForFunction(() => h.pending.size === 2);
  assert.equal(await page.locator('[data-booking-pending] .owner-agenda-columns').count(), 1);
  assert.match(await page.locator('body').textContent(), /Checking the latest schedule/);
  assert.doesNotMatch(await page.locator('body').textContent(), /No appointments/);
  await page.evaluate(() => { const row = [...h.pending.values()].find(p => p.row.glance); row.row.rule.data = { rows: [], hasMore: true }; window.release(row.row.id); });
  await page.locator('[data-booking-glance]').waitFor();
  assert.match(await page.locator('body').textContent(), /More appointments are still being checked/);
  assert.doesNotMatch(await page.locator('body').textContent(), /No appointments match/);
});

test('stale empty full data receives fresh preview feedback without replacing its draft DOM', options, async t => {
  const page = await fixture(t, page => page.evaluate(scope => { window.seed(scope); window.clockOffset = 6000; window.hold('full'); }, scopeA));
  await page.locator('[data-preview-count="1"]').waitFor();
  const draft = page.getByRole('textbox', { name: 'Retained draft' }); await draft.fill('Unsaved appointment');
  await draft.evaluate(node => { window.originalDraft = node; });
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
  assert.equal(await page.evaluate(() => [...h.pending.values()].some(row => !row.row.glance)), true, 'fresh schedule can be verified while detail read is still held');
  await page.evaluate(() => { window.clockOffset = 6100; window.release([...h.pending.values()].find(p => !p.row.glance).row.id); });
  await page.locator('[data-full]').waitFor();
  assert.equal(await draft.inputValue(), 'Unsaved appointment'); assert.equal(await draft.evaluate(node => node === window.originalDraft), true);
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
});

test('failed schedule and full refresh preserve the existing editor and expose retry with no false checked status', options, async t => {
  const page = await fixture(t, page => page.evaluate(scope => { window.seed(scope); window.clockOffset = 6000; window.hold('full', { status: 503 }); window.hold('glance', { status: 503 }); }, scopeA));
  await page.locator('[data-complete]').waitFor();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /could not be checked/);
  assert.doesNotMatch(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
  const draft = page.getByRole('textbox', { name: 'Retained draft' }); await draft.fill('Keep me');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForFunction(() => document.querySelector('[data-booking-read-status]')?.textContent.includes('Schedule checked'));
  assert.equal(await draft.inputValue(), 'Keep me');
});

test('a detail failure cannot discard a successful fresh schedule or claim the schedule failed', options, async t => {
  const page = await fixture(t, page => page.evaluate(scope => { window.seed(scope); window.clockOffset = 6000; window.hold('full', { status: 503 }); }, scopeA));
  await page.locator('[data-preview-count="1"]').waitFor();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked.*Appointment details could not load/s);
  assert.doesNotMatch(await page.locator('[data-booking-read-status]').textContent(), /latest schedule could not be checked/);
});

test('a fresh preview for a different date, salon or timezone cannot appear under retained full context', options, async t => {
  for (const data of [{ filters: { date: '2026-12-09' } }, { salonId: 'salon-b' }, { timezone: 'America/New_York' }]) {
    const page = await fixture(t, page => page.evaluate(({ scope, data }) => { window.seed(scope); window.clockOffset = 6000; window.hold('full'); window.hold('glance', { hold: false, data }); }, { scope: scopeA, data }));
    await page.waitForFunction(() => h.reads.some(row => row.glance));
    await page.waitForTimeout(60);
    assert.equal(await page.locator('[data-booking-glance]').count(), 0);
    assert.equal(await page.locator('[data-full]').count(), 1);
    assert.match(await page.locator('[data-booking-read-status]').textContent(), /Checking the latest schedule/);
  }
});

test('a fresh complete read or bootstrap opens immediately without a redundant glance', options, async t => {
  for (const bootstrap of [false, true]) {
    const page = await fixture(t, page => page.evaluate(async ({ scope, bootstrap }) => {
      window.fullRows = [{ id: 'saved-appointment' }];
      if (bootstrap) window.seed(scope);
      else await window.warm(scope);
    }, { scope: scopeA, bootstrap }));
    await page.locator('[data-full]').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-booking-read-status]')?.textContent.includes('Schedule checked'));
    assert.deepEqual(await page.evaluate(() => h.reads.map(row => row.glance)), bootstrap ? [] : [false]);
    assert.equal(await page.locator('[data-booking-glance]').count(), 0);
  }
});

test('same-day revalidation never removes populated rows or their draft while awaiting details', options, async t => {
  const page = await fixture(t, page => page.evaluate(async scope => {
    window.fullRows = [{ id: 'saved-appointment' }];
    await window.warm(scope);
    window.clockOffset = 6000; window.hold('full'); window.hold('glance');
  }, scopeA));
  await page.waitForFunction(() => h.pending.size === 2);
  const draft = page.getByRole('textbox', {name:'Retained draft'});
  await draft.fill('Unsaved appointment');
  await page.locator('[data-full]').evaluate(node => { window.originalAgenda = node; });
  await deliver(page, true);
  assert.equal(await page.locator('[data-booking-glance]').count(), 0);
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Checking the latest schedule/);
  await deliver(page, false);
  assert.equal(await page.locator('[data-full]').evaluate(node => node === window.originalAgenda), true);
  assert.equal(await draft.inputValue(), 'Unsaved appointment');
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
});

test('late glance after full success cannot replace either a populated or a verified empty schedule', options, async t => {
  for (const populated of [true, false]) {
    const page = await fixture(t, page => page.evaluate(populated => {
      window.fullRows = populated ? [{id:'booking-a'}] : [];
      window.hold('full'); window.hold('glance');
    }, populated));
    await page.waitForFunction(() => h.pending.size === 2);
    await deliver(page, false);
    await page.locator('[data-full]').evaluate(node => { window.originalAgenda = node; });
    await deliver(page, true);
    assert.equal(await page.locator('[data-booking-glance]').count(), 0);
    assert.equal(await page.locator('[data-full]').evaluate(node => node === window.originalAgenda), true);
    assert.equal(await page.evaluate(() => h.reads.length), 2);
    assert.match(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
  }
});

test('old-date replies are isolated after switching the selected day', options, async t => {
  for (const late of ['full', 'glance']) {
    // Leave one slot free in the shared two-read scheduler for the next day.
    const page = await fixture(t, page => page.evaluate(late => window.hold(late), late));
    await page.waitForFunction(() => h.pending.size === 1 && h.reads.length === 2);
    await page.evaluate(() => window.configure({query:'date=2026-12-09'}));
    const next = page.locator('[data-full="2026-12-09"]');
    await next.waitFor();
    await deliver(page, late === 'glance');
    assert.equal(await next.count(), 1);
    assert.equal(await page.locator('[data-booking-glance]').count(), 0);
  }
});

test('a saved offline glance is read-only and cannot claim the schedule was verified', options, async t => {
  const page = await fixture(t, page => page.evaluate(() => {
    window.hold('full'); window.hold('glance', {offline:true,hold:false});
  }));
  await page.locator('[data-booking-glance]').waitFor();
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Saved schedule/);
  assert.doesNotMatch(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
  assert.equal(await page.locator('[data-booking-glance] :is(button,a,input,summary)').count(), 0);
  await deliver(page, false);
  assert.equal(await page.locator('[data-booking-glance]').count(), 0);
  assert.equal(await page.locator('[data-full]').count(), 1);
});

test('retry after a failed cold glance keeps the original pending complete read', options, async t => {
  const page = await fixture(t, page => page.evaluate(() => {
    window.hold('full'); window.hold('glance', {status:503});
  }));
  await page.getByRole('button', {name:'Try again'}).click();
  await page.locator('[data-booking-glance]').waitFor();
  assert.equal(await page.evaluate(() => h.reads.filter(row => !row.glance).length), 1);
  await deliver(page, false);
  assert.equal(await page.locator('[data-full]').count(), 1);
});

test('undated Book accepts the new authoritative business date rather than pinning yesterday cache', options, async t => {
  const page = await fixture(t, page => page.evaluate(scope => {
    window.fullRows = [{id:'yesterday'}]; window.seed(scope, 0, ''); window.clockOffset = 6000; window.configure({ query: '' });
    window.hold('full'); window.hold('glance', { hold: false, data: { filters: { date: '2026-12-09' } } });
  }, scopeA));
  await page.locator('[data-preview-count="1"]').waitFor();
  assert.match(await page.locator('[data-booking-read-status]').textContent(), /Schedule checked/);
});

test('denied preview withdraws old content; an ignored-abort old-scope reply cannot leak on account change', options, async t => {
  const denied = await fixture(t, page => page.evaluate(scope => { window.seed(scope); window.clockOffset = 6000; window.hold('full'); window.hold('glance', { status: 403 }); }, scopeA));
  await denied.getByText('Your workspace access must be checked again.').waitFor();
  assert.equal(await denied.locator('[data-complete]').count(), 0);
  const page = await fixture(t, page => page.evaluate(() => { window.hold('full'); window.hold('glance', { ignoreAbort: true }); }));
  await page.waitForFunction(() => h.pending.size === 2);
  const old = await page.evaluate(() => [...h.pending.values()].find(p => p.row.glance).row.id);
  await page.evaluate(({ oldScope, scope }) => { window.reset(oldScope); window.configure({ scope }); }, { oldScope: scopeA, scope: scopeB });
  await page.locator('[data-full]').waitFor(); await page.evaluate(id => window.release(id), old);
  await page.waitForTimeout(80); assert.equal(await page.locator('[data-booking-glance]').count(), 0);
  assert.equal(await page.locator('[data-full]').count(), 1);
});
