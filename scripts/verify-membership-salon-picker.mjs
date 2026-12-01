// Local React + migration RPC verification. Uses fictional PGlite data only.
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const root = process.cwd(), out = resolve('artifacts/membership-salon-picker');
mkdirSync(out, { recursive: true });
const admin = '00000000-0000-4000-8000-000000000001';
const salon = '00000000-0000-4000-8000-000000000010';
await build({
  stdin: { contents: `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {GrantForm} from '@/app/(app)/admin/membership/operations';import s from '@/app/(app)/admin/membership/membership.module.css';
    async function start(){const plans=await(await fetch('/plans')).json();function App(){const [saved,setSaved]=useState('');return <div className={s.workspace}><GrantForm plans={plans} initial={{mode:'new'}} busy={false} close={()=>{}} submit={async input=>{const response=await(await fetch('/grant',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).json();setSaved(response.membership_id)}}/>{saved&&<p role="status">Granted {saved}</p>}</div>}createRoot(document.getElementById('root')).render(<App/>)}void start();`, resolveDir: root, sourcefile: 'membership-salon-picker-entry.tsx', loader: 'tsx' },
  bundle: true, outfile: resolve(out, 'app.js'), jsx: 'automatic', tsconfig: resolve('tsconfig.json'), alias: { '@': root },
  plugins: [{ name: 'local-search-action', setup(b) {
    b.onResolve({ filter: /^\.\/actions$/ }, args => /[/\\]membership[/\\]/.test(args.importer) ? { path: 'picker-actions', namespace: 'local-actions' } : null);
    b.onLoad({ filter: /.*/, namespace: 'local-actions' }, () => ({ contents: `export async function membershipSalonSearchAction(query){return(await fetch('/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})})).json()}export async function membershipActivityAction(){throw Error('Not used by picker verification')}` }));
  } }],
});
const db = new PGlite();
await db.exec(`create role anon;create role authenticated;
create table users(id uuid primary key);insert into users values('${admin}');
create table locations(id uuid primary key,name text,phone text,city text,status text);
insert into locations values('${salon}','Test Salon','5551234567','Madison','active'),
('10000000-0000-4000-8000-000000000011','Slow Salon','5551111111','Milwaukee','active'),
('20000000-0000-4000-8000-000000000012','Fast Salon','5552222222','Chicago','active'),
('30000000-0000-4000-8000-000000000013','Retry Salon','5553333333','Austin','active'),
('40000000-0000-4000-8000-000000000014','Retry Hidden Salon','5554444444','Boston','active');
create table salon_settings(salon_id uuid primary key,business_name text);
insert into salon_settings values('${salon}','Profile Beauty Studio');
create table platform_admin_permissions(id uuid default gen_random_uuid() primary key,code text unique,name text,description text,category text);
create table platform_admin_roles(id uuid default gen_random_uuid() primary key,slug text);
insert into platform_admin_roles(slug) values('platform_owner');
create table platform_admin_role_permissions(role_id uuid,permission_id uuid,unique(role_id,permission_id));
create table platform_admin_audit_logs(actor_user_id uuid,action text,target_type text,target_id uuid,reason text,after_data jsonb);
create function platform_admin_has_permission(p text) returns boolean language sql as $$select p=any(string_to_array('admin.membership.read,admin.membership.configure,admin.membership.manage',','))$$;
create function platform_admin_require_permission(p text) returns table(actor_user_id uuid) language plpgsql as $$begin if not platform_admin_has_permission(p) then raise exception 'Permission denied';end if;return query select '${admin}'::uuid;end;$$;`);
for (const migration of ['202611030001_reylumi_membership_admin.sql', '202611240001_membership_salon_search.sql']) {
  await db.exec(readFileSync(resolve('supabase/migrations', migration), 'utf8'));
}
const call = async (name, args = []) => (await db.query(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as value`, args)).rows[0].value;
const command = input => call('reylumi_membership_command', [JSON.stringify({ request_id: randomUUID(), reason: 'Fictional local browser verification', ...input })]);
const config = (await call('reylumi_membership_workspace')).plans.find(plan => plan.key === 'growth').config;
await command({ action: 'publish_plan', key: 'growth', revision: 1, config });
await command({ action: 'set_selling', key: 'growth', revision: 2, selling: true });
const queries = [], grants = []; let retryFailed = false, hiddenRetryFailed = false;
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/app.js' || req.url === '/app.css') { res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(readFileSync(out + req.url)); return; }
    if (req.url === '/plans') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify((await call('reylumi_membership_workspace')).plans)); return; }
    if (req.url === '/search' || req.url === '/grant') {
      let body = ''; for await (const chunk of req) body += chunk;
      const input = JSON.parse(body); res.setHeader('Content-Type', 'application/json');
      if (req.url === '/grant') { const result = await command(input); grants.push({ input, result }); res.end(JSON.stringify(result)); return; }
      queries.push(input.query);
      if (input.query === 'Slow') await new Promise(r => setTimeout(r, 850));
      if (input.query === 'Retry' && !retryFailed) { retryFailed = true; res.end(JSON.stringify({ error: 'Temporary fictional search failure' })); return; }
      if (input.query === 'Retry Hidden' && !hiddenRetryFailed) { hiddenRetryFailed = true; await new Promise(r => setTimeout(r, 350)); res.end(JSON.stringify({ error: 'Temporary fictional hidden search failure' })); return; }
      res.end(JSON.stringify({ data: await call('reylumi_membership_salons', [input.query]) })); return;
    }
    res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;background:#f9fafb;font-family:system-ui}#root{max-width:1000px;margin:auto;padding:16px}[hidden]{display:none!important}</style><div id="root"></div><script src="/app.js"></script></html>');
  } catch (error) { res.statusCode = 500; res.end(JSON.stringify({ error: error.message })); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = [];
page.on('pageerror', error => errors.push(error.message));
const check = async (description, verify) => { await verify(); console.log('PASS: ' + description); };
try {
  const browserNow = Date.now();
  await page.clock.install({ time: new Date(browserNow - 60_000) });
  await page.clock.pauseAt(new Date(browserNow - 1000));
  await page.goto(url); const input = page.getByRole('combobox', { name: /^Find active salon/ }), confirm = page.getByRole('button', { name: 'Confirm membership', exact: true }), search = page.getByRole('button', { name: 'Search salons', exact: true });
  await input.waitFor();
  await check('minimum input and explicit selection protect grants', async () => {
    assert.equal(await confirm.isDisabled(), true); assert.equal(await search.isDisabled(), true);
    await input.fill('T'); await page.clock.runFor(350); assert.deepEqual(queries, []); assert.equal(await search.isDisabled(), true);
    await input.fill('Test'); await page.getByRole('status').filter({ hasText: 'Searching active salons' }).waitFor(); await page.clock.runFor(300);
    const option = page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Test Salon/ }); await option.waitFor();
    assert.match(await option.innerText(), /Profile: Profile Beauty Studio/); assert.match(await option.innerText(), new RegExp(salon));
    assert.doesNotMatch(await option.innerText(), /5551234567/); assert.equal(await confirm.isDisabled(), true);
    await input.press('ArrowDown'); assert.ok(await input.getAttribute('aria-activedescendant')); await input.press('Enter');
    assert.equal(await confirm.isEnabled(), true); assert.equal(grants.length, 0); assert.match(await page.locator('body').innerText(), new RegExp('Salon ID: ' + salon));
    await page.getByRole('button', { name: 'Change salon', exact: true }).click(); assert.equal(await input.inputValue(), ''); assert.equal(await confirm.isDisabled(), true);
  });
  await check('manual Search cancels debounce and repeat searches refresh without granting access', async () => {
    const before = queries.length;
    await input.fill('Test'); assert.equal(queries.length, before, 'typing must not race the pending debounce before the explicit click');
    await search.click(); await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Test Salon/ }).waitFor();
    await page.clock.runFor(500); assert.deepEqual(queries.slice(before), ['Test'], 'manual click cancels the already scheduled automatic request');
    assert.equal(await confirm.isDisabled(), true); assert.equal(grants.length, 0);
    await input.press('Escape'); assert.equal(await input.getAttribute('aria-expanded'), 'false');
    await search.click(); await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Test Salon/ }).waitFor();
    await page.clock.runFor(500); assert.deepEqual(queries.slice(before), ['Test', 'Test'], 'same query can be searched again without changing the text');
    assert.equal(await input.getAttribute('aria-expanded'), 'true'); assert.equal(await confirm.isDisabled(), true); assert.equal(grants.length, 0);
  });
  await check('Enter searches unselected input once and never submits the membership grant', async () => {
    const before = queries.length;
    await input.fill('Fast'); await input.press('Enter');
    await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Fast Salon/ }).waitFor();
    await page.clock.runFor(500); assert.deepEqual(queries.slice(before), ['Fast']);
    assert.equal(await confirm.isDisabled(), true); assert.equal(grants.length, 0);
  });
  await check('no-result feedback, search errors and retry recover visibly', async () => {
    await input.fill('Missing fictional salon'); await page.clock.runFor(300); await page.getByRole('status').filter({ hasText: 'No active salons found' }).waitFor(); assert.equal(await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option').count(), 0);
    await input.fill('Retry'); await page.clock.runFor(300); await page.getByRole('alert').filter({ hasText: 'Temporary fictional search failure' }).waitFor();
    await page.getByRole('button', { name: 'Retry salon search', exact: true }).click(); await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Retry Salon/ }).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
  });
  await check('retry reopens a search dismissed with Escape while its failed response was pending', async () => {
    const before = queries.length, pending = page.waitForRequest(req => req.url().endsWith('/search') && req.postDataJSON().query === 'Retry Hidden');
    await input.fill('Retry Hidden'); await search.click(); await pending; await input.press('Escape');
    assert.equal(await input.getAttribute('aria-expanded'), 'false');
    await page.getByRole('alert').filter({ hasText: 'Temporary fictional hidden search failure' }).waitFor();
    await page.getByRole('button', { name: 'Retry salon search', exact: true }).click();
    await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Retry Hidden Salon/ }).waitFor();
    await page.clock.runFor(500); assert.deepEqual(queries.slice(before), ['Retry Hidden', 'Retry Hidden']);
    assert.equal(await input.getAttribute('aria-expanded'), 'true'); assert.equal(await page.getByRole('alert').count(), 0); assert.equal(grants.length, 0);
  });
  await check('slow prior searches cannot replace a newer query', async () => {
    const slowRequest = page.waitForRequest(req => req.url().endsWith('/search') && req.postDataJSON().query === 'Slow');
    await input.fill('Slow'); await page.clock.runFor(300); await slowRequest;
    const slowResponse = page.waitForResponse(response => response.url().endsWith('/search') && response.request().postDataJSON().query === 'Slow');
    await input.fill('Fast'); assert.equal(await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option').count(), 0); await page.clock.runFor(300);
    await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Fast Salon/ }).waitFor(); await slowResponse; await page.clock.runFor(60);
    assert.equal(await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Fast Salon/ }).count(), 1); assert.equal(await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Slow Salon/ }).count(), 0);
    await input.press('Escape'); assert.equal(await input.getAttribute('aria-expanded'), 'false'); await input.press('ArrowDown'); assert.equal(await input.getAttribute('aria-expanded'), 'true');
  });
  await check('profile names and full salon IDs resolve the same real SQL record', async () => {
    await input.fill('Profile Beauty'); await page.clock.runFor(300); await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Test Salon/ }).waitFor();
    await input.fill(salon); await page.clock.runFor(300); await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Test Salon/ }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const buttonBox = await search.boundingBox(), inputBox = await input.boundingBox(); assert.ok(buttonBox && inputBox);
    assert.ok(buttonBox.x >= 0 && buttonBox.x + buttonBox.width <= 390, 'manual search is fully visible on phone');
    assert.ok(inputBox.x >= 0 && inputBox.x + inputBox.width <= 390, 'salon input is fully visible on phone');
    await page.screenshot({ path: resolve(out, 'salon-picker-phone.png'), fullPage: true });
    await page.getByRole('listbox', { name: 'Matching active salons' }).getByRole('option', { name: /Test Salon/ }).click(); await confirm.click(); await page.getByRole('status').filter({ hasText: 'Granted ' }).waitFor();
    assert.equal(grants.length, 1); assert.equal(grants[0].input.salon_id, salon);
    const detail = await call('reylumi_membership_detail', [grants[0].result.membership_id]); assert.equal(detail.membership.salon_id, salon); assert.equal(detail.membership.effective_status, 'active');
    await page.screenshot({ path: resolve(out, 'salon-granted-phone.png'), fullPage: true });
  });
  assert.deepEqual(errors, []); console.log('PASS: actual GrantForm, migrated salon search and grant command; no live service or message dispatch.');
} catch (error) {
  await page.screenshot({ path: resolve(out, 'failure.png'), fullPage: true }); console.error((await page.locator('body').innerText()).slice(-5000)); throw error;
} finally {
  await browser.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); await db.close();
}
