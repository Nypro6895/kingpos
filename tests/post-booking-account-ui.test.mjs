import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';

test('password-only post-booking account flow stays optional and survives errors and retained navigation', { timeout: 120000 }, async () => {
  const token = 'a'.repeat(64), id = '00000000-0000-4000-8000-000000000123';
  const contents = `import React,{Activity,useState}from'react';import{createRoot}from'react-dom/client';import{PostBookingAccount}from'./components/booking-ui/post-booking-account';import{GuestManageClient}from'./app/booking/manage/[token]/guest-manage-client';
  window.calls={signup:[],navigation:[],claim:[],refresh:0};const scenario=new URLSearchParams(location.search).get('scenario');
  window.fetch=async(url,options)=>{if(url!=='/api/auth/signup')throw Error('Unexpected network '+url);window.calls.signup.push({keys:[...options.body.keys()]});await new Promise(r=>setTimeout(r,80));
    if(scenario==='lost')throw Error('Fixture response lost');
    if(scenario==='pending'&&window.calls.signup.length===1)return new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(Error('Fixture aborted')));window.finishSignup=()=>resolve(Response.json({redirectTo:'/beauty?booking=${id}&saved=1'}));});
    if(scenario==='duplicate')return Response.json({error:'An account already uses these details. Sign in to save this appointment.',accountExists:true},{status:409});
    if(scenario==='challenge'&&window.calls.signup.length===1)return Response.json({error:'Verify first',challengeRequired:true,code:'security_check_required'},{status:403});
    return Response.json({redirectTo:'/beauty?booking=${id}&saved=1'});};
  const line={serviceId:'service',serviceName:'Manicure',staffId:'staff',staffName:'David',unitPrice:40,durationMinutes:45,lineType:'service',startAt:'2099-10-03T14:00:00Z',endAt:'2099-10-03T14:45:00Z'};
  const data={ok:true,slots:[],booking:{booking:{id:'${id}',salonId:'salon',status:'confirmed',startAt:line.startAt,endAt:line.endAt,timezone:'America/Chicago',canChange:true},salon:{name:'King Nails',addressLine1:'8333 W Appleton Ave',city:'Milwaukee',state:'Wisconsin',phone:'4145551234'},customer:{name:'Fixture Customer',email:'fixture@example.invalid',phone:'4145551234'},lines:[line]}};
  function Fixture(){const[visible,setVisible]=useState(true);window.setFixtureVisible=setVisible;return scenario?.startsWith('guest')?<GuestManageClient token='${token}' claimIntent={scenario==='guest-auto'} currentUser={{id:'account-a',displayName:'Fixture'}} data={data}/>:<main><h1>Your appointment is confirmed</h1><div className='receipt'>King Nails<br/>October 3 · 9:00 AM<br/>Manicure</div><a className='manage' href='/booking/manage/${token}'>Manage booking</a><Activity mode={visible?'visible':'hidden'}><PostBookingAccount token='${token}'/></Activity></main>};createRoot(document.getElementById('root')).render(<Fixture/>);`;
  const stubs = {
    'next/navigation': 'export const usePathname=()=>location.pathname;export const useRouter=()=>({replace:href=>window.calls.navigation.push(href),refresh:()=>window.calls.refresh++});',
    '@/components/security-challenge': 'import React from"react";export function SecurityChallenge({onVerified,submitLabel,disabled}){return React.createElement("button",{type:"button",disabled,onClick:onVerified},submitLabel);}',
    '@/components/salon-member-badge': 'import React from"react";export const SalonName=({name})=>React.createElement("span",null,name);',
    '@/components/booking-ui/booking-address': 'import React from"react";export const BookingAddress=({address})=>React.createElement("p",null,address);',
    '@/app/book/actions': `export const claimGuestBookingAction=async input=>{window.calls.claim.push(input);return {ok:true,bookingId:'${id}',message:'Saved'};};export const loadGuestManageSlotsAction=async()=>[];export const cancelGuestBookingAction=async()=>({ok:true});export const rescheduleGuestBookingAction=async()=>({ok:true});`,
  };
  const built = await build({ stdin: { contents, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, plugins:[isolatedNextLink(),{ name: 'isolated', setup(b) {
    b.onResolve({ filter: /^@\/|^next\// }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], resolveDir: process.cwd() }));
  } }] });
  const js = built.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = built.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js); }
    else if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#fbf9f7;color:#353432;font-family:Arial,sans-serif}*{box-sizing:border-box}main{width:100%;max-width:520px;margin:0 auto;padding:24px 20px;background:#fff}h1{font-size:23px;line-height:1.3;margin:0 0 20px}.receipt{padding:16px;background:#f6f2ef;border-radius:12px;line-height:1.8}.manage{display:inline-flex;align-items:center;min-height:44px;color:#287f83;margin-top:12px}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
  const artifacts = 'artifacts/post-booking-account'; await mkdir(artifacts, { recursive: true });
  const results = [];
  const url = scenario => `http://127.0.0.1:${server.address().port}/?scenario=${scenario}`;
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 980 } });
      await page.goto(url('success')); await page.getByRole('button', { name: 'Create account', exact: true }).waitFor();
      const input = page.getByLabel('Password', { exact: true });
      assert.equal(await page.locator('[data-testid=post-booking-account] input').count(), 1);
      assert.equal(await input.evaluate(el => getComputedStyle(el).fontSize), '16px');
      assert.ok(await page.getByRole('button', { name: 'Create account', exact: true }).evaluate(el => el.getBoundingClientRect().height) >= 44);
      await input.fill('FixturePassword1!'); await page.getByRole('button', { name: 'Show password' }).click(); assert.equal(await input.getAttribute('type'), 'text'); await page.getByRole('button', { name: 'Hide password' }).click(); assert.equal(await input.getAttribute('type'), 'password');
      await page.screenshot({ path: `${artifacts}/inline-${width}.png`, fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole('button', { name: 'Create account', exact: true }).dblclick();
      await page.waitForFunction(() => window.calls.navigation.length === 1);
      assert.equal(await page.evaluate(() => window.calls.signup.length), 1);
      assert.deepEqual(await page.evaluate(() => window.calls.signup[0].keys.sort()), ['booking_token', 'password']);
      assert.equal(await page.evaluate(() => Object.keys(sessionStorage).length + Object.keys(localStorage).length), 0);
      assert.equal(await page.evaluate(() => window.calls.navigation[0]), `/beauty?booking=${id}&saved=1`);
      results.push({ width, passwordOnly: true, noOverflow: true, oneSignup: true, screenshot: `inline-${width}.png` }); await page.close();
    }
    {
      const page = await browser.newPage(); await page.goto(url('success')); await page.getByRole('button', { name: 'Skip', exact: true }).click(); assert.equal(await page.getByTestId('post-booking-account').count(), 0); assert.equal(await page.getByRole('link', { name: 'Manage booking' }).count(), 1); assert.equal(await page.evaluate(() => window.calls.signup.length), 0); await page.close();
    }
    for (const scenario of ['duplicate', 'challenge', 'lost']) {
      const page = await browser.newPage(); await page.goto(url(scenario)); await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!'); await page.getByRole('button', { name: 'Create account', exact: true }).click();
      if (scenario === 'duplicate') { await page.getByRole('link', { name: 'Sign in to save appointment', exact: true }).waitFor(); assert.equal(await page.evaluate(() => window.calls.signup.length), 1); assert.equal(await page.getByRole('button', {name:'Create account',exact:true}).count(),0); assert.ok((await page.getByRole('link', { name: 'Sign in to save appointment', exact:true }).getAttribute('href')).includes(encodeURIComponent(`/booking/manage/${token}?claim=1`))); }
      if (scenario === 'challenge') { await page.getByRole('button', { name: 'Verify and create account' }).click(); await page.waitForFunction(() => window.calls.navigation.length === 1); assert.equal(await page.evaluate(() => window.calls.signup.length), 2); }
      if (scenario === 'lost') { await page.getByRole('link', { name: 'Sign in to finish', exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Create account', exact: true }).count(), 0); assert.equal(await page.evaluate(() => window.calls.signup.length), 1); }
      assert.equal(await page.getByRole('link', { name: 'Manage booking' }).count(), 1); await page.close();
    }
    {
      const context = await browser.newContext(); const page = await context.newPage(); await page.goto(url('success')); await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!'); await context.setOffline(true); await page.getByRole('button', { name: 'Create account', exact: true }).click(); await page.getByRole('alert').waitFor(); assert.equal(await page.evaluate(() => window.calls.signup.length), 0); await context.setOffline(false); await page.getByRole('button', { name: 'Create account', exact: true }).click(); await page.waitForFunction(() => window.calls.navigation.length === 1); await context.close();
    }
    {
      const page = await browser.newPage(); await page.goto(url('pending')); await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!'); await page.getByRole('button', { name: 'Create account', exact: true }).click(); await page.waitForFunction(() => typeof window.finishSignup === 'function'); await page.evaluate(() => window.setFixtureVisible(false)); await page.waitForTimeout(80); await page.evaluate(() => window.setFixtureVisible(true)); await page.getByRole('button', { name: 'Create account', exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Create account', exact: true }).isEnabled(), true); assert.equal(await page.getByRole('alert').count(), 0); await page.getByLabel('Password', { exact: true }).fill('FixturePassword1!'); await page.getByRole('button', { name: 'Create account', exact: true }).click(); await page.waitForFunction(() => window.calls.navigation.length === 1); await page.close();
    }
    for (const scenario of ['guest-auto', 'guest-manual']) {
      const page = await browser.newPage(); await page.goto(url(scenario));
      if (scenario === 'guest-manual') { await page.getByRole('button', { name: 'Save to account', exact: true }).waitFor(); await page.waitForTimeout(100); assert.equal(await page.evaluate(() => window.calls.claim.length), 0); await page.getByRole('button', { name: 'Save to account', exact: true }).click(); }
      await page.waitForFunction(() => window.calls.navigation.length === 1); assert.equal(await page.evaluate(() => window.calls.claim.length), 1); assert.equal(await page.evaluate(() => window.calls.claim[0].expectedAccountId), 'account-a'); assert.equal(await page.evaluate(() => window.calls.navigation[0]), `/beauty?booking=${id}&saved=1`); await page.close();
    }
    await writeFile(`${artifacts}/results.json`, JSON.stringify({ result: 'passed', responsive: results, flows: ['skip', 'duplicate-account', 'challenge', 'lost-response-signin', 'offline-retry', 'Activity-hide-restore', 'explicit-auto-claim', 'manual-claim-no-auto'], limitations: ['Mocked signup and claim actions only; no Auth provider, database, email, SMS or real appointment requests.', 'Screenshots render the real inline component with a fixture success receipt, not a live deployed booking flow.', 'Chromium viewport checks are not Safari/native or physical-device acceptance.'] }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
