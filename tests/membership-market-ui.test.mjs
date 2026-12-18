import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { browserServerBoundary } from './helpers/browser-server-boundary.mjs';

test('Market membership includes configuration, suppresses duplicate purchases and restores access choices at expiry', { timeout: 60_000 }, async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `import React from 'react';import{createRoot}from'react-dom/client';import{MarketClient}from'./app/market/market-client';
      import {WorkspaceLanguageProvider} from './components/workspace-language';
      import {BookingDepositProduct} from './app/market/booking-deposit-product';
      const options=new URLSearchParams(location.search),bank=options.get('bank')!=='off';
      const lifetime=Number(options.get('duration')??60000),ends=new Date(Date.now()+lifetime).toISOString();
      const catalog=[{plugin_id:'booksms',name:'BookSMS',publisher:'Reylumi',price_cents:990,published:true,fulfillment_ready:true,monthly_sms_limit:100},{plugin_id:'booking-policy',name:'Booking Rules',publisher:'Reylumi',price_cents:99,published:true,fulfillment_ready:true}];
      window.membershipUiCalls=[];window.membershipUiWrites=[];window.membershipUiRefreshes=0;
      const market=<MarketClient marketSalonId="10000000-0000-4000-8000-000000000001" marketSalonName="Fictional Test Salon" cardReady={options.get("cards")!=="off"} experienceScope="owner:fictional:membership" membershipManaged={true} membershipCoverage={{ends_at:ends,plugins:['booksms','booking-policy','booking-deposit','checkin-receipt','tax-company','print-check','vietnamese-language','service-relay','campaigns','payroll-data-download']}} booksms={{active:lifetime>0,paid:false,installed:true,paidUntil:null,membershipActive:lifetime>0,membershipBalance:lifetime>0?12:0,membershipUntil:ends,enabled:true,confirmation:true,reminders:true,accountSid:'ACfictional',messagingServiceSid:'',from:'+15550000000',tokenConfigured:true,monthlyLimit:0}} bookingPolicy={{active:lifetime>0,paid:false,subscribed:false,content:'Fictional booking rules',published:true}} bankBillingState={{available:true,salon_id:'10000000-0000-4000-8000-000000000001',settings:{version:1,enabled:bank,ready:bank,currency:'USD',order_expiry_hours:24,tax_bps:0,fee_bps:0,fixed_fee_cents:0,tax_label:'Tax'},catalog,hidden_plugin_ids:[],orders:[],reason:null,unavailable_reason:null}}/>;
      const product=<BookingDepositProduct installed={options.has('installed')} salonId="10000000-0000-4000-8000-000000000001"/>;
      createRoot(document.getElementById('root')).render(<WorkspaceLanguageProvider enabled={options.get("lang")==="vi"} expiresAt={null} portableEnabled={false}>
        {options.has('deposit') ? product : market}
      </WorkspaceLanguageProvider>);` },
    outfile: 'membership-market-ui.js', bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env': '{}' }, alias: { '@': process.cwd() },
    plugins: [browserServerBoundary(), { name: 'fixture-client-boundaries', setup(b) {
      b.onResolve({ filter: /scoped-market-client$/ }, () => ({ path: 'actions', namespace: 'membership-ui' }));
      b.onResolve({ filter: /^(next\/navigation|next\/link|.*contact-form)$/ }, args => ({ path: args.path, namespace: 'membership-ui' }));
      b.onLoad({ filter: /.*/, namespace: 'membership-ui' }, args => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
        args.path === 'actions' ? `const unexpected=name=>async()=>{window.membershipUiWrites.push(name);throw Error('Unexpected action '+name)};const actions=new Proxy({marketTrialAction:async(plugin,start=false)=>{window.membershipUiCalls.push({plugin,start});if(start){window.membershipUiWrites.push('start trial');throw Error('No mutation allowed')}return{state:{started:false,active:false,endsAt:null,paid:false}}}},{get:(target,name)=>name in target?target[name]:unexpected(name)});export const useScopedMarketActions=()=>actions;export const useMarketTargetSalon=()=>undefined;export const MarketTargetProvider=({children})=>children;`
          : args.path === 'next/navigation' ? `const router={refresh(){window.membershipUiRefreshes++},push(){},replace(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);`
            : args.path === 'next/link' ? `import React from 'react';export default function Link({href,children,prefetch,...props}){return <a href={href} {...props}>{children}</a>}`
              : 'export function ContactSupportForm(){return null}' }));
    } }],
  });
  const javascript = result.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = result.outputFiles.find(file => file.path.endsWith('.css')).text;
  const publicRoot = resolve('public');
  const server = createServer((req, res) => {
    const requestPath = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = resolve(publicRoot, '.' + requestPath);
    if (file.startsWith(publicRoot + sep) && existsSync(file) && statSync(file).isFile()) {
      res.setHeader('Content-Type', file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.png') ? 'image/png' : 'image/webp'); res.end(readFileSync(file)); return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial;--brand-orange:#d86232;--text-primary:#222;--text-secondary:#666;--border-subtle:#eee}button,input,textarea{font:inherit}${css}</style></head><body><div id="root"></div><script>${javascript}</script></body></html>`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch(process.env.TEST_BROWSER_PATH ? { executablePath: process.env.TEST_BROWSER_PATH, headless: true } : { channel: 'msedge', headless: true });
  const output = resolve(process.env.MARKET_UI_EVIDENCE ?? 'artifacts/membership-market-ui'); mkdirSync(output, { recursive: true });
  try {
    // The versioned catalog may coexist with disabled bank invoices and enabled cards,
    // or the inverse. Neither invoice flag controls availability of a card subscription.
    for (const [lang, cards, bank] of [['en', 'on', 'off'], ['vi', 'on', 'off'], ['en', 'off', 'on'], ['vi', 'off', 'on']]) {
      const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
      const vi = lang === 'vi', available = cards === 'on';
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/market?duration=0&cards=${cards}&bank=${bank}&lang=${lang}`);
        const notice = available
          ? vi ? 'Các gói plugin thanh toán bằng thẻ tự động gia hạn' : 'Plugin subscriptions paid by card renew monthly until canceled.'
          : vi ? 'Hiện chưa thể đăng ký gói mới bằng thẻ.' : 'New card subscriptions are currently unavailable.';
        await page.getByText(notice).waitFor();
        assert.doesNotMatch(await page.locator('body').innerText(), /bank transfer|bank checkout|no automatic debit|chuyển khoản/i);
        await page.getByRole('button', { name: 'Booking Rules', exact: true }).click();
        const quote = page.getByRole('region', { name: vi ? 'Thanh toán thẻ' : 'Card payment', exact: true });
        await quote.waitFor();
        assert.match(await quote.innerText(), vi ? /\$0\.99 \/ tháng · Tự gia hạn hàng tháng cho đến khi hủy/ : /\$0\.99 \/ month · renews monthly until canceled/);
        assert.equal(await quote.getByRole('button').isEnabled(), available);
        assert.deepEqual(await page.evaluate(() => window.membershipUiWrites), []);
        await page.goto(`http://127.0.0.1:${server.address().port}/market/booking-deposit?deposit&lang=${lang}${available ? '' : '&installed'}`);
        await page.waitForFunction(language => document.documentElement.lang === language, lang);
        const footer = page.locator('main footer');
        await footer.waitFor();
        assert.equal((await footer.innerText()).includes(vi ? 'Gói trả phí của plugin này tự động gia hạn' : 'Paid subscriptions to this plugin renew monthly'), available);
        assert.deepEqual(await page.evaluate(() => window.membershipUiWrites), []);
      } finally { await page.close(); }
    }
    for (const [name, width, height] of [['phone', 390, 844], ['desktop', 1440, 1000]]) {
      const page = await browser.newPage({ viewport: { width, height } }), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install({ time: new Date('2026-11-24T18:00:00Z') });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}/market`);
        await page.getByRole('button', { name: 'BookSMS', exact: true }).click();
        const dialog = page.getByRole('dialog'); await dialog.waitFor();
        assert.ok(await page.getByText('Activated', {exact:true}).count() >= 10, 'all ten included Market features are activated');
        assert.equal(await dialog.getByRole('button', {name:/Subscribe|Buy with card|Add to Reylumi/}).count(),0);
        await dialog.getByRole('status').filter({ hasText: 'Included with your salon membership' }).waitFor();
        assert.match(await dialog.innerText(), /No separate purchase is required/);
        assert.doesNotMatch(await page.locator('body').innerText(), /bank transfer|bank checkout|no automatic debit/i);
        assert.equal(await dialog.getByRole('region', { name: 'Free trial' }).count(), 0);
        assert.equal(await dialog.getByRole('region', { name: 'Card payment' }).count(), 0);
        assert.equal(await dialog.getByRole('button', { name: /Buy with card|Start 5-day free trial/ }).count(), 0);
        assert.equal(await dialog.getByLabel('Account SID', { exact: true }).isEnabled(), true);
        assert.equal(await dialog.getByRole('button', { name: 'Save BookSMS settings' }).isEnabled(), true);
        assert.match(await dialog.innerText(), /Membership allowance: 12 SMS segments remaining/);
        assert.match(await dialog.innerText(), /Membership access ends .*\(Chicago\)/);
        assert.doesNotMatch(await dialog.innerText(), /Pending plan configuration; sending remains disabled/);
        assert.deepEqual(await page.evaluate(() => window.membershipUiCalls), []);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await dialog.getByRole('status').filter({ hasText: 'Included with your salon membership' }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: resolve(output, `${name}-included-booksms.png`) });

        await dialog.getByRole('button', { name: 'Close details' }).click();
        await page.getByRole('button', { name: 'Booking Rules', exact: true }).click();
        await dialog.getByRole('status').filter({ hasText: 'Included with your salon membership' }).waitFor();
        assert.equal(await dialog.getByLabel('Booking rules', { exact: true }).isEnabled(), true);
        assert.equal(await dialog.getByRole('button', { name: 'Save rules', exact: true }).isEnabled(), true);
        assert.equal(await dialog.getByRole('region', { name: 'Free trial' }).count(), 0);
        assert.equal(await dialog.getByRole('region', { name: 'Card payment' }).count(), 0);

        await page.clock.fastForward(61_000);
        await dialog.getByRole('button', { name: 'Start 5-day free trial', exact: true }).waitFor();
        await dialog.getByRole('region', { name: 'Card payment' }).waitFor();
        assert.equal(await dialog.getByRole('status').filter({ hasText: 'Included with your salon membership' }).count(), 0);
        assert.equal(await dialog.getByRole('button', { name: 'Start 5-day free trial', exact: true }).isEnabled(), true);
        assert.equal(await dialog.getByRole('button', { name: 'Buy with card', exact: true }).isEnabled(), true);
        assert.deepEqual(await page.evaluate(() => window.membershipUiCalls), [{ plugin: 'booking-policy', start: false }]);
        assert.deepEqual(await page.evaluate(() => window.membershipUiWrites), []);
        assert.equal(await page.evaluate(() => window.membershipUiRefreshes), 1,'expiry requests fresh authoritative plugin state');
        await page.screenshot({ path: resolve(output, `${name}-membership-expired.png`) });
        assert.deepEqual(errors, []);
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${name}-failure.png`) }); console.error(await page.locator('body').innerText()); throw error;
      } finally { await page.close(); }
    }
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(done => server.close(done)); }
});
