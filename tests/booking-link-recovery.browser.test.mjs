import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile } from 'node:fs/promises';

test('real recovery and owner resend controls handle errors/retries and all viewport sizes', { timeout: 180000 }, async () => {
  const contents = `import React from'react';import{createRoot}from'react-dom/client';import Page from'./app/(app)/booking/recover/page';import{ResendBookingLink}from'./components/booking-ui/resend-booking-link';
    window.calls=[];window.scenario='success';window.fetch=async(url,options)=>{window.calls.push(JSON.parse(options.body));if(window.scenario==='lost')throw Error('Fixture lost response');if(window.scenario==='pending')return new Promise(resolve=>window.finish=()=>resolve(Response.json({ok:true,message:'Request received.'})));return Response.json(window.scenario==='error'?{ok:false,message:'Please retry.',challengeRequired:true}:{ok:true,message:'If these details match an upcoming appointment, a link will arrive shortly.'},{status:window.scenario==='error'?403:200});};
    if(new URLSearchParams(location.search).get('mode')==='native'){window.bridge=[];window.rejectBridge=true;window.__reylumiAppLocalContext={version:1,nonce:'fixture',scopeEpoch:0,generation:'fixture'};window.__reylumiAppLocalTransport={request:async request=>{window.bridge.push(request);if(window.rejectBridge)throw Error('Fixture handoff failed');}};}
    createRoot(document.getElementById('root')).render(new URLSearchParams(location.search).get('mode')==='owner'?<main className='owner'><h1>Appointment details</h1><ResendBookingLink bookingId='00000000-0000-4000-8000-000000000123' email='averylongsavedcustomeraddress@example.invalid' phone='+14695551234'/></main>:<Page/>);`;
  const stubs = {
    '@/components/experience-page': 'export const withExperiencePage=page=>page;',
    '@/components/workspace-language': 'import React from"react";export const WorkspaceText=({text})=>React.createElement(React.Fragment,null,text);',
    '@/app/bookings/actions': `export const requestBookingLinkAction=async input=>{window.calls.push(input);if(window.scenario==='lost')throw Error('Fixture lost reply');return {ok:window.scenario!=='error',message:window.scenario==='error'?'Please retry.':'Link requested. Check delivery before sending again.'}};`,
  };
  const built = await build({ stdin: { contents, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'fixture-boundaries', setup(b) {
    b.onResolve({ filter: /^@\// }, args => args.path in stubs ? { path: args.path, namespace: 'stub' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], resolveDir: process.cwd() }));
  } }] });
  const js = built.outputFiles.find(f => f.path.endsWith('.js')).text, css = built.outputFiles.find(f => f.path.endsWith('.css')).text;
  const server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js); }
    else if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#fbf9f7;color:#353432;font-family:Arial,sans-serif}input,select,button{font-family:inherit}.owner{box-sizing:border-box;width:100%;max-width:520px;margin:auto;padding:20px}h1{font-size:24px}p{overflow-wrap:anywhere}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
  const output = 'artifacts/booking-link-recovery-ui'; await mkdir(output, { recursive: true }); const results = [];
  const matrix = [[320,900],[360,900],[375,812],[390,844],[414,896],[430,932],[900,320],[900,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,900],[1366,900],[1440,900],[1920,1080]];
  const url = mode => `http://127.0.0.1:${server.address().port}/?mode=${mode}`;
  try {
    for (const mode of ['public', 'owner']) for (const [width, height] of matrix) {
      const page = await browser.newPage({ viewport: { width, height } }), errors = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(url(mode));
      if (mode === 'owner') await page.getByText('Send booking link', { exact: true }).click();
      await page.getByRole('button', { name: mode === 'owner' ? 'Send link' : 'Send booking link', exact: true }).waitFor();
      if (mode === 'public') { await page.getByLabel('Email used to book').fill('averylongsavedcustomeraddress@example.invalid'); await page.getByLabel('Email used to book').focus(); }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, mode + ':' + width);
      for (const control of await page.locator('button,input,select,summary').all()) assert.ok(await control.evaluate(e => e.getBoundingClientRect().height) >= 44);
      await page.getByRole('button', { name: mode === 'owner' ? 'Send link' : 'Send booking link', exact: true }).click();
      await page.getByRole('status').waitFor(); assert.equal((await page.evaluate(() => window.calls)).length, 1);
      await page.screenshot({ path: `${output}/${mode}-${width}x${height}.png`, fullPage: true });
      assert.deepEqual(errors, []); results.push({ mode, width, height, noOverflow: true, minimumControlHeight: 44, consoleErrors: 0 }); await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } }); await page.goto(url('public'));
    await page.getByLabel('Email used to book').fill('saved@example.invalid'); await page.evaluate(() => window.scenario = 'lost');
    await page.getByRole('button', { name: 'Send booking link', exact: true }).click(); await page.getByRole('alert').waitFor();
    const firstId = await page.evaluate(() => window.calls[0].requestId);
    await page.evaluate(() => window.scenario = 'error'); await page.getByRole('button', { name: 'Send booking link', exact: true }).click(); await page.getByRole('link', { name: 'Continue security check' }).waitFor();
    assert.equal(await page.evaluate(() => window.calls[1].requestId), firstId);
    await page.getByLabel('Send by').selectOption('sms'); await page.getByLabel('Phone number used to book').fill('(469) 555-1234');
    await page.evaluate(() => window.scenario = 'pending'); await page.getByRole('button', { name: 'Send booking link', exact: true }).click();
    await page.getByRole('button', { name: 'Requesting...', exact: true }).waitFor(); assert.equal(await page.getByLabel('Phone number used to book').isDisabled(), true);
    await page.evaluate(() => window.finish()); await page.getByRole('status').waitFor();
    assert.notEqual(await page.evaluate(() => window.calls.at(-1).requestId), firstId); assert.equal(await page.getByLabel('Phone number used to book').isEnabled(), true); await page.close();
    const native = await browser.newPage(); const nativeErrors=[];native.on('pageerror', e=>nativeErrors.push(e.message)); await native.goto(url('native'));
    await native.getByLabel('Email used to book').fill('saved@example.invalid'); await native.getByRole('button',{name:'Send booking link',exact:true}).click();await native.getByRole('alert').waitFor();
    assert.equal(await native.evaluate(()=>window.calls.length),0);assert.equal(await native.evaluate(()=>window.bridge[0].kind),'online');
    await native.evaluate(()=>window.rejectBridge=false);await native.getByRole('button',{name:'Send booking link',exact:true}).click();await native.waitForFunction(()=>window.bridge.length===2);assert.deepEqual(nativeErrors,[]);await native.close();
    const online = JSON.parse(await readFile('lib/app-local-online-routes.json', 'utf8')); assert.ok(online.groups.some(g => g.routes.includes('/booking/recover')));
    await writeFile(`${output}/results.json`, JSON.stringify({ passed: true, results, states: ['success', 'lost-response-stable-id', 'challenge', 'channel-switch', 'pending-disabled', 'retry'], limits: ['Real React controls and styles; synthetic API/action boundary only, no delivery providers.', 'Chromium viewport/small-window checks; no actual OS keyboard or physical iOS acceptance.'] }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
