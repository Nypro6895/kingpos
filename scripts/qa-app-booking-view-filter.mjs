// Actual Next source + disposable Supabase/Auth. No production credentials or writes.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { startIsolatedSupabase } from '../tests/helpers/isolated-supabase-fixture.mjs';

const root = process.cwd();
const output = path.join(root, 'artifacts/app-booking-view-filter-20261215');
const serve = process.argv.includes('--serve');
fs.mkdirSync(output, { recursive: true });
const envFiles = fs.readdirSync(root).filter(name => /^\.env(?:\.|$)/.test(name) && name !== '.env.example');
assert.deepEqual(envFiles, [], 'QA requires a source checkout without local environment files; never load production credentials.');
process.env.BOOKING_TEST_OUTPUT_DIR = path.join(output, 'isolated-fixture');
const receipt = { startedAt: new Date().toISOString(), source: root, scope: 'Actual Next development server and real disposable Supabase/Auth; synthetic owner; no production providers.', checks: [], routes: [], engines: [], exclusions: ['production data/provider delivery', 'physical Safari/iOS', 'installed Windows binary', 'actual virtual keyboard and device safe areas'] };
const record = (name, data = {}) => receipt.checks.push({ name, ...data });
const save = () => fs.writeFileSync(path.join(output, 'browser-qa.json'), JSON.stringify(receipt, null, 2));
let fixture, backend, server, base, backendUrl, closing = false;
const docker = process.env.TEST_DOCKER_PATH || 'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const dockerContext = process.env.TEST_DOCKER_CONTEXT || 'desktop-linux';
const logFile = path.join(output, 'next-development.log');
const log = fs.createWriteStream(logFile, { flags: 'w' });

async function close() {
  if (closing) return;
  closing = true;
  if (server && server.exitCode === null) {
    server.kill();
    await Promise.race([new Promise(resolve => server.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  if (backend) { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)); }
  if (fixture) fixture.close();
  log.end();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void close().finally(() => process.exit()); });
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
async function freePort() { const probe = http.createServer(); await listen(probe); const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port; }

function transport(request, response) {
  void (async () => {
    const url = new URL(request.url, backendUrl);
    if (request.method === 'OPTIONS') { response.writeHead(204, { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' }); response.end(); return; }
    if (url.pathname === '/qa-owner-login') {
      response.writeHead(302, { 'Set-Cookie': ownerCookies.map(cookie => `${cookie.name}=${cookie.value}; Path=/; SameSite=Lax${cookie.httpOnly ? '; HttpOnly' : ''}`), Location: base + '/bookings' }); response.end(); return;
    }
    const auth = url.pathname.startsWith('/auth/v1/'), rest = url.pathname.startsWith('/rest/v1/');
    if (!auth && !rest) { response.writeHead(404); response.end('{}'); return; }
    const port = auth ? 9999 : 3000, suffix = request.url.slice((auth ? '/auth/v1' : '/rest/v1').length);
    const parts = []; for await (const part of request) parts.push(part); const raw = Buffer.concat(parts).toString();
    const bearer = String(request.headers.authorization ?? '').replace(/^Bearer /i, '');
    const quote = value => JSON.stringify(String(value));
    const config = [`url = ${quote(`http://127.0.0.1:${port}${suffix}`)}`, `request = ${quote(request.method)}`, 'silent', 'show-error', 'include', 'max-time = 25', 'header = "Content-Type: application/json"',
      ...['prefer', 'accept', 'range', 'range-unit'].filter(key => request.headers[key]).map(key => `header = ${quote(`${key}: ${request.headers[key]}`)}`),
      bearer && bearer !== 'isolated-owner-anon' ? `header = ${quote('Authorization: Bearer ' + bearer)}` : '', raw ? `data = ${quote(raw)}` : ''].filter(Boolean).join('\n');
    const child = spawn(docker, ['--context', dockerContext, 'exec', '-i', fixture.evidence.containers.db, 'curl', '--config', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let result = ''; child.stdout.on('data', bytes => result += bytes); child.stderr.resume(); child.stdin.end(config);
    child.on('error', () => { if (!response.headersSent) { response.writeHead(503); response.end('{}'); } });
    child.on('close', code => {
      if (response.headersSent) return;
      if (code) { response.writeHead(503); response.end('{"message":"Isolated fixture transport unavailable"}'); return; }
      // curl can prepend HTTP 100 Continue before the final response.
      result = result.replace(/^HTTP\/\S+ 100[^\r\n]*\r?\n\r?\n/, '');
      const separator = result.includes('\r\n\r\n') ? '\r\n\r\n' : '\n\n', at = result.indexOf(separator);
      const head = result.slice(0, at), body = result.slice(at + separator.length), headers = { 'Access-Control-Allow-Origin': base };
      for (const line of head.split(/\r?\n/).slice(1)) { const index = line.indexOf(':'); const key = line.slice(0, index).toLowerCase(); if (index > 0 && ['content-type', 'content-range', 'range-unit', 'preference-applied'].includes(key)) headers[key] = line.slice(index + 1).trim(); }
      response.writeHead(Number(head.match(/^HTTP\/\S+ (\d+)/)?.[1] ?? 502), headers); response.end(body);
    });
  })().catch(() => { if (!response.headersSent) response.writeHead(500); response.end('{"message":"Isolated fixture request failed"}'); });
}
let ownerCookies = [];

const sizes = [
  ...[320,360,375,390,414,430].flatMap(width => [{ width, height: 844, label: `mobile-${width}-portrait` }, { width: 844, height: width, label: `mobile-${width}-landscape` }]),
  ...[768,820,1024].flatMap(width => [{ width, height: width === 1024 ? 1366 : 1180, label: `tablet-${width}-portrait` }, { width: width === 1024 ? 1366 : 1180, height: width, label: `tablet-${width}-landscape` }]),
  ...[1280,1366,1440,1920].map(width => ({ width, height: 960, label: `desktop-${width}` })),
  { width: 900, height: 650, label: 'windows-minimum-900x650' },
  { width: 900, height: 600, label: 'windows-small-900x600' },
];

try {
  console.log('Starting disposable offline-network Supabase fixture; no production environment loaded.');
  const images = JSON.parse(process.env.TEST_SUPABASE_IMAGES || '{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  receipt.cachedFixtureImages = images;
  fixture = await startIsolatedSupabase('app-booking-view-filter', images, { allowConcurrentFixtureCleanup: true });
  fixture.sql('update public.abuse_system_settings set enforce_signup_tickets=false where id;');
  const owner = fixture.person('app-booking-view-filter'), account = randomUUID(), salon = randomUUID();
  fixture.sql(`begin; insert into accounts(id,name,status) values('${account}','Owner web entry QA','active');
    insert into locations(id,account_id,name,status) values('${salon}','${account}','Isolated Owner QA Salon','active');
    insert into salon_settings(salon_id,business_name,public_discovery_enabled) values('${salon}','Isolated Owner QA Salon',true);
    insert into roles(account_id,name,code,is_system) values('${account}','Owner','OWNER',true);
    insert into salon_memberships(account_id,salon_id,user_id,role_id,status) select '${account}','${salon}','${owner.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='OWNER' limit 1;
    insert into account_memberships(account_id,user_id,role_id,status) select '${account}','${owner.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='OWNER' limit 1; commit;`);
  ownerCookies = [{ name: 'sb-access-token', value: owner.token, httpOnly: true }, { name: 'kingpos-current-account-id', value: account }, { name: 'kingpos-current-manage-salon-id', value: salon }, { name: 'kingpos-selected-workspace', value: `manage:${salon}` }];
  backend = http.createServer(transport); await listen(backend); backendUrl = `http://127.0.0.1:${backend.address().port}`;
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|Path|SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS)$/i.test(key)));
  Object.assign(env, { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', KINGPOS_DISABLE_BACKGROUND_DISPATCH: '1', REYLUMI_DISABLE_BACKGROUND_DISPATCH: '1', NEXT_PUBLIC_SUPABASE_URL: backendUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'isolated-owner-anon', SUPABASE_SERVICE_ROLE_KEY: fixture.serviceToken, ANTISPAM_SIGNING_KEY: randomBytes(32).toString('hex'), KINGPOS_BUILD_OUTPUT: '.next-app-booking-view-filter-qa', NEXT_PUBLIC_APP_URL: base, NEXT_PUBLIC_SITE_URL: base });
  server = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--webpack', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', bytes => log.write(fixture.redact(bytes.toString())));
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) { try { const response = await fetch(base + '/robots.txt', { signal: AbortSignal.timeout(3000) }); if (response.ok) { ready = true; break; } } catch {} if (server.exitCode !== null) break; await new Promise(resolve => setTimeout(resolve, 1000)); }
  assert.ok(ready, 'Exact source dev server starts');
  receipt.server = { base, ownerLoginUrl: backendUrl + '/qa-owner-login', pid: server.pid, source: root, isolatedSupabase: backendUrl, productionCredentialsLoaded: false, dispatchDisabled: true };
  fs.writeFileSync(path.join(output, 'preview-server.json'), JSON.stringify(receipt.server, null, 2));
  console.log(`Verified source server ready: ${base}; owner fixture login: ${backendUrl}/qa-owner-login`);

  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
    await context.addCookies(ownerCookies.map(cookie=>({...cookie,url:base,sameSite:'Lax'})));
    const blocked=[];
    await context.route('**/*',route=>{const url=new URL(route.request().url());if(['127.0.0.1','localhost'].includes(url.hostname))return route.continue();blocked.push(url.origin);return route.abort('blockedbyclient');});
    const page=await context.newPage(),errors=[],consoleErrors=[];
    page.setDefaultTimeout(45000);page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
    await page.goto(base+'/bookings',{waitUntil:'domcontentloaded',timeout:180000});
    await page.locator('[data-testid="booking-owner-root"]').waitFor({timeout:120000});
    const view=page.getByRole('button',{name:'Schedule view',exact:true});
    await view.waitFor();
    assert.equal(await page.locator('[data-testid="booking-owner-board"]').getByRole('button',{name:'List',exact:true}).count(),0,'No dedicated view row remains in the board');
    assert.equal(await page.locator('.owner-schedule-date-label').getByRole('button',{name:'Schedule view',exact:true}).count(),1,'Filter icon shares the date label');

    async function headerMatrix(label){const rows=[];for(const size of sizes){await page.setViewportSize({width:size.width,height:size.height});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const row=await page.evaluate(()=>{const header=document.querySelector('.owner-schedule-date'),label=header.querySelector('.owner-schedule-date-label'),heading=header.querySelector('h1'),trigger=header.querySelector('button[aria-label="Schedule view"]'),actions=Array.from(header.children).find(element=>element!==label);const rect=element=>{const r=element.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,center:(r.top+r.bottom)/2};};return{title:heading.textContent,overflow:document.documentElement.scrollWidth>innerWidth+1,label:rect(label),heading:rect(heading),trigger:rect(trigger),actions:rect(actions)};});receipt.lastHeaderMeasurement={scenario:label,size:size.label,...row};save();assert.equal(row.overflow,false,label+' body fits '+size.label);assert.ok(Math.abs(row.label.center-row.actions.center)<3,label+' date and actions share one row '+size.label);assert.ok(row.heading.right<=row.trigger.left+1&&row.trigger.right<=row.actions.left+1,label+' date/icon/actions do not overlap '+size.label);assert.ok(row.label.left>=0&&row.actions.right<=size.width+1,label+' header stays in viewport '+size.label);rows.push({scenario:label,size:size.label,...row});}record('Actual '+label+' date, view icon and booked/New actions align across 24 sizes',{rows});save();}
    await headerMatrix('today');

    const metrics=[];
    for(const size of sizes){
      await page.setViewportSize({width:size.width,height:size.height});
      await view.click();
      const group=page.getByRole('group',{name:'Schedule view',exact:true});await group.waitFor();await page.waitForFunction(()=>document.querySelector('button[aria-label="Schedule view"]')?.getAttribute('aria-expanded')==='true');await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const measured=await page.evaluate(()=>{
        const root=document.querySelector('[data-booking-surface="owner"]');
        const trigger=root.querySelector('button[aria-label="Schedule view"]'),heading=root.querySelector('.owner-schedule-date h1');
        const panel=document.getElementById(trigger.getAttribute('aria-controls'));
        const t=trigger.getBoundingClientRect(),h=heading.getBoundingClientRect(),p=panel.getBoundingClientRect();
        const choices=Array.from(panel.querySelectorAll('button')).filter(button=>['List','Day by professional'].includes(button.textContent.trim())).map(button=>{const r=button.getBoundingClientRect();return{width:r.width,height:r.height,left:r.left,right:r.right,top:r.top,bottom:r.bottom};});
        return{overflow:document.documentElement.scrollWidth>innerWidth+1,trigger:{width:t.width,height:t.height,left:t.left,right:t.right},sameDateRow:Math.abs((t.top+t.bottom)/2-(h.top+h.bottom)/2)<3,panel:{left:p.left,right:p.right,top:p.top,bottom:p.bottom},choices};
      });
      receipt.lastMeasurement={size:size.label,...measured};save();assert.equal(measured.overflow,false,'No horizontal overflow at '+size.label);
      assert.ok(measured.trigger.width>=44&&measured.trigger.height>=44,'44px filter target at '+size.label);
      assert.ok(measured.sameDateRow,'Filter icon aligns with date at '+size.label);
      assert.ok(measured.panel.left>=0&&measured.panel.right<=size.width+1&&measured.panel.top>=0&&measured.panel.bottom<=size.height+1,'Popover stays in viewport at '+size.label);
      assert.ok(measured.choices.length===2&&measured.choices.every(choice=>choice.width>=44&&choice.height>=44),'44px choices at '+size.label);
      if(['mobile-320-portrait','mobile-390-portrait','tablet-820-portrait','desktop-1440','windows-minimum-900x650'].includes(size.label))await page.screenshot({path:path.join(output,'filter-open-'+size.label+'.png'),fullPage:true});
      metrics.push({size:size.label,...measured});
      await page.keyboard.press('Escape');await group.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('button[aria-label="Schedule view"]')?.getAttribute('aria-expanded')==='false');
      assert.equal(await view.getAttribute('aria-expanded'),'false');
    }
    record('Actual Next /bookings filter icon and popover fit 24 viewport sizes',{metrics});save();
    await page.setViewportSize({width:390,height:844});
    await view.click();await page.getByRole('button',{name:'Day by professional',exact:true}).click();
    await page.getByRole('region',{name:'Day calendar by professional',exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('button[aria-label="Schedule view"]')?.getAttribute('aria-expanded')==='false');assert.equal(await view.getAttribute('aria-expanded'),'false','Choosing view closes popup');
    record('Day by professional opens actual owner day calendar and closes popup');
    await view.click();await page.getByRole('button',{name:'List',exact:true}).click();
    await page.locator('.owner-agenda').waitFor();await page.waitForFunction(()=>document.querySelector('button[aria-label="Schedule view"]')?.getAttribute('aria-expanded')==='false');
    assert.equal(await page.getByRole('region',{name:'Day calendar by professional',exact:true}).count(),0);
    assert.equal(await view.getAttribute('aria-expanded'),'false');
    record('List returns to owner agenda and closes popup');
    await view.click();await page.locator('.owner-schedule-date h1').click();await page.waitForFunction(()=>document.querySelector('button[aria-label="Schedule view"]')?.getAttribute('aria-expanded')==='false');
    assert.equal(await view.getAttribute('aria-expanded'),'false','Outside press dismisses popup');
    await view.click();await page.getByRole('button',{name:'Next day',exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/bookings'&&url.searchParams.has('date'));
    await page.locator('.owner-agenda').waitFor();
    assert.equal(await view.getAttribute('aria-expanded'),'false','Route change dismisses popup');
    record('Outside press, Escape, and date navigation dismiss the filter popup');
    await headerMatrix('tomorrow');await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(output,'booking-after-390.png'),fullPage:true});await page.goto(base+'/bookings?date=2099-12-28&range=next7&view=list',{waitUntil:'domcontentloaded',timeout:180000});await page.locator('.owner-schedule-date h1').filter({hasText:'Dec 28 - Jan 3'}).waitFor();await headerMatrix('long-date-range');await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(output,'booking-long-range-390.png'),fullPage:true});
    await page.goto(base+'/pos/portable/book',{waitUntil:'domcontentloaded',timeout:180000});
    await page.locator('[data-portable-login-page]').waitFor({timeout:90000});
    assert.equal(await page.getByRole('button',{name:'Schedule view',exact:true}).count(),0,'Portable has no app Booking filter');
    await page.getByLabel('Pair ID',{exact:true}).waitFor();await page.getByLabel('4-digit passcode',{exact:true}).waitFor();
    record('Portable route keeps separate Pair ID/passcode boundary and has no app Booking filter');
    assert.deepEqual(errors,[],'No browser page errors');const expectedFixtureConsoleErrors=consoleErrors.filter(text=>text.includes('/realtime/v1/websocket')&&text.includes('ws://127.0.0.1:')&&text.endsWith('Unexpected response code: 404'));const productConsoleErrors=consoleErrors.filter(text=>!expectedFixtureConsoleErrors.includes(text));assert.deepEqual(productConsoleErrors,[],'No new product console errors');
    receipt.engines.push({engine:'chromium',viewportChecks:metrics,pageErrors:errors,consoleErrors,expectedFixtureConsoleErrors,productConsoleErrors,blockedExternalOrigins:[...new Set(blocked)]});
    await context.close();
  } finally {await browser.close();}
  receipt.status='passed';receipt.finishedAt=new Date().toISOString();receipt.sourceHashes=Object.fromEntries(['app/bookings/booking-workspace-client.tsx','app/bookings/owner-book-again.tsx','app/bookings/owner-booking-shortcuts.module.css','app/bookings/booking-workspace.css'].map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));save();
  console.log('Actual Next app Booking QA passed; evidence '+path.join(output,'browser-qa.json'));
  if(serve){console.log('Keeping only this task isolated server and fixture running.');await new Promise(()=>{});}
}catch(error){receipt.status='failed';receipt.error=fixture?fixture.redact(error.stack||error.message):error.message;save();console.error(receipt.error);process.exitCode=1;if(serve&&fixture&&server){console.log('Task-only failed QA server retained for browser retry; SIGINT cleans only owned resources.');await new Promise(()=>{});}}
finally{await close();}
